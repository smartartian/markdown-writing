export function hasExternalConflict(state) {
  return Boolean(
    state.currentDoc?.path
    && state.externalConflictPath
    && state.externalConflictPath === state.currentDoc.path,
  );
}

export function syncDirtyState(state) {
  state.isDirty = hasExternalConflict(state) ||
    (state.currentContent ?? '') !== (state.persistedContent ?? '');
  return state.isDirty;
}

export function isExternalModificationError(error) {
  const message = String(error?.message || error || '');
  return message.includes('document changed externally') ||
    message.includes('DOCUMENT_EXTERNALLY_MODIFIED');
}
