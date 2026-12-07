import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

function extractBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `Missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

async function loadMainSection(startMarker, endMarker, dependencies, prefix = '') {
  const mainPath = fileURLToPath(new URL('../../main.js', import.meta.url));
  const source = await readFile(mainPath, 'utf8');
  const section = extractBetween(source, startMarker, endMarker);
  const names = Object.keys(dependencies);
  const factory = new Function(
    ...names,
    `${prefix}\n${section}\nreturn { ${startMarker.startsWith('async function openDroppedFiles') ? 'openDroppedFiles, openBrowserDroppedFiles' : 'updateConflictBar, reloadExternalVersion'} };`,
  );
  return factory(...names.map(name => dependencies[name]));
}

function createState() {
  return {
    currentDoc: { path: '/docs/current.md', name: 'current.md' },
    currentContent: '# Local draft',
    persistedContent: '# Saved baseline',
    externalConflictPath: '/docs/current.md',
    isDirty: true,
    docDir: '/docs',
    expandedDirs: new Set(),
    selection: { anchor: {} },
    selectionIndex: 2,
    editorSession: {},
  };
}

async function createDropHarness({ confirmResult = false, dirtyAfterSave = true } = {}) {
  const state = createState();
  const calls = { confirm: 0, save: 0, accepted: 0, browserAccepted: 0, toasts: [] };
  const dependencies = {
    state,
    safety: {},
    t: key => key,
    resolveExternalConflictBeforeNavigation: async () => {
      calls.confirm += 1;
      return confirmResult;
    },
    saveCurrentDoc: async () => {
      calls.save += 1;
      state.isDirty = dirtyAfterSave;
    },
    hideHomeDropIndicator: () => {},
    showAppToast: (message, options) => calls.toasts.push({ message, options }),
    AcceptDroppedDocument: async () => {
      calls.accepted += 1;
      return { path: '/docs/dropped.md', name: 'dropped.md' };
    },
    ListDocuments: async () => [],
    ListDocumentTree: async () => [],
    openEditor: async () => true,
    storage: {
      acceptBrowserDroppedDocument: async () => {
        calls.browserAccepted += 1;
        return { path: '/docs/browser-dropped.md', name: 'browser-dropped.md' };
      },
    },
  };
  const functions = await loadMainSection(
    'async function openDroppedFiles(paths)',
    'let homeDropDepth = 0;',
    dependencies,
  );
  return { state, calls, ...functions };
}

test('native and browser drops stop before accepting a file when conflict navigation is cancelled', async () => {
  const harness = await createDropHarness({ confirmResult: false });
  const browserFiles = [{ name: 'drop.md' }];

  assert.equal(await harness.openDroppedFiles(['/tmp/drop.md']), false);
  assert.equal(await harness.openBrowserDroppedFiles(browserFiles), false);
  assert.equal(harness.calls.confirm, 2);
  assert.equal(harness.calls.save, 0);
  assert.equal(harness.calls.accepted, 0);
  assert.equal(harness.calls.browserAccepted, 0);
  assert.equal(harness.state.docDir, '/docs');
});

test('native and browser drops stop after an unsuccessful save', async () => {
  const harness = await createDropHarness({ confirmResult: true, dirtyAfterSave: true });

  assert.equal(await harness.openDroppedFiles(['/tmp/drop.md']), false);
  assert.equal(await harness.openBrowserDroppedFiles([{ name: 'drop.md' }]), false);
  assert.equal(harness.calls.confirm, 2);
  assert.equal(harness.calls.save, 2);
  assert.equal(harness.calls.accepted, 0);
  assert.equal(harness.calls.browserAccepted, 0);
});

async function createReloadHarness({ confirmResult = true, readError = null } = {}) {
  const state = createState();
  const calls = {
    confirm: 0,
    read: 0,
    clearRecovery: 0,
    resetParse: 0,
    cancelComposition: 0,
    render: 0,
    saveAppState: 0,
    toasts: [],
    barVisibility: [],
  };
  const classList = {
    toggle: (_className, hidden) => calls.barVisibility.push(hidden),
  };
  const dependencies = {
    state,
    safety: {
      confirmAction: async () => {
        calls.confirm += 1;
        return confirmResult;
      },
      clearRecoverySnapshot: async () => { calls.clearRecovery += 1; },
    },
    t: (key, values) => values ? `${key}:${values.message}` : key,
    ReadDocument: async path => {
      calls.read += 1;
      if (readError) throw readError;
      assert.equal(path, '/docs/current.md');
      return '# External version';
    },
    showAppToast: (message, options) => calls.toasts.push({ message, options }),
    compositionController: { cancel: () => { calls.cancelComposition += 1; } },
    resetParseResult: () => { calls.resetParse += 1; },
    renderEditor: () => { calls.render += 1; },
    saveAppState: async () => { calls.saveAppState += 1; },
    qs: selector => selector === '#external-conflict-bar' ? { classList } : null,
  };
  const functions = await loadMainSection(
    'function updateConflictBar()',
    'async function deleteCurrentDocument()',
    dependencies,
    'let autoSaveTimer = null; let conflictPromptedForPath = null; let saveAsPending = false;',
  );
  return { state, calls, ...functions };
}

test('reload requires confirmation and preserves the draft when cancelled', async () => {
  const harness = await createReloadHarness({ confirmResult: false });

  assert.equal(await harness.reloadExternalVersion(), false);
  assert.equal(harness.calls.read, 0);
  assert.equal(harness.state.currentContent, '# Local draft');
  assert.equal(harness.state.externalConflictPath, '/docs/current.md');
  assert.equal(harness.calls.render, 0);
});

test('successful reload replaces the draft and resets the baseline only after reading disk', async () => {
  const harness = await createReloadHarness();

  assert.equal(await harness.reloadExternalVersion(), true);
  assert.equal(harness.calls.read, 1);
  assert.equal(harness.state.currentContent, '# External version');
  assert.equal(harness.state.persistedContent, '# External version');
  assert.equal(harness.state.externalConflictPath, null);
  assert.equal(harness.state.isDirty, false);
  assert.equal(harness.state.selection, null);
  assert.equal(harness.calls.clearRecovery, 1);
  assert.equal(harness.calls.cancelComposition, 1);
  assert.equal(harness.calls.resetParse, 1);
  assert.equal(harness.calls.render, 1);
});

test('failed reload keeps the draft and conflict state visible', async () => {
  const harness = await createReloadHarness({ readError: new Error('permission denied') });

  assert.equal(await harness.reloadExternalVersion(), false);
  assert.equal(harness.state.currentContent, '# Local draft');
  assert.equal(harness.state.externalConflictPath, '/docs/current.md');
  assert.equal(harness.calls.render, 0);
  assert.match(harness.calls.toasts[0].message, /permission denied/);
});

test('conflict bar visibility follows the active document conflict', async () => {
  const harness = await createReloadHarness();

  harness.updateConflictBar();
  harness.state.externalConflictPath = '/docs/old.md';
  harness.updateConflictBar();
  harness.state.externalConflictPath = null;
  harness.updateConflictBar();

  assert.deepEqual(harness.calls.barVisibility, [false, true, true]);
});
