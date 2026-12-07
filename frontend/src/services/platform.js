/**
 * 平台适配层。
 *
 * 上层代码只认这里的语义接口（打开外链、监听事件、文件拖放、关闭守卫），
 * 不直接依赖 Wails 或 Tauri 的具体运行时——迁移期间两套外壳都能跑同一份前端。
 */

export const isTauri = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
export const isWails =
  !isTauri && typeof window !== 'undefined' && Boolean(window.go && window.go.main);
export const platformName = isTauri ? 'tauri' : isWails ? 'wails' : 'browser';

/** 宿主显示名（设置页插件面板里的 Host 一栏）。 */
export const hostLabel = isTauri ? 'Tauri' : isWails ? 'Wails' : 'Browser';

let wailsRuntime = null;
async function loadWailsRuntime() {
  if (!wailsRuntime) {
    wailsRuntime = await import('../../wailsjs/runtime/runtime');
  }
  return wailsRuntime;
}

/** 用系统浏览器打开外链。 */
export async function openExternal(url) {
  if (!url) return;
  if (isTauri) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    return openUrl(url);
  }
  const runtime = await loadWailsRuntime();
  return runtime.BrowserOpenURL(url);
}

/** 监听后端事件，返回取消订阅函数。 */
export async function onEvent(name, handler) {
  if (isTauri) {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen(name, event => handler(event.payload));
    return unlisten;
  }
  const runtime = await loadWailsRuntime();
  runtime.EventsOn(name, handler);
  return () => runtime.EventsOff(name);
}

/**
 * 关闭守卫：Wails 由后端在关闭前发事件；Tauri 拦截 close request 后执行同样的处理，
 * 处理完再由调用方决定是否真的关闭（window_confirm_close）。
 */
export async function onBeforeClose(handler) {
  if (isTauri) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow().onCloseRequested(async event => {
      event.preventDefault();
      await handler();
    });
  }
  return onEvent('app:before-close', handler);
}

/** 原生文件拖放，回传路径数组。 */
export async function onFileDrop(handler) {
  if (isTauri) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow().onDragDropEvent(event => {
      const payload = event.payload || {};
      if (payload.type === 'drop') handler(payload.paths || []);
    });
  }
  const runtime = await loadWailsRuntime();
  runtime.OnFileDrop((_x, _y, paths) => handler(paths), true);
  return () => runtime.OnFileDropOff();
}