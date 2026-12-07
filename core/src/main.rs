mod convert;
mod image;
mod index;
mod parse;
mod protocol;

use std::io::{BufRead, Write};

use protocol::{ParseParams, Request, Response, SearchParams, SyncParams};

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn handle(request: &Request) -> Response {
    let id = request.id;
    let outcome = match request.op.as_str() {
        "ping" => Ok(serde_json::json!({
            "name": "primemark-core",
            "version": VERSION,
            "pid": std::process::id(),
        })),
        "index.sync" => match serde_json::from_value::<SyncParams>(request.params.clone()) {
            Ok(params) => index::sync(&params.index_dir, &params.roots, &params.ignore)
                .and_then(|report| Ok(serde_json::to_value(report)?)),
            Err(err) => Err(anyhow::anyhow!("参数错误: {err}")),
        },
        "index.search" => match serde_json::from_value::<SearchParams>(request.params.clone()) {
            Ok(params) => index::search(
                &params.index_dir,
                &params.query,
                params.limit,
                params.root.as_deref(),
            )
            .and_then(|report| Ok(serde_json::to_value(report)?)),
            Err(err) => Err(anyhow::anyhow!("参数错误: {err}")),
        },
        "index.stats" => {
            let index_dir = request.params.get("indexDir").and_then(|v| v.as_str()).unwrap_or_default();
            index::stats(index_dir).and_then(|report| Ok(serde_json::to_value(report)?))
        }
        "doc.parse" => match serde_json::from_value::<ParseParams>(request.params.clone()) {
            Ok(params) => parse::parse(&params.path).and_then(|report| Ok(serde_json::to_value(report)?)),
            Err(err) => Err(anyhow::anyhow!("参数错误: {err}")),
        },
        "image.thumbnail" => image::thumbnail(request.params.clone()).and_then(|value| Ok(value)),
        "doc.convert" => convert::convert(request.params.clone()).and_then(|value| Ok(value)),
        other => Err(anyhow::anyhow!("未知操作: {other}")),
    };

    match outcome {
        Ok(value) => Response::ok(id, value),
        Err(err) => Response::err(id, format!("{err:#}")),
    }
}

fn main() {
    // 协议为“一行一个 JSON”，stdout 只用于响应，日志一律走 stderr。
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();

    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Request>(trimmed) {
            Ok(request) => handle(&request),
            Err(err) => Response::err(0, format!("请求解析失败: {err}")),
        };
        let payload = serde_json::to_string(&response).unwrap_or_else(|_| {
            r#"{"id":0,"ok":false,"error":"响应序列化失败"}"#.to_string()
        });
        if writeln!(stdout, "{payload}").is_err() {
            break;
        }
        let _ = stdout.flush();
    }
}