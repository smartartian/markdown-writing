//! 文档类命令：列表、树、读写、新建、重命名、删除、回收站、另存、导出、定位。

use crate::db::{Document, RecycleItem};
use crate::fsutil::{atomic_write, document_of, format_mod_time, same_file_path, safe_document_name};
use crate::state::AppCtx;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

const ERR_EXTERNAL_MODIFICATION: &str = "document changed externally";
const ERR_SAME_PATH_SAVE_AS: &str = "cannot save a conflicted draft over the original external file";

fn require(ctx: &State<'_, AppCtx>, path: &str) -> Result<PathBuf, String> {
    let ws = ctx.ws.lock().map_err(|_| "工作区状态不可用".to_string())?;
    ws.require_allowed(path)
}

fn allow(ctx: &State<'_, AppCtx>, path: &Path) {
    if let Ok(mut ws) = ctx.ws.lock() {
        ws.allow_file(path);
    }
}

/// 与 Go 的 ListDocuments 一致：按修改时间倒序列出目录下全部条目。
#[tauri::command]
pub fn document_list(ctx: State<'_, AppCtx>, dir: String) -> Result<Vec<Document>, String> {
    let canonical = require(&ctx, &dir)?;
    let entries = std::fs::read_dir(&canonical).map_err(|error| error.to_string())?;

    let mut docs = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let meta = entry.metadata().map_err(|error| error.to_string())?;
        docs.push(Document {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.to_string_lossy().to_string(),
            size: meta.len() as i64,
            mod_time: meta.modified().map(format_mod_time).unwrap_or_default(),
            is_dir: meta.is_dir(),
            children: None,
        });
    }
    docs.sort_by(|left, right| right.mod_time.cmp(&left.mod_time));
    Ok(docs)
}

/// 与 Go 的 ListDocumentTree 一致：只含 .md 与目录，跳过隐藏项，目录在前。
#[tauri::command]
pub fn document_tree(ctx: State<'_, AppCtx>, dir: String) -> Result<Vec<Document>, String> {
    let canonical = require(&ctx, &dir)?;
    read_tree(&canonical)
}

fn read_tree(dir: &Path) -> Result<Vec<Document>, String> {
    let entries = std::fs::read_dir(dir).map_err(|error| error.to_string())?;
    let mut docs = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let meta = entry.metadata().map_err(|error| error.to_string())?;
        let is_dir = meta.is_dir();

        if is_dir {
            let children = read_tree(&path).unwrap_or_default();
            docs.push(Document {
                name,
                path: path.to_string_lossy().to_string(),
                size: meta.len() as i64,
                mod_time: meta.modified().map(format_mod_time).unwrap_or_default(),
                is_dir: true,
                children: Some(children),
            });
            continue;
        }

        if !name.to_lowercase().ends_with(".md") {
            continue;
        }
        docs.push(Document {
            name,
            path: path.to_string_lossy().to_string(),
            size: meta.len() as i64,
            mod_time: meta.modified().map(format_mod_time).unwrap_or_default(),
            is_dir: false,
            children: None,
        });
    }

    docs.sort_by(|left, right| match (left.is_dir, right.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => left.name.cmp(&right.name),
    });
    Ok(docs)
}

#[tauri::command]
pub fn document_read(ctx: State<'_, AppCtx>, path: String) -> Result<String, String> {
    let canonical = require(&ctx, &path)?;
    let bytes = std::fs::read(&canonical).map_err(|error| error.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

#[tauri::command]
pub fn document_write(ctx: State<'_, AppCtx>, path: String, content: String) -> Result<(), String> {
    let canonical = require(&ctx, &path)?;
    atomic_write(&canonical, content.as_bytes()).map_err(|error| error.to_string())
}

/// 只有在磁盘内容仍等于前端基线时才写入；否则报“外部改动”。
#[tauri::command]
pub fn document_write_if_unchanged(
    ctx: State<'_, AppCtx>,
    path: String,
    expected_content: String,
    content: String,
) -> Result<(), String> {
    let canonical = require(&ctx, &path)?;
    let current = match std::fs::read(&canonical) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).to_string(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(ERR_EXTERNAL_MODIFICATION.to_string())
        }
        Err(error) => return Err(error.to_string()),
    };
    if current != expected_content {
        return Err(ERR_EXTERNAL_MODIFICATION.to_string());
    }
    atomic_write(&canonical, content.as_bytes()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn document_create(
    ctx: State<'_, AppCtx>,
    dir: String,
    title: String,
) -> Result<Document, String> {
    let canonical_dir = require(&ctx, &dir)?;
    let title = safe_document_name(&title)?;

    let mut path = canonical_dir.join(format!("{}.md", title));
    if path.exists() {
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
        path = canonical_dir.join(format!("{}_{}.md", title, stamp));
    }

    let body = format!("# {}\n\n", title);
    atomic_write(&path, body.as_bytes()).map_err(|error| error.to_string())?;
    allow(&ctx, &path);
    document_of(&path).map_err(|error| error.to_string())
}

fn move_to_recycle(source: &Path, destination: &Path) -> std::io::Result<()> {
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    let meta = std::fs::metadata(source)?;
    if meta.is_dir() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "directory recycle is not supported",
        ));
    }
    let data = std::fs::read(source)?;
    atomic_write(destination, &data)?;
    std::fs::remove_file(source)
}

/// 删除文档：移入应用回收站并写入回收站表 / 移除最近记录（一次事务）。
#[tauri::command]
pub fn document_delete(ctx: State<'_, AppCtx>, path: String) -> Result<(), String> {
    let canonical = require(&ctx, &path)?;
    let base = canonical
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let stored = crate::config::recycle_dir().join(format!("{}_{}", stamp, base));

    move_to_recycle(&canonical, &stored).map_err(|error| error.to_string())?;

    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    if let Err(error) = db.recycle_add_and_remove_recent(
        &canonical.to_string_lossy(),
        &stored.to_string_lossy(),
        &base,
    ) {
        drop(db);
        let _ = move_to_recycle(&stored, &canonical);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn document_recycle_list(
    ctx: State<'_, AppCtx>,
    limit: Option<i64>,
) -> Result<Vec<RecycleItem>, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.recycle_list(limit.unwrap_or(100))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn document_recycle_restore(ctx: State<'_, AppCtx>, id: i64) -> Result<(), String> {
    let item = {
        let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
        db.recycle_get(id)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "recycle item not found".to_string())?
    };

    let original = PathBuf::from(&item.original_path);
    if let Some(parent) = original.parent() {
        require(&ctx, &parent.to_string_lossy())?;
    }
    if original.exists() {
        return Err("original path already exists".to_string());
    }

    let stored = PathBuf::from(&item.stored_path);
    move_to_recycle(&stored, &original).map_err(|error| error.to_string())?;

    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    if let Err(error) = db.recycle_restore(id, &item.original_path, &item.name) {
        drop(db);
        let _ = move_to_recycle(&original, &stored);
        return Err(error.to_string());
    }
    drop(db);
    allow(&ctx, &original);
    Ok(())
}

#[tauri::command]
pub fn document_recycle_purge(ctx: State<'_, AppCtx>, id: i64) -> Result<(), String> {
    let item = {
        let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
        db.recycle_get(id)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "recycle item not found".to_string())?
    };

    match std::fs::remove_file(&item.stored_path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }

    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.recycle_remove(id).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn document_rename(
    ctx: State<'_, AppCtx>,
    old_path: String,
    new_name: String,
) -> Result<Document, String> {
    let canonical_old = require(&ctx, &old_path)?;
    let mut name = safe_document_name(&new_name)?;

    let mut has_ext = false;
    if let Some(ext) = Path::new(&name).extension() {
        has_ext = true;
        if !ext.eq_ignore_ascii_case("md") {
            return Err("only .md files can be created by renaming".to_string());
        }
    }
    if !has_ext {
        name.push_str(".md");
    }
    if name.starts_with('.') {
        return Err("hidden files cannot be created by renaming".to_string());
    }

    let dir = canonical_old
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| canonical_old.clone());
    let new_path = dir.join(&name);
    require(&ctx, &new_path.to_string_lossy())?;

    if new_path.exists() {
        let case_only = canonical_old.to_string_lossy().to_lowercase()
            == new_path.to_string_lossy().to_lowercase();
        if !same_file_path(&canonical_old.to_string_lossy(), &new_path.to_string_lossy()) || !case_only
        {
            return Err("destination already exists".to_string());
        }
    }

    std::fs::rename(&canonical_old, &new_path).map_err(|error| error.to_string())?;

    {
        let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
        if let Err(error) = db.recent_rename(
            &canonical_old.to_string_lossy(),
            &new_path.to_string_lossy(),
            &name,
        ) {
            drop(db);
            let _ = std::fs::rename(&new_path, &canonical_old);
            return Err(format!("update recent files: {}", error));
        }
    }

    allow(&ctx, &new_path);
    document_of(&new_path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn document_reveal(ctx: State<'_, AppCtx>, path: String) -> Result<(), String> {
    let canonical = require(&ctx, &path)?;
    if std::fs::metadata(&canonical).is_err() {
        return Err("文件不存在".to_string());
    }

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg("-R").arg(&canonical);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("explorer");
        command.arg("/select,").arg(&canonical);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(canonical.parent().unwrap_or(Path::new(".")));
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// 另存为：弹保存框、写入、放行新路径。avoid_path 用于“外部冲突稿”禁止覆盖原文件。
#[tauri::command(async)]
pub fn document_save_as(
    app: AppHandle,
    ctx: State<'_, AppCtx>,
    content: String,
    avoid_path: Option<String>,
) -> Result<Document, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("保存 Markdown 文件")
        .set_file_name("未命名.md")
        .add_filter("Markdown 文件 (*.md)", &["md"])
        .blocking_save_file();

    let mut path = picked
        .ok_or_else(|| "canceled".to_string())?
        .into_path()
        .map_err(|error| error.to_string())?;

    if !path
        .extension()
        .map(|ext| ext.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
    {
        let name = format!("{}.md", path.file_name().unwrap_or_default().to_string_lossy());
        path.set_file_name(name);
    }

    if let Some(avoid) = avoid_path.as_deref().filter(|value| !value.is_empty()) {
        if same_file_path(&path.to_string_lossy(), avoid) {
            return Err(ERR_SAME_PATH_SAVE_AS.to_string());
        }
    }

    atomic_write(&path, content.as_bytes()).map_err(|error| error.to_string())?;
    allow(&ctx, &path);
    document_of(&path).map_err(|error| error.to_string())
}

/// 导出文件：按默认文件名的扩展名过滤，base64 编码时先解码。
#[tauri::command(async)]
pub fn document_save_export(
    app: AppHandle,
    ctx: State<'_, AppCtx>,
    default_name: String,
    content: String,
    encoding: Option<String>,
) -> Result<String, String> {
    let ext = Path::new(&default_name)
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut builder = app
        .dialog()
        .file()
        .set_title("导出文件")
        .set_file_name(&default_name);
    if !ext.is_empty() {
        builder = builder.add_filter(&format!("{} file", ext.to_uppercase()), &[&ext]);
    }

    let mut path = builder
        .blocking_save_file()
        .ok_or_else(|| "canceled".to_string())?
        .into_path()
        .map_err(|error| error.to_string())?;

    if path.extension().is_none() && !ext.is_empty() {
        let name = format!("{}.{}", path.file_name().unwrap_or_default().to_string_lossy(), ext);
        path.set_file_name(name);
    }

    let data = if encoding.as_deref() == Some("base64") {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode(content.as_bytes())
            .map_err(|error| error.to_string())?
    } else {
        content.into_bytes()
    };

    atomic_write(&path, &data).map_err(|error| error.to_string())?;
    allow(&ctx, &path);
    Ok(path.to_string_lossy().to_string())
}
