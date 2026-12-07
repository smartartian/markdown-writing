//! 工作区类命令：选目录、设根、打开文件、接收拖入文件。

use crate::db::Document;
use crate::fsutil::{canonical_lenient, document_of};
use crate::state::AppCtx;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

fn parent_of(path: &Path) -> PathBuf {
    path.parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| path.to_path_buf())
}

fn persist_document_dir(ctx: &State<'_, AppCtx>, dir: &Path) {
    if let Ok(db) = ctx.db.lock() {
        db.state_set("documentDir", &dir.to_string_lossy()).ok();
    }
}

/// 弹出目录选择框；用户取消时返回 "canceled"（前端按这个字符串吞掉提示）。
#[tauri::command(async)]
pub fn workspace_pick_directory(app: AppHandle, ctx: State<'_, AppCtx>) -> Result<String, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择文档目录")
        .blocking_pick_folder();

    let dir = picked
        .ok_or_else(|| "canceled".to_string())?
        .into_path()
        .map_err(|error| error.to_string())?;
    let canonical = canonical_lenient(&dir.to_string_lossy());

    if let Ok(mut ws) = ctx.ws.lock() {
        ws.set_root(&canonical);
    }
    persist_document_dir(&ctx, &canonical);
    Ok(canonical.to_string_lossy().to_string())
}

/// 把某个已授权的目录设为工作区根（打开工作区、切目录时使用）。
#[tauri::command]
pub fn workspace_set_root(ctx: State<'_, AppCtx>, dir: String) -> Result<String, String> {
    let canonical = canonical_lenient(&dir);
    if !canonical.is_dir() {
        return Err("目录不存在".to_string());
    }
    if let Ok(mut ws) = ctx.ws.lock() {
        ws.set_root(&canonical);
    }
    persist_document_dir(&ctx, &canonical);
    Ok(canonical.to_string_lossy().to_string())
}

#[tauri::command]
pub fn workspace_root_get(ctx: State<'_, AppCtx>) -> Option<String> {
    ctx.ws
        .lock()
        .ok()
        .and_then(|ws| ws.root().map(|root| root.to_string_lossy().to_string()))
}

/// 打开单个 Markdown 文件：选中后把父目录设为根并放行该文件。
#[tauri::command(async)]
pub fn document_open_dialog(
    app: AppHandle,
    ctx: State<'_, AppCtx>,
) -> Result<String, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("打开 Markdown 文件")
        .add_filter("Markdown 文件 (*.md)", &["md", "markdown"])
        .add_filter("文本文件 (*.txt)", &["txt"])
        .blocking_pick_file();

    let path = picked
        .ok_or_else(|| "canceled".to_string())?
        .into_path()
        .map_err(|error| error.to_string())?;
    let canonical = canonical_lenient(&path.to_string_lossy());
    let dir = parent_of(&canonical);

    if let Ok(mut ws) = ctx.ws.lock() {
        ws.set_root(&dir);
        ws.allow_file(&canonical);
    }
    persist_document_dir(&ctx, &dir);
    Ok(canonical.to_string_lossy().to_string())
}

/// 接收拖入的 Markdown 文件（Tauri 侧拖放路径来自窗口 drop 事件）。
#[tauri::command]
pub fn document_accept_drop(ctx: State<'_, AppCtx>, path: String) -> Result<Document, String> {
    let lower = path.to_lowercase();
    if !lower.ends_with(".md") && !lower.ends_with(".markdown") {
        return Err("only Markdown files can be opened".to_string());
    }

    let canonical = canonical_lenient(&path);
    let meta = std::fs::metadata(&canonical).map_err(|error| error.to_string())?;
    if meta.is_dir() {
        return Err("expected a Markdown file".to_string());
    }

    let dir = parent_of(&canonical);
    if let Ok(mut ws) = ctx.ws.lock() {
        ws.set_root(&dir);
        ws.allow_file(&canonical);
    }
    persist_document_dir(&ctx, &dir);

    document_of(&canonical).map_err(|error| error.to_string())
}