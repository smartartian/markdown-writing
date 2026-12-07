import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { hasExternalConflict } from '../../core/dirty-state.js';

class FakeElement {
  constructor() {
    this.dataset = {};
    this.listeners = new Map();
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  async dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) {
      await handler(event);
    }
  }
}

function extractBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `Missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

async function loadWelcomeFunctions(dependencies) {
  const mainPath = fileURLToPath(new URL('../../main.js', import.meta.url));
  const source = await readFile(mainPath, 'utf8');
  const navigation = extractBetween(
    source,
    'async function resolveExternalConflictBeforeNavigation()',
    'async function loadHomeRecentFiles()',
  );
  const welcomeEvents = extractBetween(
    source,
    'function hookWelcomePanelEvents()',
    '// 编辑器事件绑定',
  );
  const names = Object.keys(dependencies);
  const factory = new Function(
    ...names,
    `${navigation}\n${welcomeEvents}\nreturn { openDocumentByPath, hookWelcomePanelEvents };`,
  );
  return factory(...names.map(name => dependencies[name]));
}

async function createHarness({ confirmResult = false, clearConflictOnSave = true } = {}) {
  const state = {
    docDir: '/docs',
    docs: [],
    docTree: [],
    expandedDirs: new Set(),
    currentDoc: { name: 'current.md', path: '/docs/current.md' },
    currentContent: '# Local draft',
    persistedContent: '# Saved baseline',
    externalConflictPath: '/docs/current.md',
    view: 'home',
  };
  const elements = {
    newDoc: new FakeElement(),
    openFile: new FakeElement(),
    openFolder: new FakeElement(),
    recent: new FakeElement(),
  };
  const confirmCalls = [];
  const saveCalls = [];
  const readCalls = [];
  const recentCalls = [];
  let renderCount = 0;

  const dependencies = {
    state,
    hasExternalConflict,
    safety: {
      confirmAction: async options => {
        confirmCalls.push(options);
        return confirmResult;
      },
    },
    t: key => key,
    saveCurrentDoc: async saveAs => {
      saveCalls.push(saveAs);
      if (clearConflictOnSave) state.externalConflictPath = null;
    },
    ReadDocument: async path => {
      readCalls.push(path);
      return `# Content from ${path}`;
    },
    // 最近文件走 OpenRecentDocument：读取内容的同时把文档根目录切到文件所在目录。
    OpenRecentDocument: async path => {
      readCalls.push(path);
      return `# Content from ${path}`;
    },
    RemoveRecentFile: () => {},
    showAppToast: () => {},
    ListDocuments: async () => [],
    ListDocumentTree: async () => [],
    AddRecentFile: (path, name) => recentCalls.push({ path, name }),
    expandDocumentParents: () => {},
    renderEditor: () => { renderCount += 1; },
    qs: selector => ({
      '#wp-new-doc': elements.newDoc,
      '#wp-open-file': elements.openFile,
      '#wp-open-folder': elements.openFolder,
      '#welcome-panel-recent-list': elements.recent,
    })[selector] || null,
    OpenDocumentFile: async () => '/docs/picked.md',
  };

  const functions = await loadWelcomeFunctions(dependencies);
  functions.hookWelcomePanelEvents();

  return {
    state,
    elements,
    confirmCalls,
    saveCalls,
    readCalls,
    recentCalls,
    get renderCount() { return renderCount; },
    openDocumentByPath: functions.openDocumentByPath,
  };
}

async function clickRecent(element, path) {
  const item = { dataset: { path } };
  await element.dispatch('click', {
    target: {
      closest: selector => selector === '.welcome-panel-recent-item' ? item : null,
    },
  });
}

for (const entry of ['open-file', 'recent-file']) {
  test(`welcome ${entry} does not navigate while an unresolved conflict is kept`, async () => {
    const harness = await createHarness({ confirmResult: false });
    if (entry === 'open-file') await harness.elements.openFile.dispatch('click');
    else await clickRecent(harness.elements.recent, '/docs/target.md');

    assert.equal(harness.confirmCalls.length, 1);
    assert.deepEqual(harness.saveCalls, []);
    assert.deepEqual(harness.readCalls, []);
    assert.equal(harness.state.currentDoc.path, '/docs/current.md');
    assert.equal(harness.state.externalConflictPath, '/docs/current.md');
    assert.equal(harness.renderCount, 0);
  });
}

test('welcome recent file saves the draft as a copy before opening the target', async () => {
  const harness = await createHarness({ confirmResult: true });
  await clickRecent(harness.elements.recent, '/docs/target.md');

  assert.deepEqual(harness.saveCalls, [true]);
  assert.deepEqual(harness.readCalls, ['/docs/target.md']);
  assert.equal(harness.state.currentDoc.path, '/docs/target.md');
  assert.equal(harness.state.currentContent, '# Content from /docs/target.md');
  assert.equal(harness.state.persistedContent, '# Content from /docs/target.md');
  assert.equal(harness.state.externalConflictPath, null);
  assert.equal(harness.renderCount, 1);
  assert.deepEqual(harness.recentCalls, [{ path: '/docs/target.md', name: 'target.md' }]);
});

test('welcome open file clears a stale conflict marker after successful navigation', async () => {
  const harness = await createHarness();
  harness.state.externalConflictPath = '/docs/deleted-old-document.md';
  await harness.elements.openFile.dispatch('click');

  assert.equal(harness.confirmCalls.length, 0);
  assert.deepEqual(harness.readCalls, ['/docs/picked.md']);
  assert.equal(harness.state.currentDoc.path, '/docs/picked.md');
  assert.equal(harness.state.externalConflictPath, null);
  assert.equal(harness.renderCount, 1);
});

test('navigation is aborted if saving the conflicted draft does not clear the conflict', async () => {
  const harness = await createHarness({
    confirmResult: true,
    clearConflictOnSave: false,
  });
  await harness.openDocumentByPath('/docs/target.md');

  assert.deepEqual(harness.saveCalls, [true]);
  assert.deepEqual(harness.readCalls, []);
  assert.equal(harness.state.currentDoc.path, '/docs/current.md');
  assert.equal(harness.state.externalConflictPath, '/docs/current.md');
  assert.equal(harness.renderCount, 0);
});
