//! 文档历史快照：每次保存留一份正文，按文档分别归档。
//!
//! 存储直接复用 `app_state` 键值表，键为 `history:<docKey>:<时间戳>`，不改表结构——
//! `primemark.db` 与 Wails 版共用，加表会让两边的迁移历史对不上。
//! 单文档最多留 30 份，超出时按时间戳从旧到新裁掉；内容与上一份完全相同则不重复写。

use crate::state::AppCtx;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::State;

const KEY_PREFIX: &str = "history:";
const MAX_SNAPSHOTS: usize = 30;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshot {
    pub id: String,
    pub saved_at: String,
    pub size: usize,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub saved_at: String,
    pub size: usize,
    /// 正文开头的一小段，列表里当预览用，避免每次都把全文送到前端。
    pub preview: String,
}

fn doc_prefix(doc_key: &str) -> String {
    format!("{}{}:", KEY_PREFIX, doc_key)
}

fn key_of(doc_key: &str, id: &str) -> String {
    format!("{}{}", doc_prefix(doc_key), id)
}

fn preview_of(content: &str) -> String {
    let flat = content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    flat.chars().take(120).collect()
}

fn parse_snapshot(id: &str, value: &str) -> HistorySnapshot {
    serde_json::from_str::<HistorySnapshot>(value).unwrap_or_else(|_| HistorySnapshot {
        id: id.to_string(),
        saved_at: String::new(),
        size: value.len(),
        content: value.to_string(),
    })
}

/// 读取某文档的全部快照，按时间从新到旧。
fn snapshots_of(db: &crate::db::Db, doc_key: &str) -> Vec<HistorySnapshot> {
    let mut list = db
        .state_list_prefix(&doc_prefix(doc_key))
        .unwrap_or_default()
        .into_iter()
        .map(|(key, value)| {
            let id = key
                .rsplit_once(':')
                .map(|(_, tail)| tail.to_string())
                .unwrap_or_default();
            parse_snapshot(&id, &value)
        })
        .collect::<Vec<_>>();
    list.sort_by(|a, b| b.id.cmp(&a.id));
    list
}

#[tauri::command]
pub fn history_save(
    ctx: State<'_, AppCtx>,
    doc_key: String,
    content: String,
    saved_at: String,
) -> Result<Option<HistoryEntry>, String> {
    if doc_key.trim().is_empty() || content.is_empty() {
        return Ok(None);
    }
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;

    let existing = snapshots_of(&db, &doc_key);
    // 内容没变就不占新档位：用户连按保存不该把有用的版本挤掉。
    if let Some(latest) = existing.first() {
        if latest.content == content {
            return Ok(None);
        }
    }

    let id = if saved_at.is_empty() {
        chrono::Local::now().format("%Y%m%d%H%M%S%3f").to_string()
    } else {
        saved_at
    };
    let snapshot = HistorySnapshot {
        id: id.clone(),
        saved_at: id.clone(),
        size: content.chars().count(),
        content,
    };
    let encoded = serde_json::to_string(&snapshot).map_err(|error| error.to_string())?;
    db.state_set(&key_of(&doc_key, &id), &encoded)
        .map_err(|error| error.to_string())?;

    // 裁剪：保留最新的 MAX_SNAPSHOTS 份。
    for stale in existing.iter().skip(MAX_SNAPSHOTS - 1) {
        let _ = db.state_delete(&key_of(&doc_key, &stale.id));
    }

    Ok(Some(HistoryEntry {
        id: snapshot.id,
        saved_at: snapshot.saved_at,
        size: snapshot.size,
        preview: preview_of(&snapshot.content),
    }))
}

#[tauri::command]
pub fn history_list(ctx: State<'_, AppCtx>, doc_key: String) -> Result<Vec<HistoryEntry>, String> {
    if doc_key.trim().is_empty() {
        return Ok(Vec::new());
    }
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    Ok(snapshots_of(&db, &doc_key)
        .into_iter()
        .map(|snapshot| HistoryEntry {
            id: snapshot.id,
            saved_at: snapshot.saved_at,
            size: snapshot.size,
            preview: preview_of(&snapshot.content),
        })
        .collect())
}

#[tauri::command]
pub fn history_read(
    ctx: State<'_, AppCtx>,
    doc_key: String,
    id: String,
) -> Result<Option<HistorySnapshot>, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    Ok(snapshots_of(&db, &doc_key)
        .into_iter()
        .find(|snapshot| snapshot.id == id))
}

#[tauri::command]
pub fn history_delete(
    ctx: State<'_, AppCtx>,
    doc_key: String,
    id: String,
) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_delete(&key_of(&doc_key, &id))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn history_clear(ctx: State<'_, AppCtx>, doc_key: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    let keys = db
        .state_list_prefix(&doc_prefix(&doc_key))
        .map_err(|error| error.to_string())?;
    for (key, _) in keys {
        let _ = db.state_delete(&key);
    }
    Ok(())
}

/// 供前端一次问清「这个文档有多少个版本」，避免为列表逐个读全文。
#[tauri::command]
pub fn history_summary(ctx: State<'_, AppCtx>, doc_key: String) -> Result<HashMap<String, usize>, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    let count = db
        .state_list_prefix(&doc_prefix(&doc_key))
        .map(|keys| keys.len())
        .unwrap_or(0);
    let mut out = HashMap::new();
    out.insert("count".to_string(), count);
    Ok(out)
}