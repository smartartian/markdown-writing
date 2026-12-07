//! 崩溃恢复快照 + 窗口尺寸记忆 + 关闭确认。
//!
//! 这些状态都很小，直接存在 `app_state` 键值表里，与 Wails 版共用一个库，
//! 因此两个版本可以互相接续同一份未保存草稿。

use crate::state::AppCtx;
use tauri::{State, Window};

const DEFAULT_WINDOW_WIDTH: i32 = 1200;
const DEFAULT_WINDOW_HEIGHT: i32 = 800;
const MIN_WINDOW_WIDTH: i32 = 700;
const MIN_WINDOW_HEIGHT: i32 = 600;
const WINDOW_SIZE_KEY: &str = "windowSize";

#[tauri::command]
pub fn recovery_save(ctx: State<'_, AppCtx>, payload: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_set("recovery", &payload)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recovery_load(ctx: State<'_, AppCtx>) -> Result<String, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    Ok(db.state_get("recovery"))
}

#[tauri::command]
pub fn recovery_clear(ctx: State<'_, AppCtx>) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_delete("recovery")
        .map_err(|error| error.to_string())
}

pub fn parse_window_size(value: &str) -> (i32, i32) {
    let mut parts = value.trim().split('x');
    let width = parts.next().and_then(|part| part.trim().parse::<i32>().ok());
    let height = parts.next().and_then(|part| part.trim().parse::<i32>().ok());
    match (width, height) {
        (Some(width), Some(height))
            if width >= MIN_WINDOW_WIDTH && height >= MIN_WINDOW_HEIGHT =>
        {
            (width, height)
        }
        _ => (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT),
    }
}

#[tauri::command]
pub fn window_size_get(ctx: State<'_, AppCtx>) -> (i32, i32) {
    let stored = ctx
        .db
        .lock()
        .map(|db| db.state_get(WINDOW_SIZE_KEY))
        .unwrap_or_default();
    parse_window_size(&stored)
}

#[tauri::command]
pub fn window_size_remember(window: Window, ctx: State<'_, AppCtx>) -> Result<(), String> {
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let width = (size.width as f64 / scale).round() as i32;
    let height = (size.height as f64 / scale).round() as i32;
    // 最小化、切全屏的中间态会报 0 或异常值，不能覆盖用户设定的尺寸。
    if width < MIN_WINDOW_WIDTH || height < MIN_WINDOW_HEIGHT {
        return Ok(());
    }
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_set(WINDOW_SIZE_KEY, &format!("{}x{}", width, height))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_set_pending_changes(ctx: State<'_, AppCtx>, count: i64, summary: String) {
    if let Ok(mut pending) = ctx.pending.lock() {
        pending.count = count;
        pending.summary = summary;
    }
}

#[tauri::command]
pub fn window_confirm_close(app: tauri::AppHandle) {
    app.exit(0);
}