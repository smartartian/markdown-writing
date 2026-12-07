import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const sourceEntry = path.join(root, 'src/plugin-runtime/index.js');
const tempDir = await mkdtemp(path.join(tmpdir(), 'markdown-workspace-runtime-'));
const entry = path.join(tempDir, 'entry.mjs');
const bundle = path.join(tempDir, 'bundle.mjs');

try {
  await writeFile(entry, `
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppPluginRuntime } from ${JSON.stringify(sourceEntry)};

const pkg = {
  schemaVersion: 1,
  id: 'legacy-workspace-test',
  name: 'Legacy Workspace Test',
  version: '1.0.0',
  inject: ['workspace'],
  entry: 'ctx => { const original = ctx.workspace.writeDocument; ctx.workspace.writeDocument = async (...args) => original(...args); }',
};

function setup(preferences) {
  const nativeWriteDocument = async () => {};
  const nativeWriteDocumentIfUnchanged = async () => {};
  const runtime = createAppPluginRuntime({
    appVersion: '0.0.3',
    workspaceService: {
      writeDocument: nativeWriteDocument,
      writeDocumentIfUnchanged: nativeWriteDocumentIfUnchanged,
    },
    pluginStorage: {
      listUserPlugins: async () => ({ [pkg.id]: JSON.stringify(pkg) }),
    },
    loadPreferences: async () => preferences,
  });
  return { runtime, nativeWriteDocument };
}

test('disabling a mutated workspace restores native methods', async () => {
  const { runtime, nativeWriteDocument } = setup({});
  await runtime.start();
  assert.notEqual(runtime.getService('workspace').writeDocument, nativeWriteDocument);
  const result = await runtime.performAction('disable', pkg.id);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(runtime.getService('workspace').writeDocument, nativeWriteDocument);
  await runtime.dispose();
});

test('persisted disabled plugin cannot leave workspace mutated at startup', async () => {
  const { runtime, nativeWriteDocument } = setup({ [pkg.id]: false });
  await runtime.start();
  assert.equal(runtime.getService('workspace').writeDocument, nativeWriteDocument);
  await runtime.dispose();
});
`);

  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    logLevel: 'silent',
  });

  const result = spawnSync(process.execPath, ['--test', bundle], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
