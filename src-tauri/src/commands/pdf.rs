//! 应用自产 PDF 导出。
//!
//! 以前的 PDF 走系统打印面板（`window_print`），文件由系统写，应用拿不到字节，
//! 于是「PDF 里中文复制出来是康熙部首」这个问题根本无从修补。这里改成：
//! 自己起 NSPrintOperation 并让它把结果存到指定路径 → 拿到文件 → 重写 ToUnicode。
//!
//! 分页、打印样式、公式与图表都与原来的打印链路一致，唯一的变化是不再弹面板，
//! 用户看到的是应用自己的保存对话框。

use std::ffi::CString;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::pdftext;

/// 打印完成回调只有一根通道：一次只允许一次导出在跑。
static PRINT_DONE: OnceLock<Mutex<Option<Sender<i32>>>> = OnceLock::new();

extern "C" fn notify_print_done(success: i32) {
    if let Some(slot) = PRINT_DONE.get() {
        if let Ok(mut guard) = slot.lock() {
            if let Some(sender) = guard.take() {
                let _ = sender.send(success);
            }
        }
    }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn pm_print_webview_to_pdf(
        wkwebview: *mut std::ffi::c_void,
        path: *const std::ffi::c_char,
        done: extern "C" fn(i32),
    ) -> i32;
}

fn reset_print_slot() {
    if let Some(slot) = PRINT_DONE.get() {
        if let Ok(mut guard) = slot.lock() {
            *guard = None;
        }
    }
}

/// 选一个落盘位置。返回 `None` 表示用户取消了。
///
/// 单独拆出来是为了顺序：先问路径，再渲染打印。否则保存对话框弹着的时候
/// 应用界面已经被打印样式隐藏，用户看到的就是一片空白。
#[tauri::command]
pub async fn pdf_pick_path(app: AppHandle, default_name: String) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("导出 PDF")
        .set_file_name(&default_name)
        .add_filter("PDF", &["pdf"])
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });

    // 不能用 blocking_save_file：它会把主线程占住，面板弹着的整段时间应用点不动、
    // 辅助功能也读不到窗口。回调式 API 不阻塞，这里在阻塞线程上等结果。
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(600)))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;

    let Some(picked) = picked else {
        return Ok(None);
    };
    let mut path: PathBuf = picked.into_path().map_err(|error| error.to_string())?;
    if path.extension().is_none() {
        path.set_extension("pdf");
    }
    Ok(Some(path.to_string_lossy().to_string()))
}

/// 把当前窗口按打印样式打成 PDF，写完顺手修掉 ToUnicode 里的康熙部首。
#[tauri::command]
pub async fn pdf_export_path(
    webview: tauri::WebviewWindow,
    path: String,
) -> Result<String, String> {
    let target = PathBuf::from(&path);
    // 打印本身要在主线程跑模态会话，等待结果必须离开主线程，
    // 否则主线程正卡在等结果，模态会话根本没机会推进。
    let handle = webview.clone();
    let work = target.clone();
    tauri::async_runtime::spawn_blocking(move || render_to_pdf(&handle, work))
        .await
        .map_err(|error| error.to_string())??;

    // 后处理是纯 CPU 活，放在命令线程里做，别占主线程。
    let report = pdftext::fix_document(&target)?;
    if report.touched() {
        println!(
            "PDF 文本层已修复：{} 张字符映射表、{} 个码位",
            report.maps, report.chars
        );
    }

    Ok(path)
}

/// 让 WKWebView 把当前渲染结果打印成 PDF，落在 `path`。
#[cfg(target_os = "macos")]
fn render_to_pdf(webview: &tauri::WebviewWindow, path: PathBuf) -> Result<(), String> {
    let (done_tx, done_rx) = channel::<i32>();
    {
        let slot = PRINT_DONE.get_or_init(|| Mutex::new(None));
        let mut guard = slot.lock().map_err(|_| "打印通道不可用".to_string())?;
        if guard.is_some() {
            return Err("上一次 PDF 导出还没结束".to_string());
        }
        *guard = Some(done_tx);
    }

    let (started_tx, started_rx) = channel::<i32>();
    let target = path.clone();
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            let cpath = match CString::new(target.to_string_lossy().as_bytes()) {
                Ok(value) => value,
                Err(_) => {
                    let _ = started_tx.send(-2);
                    return;
                }
            };
            let code = unsafe { pm_print_webview_to_pdf(ptr, cpath.as_ptr(), notify_print_done) };
            let _ = started_tx.send(code);
        })
        .map_err(|error| error.to_string())?;

    let started = started_rx
        .recv_timeout(Duration::from_secs(30))
        .map_err(|_| {
            reset_print_slot();
            "打印没有启动".to_string()
        })?;
    if started != 0 {
        reset_print_slot();
        return Err(match started {
            -2 => "导出路径不可用".to_string(),
            3 => "窗口还没准备好，稍后再试".to_string(),
            5 => "上一次 PDF 导出还没结束".to_string(),
            code => format!("打印启动失败（{}）", code),
        });
    }

    let finished = done_rx.recv_timeout(Duration::from_secs(180));
    match finished {
        Ok(1) => {
            if !path.exists() {
                return Err("PDF 没有生成".to_string());
            }
            Ok(())
        }
        Ok(_) => Err("系统没能写出 PDF".to_string()),
        Err(_) => {
            reset_print_slot();
            Err("PDF 生成超时".to_string())
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn render_to_pdf(_webview: &tauri::WebviewWindow, _path: PathBuf) -> Result<(), String> {
    Err("当前平台暂不支持直接导出 PDF".to_string())
}