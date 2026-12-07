//! 应用级命令：进程信息、版本号、上次会话状态。
//!
//! 命名约定（本次迁移统一）：`<域>_<动作>`，域取 `app / workspace / document /
//! image / recent / search / settings / theme / plugin / recovery / window`。
//! 参数一律用 camelCase 的具名参数，返回一律是 JSON 可序列化结构。

use crate::config;
use crate::state::AppCtx;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub identifier: String,
    pub config_dir: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppStateSnapshot {
    #[serde(default)]
    pub document_dir: String,
    #[serde(default)]
    pub open_docs: Vec<String>,
}

#[tauri::command]
pub fn app_info_get(app: tauri::AppHandle) -> AppInfo {
    let package = app.package_info();
    AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        identifier: app.config().identifier.clone(),
        config_dir: config::config_dir().to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn app_version_get(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub fn app_state_get(ctx: State<'_, AppCtx>) -> AppStateSnapshot {
    let db = match ctx.db.lock() {
        Ok(db) => db,
        Err(_) => return AppStateSnapshot::default(),
    };
    let document_dir = db.state_get("documentDir");
    let open_docs = serde_json::from_str(&db.state_get("openDocs")).unwrap_or_default();
    AppStateSnapshot {
        document_dir,
        open_docs,
    }
}

#[tauri::command]
pub fn app_state_save(ctx: State<'_, AppCtx>, state: AppStateSnapshot) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_set("documentDir", &state.document_dir)
        .map_err(|error| error.to_string())?;
    if !state.open_docs.is_empty() {
        let encoded = serde_json::to_string(&state.open_docs).unwrap_or_else(|_| "[]".to_string());
        db.state_set("openDocs", &encoded)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}