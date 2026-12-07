//! 图片资源：把粘贴/拖入的图片写进文档同级目录，并把 Markdown 图片引用读成
//! data URL（WebView 里直接可渲染，不依赖自定义协议）。
//!
//! 目录逃逸（`..`、绝对路径）一律拒绝，与 Go 侧行为一致。

use crate::fsutil::{atomic_write, canonical_lenient, path_within};
use crate::state::AppCtx;
use base64::Engine;
use std::path::{Path, PathBuf};
use tauri::State;

const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

fn mime_for(ext: &str) -> Option<&'static str> {
    match ext {
        ".png" => Some("image/png"),
        ".jpg" | ".jpeg" => Some("image/jpeg"),
        ".gif" => Some("image/gif"),
        ".webp" => Some("image/webp"),
        ".bmp" => Some("image/bmp"),
        ".svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn sanitize_asset_name(name: &str) -> String {
    let mut out = String::new();
    let mut previous_dash = false;
    for ch in name.trim().chars() {
        if ch.is_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
            previous_dash = false;
        } else if !previous_dash {
            out.push('-');
            previous_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

fn clean_image_dir(image_dir: &str) -> Result<String, String> {
    let trimmed = image_dir.trim();
    let cleaned: String = trimmed
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    let cleaned = cleaned
        .split('/')
        .filter(|segment| !segment.is_empty() && *segment != ".")
        .collect::<Vec<_>>()
        .join("/");
    if cleaned.is_empty() {
        return Ok("assets".to_string());
    }
    if trimmed.starts_with('/') || cleaned == ".." || cleaned.starts_with("../") {
        return Err("image directory must stay inside the document root".to_string());
    }
    Ok(cleaned)
}

#[tauri::command]
pub fn image_write(
    ctx: State<'_, AppCtx>,
    document_path: String,
    image_dir: String,
    file_name: String,
    encoded: String,
) -> Result<String, String> {
    let canonical_document = {
        let ws = ctx.ws.lock().map_err(|_| "工作区状态不可用".to_string())?;
        ws.require_allowed(&document_path)?
    };
    let document_dir = canonical_document
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| canonical_document.clone());
    let root = document_dir.clone();

    let clean_dir = clean_image_dir(&image_dir)?;
    let target_dir = canonical_lenient(&document_dir.join(&clean_dir).to_string_lossy());
    if !path_within(&root, &target_dir) {
        return Err("image directory is outside the document root".to_string());
    }
    std::fs::create_dir_all(&target_dir).map_err(|error| error.to_string())?;

    let ext = Path::new(&file_name)
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    if mime_for(&ext).is_none() {
        return Err(format!("unsupported image type: {}", ext));
    }

    let payload = match encoded.find(',') {
        Some(index) if encoded.starts_with("data:") => &encoded[index + 1..],
        _ => encoded.as_str(),
    };
    let data = base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|error| format!("decode image: {}", error))?;
    if data.is_empty() {
        return Err("image is empty".to_string());
    }
    if data.len() > MAX_IMAGE_BYTES {
        return Err("image exceeds 20 MB".to_string());
    }

    let stem = Path::new(&file_name)
        .file_stem()
        .map(|value| sanitize_asset_name(&value.to_string_lossy()))
        .unwrap_or_default();
    let stem = if stem.is_empty() {
        "image".to_string()
    } else {
        stem
    };

    let mut target = target_dir.join(format!("{}{}", stem, ext));
    let mut index = 1;
    while target.exists() {
        target = target_dir.join(format!("{}-{}{}", stem, index, ext));
        index += 1;
    }

    atomic_write(&target, &data).map_err(|error| error.to_string())?;

    let mut relative = relative_slash(&document_dir, &target);
    if !relative.starts_with('.') {
        relative = format!("./{}", relative);
    }
    Ok(relative)
}

#[tauri::command]
pub fn image_read(
    ctx: State<'_, AppCtx>,
    document_path: String,
    image_dir: String,
    source: String,
) -> Result<String, String> {
    let canonical_document = {
        let ws = ctx.ws.lock().map_err(|_| "工作区状态不可用".to_string())?;
        ws.require_allowed(&document_path)?
    };
    let document_dir = canonical_document
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| canonical_document.clone());

    let root = {
        let ws = ctx.ws.lock().map_err(|_| "工作区状态不可用".to_string())?;
        ws.root()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| document_dir.clone())
    };

    let clean_dir = clean_image_dir(&image_dir)?;
    let cleaned_source = source.trim().replace('\\', "/");
    if cleaned_source.is_empty() || cleaned_source == "." {
        return Err("image source is empty".to_string());
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if cleaned_source.starts_with('/') {
        candidates.push(PathBuf::from(&cleaned_source));
    } else if cleaned_source == clean_dir || cleaned_source.starts_with(&format!("{}/", clean_dir))
    {
        candidates.push(document_dir.join(&cleaned_source));
    } else {
        candidates.push(document_dir.join(&clean_dir).join(&cleaned_source));
        candidates.push(document_dir.join(&cleaned_source));
    }

    for candidate in candidates {
        let canonical_candidate = canonical_lenient(&candidate.to_string_lossy());
        if !path_within(&root, &canonical_candidate) {
            continue;
        }
        let meta = match std::fs::metadata(&canonical_candidate) {
            Ok(meta) if !meta.is_dir() => meta,
            _ => continue,
        };
        let ext = Path::new(&canonical_candidate)
            .extension()
            .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
            .unwrap_or_default();
        let mime = match mime_for(&ext) {
            Some(mime) => mime,
            None => continue,
        };
        if meta.len() as usize > MAX_IMAGE_BYTES {
            return Err("image exceeds 20 MB".to_string());
        }
        let data = match std::fs::read(&canonical_candidate) {
            Ok(data) => data,
            Err(_) => continue,
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(data);
        return Ok(format!("data:{};base64,{}", mime, encoded));
    }

    Err(format!("image asset not found: {}", source))
}

fn relative_slash(base: &Path, target: &Path) -> String {
    match target.strip_prefix(base) {
        Ok(rest) => rest
            .components()
            .map(|part| part.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/"),
        Err(_) => target.to_string_lossy().to_string(),
    }
}