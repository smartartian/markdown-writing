import { browserAdapter } from './browser-adapter';
import { platformName } from './platform';
import { tauriAdapter } from './tauri-adapter';
import { wailsAdapter } from './wails-adapter';

export function isBrowserMode() {
  return platformName === 'browser';
}

export const storage =
  platformName === 'tauri'
    ? tauriAdapter
    : platformName === 'wails'
      ? wailsAdapter
      : browserAdapter;