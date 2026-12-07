export const LEGACY_WORKSPACE_SAVE_ERROR = 'LEGACY_WORKSPACE_WRITE_DOCUMENT_IF_UNCHANGED_REQUIRED';

export class LegacyWorkspaceSaveError extends Error {
  constructor() {
    super(LEGACY_WORKSPACE_SAVE_ERROR);
    this.name = 'LegacyWorkspaceSaveError';
    this.code = LEGACY_WORKSPACE_SAVE_ERROR;
  }
}

export function isLegacyWorkspaceSaveError(error) {
  return error?.code === LEGACY_WORKSPACE_SAVE_ERROR
    || String(error?.message || error || '').includes(LEGACY_WORKSPACE_SAVE_ERROR);
}

/**
 * Keep custom workspace storage working only when it implements the safe-save
 * contract. A custom legacy writeDocument cannot be made atomic by the host.
 */
export function createWorkspaceSaveAdapter({
  getService,
  nativeWriteDocument,
  nativeWriteDocumentIfUnchanged,
}) {
  return async function writeDocumentIfUnchanged(path, expectedContent, content) {
    const service = getService?.();
    const legacyWrite = service?.writeDocument;
    const safeWrite = service?.writeDocumentIfUnchanged;
    const hasCustomLegacyWrite = typeof legacyWrite === 'function'
      && legacyWrite !== nativeWriteDocument;
    const hasCustomSafeWrite = typeof safeWrite === 'function'
      && safeWrite !== nativeWriteDocumentIfUnchanged;

    if (hasCustomSafeWrite) {
      return safeWrite.call(service, path, expectedContent, content);
    }
    if (hasCustomLegacyWrite) {
      throw new LegacyWorkspaceSaveError();
    }
    if (typeof safeWrite === 'function') {
      return safeWrite.call(service, path, expectedContent, content);
    }
    return nativeWriteDocumentIfUnchanged(path, expectedContent, content);
  };
}
