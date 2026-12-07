//! 工作区与路径授权。
//!
//! 只有用户显式选过的目录（root）和显式放行的文件（allowed）才允许读写，
//! 与 Go 侧的 allowFile / pathAllowed 语义一致：任何命令都要先过 `require_allowed`。
//!
//! 注意：路径规范化采用“宽松模式”（见 [`crate::fsutil::canonical_lenient`]），
//! 因为另存为、新建文档时目标文件尚不存在，严格 canonicalize 会直接失败。

use crate::fsutil::{canonical_lenient, path_within};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Default)]
pub struct Workspace {
    root: Option<PathBuf>,
    allowed: HashSet<PathBuf>,
}

impl Workspace {
    pub fn set_root(&mut self, dir: &Path) {
        self.root = Some(canonical_lenient(&dir.to_string_lossy()));
    }

    pub fn root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    pub fn allow_file(&mut self, file: &Path) {
        self.allowed
            .insert(canonical_lenient(&file.to_string_lossy()));
    }

    pub fn path_allowed(&self, path: &Path) -> bool {
        let canonical = canonical_lenient(&path.to_string_lossy());
        if self.allowed.contains(&canonical) {
            return true;
        }
        match self.root.as_deref() {
            Some(root) => path_within(root, &canonical),
            None => false,
        }
    }

    /// 校验并返回规范化路径。错误文案沿用 Go 版，前端会据此提示。
    pub fn require_allowed(&self, path: &str) -> Result<PathBuf, String> {
        if path.trim().is_empty() {
            return Err("路径未授权，请先选择工作区或打开该文件".to_string());
        }
        let canonical = canonical_lenient(path);
        if !self.path_allowed(&canonical) {
            return Err("路径未授权，请先选择工作区或打开该文件".to_string());
        }
        Ok(canonical)
    }
}