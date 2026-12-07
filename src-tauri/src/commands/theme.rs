//! 用户主题：`themes/*.json` 的列举、校验保存、删除、在访达中打开。
//!
//! 主题是磁盘上的文件而不是数据库记录，这样用户能直接编辑和分享。

use crate::config::themes_dir;
use crate::fsutil::atomic_write;
use crate::state::AppCtx;
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

/// id 只允许小写字母、数字、`-`、`_`，长度 2–64，且不能以符号开头。
fn safe_theme_id(id: &str) -> Result<String, String> {
    let value = id.trim().to_lowercase();
    if value.chars().count() < 2 || value.chars().count() > 64 {
        return Err("theme id length must be between 2 and 64".to_string());
    }
    for (index, ch) in value.chars().enumerate() {
        let valid = ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-' || ch == '_';
        if !valid || (index == 0 && !(ch.is_ascii_lowercase() || ch.is_ascii_digit())) {
            return Err("invalid theme id".to_string());
        }
    }
    Ok(value)
}

fn ensure_dir() -> Result<std::path::PathBuf, String> {
    let dir = themes_dir();
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn theme_dir_get(_ctx: State<'_, AppCtx>) -> Result<String, String> {
    ensure_dir().map(|dir| dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn theme_list(_ctx: State<'_, AppCtx>) -> Result<BTreeMap<String, String>, String> {
    let dir = ensure_dir()?;
    let mut themes = BTreeMap::new();
    for entry in std::fs::read_dir(&dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.to_lowercase().ends_with(".json") {
            continue;
        }
        let id = name.trim_end_matches(".json").to_string();
        if let Ok(content) = std::fs::read_to_string(&path) {
            themes.insert(id, content);
        }
    }
    Ok(themes)
}

#[tauri::command]
pub fn theme_save(_ctx: State<'_, AppCtx>, id: String, content: String) -> Result<(), String> {
    let theme_id = safe_theme_id(&id)?;
    serde_json::from_str::<serde_json::Value>(&content)
        .map_err(|_| "theme content must be valid JSON".to_string())?;
    let dir = ensure_dir()?;
    atomic_write(&dir.join(format!("{}.json", theme_id)), content.as_bytes())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn theme_delete(_ctx: State<'_, AppCtx>, id: String) -> Result<(), String> {
    let theme_id = safe_theme_id(&id)?;
    let dir = ensure_dir()?;
    match std::fs::remove_file(dir.join(format!("{}.json", theme_id))) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn theme_reveal(_ctx: State<'_, AppCtx>) -> Result<(), String> {
    let dir = ensure_dir()?;
    reveal(&dir)
}

pub fn reveal(dir: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(dir);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("explorer");
        command.arg(dir);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(dir);
        command
    };

    command.spawn().map(|_| ()).map_err(|error| error.to_string())
}