//! 应用运行期状态：数据库连接 + 工作区授权表。

use crate::core::CoreClient;
use crate::db::Db;
use crate::workspace::Workspace;
use std::sync::Mutex;

#[derive(Default)]
pub struct PendingChanges {
    pub count: i64,
    pub summary: String,
}

pub struct AppCtx {
    pub db: Mutex<Db>,
    pub ws: Mutex<Workspace>,
    /// 前端报告的未保存改动数量与标题，关闭守卫会用到。
    pub pending: Mutex<PendingChanges>,
    /// 常驻的 Rust sidecar；索引与结构解析都走它。
    pub core: Mutex<CoreClient>,
}

impl AppCtx {
    pub fn new(db: Db) -> Self {
        Self {
            db: Mutex::new(db),
            ws: Mutex::new(Workspace::default()),
            pending: Mutex::new(PendingChanges::default()),
            core: Mutex::new(CoreClient::default()),
        }
    }
}