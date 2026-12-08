//! 崩溃恢复快照 + 窗口尺寸记忆 + 关闭确认 + 多窗口打开文档。
//!
//! 这些状态都很小，直接存在 `app_state` 键值表里，与 Wails 版共用一个库，
//! 因此两个版本可以互相接续同一份未保存草稿。

use crate::state::AppCtx;
use tauri::{Manager, State, Window, WebviewUrl, WebviewWindowBuilder};

const DEFAULT_WINDOW_WIDTH: i32 = 1200;
const DEFAULT_WINDOW_HEIGHT: i32 = 800;
const MIN_WINDOW_WIDTH: i32 = 700;
const MIN_WINDOW_HEIGHT: i32 = 600;
const WINDOW_SIZE_KEY: &str = "windowSize";

/// 恢复快照按窗口分开存：一个文件一扇窗，共用同一个键会互相覆盖，
/// 关掉 A 窗口恢复出来的可能是 B 窗口的草稿。
/// 主窗口沿用旧的 `recovery` 键，保持与历史快照、Wails 版兼容。
fn recovery_key(window: &Window) -> String {
    match window.label() {
        "main" => "recovery".to_string(),
        label => format!("recovery:{}", label),
    }
}

#[tauri::command]
pub fn recovery_save(window: Window, ctx: State<'_, AppCtx>, payload: String) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_set(&recovery_key(&window), &payload)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recovery_load(window: Window, ctx: State<'_, AppCtx>) -> Result<String, String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    Ok(db.state_get(&recovery_key(&window)))
}

#[tauri::command]
pub fn recovery_clear(window: Window, ctx: State<'_, AppCtx>) -> Result<(), String> {
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_delete(&recovery_key(&window))
        .map_err(|error| error.to_string())
}

pub fn parse_window_size(value: &str) -> (i32, i32) {
    let mut parts = value.trim().split('x');
    let width = parts.next().and_then(|part| part.trim().parse::<i32>().ok());
    let height = parts.next().and_then(|part| part.trim().parse::<i32>().ok());
    match (width, height) {
        (Some(width), Some(height))
            if width >= MIN_WINDOW_WIDTH && height >= MIN_WINDOW_HEIGHT =>
        {
            (width, height)
        }
        _ => (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT),
    }
}

#[tauri::command]
pub fn window_size_get(ctx: State<'_, AppCtx>) -> (i32, i32) {
    let stored = ctx
        .db
        .lock()
        .map(|db| db.state_get(WINDOW_SIZE_KEY))
        .unwrap_or_default();
    parse_window_size(&stored)
}

#[tauri::command]
pub fn window_size_remember(window: Window, ctx: State<'_, AppCtx>) -> Result<(), String> {
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let width = (size.width as f64 / scale).round() as i32;
    let height = (size.height as f64 / scale).round() as i32;
    // 最小化、切全屏的中间态会报 0 或异常值，不能覆盖用户设定的尺寸。
    if width < MIN_WINDOW_WIDTH || height < MIN_WINDOW_HEIGHT {
        return Ok(());
    }
    let db = ctx.db.lock().map_err(|_| "数据库不可用".to_string())?;
    db.state_set(WINDOW_SIZE_KEY, &format!("{}x{}", width, height))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_set_pending_changes(ctx: State<'_, AppCtx>, count: i64, summary: String) {
    if let Ok(mut pending) = ctx.pending.lock() {
        pending.count = count;
        pending.summary = summary;
    }
}

#[tauri::command]
pub fn window_confirm_close(app: tauri::AppHandle, window: Window) {
    // 只关掉发起请求的那扇窗：其它窗口里可能还有没保存的文档，
    // 一票否决式 app.exit 会把它们一起带走。
    // 数量在销毁前算，销毁后 webview_windows() 可能还没来得及剔除自己。
    let remaining = app.webview_windows().len().saturating_sub(1);
    let _ = window.destroy();
    if remaining == 0 {
        app.exit(0);
    }
}

// ---------------------------------------------------------------- 多窗口

/// 一个窗口只放一篇文档。
///
/// 新建窗口时把文件路径塞进 URL 查询参数（`index.html?doc=…`），
/// 新窗口的前端启动时读这个参数直接进编辑器，不需要额外的进程间握手。
#[tauri::command]
pub fn window_open_document(app: tauri::AppHandle, path: String) -> Result<String, String> {
    if path.trim().is_empty() {
        return Err("缺少文件路径".to_string());
    }

    // 同一个文件已经开着窗口：前置它，而不是再开一扇——
    // 两扇窗各存一份，后保存的会把先保存的覆盖掉。
    for (label, window) in app.webview_windows() {
        let Ok(url) = window.url() else { continue };
        let opened = url
            .query_pairs()
            .find(|(key, _)| key == "doc")
            .map(|(_, value)| value.to_string());
        if opened.as_deref() == Some(path.as_str()) {
            let _ = window.unminimize();
            let _ = window.set_focus();
            return Ok(label);
        }
    }

    let label = next_document_label(&app);
    let (width, height) = {
        let app_ctx = app.state::<AppCtx>();
        let stored = app_ctx
            .db
            .lock()
            .map(|db| db.state_get(WINDOW_SIZE_KEY))
            .unwrap_or_default();
        parse_window_size(&stored)
    };
    let encoded = percent_encode(&path);
    let title = path
        .rsplit(['/', '\\'])
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or("Prime Mark")
        .to_string();

    let builder = WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::App(format!("index.html?doc={}", encoded).into()),
    )
    .title(title)
    .inner_size(width as f64, height as f64)
    .min_inner_size(MIN_WINDOW_WIDTH as f64, MIN_WINDOW_HEIGHT as f64)
    .resizable(true);
    // 原生拖放默认开启（与主窗口的 dragDropEnabled 一致），前端 onDragDropEvent 才能收到路径。

    // 标题栏样式要和主窗口一致，否则新窗口会突然变成系统默认标题条。
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);

    builder.build().map_err(|error| error.to_string())?;
    Ok(label)
}

/// 调起系统打印面板（存储为 PDF 走的就是这条路）。
///
/// 前端 `window.print()` 在 macOS 的 WKWebView 里是空操作：调用立刻返回、什么都不弹，
/// 于是「导出成功」只剩一句提示，磁盘上什么都没有。真正的入口在 wry 这一侧，
/// 由 Tauri 的 `WebviewWindow::print()` 转成 NSPrintOperation。
#[tauri::command]
pub fn window_print(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

fn next_document_label(app: &tauri::AppHandle) -> String {
    let used: Vec<u32> = app
        .webview_windows()
        .keys()
        .filter_map(|label| label.strip_prefix("doc-"))
        .filter_map(|index| index.parse::<u32>().ok())
        .collect();
    format!("doc-{}", used.into_iter().max().unwrap_or(0) + 1)
}

/// 只编码查询参数需要的字符集，省掉为一个百分号引一个依赖。
fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 3);
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}