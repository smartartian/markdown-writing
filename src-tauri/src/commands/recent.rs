//! 最近文件：增删、列表、从最近列表打开。
//!
//! 打开入口只放行“最近列表里记录过的路径”，避免它变成任意文件读取接口。

use crate::db::{canonical_path, Document};
use crate::state::AppCtx;
use std::path::{Path, PathBuf};
use tauri::State;

#[tauri::command]
pub fn recent_list(ctx: State<'_, AppCtx>, limit: Option<i64>) -> Result<Vec<Document>, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.recent_list(limit.unwrap_or(20))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recent_add(ctx: State<'_, AppCtx>, path: String, name: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.recent_add(&path, &name)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recent_remove(ctx: State<'_, AppCtx>, path: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.recent_remove(&path).map_err(|error| error.to_string())
}

/// 打开最近文件：校验存在性与授权、切工作区根、记录 documentDir、返回正文。
#[tauri::command]
pub fn recent_open(ctx: State<'_, AppCtx>, path: String) -> Result<String, String> {
    let canonical = canonical_path(&path).map_err(|error| format!("文件不存在: {}", error))?;
    let meta = std::fs::metadata(&canonical).map_err(|error| format!("文件不存在: {}", error))?;
    if meta.is_dir() {
        return Err("打开失败：这是一个目录，不是 Markdown 文件".to_string());
    }

    {
        let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
        if !db.is_recent(&path) && !db.is_recent(&canonical.to_string_lossy()) {
            return Err("打开失败：该文件不在最近列表中".to_string());
        }
        db.recent_touch(&path).ok();
        db.state_set("documentDir", &parent_string(&canonical))
            .ok();
    }

    if let Ok(mut ws) = ctx.ws.lock() {
        ws.set_root(&parent_of(&canonical));
        ws.allow_file(&canonical);
    }

    std::fs::read_to_string(&canonical).map_err(|error| format!("读取失败: {}", error))
}

fn parent_of(path: &Path) -> PathBuf {
    path.parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| path.to_path_buf())
}

fn parent_string(path: &Path) -> String {
    parent_of(path).to_string_lossy().to_string()
}