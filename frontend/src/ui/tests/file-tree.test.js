import test from 'node:test';
import assert from 'node:assert/strict';

import { createFileTreeModule } from '../../modules/file-tree.js';

test('file tree keeps directory creation and moves file actions to the context menu', () => {
  const module = createFileTreeModule({
    state: {
      currentDoc: { path: '/docs/readme.md' },
      docTree: [],
      expandedDirs: new Set(),
    },
    storage: {},
    escapeHtml: value => String(value ?? ''),
    fileNameWithoutExt: name => name.replace(/\.md$/i, ''),
    lucideIcons: () => {},
    openEditor: async () => {},
    saveCurrentDoc: async () => {},
    onCurrentDocumentDeleted: async () => {},
    t: key => key,
  });

  const html = module.buildFileTreeHtml([
    { name: 'notes', path: '/docs/notes', isDir: true, children: [] },
    { name: 'readme.md', path: '/docs/readme.md', isDir: false, size: 128 },
  ], 0);

  assert.match(html, /data-tree-action="new"[\s\S]*?data-dir-path="\/docs\/notes"/);
  assert.doesNotMatch(html, /data-tree-action="rename"/);
  assert.doesNotMatch(html, /data-tree-action="delete"/);
});

test('file tree marks parent directories containing the active document', () => {
  const module = createFileTreeModule({
    state: {
      currentDoc: { path: '/workspace/projects/current.md' },
      expandedDirs: new Set(['/workspace', '/workspace/projects']),
    },
    storage: {},
    escapeHtml: value => String(value ?? ''),
    fileNameWithoutExt: name => name.replace(/\.md$/i, ''),
    lucideIcons: () => {},
    openEditor: async () => {},
    saveCurrentDoc: async () => {},
    onCurrentDocumentDeleted: async () => {},
    t: key => key,
  });

  const html = module.buildFileTreeHtml([
    {
      name: 'workspace',
      path: '/workspace',
      isDir: true,
      children: [
        {
          name: 'projects',
          path: '/workspace/projects',
          isDir: true,
          children: [
            { name: 'current.md', path: '/workspace/projects/current.md', isDir: false },
          ],
        },
      ],
    },
  ], 0);

  assert.match(html, /file-tree-dir-node expanded contains-active[\s\S]*?data-dir-path="\/workspace"/);
  assert.match(html, /file-item-file active[\s\S]*?data-path="\/workspace\/projects\/current\.md"/);
});

function createConflictHarness({ allowed = false, conflictPath = '/docs/current.md' } = {}) {
  const state = {
    currentDoc: { path: '/docs/current.md', name: 'current.md' },
    docDir: '/docs',
    docTree: [{ name: 'current.md', path: '/docs/current.md', isDir: false }],
    expandedDirs: new Set(),
    externalConflictPath: conflictPath,
    isDirty: true,
  };
  const calls = {
    save: 0,
    create: 0,
    selectDirectory: 0,
    openEditor: 0,
    alerts: [],
  };
  const storage = {
    createDocument: async () => { calls.create += 1; return { path: '/docs/new.md' }; },
    selectDocumentDir: async () => { calls.selectDirectory += 1; return '/other'; },
    listDocumentTree: async () => [],
  };
  const module = createFileTreeModule({
    state,
    storage,
    escapeHtml: value => String(value ?? ''),
    fileNameWithoutExt: name => name.replace(/\.md$/i, ''),
    lucideIcons: () => {},
    openEditor: async () => { calls.openEditor += 1; return true; },
    saveCurrentDoc: async () => { calls.save += 1; },
    resolveConflictBeforeNavigation: async () => allowed,
    onCurrentDocumentDeleted: async () => {},
    showAlert: async message => { calls.alerts.push(message); },
    t: key => key,
  });
  return { state, calls, module };
}

test('file tree create and folder switching stop when conflict navigation is cancelled', async () => {
  const harness = createConflictHarness({ allowed: false });

  assert.equal(await harness.module.createFile('/docs'), false);
  assert.equal(await harness.module.openFolder(), false);
  assert.equal(await harness.module.renameFile('/docs/other.md'), false);
  assert.equal(harness.calls.save, 0);
  assert.equal(harness.calls.create, 0);
  assert.equal(harness.calls.selectDirectory, 0);
  assert.deepEqual(harness.calls.alerts, []);
});

test('file tree rename is blocked specifically for the conflicted file', async () => {
  const harness = createConflictHarness({ allowed: true });

  assert.equal(await harness.module.renameFile('/docs/current.md'), false);
  assert.equal(harness.calls.save, 0);
  assert.deepEqual(harness.calls.alerts, ['main.externalConflictRenameBlocked']);
});

test('file tree stops after a failed save even if the conflict guard allowed continuation', async () => {
  const harness = createConflictHarness({ allowed: true });
  harness.state.externalConflictPath = null;

  assert.equal(await harness.module.createFile('/docs'), false);
  assert.equal(await harness.module.openFolder(), false);
  assert.equal(harness.calls.create, 0);
  assert.equal(harness.calls.selectDirectory, 0);
});
