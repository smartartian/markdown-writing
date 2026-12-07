mod commands;
mod config;
mod db;
mod fsutil;
mod state;
mod workspace;

use state::AppCtx;
use tauri::Manager;

pub fn run() {
    config::prepare_dirs().expect("无法准备配置目录");
    let db = db::Db::open(&config::db_path()).expect("无法打开数据库");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppCtx::new(db))
        .setup(|app| {
            // 打开窗口时沿用上次记住的尺寸；没有记录就用手册里的默认值。
            if let Some(window) = app.get_webview_window("main") {
                let stored = app
                    .state::<AppCtx>()
                    .db
                    .lock()
                    .map(|db| db.state_get("windowSize"))
                    .unwrap_or_default();
                if !stored.trim().is_empty() {
                    let (width, height) = commands::window::parse_window_size(&stored);
                    let _ = window.set_size(tauri::LogicalSize::new(width as f64, height as f64));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_info_get,
            commands::app::app_version_get,
            commands::app::app_state_get,
            commands::app::app_state_save,
            commands::settings::settings_get_all,
            commands::settings::settings_set,
            commands::recent::recent_list,
            commands::recent::recent_add,
            commands::recent::recent_remove,
            commands::recent::recent_open,
            commands::workspace::workspace_pick_directory,
            commands::workspace::workspace_set_root,
            commands::workspace::workspace_root_get,
            commands::workspace::document_open_dialog,
            commands::workspace::document_accept_drop,
            commands::document::document_list,
            commands::document::document_tree,
            commands::document::document_read,
            commands::document::document_write,
            commands::document::document_write_if_unchanged,
            commands::document::document_create,
            commands::document::document_delete,
            commands::document::document_rename,
            commands::document::document_reveal,
            commands::document::document_recycle_list,
            commands::document::document_recycle_restore,
            commands::document::document_recycle_purge,
            commands::document::document_save_as,
            commands::document::document_save_export,
            commands::image::image_write,
            commands::image::image_read,
            commands::theme::theme_dir_get,
            commands::theme::theme_list,
            commands::theme::theme_save,
            commands::theme::theme_delete,
            commands::theme::theme_reveal,
            commands::plugin::plugin_dir_get,
            commands::plugin::plugin_list,
            commands::plugin::plugin_save,
            commands::plugin::plugin_delete,
            commands::plugin::plugin_reveal,
            commands::window::recovery_save,
            commands::window::recovery_load,
            commands::window::recovery_clear,
            commands::window::window_size_get,
            commands::window::window_size_remember,
            commands::window::window_set_pending_changes,
            commands::window::window_confirm_close,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Prime Mark");
}