import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LegacyWorkspaceSaveError,
  createWorkspaceSaveAdapter,
  isLegacyWorkspaceSaveError,
} from '../../plugin-runtime/workspace-save.js';

function createHarness(service) {
  const calls = { native: [], legacy: [], safe: [] };
  const nativeWriteDocument = async (...args) => { calls.native.push(args); };
  const nativeWriteDocumentIfUnchanged = async (...args) => { calls.native.push(args); };
  const adapter = createWorkspaceSaveAdapter({
    getService: () => service,
    nativeWriteDocument,
    nativeWriteDocumentIfUnchanged,
  });
  return { calls, adapter, nativeWriteDocument, nativeWriteDocumentIfUnchanged };
}

const args = ['/docs/note.md', '# Baseline', '# Draft'];

test('workspace safe save uses the native implementation without a plugin service', async () => {
  const harness = createHarness(undefined);

  await harness.adapter(...args);
  assert.deepEqual(harness.calls.native, [args]);
});

test('workspace safe save accepts the built-in native service registration', async () => {
  const harness = createHarness(null);
  const service = {
    writeDocument: harness.nativeWriteDocument,
    writeDocumentIfUnchanged: harness.nativeWriteDocumentIfUnchanged,
  };
  const adapter = createWorkspaceSaveAdapter({
    getService: () => service,
    nativeWriteDocument: harness.nativeWriteDocument,
    nativeWriteDocumentIfUnchanged: harness.nativeWriteDocumentIfUnchanged,
  });

  await adapter(...args);
  assert.deepEqual(harness.calls.native, [args]);
});

test('workspace safe save delegates to a plugin implementing the new contract', async () => {
  const calls = [];
  const service = {
    writeDocument: async () => { throw new Error('legacy write must not be called'); },
    writeDocumentIfUnchanged: async (...received) => { calls.push(received); },
  };
  const harness = createHarness(service);

  await harness.adapter(...args);
  assert.deepEqual(calls, [args]);
  assert.deepEqual(harness.calls.native, []);
});

test('legacy custom writeDocument is blocked instead of bypassing plugin storage', async () => {
  const service = {
    writeDocument: async (...received) => { received.push('must not run'); },
  };
  const harness = createHarness(service);

  await assert.rejects(
    harness.adapter(...args),
    error => error instanceof LegacyWorkspaceSaveError && isLegacyWorkspaceSaveError(error),
  );
  assert.deepEqual(harness.calls.native, []);
});

test('custom safe save takes precedence when a plugin implements both methods', async () => {
  const calls = [];
  const nativeWriteDocument = async () => { throw new Error('native write must not be called'); };
  const nativeWriteDocumentIfUnchanged = async () => { throw new Error('native safe write must not be called'); };
  const service = {
    writeDocument: async () => { calls.push('legacy'); },
    writeDocumentIfUnchanged: async (...received) => { calls.push(received); },
  };
  const adapter = createWorkspaceSaveAdapter({
    getService: () => service,
    nativeWriteDocument,
    nativeWriteDocumentIfUnchanged,
  });

  await adapter(...args);
  assert.deepEqual(calls, [args]);
});

test('restoring the built-in service after plugin removal restores native safe save', async () => {
  const harness = createHarness({
    writeDocument: async () => { throw new Error('custom storage should be gone'); },
  });
  await assert.rejects(harness.adapter(...args), isLegacyWorkspaceSaveError);

  const service = {
    writeDocument: harness.nativeWriteDocument,
    writeDocumentIfUnchanged: harness.nativeWriteDocumentIfUnchanged,
  };
  const restored = createWorkspaceSaveAdapter({
    getService: () => service,
    nativeWriteDocument: harness.nativeWriteDocument,
    nativeWriteDocumentIfUnchanged: harness.nativeWriteDocumentIfUnchanged,
  });
  await restored(...args);
  assert.deepEqual(harness.calls.native, [args]);
});

test('legacy workspace save errors are recognized from serialized plugin failures', () => {
  assert.equal(isLegacyWorkspaceSaveError(new LegacyWorkspaceSaveError()), true);
  assert.equal(isLegacyWorkspaceSaveError('LEGACY_WORKSPACE_WRITE_DOCUMENT_IF_UNCHANGED_REQUIRED'), true);
  assert.equal(isLegacyWorkspaceSaveError(new Error('permission denied')), false);
});
