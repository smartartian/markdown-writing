use serde::{Deserialize, Serialize};
use serde_json::Value;

/// sidecar 的请求格式：一行一个 JSON。
#[derive(Debug, Deserialize)]
pub struct Request {
    pub id: u64,
    pub op: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct Response {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Response {
    pub fn ok(id: u64, result: Value) -> Self {
        Self { id, ok: true, result: Some(result), error: None }
    }

    pub fn err(id: u64, error: impl Into<String>) -> Self {
        Self { id, ok: false, result: None, error: Some(error.into()) }
    }
}

/// 索引同步的参数。
#[derive(Debug, Deserialize)]
pub struct SyncParams {
    #[serde(rename = "indexDir")]
    pub index_dir: String,
    #[serde(default)]
    pub roots: Vec<String>,
    /// 目录名黑名单，命中即整个目录跳过。
    #[serde(default)]
    pub ignore: Vec<String>,
}

/// 搜索的参数。
#[derive(Debug, Deserialize)]
pub struct SearchParams {
    #[serde(rename = "indexDir")]
    pub index_dir: String,
    pub query: String,
    #[serde(default = "default_limit")]
    pub limit: usize,
    /// 只返回该目录下的结果。
    #[serde(default)]
    pub root: Option<String>,
}

fn default_limit() -> usize {
    20
}

#[derive(Debug, Deserialize)]
pub struct ParseParams {
    pub path: String,
}