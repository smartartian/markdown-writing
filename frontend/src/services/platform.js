/**
 * 平台适配层。
 *
 * 上层代码只认这里的语义接口（打开外链、监听事件、文件拖放、关闭守卫），
 * 不直接依赖 Tauri 运行时；没有原生宿主时退回浏览器适配器。
 */

export const isTauri = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
export const platformName = isTauri ? 'tauri' : 'browser';

/** 宿主显示名（设置页插件面板里的 Host 一栏）。 */
export const hostLabel = isTauri ? 'Tauri' : 'Browser';

/** 用系统浏览器打开外链。 */
export async function openExternal(url) {
  if (!url) return;
  if (!isTauri) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  return openUrl(url);
}

/** 监听后端事件，返回取消订阅函数。 */
export async function onEvent(name, handler) {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen(name, event => handler(event.payload));
  return unlisten;
}

/**
 * 关闭守卫：Tauri 拦截 close request 后执行同样的处理，
 * 处理完再由调用方决定是否真的关闭（window_confirm_close）。
 */
export async function onBeforeClose(handler) {
  if (!isTauri) return () => {};
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().onCloseRequested(async event => {
    event.preventDefault();
    await handler();
  });
}

/** 原生文件拖放，回传路径数组。 */
export async function onFileDrop(handler) {
  if (!isTauri) return () => {};
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().onDragDropEvent(event => {
    const payload = event.payload || {};
    if (payload.type === 'drop') handler(payload.paths || []);
  });
}

/** 可拖动区域，与 style.css 里的 -webkit-app-region: drag 规则一一对应。 */
const DRAG_REGION_SELECTOR = '.home-shell, .editor-titlebar.app-panel, .sidebar-titlebar';
const DRAG_EXEMPT_SELECTOR = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '.editor-content',
  '.panel-resizer',
  '.home-recent-panel .app-panel-body',
  '.editor-titlebar-actions',
].join(', ');

/** @tauri-apps/api/window 的模块缓存：startDragging 必须在 mousedown 里同步触发，不能先 await 动态导入。 */
let windowApi = null;
function preloadWindowApi() {
  if (windowApi || !isTauri) return;
  import('@tauri-apps/api/window')
    .then(mod => {
      windowApi = mod;
    })
    .catch(error => console.warn('Tauri window API is unavailable:', error));
}

/**
 * 让自定义标题栏能拖动窗口。
 *
 * WKWebView 不认 -webkit-app-region: drag，Tauri 的 data-tauri-drag-region 又需要逐个元素打标记，
 * 而标题栏随视图重建，所以改成全局按下事件判断，规则与 CSS 保持同一套选择器。
 */
export function installWindowDrag() {
  if (!isTauri) return;
  preloadWindowApi();

  document.addEventListener(
    'mousedown',
    event => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(DRAG_EXEMPT_SELECTOR)) return;
      if (!target.closest(DRAG_REGION_SELECTOR)) return;
      // 双击标题栏交给系统处理（窗口缩放），单次拖动才走这里。
      if (event.detail > 1) return;
      if (!windowApi) {
        // 模块还没就绪（极少见）：这次按下不拖，补上加载，下一次生效。
        preloadWindowApi();
        return;
      }
      event.preventDefault();
      windowApi
        .getCurrentWindow()
        .startDragging()
        .catch(error => console.warn('Window drag is unavailable:', error));
    },
    true,
  );
}
