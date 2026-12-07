use std::path::Path;

use anyhow::{bail, Context, Result};
use pulldown_cmark::{html, Options, Parser};
use serde_json::Value;

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn markdown_to_html(markdown: &str) -> String {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_FOOTNOTES);
    let parser = Parser::new_ext(markdown, options);
    let mut output = String::with_capacity(markdown.len() * 3 / 2);
    html::push_html(&mut output, parser);
    output
}

/// 批量格式转换入口：目前落地 HTML，DOCX / PDF 走后续同一接口补实现。
pub fn convert(params: Value) -> Result<Value> {
    let path = params.get("path").and_then(|v| v.as_str()).context("缺少 path")?;
    let format = params
        .get("format")
        .and_then(|v| v.as_str())
        .unwrap_or("html")
        .to_ascii_lowercase();
    let out_path = params.get("outPath").and_then(|v| v.as_str());

    let started = std::time::Instant::now();
    let markdown = std::fs::read_to_string(Path::new(path))
        .with_context(|| format!("读取 Markdown 失败: {path}"))?;
    let title = Path::new(path)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("Prime Mark");

    let body = markdown_to_html(&markdown);
    let document = match format.as_str() {
        "html" => format!(
            "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n<title>{}</title>\n<style>body{{max-width:820px;margin:40px auto;padding:0 20px;font-family:-apple-system,'PingFang SC',sans-serif;line-height:1.75;color:#1f2328}}pre{{background:#f6f8fa;padding:12px;border-radius:6px;overflow:auto}}code{{font-family:ui-monospace,Menlo,monospace}}table{{border-collapse:collapse}}td,th{{border:1px solid #d0d7de;padding:6px 12px}}</style>\n</head>\n<body>\n{}</body>\n</html>\n",
            escape_html(title),
            body
        ),
        "docx" | "pdf" => bail!("{format} 导出尚未接入 sidecar，当前只支持 html"),
        other => bail!("未知导出格式: {other}"),
    };

    let target = match out_path {
        Some(target) => target.to_string(),
        None => Path::new(path)
            .with_extension(if format == "html" { "html" } else { format.as_str() })
            .to_string_lossy()
            .to_string(),
    };
    std::fs::write(&target, document.as_bytes()).with_context(|| format!("写入失败: {target}"))?;

    Ok(serde_json::json!({
        "path": target,
        "format": format,
        "bytes": document.len(),
        "elapsedMs": started.elapsed().as_millis(),
    }))
}