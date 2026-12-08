mod commands;
mod config;
mod core;
mod db;
mod fsutil;
mod pdftext;
mod state;
mod workspace;

use state::AppCtx;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{Emitter, Manager};

/// 原生菜单。只保留 Wails 版已有的两项文件操作，其余交给系统标准项，
/// 避免前端还没实现的入口在菜单里出现。
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let app_menu = SubmenuBuilder::new(app, "Prime Mark")
        .item(&PredefinedMenuItem::about(app, Some("关于 Prime Mark"), None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, Some("隐藏 Prime Mark"))?)
        .item(&PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("退出 Prime Mark"))?)
        .build()?;

    let save = MenuItemBuilder::with_id("save", "保存")
        .accelerator("CmdOrCtrl+S")
        .build(app)?;
    let save_as = MenuItemBuilder::with_id("save_as", "另存为…")
        .accelerator("CmdOrCtrl+Shift+S")
        .build(app)?;
    let file_menu = SubmenuBuilder::new(app, "文件")
        .item(&save)
        .item(&save_as)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, Some("关闭窗口"))?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "编辑")
        .item(&PredefinedMenuItem::undo(app, Some("撤销"))?)
        .item(&PredefinedMenuItem::redo(app, Some("重做"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("剪切"))?)
        .item(&PredefinedMenuItem::copy(app, Some("拷贝"))?)
        .item(&PredefinedMenuItem::paste(app, Some("粘贴"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("全选"))?)
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "窗口")
        .item(&PredefinedMenuItem::minimize(app, Some("最小化"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("缩放"))?)
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &file_menu, &edit_menu, &window_menu])
        .build()
}

pub fn run() {
    config::prepare_dirs().expect("无法准备配置目录");
    let db = db::Db::open(&config::db_path()).expect("无法打开数据库");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppCtx::new(db))
        .setup(|app| {
            // 原生菜单：文件 → 保存/另存为，转发成前端已有的 menu:* 事件。
            let handle = app.handle().clone();
            let menu = build_menu(&handle)?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| match event.id().as_ref() {
                "save" => {
                    let _ = app.emit("menu:save", ());
                }
                "save_as" => {
                    let _ = app.emit("menu:saveas", ());
                }
                _ => {}
            });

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

            // sidecar 常驻：启动失败不阻塞应用，搜索调用时会再试一次。
            if let Ok(mut core) = app.state::<AppCtx>().core.lock() {
                if let Err(error) = core.start() {
                    eprintln!("sidecar 启动失败: {}", error);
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
            commands::icon::app_icon_ratio_get,
            commands::icon::window_set_app_icon,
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
            commands::window::window_open_document,
            commands::search::search_sync,
            commands::search::search_query,
            commands::search::document_outline,
            commands::search::core_status,
            commands::update::update_check,
            commands::update::update_install,
            commands::window::window_print,
            commands::pdf::pdf_pick_path,
            commands::pdf::pdf_export_path,
            commands::history::history_save,
            commands::history::history_list,
            commands::history::history_read,
            commands::history::history_delete,
            commands::history::history_clear,
            commands::history::history_summary,
            commands::update::update_relaunch,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Prime Mark");

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Ok(mut core) = handle.state::<AppCtx>().core.lock() {
                core.stop();
            }
        }
    });
}