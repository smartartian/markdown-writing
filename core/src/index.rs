use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tantivy::collector::TopDocs;
use tantivy::query::QueryParser;
use tantivy::schema::{
    Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, Value, STORED,
};
use tantivy::tokenizer::{LowerCaser, NgramTokenizer, TextAnalyzer};
use tantivy::{doc, Index, IndexWriter, TantivyDocument, Term};
use walkdir::WalkDir;

/// 中文按字与二元组切分：不依赖词典，召回稳定，索引体积也可控。
const TOKENIZER_NAME: &str = "cjk";

const MANIFEST_FILE: &str = "manifest.json";

pub struct Fields {
    pub path: Field,
    pub title: Field,
    pub body: Field,
    pub mtime: Field,
    pub size: Field,
    pub schema: Schema,
}

#[derive(Serialize, Deserialize, Default)]
struct Manifest {
    /// 路径 -> (修改时间秒, 字节数)，用于增量同步。
    files: HashMap<String, (u64, u64)>,
}

#[derive(Serialize)]
pub struct SyncReport {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub unchanged: usize,
    #[serde(rename = "elapsedMs")]
    pub elapsed_ms: u128,
}

#[derive(Serialize)]
pub struct Snippet {
    /// 已转义的片段 HTML：命中处用 <mark> 包裹。所有原文都经过转义，
    /// 前端可以直接插进 DOM，不会把文档内容当成标签执行。
    pub html: String,
}

fn escape_html(text: &str) -> String {
    let mut output = String::with_capacity(text.len() + 16);
    for ch in text.chars() {
        match ch {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            '\'' => output.push_str("&#39;"),
            other => output.push(other),
        }
    }
    output
}

/// 二元组切分会让同一处命中产生多个重叠区间，这里合并成连续的几段再包 <mark>。
fn merge_ranges(mut ranges: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    ranges.sort_unstable();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (start, end) in ranges {
        match merged.last_mut() {
            Some(last) if start <= last.1 => {
                if end > last.1 {
                    last.1 = end;
                }
            }
            _ => merged.push((start, end)),
        }
    }
    merged
}

fn snippet_html(fragment: &str, ranges: Vec<(usize, usize)>) -> String {
    let merged = merge_ranges(ranges);
    let mut output = String::with_capacity(fragment.len() + 32);
    let mut cursor = 0usize;
    for (start, end) in merged {
        // 越界区间直接忽略，避免把片段切坏。
        if start >= fragment.len() || end > fragment.len() || start >= end {
            continue;
        }
        if !fragment.is_char_boundary(start) || !fragment.is_char_boundary(end) {
            continue;
        }
        output.push_str(&escape_html(&fragment[cursor..start]));
        output.push_str("<mark>");
        output.push_str(&escape_html(&fragment[start..end]));
        output.push_str("</mark>");
        cursor = end;
    }
    output.push_str(&escape_html(&fragment[cursor..]));
    output
}

#[derive(Serialize)]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    pub score: f32,
    pub snippet: Snippet,
}

#[derive(Serialize)]
pub struct SearchReport {
    pub total: usize,
    pub hits: Vec<SearchHit>,
    #[serde(rename = "elapsedMs")]
    pub elapsed_ms: u128,
}

#[derive(Serialize)]
pub struct StatsReport {
    pub documents: u64,
    #[serde(rename = "indexBytes")]
    pub index_bytes: u64,
}

fn build_schema() -> (Schema, Fields) {
    let cjk = TextOptions::default().set_indexing_options(
        TextFieldIndexing::default()
            .set_tokenizer(TOKENIZER_NAME)
            .set_index_option(IndexRecordOption::WithFreqsAndPositions),
    );

    let mut builder = Schema::builder();
    let path = builder.add_text_field(
        "path",
        TextOptions::default()
            .set_indexing_options(
                TextFieldIndexing::default()
                    .set_tokenizer("raw")
                    .set_index_option(IndexRecordOption::Basic),
            )
            .set_stored(),
    );
    let title = builder.add_text_field("title", cjk.clone().set_stored());
    let body = builder.add_text_field("body", cjk.set_stored());
    let mtime = builder.add_u64_field("mtime", tantivy::schema::INDEXED | STORED);
    let size = builder.add_u64_field("size", tantivy::schema::STORED);
    let schema = builder.build();
    let fields = Fields { path, title, body, mtime, size, schema: schema.clone() };
    (schema, fields)
}

fn open_or_create(index_dir: &Path) -> Result<(Index, Fields)> {
    fs::create_dir_all(index_dir).with_context(|| format!("创建索引目录失败: {}", index_dir.display()))?;
    let (schema, fields) = build_schema();
    let index = match Index::open_in_dir(index_dir) {
        Ok(index) => index,
        Err(_) => Index::create_in_dir(index_dir, schema.clone())?,
    };
    // 每次启动都注册分词器：索引与查询必须用同一套切分规则。
    let analyzer = TextAnalyzer::builder(NgramTokenizer::new(1, 2, false)?)
        .filter(LowerCaser)
        .build();
    index.tokenizers().register(TOKENIZER_NAME, analyzer);
    Ok((index, fields))
}

fn manifest_path(index_dir: &Path) -> PathBuf {
    index_dir.join(MANIFEST_FILE)
}

fn load_manifest(index_dir: &Path) -> Manifest {
    fs::read_to_string(manifest_path(index_dir))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_manifest(index_dir: &Path, manifest: &Manifest) -> Result<()> {
    let raw = serde_json::to_string(manifest)?;
    fs::write(manifest_path(index_dir), raw)?;
    Ok(())
}

fn modified_secs(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|dur| dur.as_secs())
        .unwrap_or(0)
}

fn collect_markdown(roots: &[String], ignore: &[String]) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for root in roots {
        let walker = WalkDir::new(root).follow_links(false).into_iter().filter_entry(|entry| {
            if !entry.file_type().is_dir() {
                return true;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            !ignore.iter().any(|ignored| ignored == &name)
        });
        for entry in walker.flatten() {
            let path = entry.path();
            if !entry.file_type().is_file() {
                continue;
            }
            let is_md = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown"))
                .unwrap_or(false);
            if is_md {
                files.push(path.to_path_buf());
            }
        }
    }
    files
}

fn title_from_path(path: &Path) -> String {
    path.file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default()
        .to_string()
}

pub fn sync(index_dir: &str, roots: &[String], ignore: &[String]) -> Result<SyncReport> {
    let started = std::time::Instant::now();
    let index_dir = PathBuf::from(index_dir);
    let (index, fields) = open_or_create(&index_dir)?;
    let mut manifest = load_manifest(&index_dir);

    let files = collect_markdown(roots, ignore);
    let mut writer: IndexWriter = index.writer(50_000_000)?;

    let mut added = 0usize;
    let mut updated = 0usize;
    let mut unchanged = 0usize;
    let mut seen: HashMap<String, (u64, u64)> = HashMap::new();

    for path in files {
        let key = path.to_string_lossy().to_string();
        let mtime = modified_secs(&path);
        let size = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
        seen.insert(key.clone(), (mtime, size));

        if let Some(previous) = manifest.files.get(&key) {
            if previous.0 == mtime && previous.1 == size {
                unchanged += 1;
                continue;
            }
            writer.delete_term(Term::from_field_text(fields.path, &key));
            updated += 1;
        } else {
            added += 1;
        }

        let body = fs::read_to_string(&path).unwrap_or_default();
        let title = title_from_path(&path);
        let mut document = TantivyDocument::default();
        document.add_text(fields.path, &key);
        document.add_text(fields.title, &title);
        document.add_text(fields.body, &body);
        document.add_u64(fields.mtime, mtime);
        document.add_u64(fields.size, size);
        writer.add_document(document)?;
    }

    let mut removed = 0usize;
    for key in manifest.files.keys() {
        if !seen.contains_key(key) {
            writer.delete_term(Term::from_field_text(fields.path, key));
            removed += 1;
        }
    }

    writer.commit()?;
    manifest.files = seen;
    save_manifest(&index_dir, &manifest)?;

    Ok(SyncReport {
        added,
        updated,
        removed,
        unchanged,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

pub fn search(index_dir: &str, query_text: &str, limit: usize, root: Option<&str>) -> Result<SearchReport> {
    let started = std::time::Instant::now();
    let index_dir = PathBuf::from(index_dir);
    let (index, fields) = open_or_create(&index_dir)?;
    let reader = index.reader()?;
    let searcher = reader.searcher();

    let mut parser = QueryParser::for_index(&index, vec![fields.title, fields.body]);
    parser.set_field_boost(fields.title, 2.0);
    let query = match parser.parse_query(query_text) {
        Ok(query) => query,
        Err(_) => {
            // 查询里出现特殊符号时退化为字面量匹配，避免整次搜索报错。
            parser.parse_query(&query_text.replace(['"', ':', '(', ')', '[', ']', '{', '}'], " "))?
        }
    };

    let collector = TopDocs::with_limit(limit.max(1) * 3);
    let found = searcher.search(&query, &collector)?;
    let mut snippet_generator = tantivy::snippet::SnippetGenerator::create(&searcher, &*query, fields.body)?;
    snippet_generator.set_max_num_chars(160);

    let mut hits = Vec::new();
    for (score, address) in found {
        let document: TantivyDocument = searcher.doc(address)?;
        let path = document
            .get_first(fields.path)
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        if let Some(filter_root) = root {
            if !path.starts_with(filter_root) {
                continue;
            }
        }
        let title = document
            .get_first(fields.title)
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        let snippet = snippet_generator.snippet_from_doc(&document);
        let ranges = snippet
            .highlighted()
            .iter()
            .map(|range| (range.start, range.end))
            .collect::<Vec<_>>();
        let html = snippet_html(snippet.fragment(), ranges);
        hits.push(SearchHit { path, title, score, snippet: Snippet { html } });
        if hits.len() >= limit {
            break;
        }
    }

    Ok(SearchReport { total: hits.len(), hits, elapsed_ms: started.elapsed().as_millis() })
}

pub fn stats(index_dir: &str) -> Result<StatsReport> {
    let index_dir = PathBuf::from(index_dir);
    let (index, _) = open_or_create(&index_dir)?;
    let reader = index.reader()?;
    let searcher = reader.searcher();
    let mut index_bytes = 0u64;
    if let Ok(entries) = fs::read_dir(&index_dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    index_bytes += meta.len();
                }
            }
        }
    }
    Ok(StatsReport { documents: searcher.num_docs(), index_bytes })
}