use std::path::Path;

use anyhow::{Context, Result};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde::Serialize;

#[derive(Serialize)]
pub struct OutlineItem {
    pub level: u8,
    pub text: String,
    /// 1 基行号，前端可直接用来滚动定位。
    pub line: usize,
}

#[derive(Serialize)]
pub struct ParseStats {
    pub headings: usize,
    #[serde(rename = "codeBlocks")]
    pub code_blocks: usize,
    #[serde(rename = "listItems")]
    pub list_items: usize,
    pub chars: usize,
    pub words: usize,
}

#[derive(Serialize)]
pub struct ParseReport {
    pub outline: Vec<OutlineItem>,
    pub stats: ParseStats,
}

fn heading_level(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn line_of(text: &str, offset: usize) -> usize {
    text[..offset.min(text.len())].bytes().filter(|byte| *byte == b'\n').count() + 1
}

pub fn parse(path: &str) -> Result<ParseReport> {
    let text = std::fs::read_to_string(Path::new(path))
        .with_context(|| format!("读取文件失败: {path}"))?;
    Ok(parse_text(&text))
}

pub fn parse_text(text: &str) -> ParseReport {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_FOOTNOTES);

    let mut outline = Vec::new();
    let mut stats = ParseStats { headings: 0, code_blocks: 0, list_items: 0, chars: 0, words: 0 };

    let mut current_heading: Option<(u8, String, usize)> = None;
    let mut in_code_block = false;

    for (event, range) in Parser::new_ext(text, options).into_offset_iter() {
        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                stats.headings += 1;
                current_heading = Some((heading_level(level), String::new(), line_of(text, range.start)));
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((level, heading_text, line)) = current_heading.take() {
                    let cleaned = heading_text.trim().to_string();
                    if !cleaned.is_empty() {
                        outline.push(OutlineItem { level, text: cleaned, line });
                    }
                }
            }
            Event::Start(Tag::CodeBlock(_)) => {
                in_code_block = true;
                stats.code_blocks += 1;
            }
            Event::End(TagEnd::CodeBlock) => {
                in_code_block = false;
            }
            Event::Start(Tag::Item) => {
                stats.list_items += 1;
            }
            Event::Text(chunk) | Event::Code(chunk) => {
                if let Some((_, buffer, _)) = current_heading.as_mut() {
                    buffer.push_str(&chunk);
                }
                if !in_code_block {
                    stats.chars += chunk.chars().count();
                    stats.words += chunk.split_whitespace().count();
                }
            }
            _ => {}
        }
    }

    ParseReport { outline, stats }
}