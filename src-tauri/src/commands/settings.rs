//! 设置读写。前端一次性取全量、逐项写回。

use crate::state::AppCtx;
use std::collections::BTreeMap;
use tauri::State;

#[tauri::command]
pub fn settings_get_all(ctx: State<'_, AppCtx>) -> Result<BTreeMap<String, String>, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    let rows = db.settings_all().map_err(|error| error.to_string())?;
    Ok(rows.into_iter().collect())
}

#[tauri::command]
pub fn settings_set(ctx: State<'_, AppCtx>, key: String, value: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.setting_set(&key, &value)
        .map_err(|error| error.to_string())
}