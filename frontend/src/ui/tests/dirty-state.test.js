import assert from 'node:assert/strict';
import test from 'node:test';

import { hasExternalConflict, isExternalModificationError, syncDirtyState } from '../../core/dirty-state.js';

test('dirty state clears after edited content is restored', () => {
  const state = {
    currentContent: '# Original',
    persistedContent: '# Original',
    isDirty: false,
  };

  state.currentContent = '# Original edited';
  assert.equal(syncDirtyState(state), true);

  state.currentContent = '# Original';
  assert.equal(syncDirtyState(state), false);
});

test('dirty state compares the current content with the last saved content', () => {
  const state = {
    currentContent: '# Draft',
    persistedContent: '# Saved',
    isDirty: false,
  };

  assert.equal(syncDirtyState(state), true);

  state.persistedContent = '# Draft';
  assert.equal(syncDirtyState(state), false);
});

test('external conflict keeps a document dirty even when content matches baseline', () => {
  const state = {
    currentDoc: { path: '/docs/note.md' },
    currentContent: '# Original',
    persistedContent: '# Original',
    externalConflictPath: '/docs/note.md',
    isDirty: false,
  };

  assert.equal(syncDirtyState(state), true);
  state.externalConflictPath = null;
  assert.equal(syncDirtyState(state), false);
});

test('only a conflict matching the current document blocks navigation', () => {
  const state = {
    currentDoc: { path: '/docs/current.md' },
    externalConflictPath: '/docs/old.md',
    currentContent: '',
    persistedContent: '',
    isDirty: false,
  };

  assert.equal(hasExternalConflict(state), false);
  assert.equal(syncDirtyState(state), false);
  state.externalConflictPath = '/docs/current.md';
  assert.equal(hasExternalConflict(state), true);
  assert.equal(syncDirtyState(state), true);
});

test('external modification errors are recognized from desktop and browser adapters', () => {
  assert.equal(isExternalModificationError(new Error('document changed externally')), true);
  assert.equal(isExternalModificationError('DOCUMENT_EXTERNALLY_MODIFIED'), true);
  assert.equal(isExternalModificationError(new Error('permission denied')), false);
});
