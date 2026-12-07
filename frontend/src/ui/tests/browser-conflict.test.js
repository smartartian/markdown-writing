import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function loadBrowserAdapter() {
  const sourcePath = fileURLToPath(new URL('../../services/browser-adapter.js', import.meta.url));
  const source = await readFile(sourcePath, 'utf8');
  const testSource = source.replace(
    "import { version as APP_VERSION } from '../../package.json';",
    "const APP_VERSION = 'test';",
  );
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(testSource).toString('base64')}`;
  return import(moduleUrl);
}

test('browser save rejects a file handle whose content changed externally', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = {
    showOpenFilePicker: async () => [{
      name: 'note.md',
      async getFile() {
        return {
          lastModified: 1,
          async text() { return '# External version'; },
        };
      },
      async createWritable() {
        throw new Error('write must not be called after conflict');
      },
    }],
  };
  try {
    const { browserAdapter } = await loadBrowserAdapter();
    const path = await browserAdapter.openDocumentFile();
    await assert.rejects(
      browserAdapter.writeDocumentIfUnchanged(path, '# Original', '# Local draft'),
      /DOCUMENT_EXTERNALLY_MODIFIED/,
    );
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
