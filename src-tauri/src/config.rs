//! 应用配置目录与一次性迁移。
//!
//! 路径必须与 Wails 版完全一致，否则升级后用户的设置、最近文件、索引都会读不到：
//! `~/Library/Application Support/Prime Mark/` + `primemark.db`。

use std::fs;
use std::path::{Path, PathBuf};

pub const APP_DIR_NAME: &str = "Prime Mark";
pub const LEGACY_DIR_NAME: &str = "md-editor-desktop";
pub const DB_FILE_NAME: &str = "primemark.db";
pub const LEGACY_DB_FILE_NAME: &str = "markdown-writing.db";

/// 配置目录（不保证已存在）。
pub fn config_dir() -> PathBuf {
    let base = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default();
    base.join("Library")
        .join("Application Support")
        .join(APP_DIR_NAME)
}

pub fn db_path() -> PathBuf {
    config_dir().join(DB_FILE_NAME)
}

pub fn themes_dir() -> PathBuf {
    config_dir().join("themes")
}

pub fn plugins_dir() -> PathBuf {
    config_dir().join("plugins")
}

pub fn recycle_dir() -> PathBuf {
    config_dir().join("recycle")
}

pub fn search_index_dir() -> PathBuf {
    config_dir().join("search-index")
}

/// 创建配置目录骨架，并把旧目录整体迁移过来（只在目标不存在、旧目录存在时执行）。
pub fn prepare_dirs() -> std::io::Result<PathBuf> {
    let dir = config_dir();
    if !dir.exists() {
        migrate_legacy_dir(&dir)?;
    }
    fs::create_dir_all(&dir)?;
    for sub in [themes_dir(), plugins_dir(), recycle_dir()] {
        fs::create_dir_all(sub)?;
    }
    Ok(dir)
}

fn migrate_legacy_dir(target: &Path) -> std::io::Result<()> {
    let base = target.parent().map(Path::to_path_buf).unwrap_or_default();
    let legacy = base.join(LEGACY_DIR_NAME);
    if !legacy.is_dir() {
        return Ok(());
    }
    if fs::rename(&legacy, target).is_err() {
        copy_tree(&legacy, target)?;
    }
    rename_legacy_db(target);
    Ok(())
}

fn rename_legacy_db(dir: &Path) {
    for suffix in ["", "-wal", "-shm"] {
        let from = dir.join(format!("{}{}", LEGACY_DB_FILE_NAME, suffix));
        if !from.exists() {
            continue;
        }
        let to = dir.join(format!("{}{}", DB_FILE_NAME, suffix));
        let _ = fs::rename(from, to);
    }
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if src.is_dir() {
            copy_tree(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}