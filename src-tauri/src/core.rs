//! Rust sidecar（`primemark-core`）客户端。
//!
//! 协议：一行一个 JSON 请求、一行一个 JSON 响应，stdin/stdout 传输，日志走 stderr。
//!
//! 与 Wails 版最大的区别是**常驻**：进程在应用启动时拉起，之后一直活着，只在
//! 崩溃 / 超时 / 退出时才重启，避免每次搜索都付一次进程启动成本。判断存活的
//! 依据是 `try_wait()`，不额外做心跳线程——真的死掉时下一次调用会自己重启。

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::Duration;

const CALL_TIMEOUT: Duration = Duration::from_secs(20);

struct CoreProc {
    child: Child,
    stdin: ChildStdin,
    rx: Receiver<String>,
}

pub struct CoreClient {
    proc: Option<CoreProc>,
    next_id: u64,
    bin_path: Option<PathBuf>,
    restarts: u32,
}

impl Default for CoreClient {
    fn default() -> Self {
        Self {
            proc: None,
            next_id: 0,
            bin_path: None,
            restarts: 0,
        }
    }
}

/// 依次在打包目录、开发目录里找 sidecar 可执行文件。
fn resolve_binary() -> Result<PathBuf, String> {
    let name = if cfg!(target_os = "windows") {
        "primemark-core.exe"
    } else {
        "primemark-core"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(from_env) = std::env::var("PRIMEMARK_CORE_BIN") {
        if !from_env.trim().is_empty() {
            candidates.push(PathBuf::from(from_env));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(name)); // .app/Contents/MacOS
            candidates.push(dir.join("..").join("Resources").join(name));
            candidates.push(dir.join("..").join("Frameworks").join(name));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("core").join("target").join("release").join(name));
        candidates.push(cwd.join("core").join("target").join("debug").join(name));
    }
    // 开发期兜底：编译期记下的仓库路径（发布机上不存在，只会落到上面的候选里）。
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    candidates.push(manifest.join("..").join("core").join("target").join("release").join(name));
    candidates.push(manifest.join("..").join("core").join("target").join("debug").join(name));

    for candidate in candidates {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err(format!("找不到 sidecar 可执行文件 {}", name))
}

impl CoreClient {
    /// 应用启动时调用一次，把 sidecar 拉起来常驻。
    pub fn start(&mut self) -> Result<(), String> {
        self.ensure_started().map(|_| ())
    }

    fn ensure_started(&mut self) -> Result<(), String> {
        if let Some(proc) = self.proc.as_mut() {
            match proc.child.try_wait() {
                Ok(None) => return Ok(()), // 还活着
                _ => {
                    // 已经退出：清掉旧句柄再重启。
                    self.proc = None;
                }
            }
        }

        let bin = resolve_binary()?;
        let mut child = Command::new(&bin)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|error| format!("启动 sidecar 失败: {}", error))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "sidecar 标准输入不可用".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "sidecar 标准输出不可用".to_string())?;

        let (tx, rx) = mpsc::channel::<String>();
        std::thread::Builder::new()
            .name("primemark-core-reader".to_string())
            .spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines() {
                    match line {
                        Ok(line) => {
                            if tx.send(line).is_err() {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(|error| error.to_string())?;

        self.bin_path = Some(bin);
        self.restarts += 1;
        self.proc = Some(CoreProc { child, stdin, rx });
        Ok(())
    }

    /// 关闭 stdin 让 sidecar 自行退出；2 秒内没退就强杀，避免残留进程。
    pub fn stop(&mut self) {
        if let Some(mut proc) = self.proc.take() {
            let _ = proc.stdin.flush();
            drop(proc.stdin);
            let deadline = std::time::Instant::now() + Duration::from_secs(2);
            loop {
                match proc.child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if std::time::Instant::now() < deadline => {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    _ => {
                        let _ = proc.child.kill();
                        let _ = proc.child.wait();
                        break;
                    }
                }
            }
        }
    }

    pub fn call(&mut self, op: &str, params: Value) -> Result<Value, String> {
        self.ensure_started()?;

        self.next_id += 1;
        let request_id = self.next_id;
        let mut payload = json!({ "id": request_id, "op": op });
        if !params.is_null() {
            payload["params"] = params;
        }
        let line = format!("{}\n", payload);

        let proc = self
            .proc
            .as_mut()
            .ok_or_else(|| "sidecar 未启动".to_string())?;
        if let Err(error) = proc
            .stdin
            .write_all(line.as_bytes())
            .and_then(|_| proc.stdin.flush())
        {
            self.stop();
            return Err(format!("sidecar 通信失败: {}", error));
        }

        let deadline = std::time::Instant::now() + CALL_TIMEOUT;
        loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() {
                self.stop();
                return Err(format!("sidecar 响应超时（{}s）", CALL_TIMEOUT.as_secs()));
            }
            match proc.rx.recv_timeout(remaining) {
                Ok(raw) => {
                    let parsed: Value = match serde_json::from_str(&raw) {
                        Ok(value) => value,
                        Err(error) => {
                            self.stop();
                            return Err(format!("sidecar 响应无法解析: {}", error));
                        }
                    };
                    if parsed.get("id").and_then(Value::as_u64) != Some(request_id) {
                        continue; // 迟到的旧响应，跳过
                    }
                    let ok = parsed.get("ok").and_then(Value::as_bool).unwrap_or(false);
                    if !ok {
                        let message = parsed
                            .get("error")
                            .and_then(Value::as_str)
                            .unwrap_or("未知错误")
                            .to_string();
                        return Err(message);
                    }
                    return Ok(parsed.get("result").cloned().unwrap_or(Value::Null));
                }
                Err(RecvTimeoutError::Timeout) => {
                    self.stop();
                    return Err(format!("sidecar 响应超时（{}s）", CALL_TIMEOUT.as_secs()));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    self.stop();
                    return Err("sidecar 已退出".to_string());
                }
            }
        }
    }

    pub fn binary_path(&self) -> Option<String> {
        self.bin_path.as_ref().map(|path| path.to_string_lossy().to_string())
    }

    pub fn restarts(&self) -> u32 {
        self.restarts
    }
}