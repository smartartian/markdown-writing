//! 文件系统辅助：路径规范化、原子写、命名校验、文档元数据。
//!
//! 这一组行为必须与 Go 侧逐条对齐，否则前端已有的错误分支（外部改动、取消、
//! 同名另存）会失效：错误文案就是接口契约的一部分。

use crate::db::Document;
use chrono::{DateTime, Local};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// 与 Go 的 canonicalPath 等价：尽量解析符号链接；路径不存在时退化为
/// “解析父目录 + 保留末段”，因此新建文件、另存为也能得到稳定路径。
pub fn canonical_lenient(raw: &str) -> PathBuf {
    let path = PathBuf::from(raw);
    let absolute = if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .map(|dir| dir.join(&path))
            .unwrap_or(path)
    };

    if let Ok(resolved) = absolute.canonicalize() {
        return resolved;
    }
    if let (Some(parent), Some(name)) = (absolute.parent(), absolute.file_name()) {
        if let Ok(resolved_parent) = parent.canonicalize() {
            return resolved_parent.join(name);
        }
    }
    absolute
}

/// 与 Go 的 pathWithin 等价：按路径分量判断包含关系（不是字符串前缀）。
pub fn path_within(root: &Path, path: &Path) -> bool {
    path.starts_with(root)
}

/// 与 Go 的 sameFilePath 等价。
pub fn same_file_path(first: &str, second: &str) -> bool {
    canonical_lenient(first) == canonical_lenient(second)
}

/// 与 Go 的 safeDocumentName 等价：只允许单层文件名，禁止路径分隔符。
pub fn safe_document_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
    {
        return Err("invalid document name".to_string());
    }
    Ok(trimmed.to_string())
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 与 Go 的 atomicWriteFile 等价：同目录临时文件 → fsync → rename。
pub fn atomic_write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let unique = format!(
        "{}-{}-{}",
        std::process::id(),
        TEMP_COUNTER.fetch_add(1, Ordering::Relaxed),
        Local::now().timestamp_nanos_opt().unwrap_or_default()
    );
    let temp_path = dir.join(format!(".{}.tmp-{}", name, unique));

    {
        let mut file = std::fs::File::create(&temp_path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(std::fs::Permissions::from_mode(0o644))?;
        }
        use std::io::Write;
        file.write_all(data)?;
        file.sync_all()?;
    }

    let result = std::fs::rename(&temp_path, path);
    if result.is_err() {
        let _ = std::fs::remove_file(&temp_path);
    }
    result
}

pub fn format_mod_time(time: std::time::SystemTime) -> String {
    let datetime: DateTime<Local> = time.into();
    datetime.format("%Y-%m-%d %H:%M").to_string()
}

/// 构造前端使用的 Document（camelCase，字段与 Go 结构体一致）。
pub fn document_of(path: &Path) -> std::io::Result<Document> {
    let meta = std::fs::metadata(path)?;
    Ok(Document {
        name: path
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default(),
        path: path.to_string_lossy().to_string(),
        size: meta.len() as i64,
        mod_time: meta
            .modified()
            .map(format_mod_time)
            .unwrap_or_default(),
        is_dir: meta.is_dir(),
        children: None,
    })
}