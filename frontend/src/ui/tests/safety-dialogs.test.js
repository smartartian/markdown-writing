import test from 'node:test';
import assert from 'node:assert/strict';

import { createSafetyModule } from '../../modules/safety.js';

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.className = '';
    this._innerHTML = '';
    this.textContent = '';
    this.disabled = false;
    this.listeners = new Map();
    this.children = [];
    this.parentNode = null;
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = value;
    this.children = [];
    let section = this;
    if (this.className.split(/\s+/).includes('safety-modal-backdrop')) {
      section = new FakeElement('section');
      section.className = 'safety-modal';
      this.appendChild(section);
    }
    if (section.tagName !== 'SECTION') return;
    const header = new FakeElement('header');
    header.className = 'safety-modal-header';
    const close = new FakeElement('button');
    close.className = 'safety-modal-close';
    header.appendChild(close);
    const body = new FakeElement('div');
    body.className = 'safety-modal-body';
    const footer = new FakeElement('footer');
    footer.className = 'safety-modal-actions';
    section.appendChild(header);
    section.appendChild(body);
    section.appendChild(footer);
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }

  querySelector(selector) {
    if (selector === '.safety-modal-actions') {
      return findByClass(this, 'safety-modal-actions');
    }
    if (selector === '.safety-modal-close') {
      return findByClass(this, 'safety-modal-close');
    }
    return null;
  }

  async dispatch(type, event = { target: this }) {
    for (const handler of this.listeners.get(type) || []) {
      await handler(event);
    }
  }
}

function findByClass(root, className) {
  if (root.className?.split(/\s+/).includes(className)) return root;
  for (const child of root.children || []) {
    const found = findByClass(child, className);
    if (found) return found;
  }
  return null;
}

function createDocument() {
  const body = new FakeElement('body');
  return {
    body,
    createElement: tagName => new FakeElement(tagName),
  };
}

function createModule(document) {
  const previousDocument = globalThis.document;
  globalThis.document = document;
  const module = createSafetyModule({
    state: { currentDoc: null, isDirty: false },
    storage: {},
    escapeHtml: value => String(value ?? ''),
    lucideIcons: () => {},
    getCurrentMd: () => '',
    t: key => key,
  });
  return {
    module,
    restoreDocument: () => {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
    },
  };
}

function footerButtons(document) {
  const backdrop = document.body.children.at(-1);
  const footer = backdrop.querySelector('.safety-modal-actions');
  return footer.children;
}

test('showAlert resolves after confirmation and renders the message as text', async () => {
  const document = createDocument();
  const { module, restoreDocument } = createModule(document);
  try {
    const promise = module.showAlert('同名文件已存在', { title: '重命名失败' });
    const [ok] = footerButtons(document);
    assert.equal(ok.textContent, 'dialog.ok');
    await ok.dispatch('click');
    assert.equal(await promise, true);
    assert.equal(document.body.children.length, 0);
  } finally {
    restoreDocument();
  }
});

test('confirmAction returns false for cancel and close dismissal', async () => {
  const document = createDocument();
  const { module, restoreDocument } = createModule(document);
  try {
    const cancelPromise = module.confirmAction({ message: '删除当前文档？' });
    const [cancel] = footerButtons(document);
    await cancel.dispatch('click');
    assert.equal(await cancelPromise, false);

    const closePromise = module.confirmAction({ message: '删除当前文档？' });
    const backdrop = document.body.children.at(-1);
    backdrop.querySelector('.safety-modal-close').dispatch('click');
    assert.equal(await closePromise, false);
  } finally {
    restoreDocument();
  }
});

test('confirmAction marks dangerous confirmation and resolves true', async () => {
  const document = createDocument();
  const { module, restoreDocument } = createModule(document);
  try {
    const promise = module.confirmAction({
      title: '删除文档',
      message: '文件将移入应用回收站',
      confirmLabel: '删除文档',
      danger: true,
    });
    const [, confirm] = footerButtons(document);
    assert.equal(confirm.textContent, '删除文档');
    assert.match(confirm.className, /btn-danger/);
    await confirm.dispatch('click');
    assert.equal(await promise, true);
    assert.equal(document.body.children.length, 0);
  } finally {
    restoreDocument();
  }
});
