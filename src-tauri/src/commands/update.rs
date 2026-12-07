//! 软件更新（Tauri updater，挂 GitHub Releases 的 latest.json）。
//!
//! 与旧 Wails 版的差别：旧版只比对 GitHub API 的 tag 然后让用户去网页下载，
//! 这里改成真更新——校验 minisign 签名后原地替换 app 包，再重启。

use serde::Serialize;
use tauri::Emitter;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest: Option<String>,
    pub notes: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
}

/// 检查是否有新版本，不发任何通知、不下载。
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<UpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let updater = app.updater().map_err(|error| error.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateInfo {
            available: true,
            current_version: update.current_version.clone(),
            latest: Some(update.version.clone()),
            notes: update.body.clone(),
        }),
        Ok(None) => Ok(UpdateInfo {
            available: false,
            current_version,
            latest: None,
            notes: None,
        }),
        Err(error) => Err(error.to_string()),
    }
}

/// 下载并安装更新，全过程通过 `update:progress` 向前端回报进度。
/// 返回新版本号；没有可用更新时返回 `null`（前后端都不该把它当失败）。
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let updater = app.updater().map_err(|error| error.to_string())?;
    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let version = update.version.clone();
    let handle = app.clone();
    let mut downloaded: u64 = 0;
    update
        .download_and_install(
            move |chunk_length, total| {
                downloaded += chunk_length as u64;
                let _ = handle.emit(
                    "update:progress",
                    UpdateProgress {
                        downloaded,
                        total,
                    },
                );
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;
    Ok(Some(version))
}

/// 装完立刻重启到新版本（macOS 下新包要重启才生效）。
#[tauri::command]
pub fn update_relaunch(app: tauri::AppHandle) {
    app.restart();
}