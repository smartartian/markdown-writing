/**
 * Mermaid 图表块。
 *
 * 约定：` ```mermaid ` 围栏里的内容按图渲染，其余围栏照旧高亮。
 * 渲染是「就地换掉 <pre>」：源文本始终留在 Markdown 里，块一旦进入编辑态，
 * 上游会用块源码重新渲染这块 DOM，图自然退回成可编辑的代码。
 * 语法错误时保留源码块并标一个 .is-error，不让整篇渲染失败。
 */

let mermaidPromise = null;

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then(mod => {
      const mermaid = mod.default || mod;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'default',
        fontFamily: 'inherit',
        flowchart: { htmlLabels: false, useMaxWidth: true },
        sequence: { useMaxWidth: true },
      });
      return mermaid;
    });
  }
  return mermaidPromise;
}

let sequence = 0;

function markFailed(nodes, error) {
  for (const node of nodes) {
    node.classList.add('is-error');
    const note = document.createElement('div');
    note.className = 'mermaid-error';
    note.textContent = `图表渲染失败：${String(error?.message || error || '').slice(0, 200)}`;
    node.after(note);
  }
}

/** 把 root 里所有 mermaid 代码块画成图（幂等：画过的已经换成 .mermaid-figure）。 */
export async function decorateMermaid(root) {
  if (!root?.querySelectorAll) return;
  const nodes = [...root.querySelectorAll('pre.md-code[data-lang="mermaid"]')]
    .filter(node => !node.closest('.block.active'));
  if (!nodes.length) return;

  let mermaid;
  try {
    mermaid = await loadMermaid();
  } catch (error) {
    markFailed(nodes, error);
    return;
  }

  for (const node of nodes) {
    const code = (node.textContent || '').trim();
    if (!code) continue;
    sequence += 1;
    const id = `pm-mermaid-${sequence}`;
    try {
      const { svg } = await mermaid.render(id, code);
      const figure = document.createElement('div');
      figure.className = 'mermaid-figure';
      figure.dataset.lang = 'mermaid';
      figure.innerHTML = svg;
      node.replaceWith(figure);
    } catch (error) {
      node.classList.add('is-error');
      node.title = String(error?.message || error || 'Mermaid error');
      const note = document.createElement('div');
      note.className = 'mermaid-error';
      note.textContent = `图表渲染失败：${String(error?.message || error || '').slice(0, 200)}`;
      node.after(note);
    }
  }
}