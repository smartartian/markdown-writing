//! 运行期 Dock 图标命令：与 Go 版 `GetApplicationIconContentRatio` /
//! `SetApplicationIcon` 一一对应。
//!
//! macOS 26 起系统会给「打包图标」自动套用新图标样式（图形缩进到磁贴 824/1024
//! 再补圆角），而运行时用 `setApplicationIconImage:` 设置的图标不会被缩进、直接
//! 铺满磁贴。所以新系统需要前端先按比例缩进去，程序坞里才和打包图标一样大；
//! 旧系统的打包图标本来就是满磁贴的，比例为 1。

use tauri::State;

use crate::state::AppCtx;

/// 新系统（macOS 26+）自动样式下，图形在磁贴中的占比。
const CONTENT_RATIO_WITH_AUTO_STYLING: f64 = 824.0 / 1024.0;

/// 单张图标上限 8 MiB，与 Go 侧 `maxApplicationIconBytes` 一致。
const MAX_ICON_BYTES: usize = 8 << 20;

const PNG_DATA_URL_PREFIX: &str = "data:image/png;base64,";

#[cfg(target_os = "macos")]
fn macos_major_version() -> i32 {
    unsafe { pm_macos_major_version() }
}

#[cfg(target_os = "macos")]
fn apply_icon(bytes: &[u8]) -> bool {
    unsafe { pm_set_application_icon(bytes.as_ptr() as *const _, bytes.len() as i32) == 1 }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn pm_macos_major_version() -> i32;
    fn pm_set_application_icon(bytes: *const u8, length: i32) -> i32;
}

/// 当前系统运行时图标需要占满磁贴的比例。
#[tauri::command]
pub fn app_icon_ratio_get(_ctx: State<'_, AppCtx>) -> f64 {
    #[cfg(target_os = "macos")]
    {
        if macos_major_version() >= 26 {
            return CONTENT_RATIO_WITH_AUTO_STYLING;
        }
        return 1.0;
    }
    #[cfg(not(target_os = "macos"))]
    {
        1.0
    }
}

/// 用前端合成的 PNG data URL 替换当前进程的程序坞图标。
#[tauri::command]
pub fn window_set_app_icon(_ctx: State<'_, AppCtx>, data_url: String) -> Result<bool, String> {
    let trimmed = data_url.trim();
    let encoded = trimmed
        .strip_prefix(PNG_DATA_URL_PREFIX)
        .ok_or_else(|| "application icon must be a PNG data URL".to_string())?;
    if encoded.is_empty() {
        return Err("application icon data is empty".to_string());
    }
    let bytes = base64_decode(encoded).ok_or_else(|| "application icon data is invalid".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_ICON_BYTES {
        return Err("application icon size is invalid".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        if !apply_icon(&bytes) {
            return Err("failed to create macOS application icon".to_string());
        }
        Ok(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bytes;
        Err("application icon is only supported on macOS".to_string())
    }
}

fn base64_decode(input: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.decode(input).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ratio_matches_platform_expectation() {
        let ratio = app_icon_ratio_get_for_test();
        assert!(ratio == 1.0 || ratio == CONTENT_RATIO_WITH_AUTO_STYLING);
    }

    fn app_icon_ratio_get_for_test() -> f64 {
        #[cfg(target_os = "macos")]
        {
            if macos_major_version() >= 26 {
                return CONTENT_RATIO_WITH_AUTO_STYLING;
            }
            1.0
        }
        #[cfg(not(target_os = "macos"))]
        {
            1.0
        }
    }
}