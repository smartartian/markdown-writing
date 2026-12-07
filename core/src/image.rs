use std::path::Path;

use anyhow::{Context, Result};
use serde_json::Value;

/// 生成缩略图：限制在 maxWidth × maxHeight 的框内等比缩放，供文件树预览与粘贴大图降采样使用。
pub fn thumbnail(params: Value) -> Result<Value> {
    let path = params.get("path").and_then(|v| v.as_str()).context("缺少 path")?;
    let out_path = params.get("outPath").and_then(|v| v.as_str()).context("缺少 outPath")?;
    let max_width = params.get("maxWidth").and_then(|v| v.as_u64()).unwrap_or(320).max(1) as u32;
    let max_height = params.get("maxHeight").and_then(|v| v.as_u64()).unwrap_or(320).max(1) as u32;

    let started = std::time::Instant::now();
    let source = image::open(Path::new(path)).with_context(|| format!("无法读取图片: {path}"))?;
    let (width, height) = (source.width(), source.height());

    // thumbnail() 内部用 Lanczos3 采样，比 resize 的逐像素重采样更适合预览图。
    let preview = source.thumbnail(max_width, max_height);
    let (out_width, out_height) = (preview.width(), preview.height());

    if let Some(parent) = Path::new(out_path).parent() {
        std::fs::create_dir_all(parent).ok();
    }
    let is_webp = out_path.to_ascii_lowercase().ends_with(".webp");
    if is_webp {
        preview.save_with_format(Path::new(out_path), image::ImageFormat::WebP)?;
    } else {
        preview.save_with_format(Path::new(out_path), image::ImageFormat::Png)?;
    }

    let bytes = std::fs::metadata(out_path).map(|meta| meta.len()).unwrap_or(0);
    Ok(serde_json::json!({
        "path": out_path,
        "sourceWidth": width,
        "sourceHeight": height,
        "width": out_width,
        "height": out_height,
        "bytes": bytes,
        "format": if is_webp { "webp" } else { "png" },
        "elapsedMs": started.elapsed().as_millis(),
    }))
}