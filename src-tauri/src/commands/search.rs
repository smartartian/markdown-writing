//! 全文检索与文档结构解析：全部转发给常驻 sidecar。
//!
//! 索引根只认用户已授权的文档目录，避免把任意路径塞进索引。

use crate::config::search_index_dir;
use crate::state::AppCtx;
use serde_json::{json, Value};
use tauri::State;

const IGNORE: [&str; 6] = [".git", "node_modules", "target", "dist", "build", ".obsidian"];

fn current_root(ctx: &State<'_, AppCtx>) -> Option<String> {
    ctx.ws
        .lock()
        .ok()
        .and_then(|ws| ws.root().map(|root| root.to_string_lossy().to_string()))
}

/// 手动触发一次增量索引（stat 比对，只重解析变化的文件）。
#[tauri::command]
pub fn search_sync(ctx: State<'_, AppCtx>) -> Result<Value, String> {
    let root = current_root(&ctx).ok_or_else(|| "还没有打开文件夹，无法搜索".to_string())?;
    let mut core = ctx.core.lock().map_err(|_| "sidecar 状态不可用".to_string())?;
    core.call(
        "index.sync",
        json!({
            "indexDir": search_index_dir().to_string_lossy(),
            "roots": [root],
            "ignore": IGNORE,
        }),
    )
}

/// 全文搜索；先做一次增量同步保证结果不过期。
#[tauri::command]
pub fn search_query(
    ctx: State<'_, AppCtx>,
    query: String,
    limit: Option<i64>,
) -> Result<Value, String> {
    let trimmed = query.trim().to_string();
    if trimmed.is_empty() {
        return Ok(json!({ "total": 0, "hits": [] }));
    }
    let root = current_root(&ctx).ok_or_else(|| "还没有打开文件夹，无法搜索".to_string())?;
    let limit = match limit.unwrap_or(20) {
        value if value <= 0 || value > 100 => 20,
        value => value,
    };

    let mut core = ctx.core.lock().map_err(|_| "sidecar 状态不可用".to_string())?;
    core.call(
        "index.sync",
        json!({
            "indexDir": search_index_dir().to_string_lossy(),
            "roots": [root],
            "ignore": IGNORE,
        }),
    )?;
    core.call(
        "index.search",
        json!({
            "indexDir": search_index_dir().to_string_lossy(),
            "query": trimmed,
            "limit": limit,
            "root": root,
        }),
    )
}

/// 解析 Markdown：标题大纲 + 基础统计（侧栏「大纲」用）。
#[tauri::command]
pub fn document_outline(ctx: State<'_, AppCtx>, path: String) -> Result<Value, String> {
    {
        let ws = ctx.ws.lock().map_err(|_| "工作区状态不可用".to_string())?;
        ws.require_allowed(&path)?;
    }
    let mut core = ctx.core.lock().map_err(|_| "sidecar 状态不可用".to_string())?;
    core.call("doc.parse", json!({ "path": path }))
}

/// 诊断：sidecar 是否可用、二进制位置、重启次数。
#[tauri::command]
pub fn core_status(ctx: State<'_, AppCtx>) -> Result<Value, String> {
    let mut core = ctx.core.lock().map_err(|_| "sidecar 状态不可用".to_string())?;
    let ping = core.call("ping", Value::Null)?;
    Ok(json!({
        "alive": true,
        "binPath": core.binary_path(),
        "restarts": core.restarts(),
        "ping": ping,
    }))
}