function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('Unable to read exported file'));
    reader.readAsDataURL(blob);
  });
}

export function createExportModule({
  getCurrentMd,
  getExportName,
  renderMarkdown,
  escapeHtml,
  saveExportFile = null,
  // 交给宿主（主窗口）走系统打印管线：这样 PDF 里的文字是矢量的，可选中可搜索。
  // 返回 true 表示已经接管，false 表示退回 canvas 切片。
  printHtml = null,
  // 单文件 HTML 导出：宿主把正文渲染成「带公式、带图」的 HTML 片段给回来。
  prepareExportHtml = null,
}) {
  function createExportRoot() {
    const container = document.createElement('div');
    container.className = 'export-render-root';
    container.innerHTML = renderMarkdown(getCurrentMd());
    document.body.appendChild(container);
    return container;
  }

  async function renderExportCanvas() {
    const html2canvas = (await import('html2canvas')).default;
    const container = createExportRoot();
    try {
      return await html2canvas(container, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        windowWidth: 900,
      });
    } finally {
      container.remove();
    }
  }

  function canvasToBlob(canvas, type = 'image/png') {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('Unable to create exported file'));
      }, type);
    });
  }

  async function saveBlob(blob, filename) {
    if (typeof saveExportFile === 'function') {
      const encoded = await blobToBase64(blob);
      const path = await saveExportFile(filename, encoded, 'base64');
      if (path === null) {
        downloadBlob(blob, filename);
        return { saved: true, browser: true };
      }
      return path ? { saved: true, path } : { canceled: true };
    }
    downloadBlob(blob, filename);
    return { saved: true, browser: true };
  }

  async function saveContent(content, filename, encoding = 'utf8', mime = 'text/plain;charset=utf-8') {
    if (typeof saveExportFile === 'function') {
      const path = await saveExportFile(filename, content, encoding);
      if (path === null) {
        downloadBlob(new Blob([content], { type: mime }), filename);
        return { saved: true, browser: true };
      }
      return path ? { saved: true, path } : { canceled: true };
    }
    downloadBlob(new Blob([content], { type: mime }), filename);
    return { saved: true, browser: true };
  }

  // 单文件 HTML：样式内联、不含外部依赖，双击就能在浏览器里看，也能直接发人。
  const HTML_EXPORT_STYLE = `
    :root { color-scheme: light; }
    body { margin: 0; padding: 48px 24px; background: #f7f7f9; }
    main { max-width: 760px; margin: 0 auto; padding: 56px 64px; background: #fff;
      border-radius: 10px; box-shadow: 0 1px 3px rgba(0,0,0,.06);
      font-family: 'Songti SC','PingFang SC',Georgia,serif; font-size: 16px;
      line-height: 1.9; color: #2c2e33; }
    h1,h2,h3,h4,h5,h6 { line-height: 1.4; margin: 1.6em 0 .6em; font-weight: 600; }
    h1 { font-size: 26px; } h2 { font-size: 22px; } h3 { font-size: 18px; }
    p { margin: .9em 0; }
    a { color: #3d6dd8; }
    img { max-width: 100%; height: auto; }
    pre { background: #f5f5f8; border: 1px solid #e6e6eb; border-radius: 6px;
      padding: 12px 14px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
    code { font-family: 'SF Mono',Menlo,Consolas,monospace; font-size: .92em; }
    :not(pre) > code { background: #f0f0f4; border-radius: 4px; padding: 1px 5px; }
    .tok-com { color: #8a8577; font-style: italic; }
    .tok-str { color: #a34a22; }
    .tok-num { color: #8f5a00; }
    .tok-kw { color: #6b3fa0; }
    .tok-fn { color: #1f6feb; }
    .tok-type { color: #0d7a6f; }
    .tok-lit { color: #a4501a; }
    .tok-key { color: #1f6feb; }
    .tok-tag { color: #b03a2e; }
    .tok-attr { color: #8f5a00; }
    .tok-op { color: #7c7f86; }
    blockquote { margin: 1em 0; padding: .2em 0 .2em 16px; border-left: 3px solid #cdd6ea; color: #4d5057; }
    table { border-collapse: collapse; width: 100%; margin: 1.2em 0; font-size: 14px; }
    th,td { border: 1px solid #e6e6eb; padding: 8px 12px; text-align: left; }
    th { background: #fafafc; }
    hr { border: none; border-top: 1px solid #e6e6eb; margin: 2em 0; }
    .mermaid-figure { margin: 14px 0; padding: 12px; border: 1px solid #e6e6eb;
      border-radius: 8px; overflow-x: auto; text-align: center; }
    .mermaid-figure svg { max-width: 100%; height: auto; }
    mark { background: #fff2a8; }
    .math-block { display: block; margin: .8em 0; text-align: center; }
    math { font-size: 1.05em; }
    @media print { body { background: #fff; padding: 0; }
      main { box-shadow: none; border-radius: 0; padding: 0; max-width: none; } }
  `;

  async function exportAsHtml() {
    const name = getExportName('html');
    const body = typeof prepareExportHtml === 'function'
      ? await prepareExportHtml(getCurrentMd())
      : renderMarkdown(getCurrentMd());
    const docHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(name)}</title>
<style>${HTML_EXPORT_STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
    return saveContent(docHtml, name, 'utf8', 'text/html;charset=utf-8');
  }

  async function exportAsTxt() {
    const text = getCurrentMd()
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/(^|[^\p{L}\p{N}_])__(.+?)__(?![\p{L}\p{N}_])/gu, '$1$2')
      .replace(/\*(.+?)\*/g, '$1')
      .replace(/(^|[^\p{L}\p{N}_])_(.+?)_(?![\p{L}\p{N}_])/gu, '$1$2')
      .replace(/`{1,3}[^`]*`{1,3}/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/^[-*+]\s+/gm, '')
      .replace(/^\d+\.\s+/gm, '')
      .replace(/^>\s+/gm, '')
      .replace(/^-{3,}/gm, '')
      .replace(/\n{3,}/g, '\n\n');
    return saveContent(text, getExportName('txt'), 'utf8', 'text/plain;charset=utf-8');
  }

  async function exportAsPng() {
    const canvas = await renderExportCanvas();
    const blob = await canvasToBlob(canvas);
    return saveBlob(blob, getExportName('png'));
  }

  async function exportAsPdf() {
    if (typeof printHtml === 'function') {
      const printed = await printHtml(renderMarkdown(getCurrentMd()), getExportName('pdf'));
      // 'canceled'：用户在保存对话框里取消了，别再掉到下面的 canvas 兜底。
      if (printed === 'canceled') return { canceled: true };
      // 宿主自产 PDF 时给的是落盘路径，直接用真实文件名做提示。
      if (typeof printed === 'string') return { path: printed };
      if (printed) return { printed: true };
    }
    // 兜底：宿主没有打印能力时，仍按原来的 canvas 切片出图（文字不可选）。
    const [{ jsPDF }, canvas] = await Promise.all([
      import('jspdf'),
      renderExportCanvas(),
    ]);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 24;
    const renderWidth = pageWidth - margin * 2;
    const renderHeight = canvas.height * renderWidth / canvas.width;
    const image = canvas.toDataURL('image/png', 0.95);
    let remainingHeight = renderHeight;
    let position = margin;

    pdf.addImage(image, 'PNG', margin, position, renderWidth, renderHeight);
    remainingHeight -= pageHeight - margin * 2;
    while (remainingHeight > 0) {
      position = margin - (renderHeight - remainingHeight);
      pdf.addPage();
      pdf.addImage(image, 'PNG', margin, position, renderWidth, renderHeight);
      remainingHeight -= pageHeight - margin * 2;
    }

    return saveBlob(pdf.output('blob'), getExportName('pdf'));
  }

  async function exportAsWordDocument() {
    const html = renderMarkdown(getCurrentMd());
    const name = getExportName('doc');
    const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8"><title>${escapeHtml(name)}</title>
      <style>
        body { font-family: 'PingFang SC','Songti SC',Georgia,serif; font-size: 14px; line-height: 1.8; color: #2c2e33; padding: 40px 60px; }
        h1 { font-size: 22px; } h2 { font-size: 18px; } h3 { font-size: 16px; }
        pre { background: #f5f5f8; padding: 10px 14px; border: 1px solid #e2e2e6; }
        code { font-family: 'SF Mono',Menlo,monospace; }
        blockquote { border-left: 3px solid #5c89f2; padding-left: 14px; color: #5a5c62; }
        table { border-collapse: collapse; } th,td { border: 1px solid #e2e2e6; padding: 6px 10px; }
      </style></head>
      <body>${html}</body></html>`;
    return saveContent(docHtml, name, 'utf8', 'application/msword;charset=utf-8');
  }

  async function handleExport(format) {
    switch (format) {
      case 'txt': return exportAsTxt();
      case 'png': return exportAsPng();
      case 'pdf': return exportAsPdf();
      case 'docx': return exportAsWordDocument();
      case 'html': return exportAsHtml();
      default: throw new Error(`Unsupported export format: ${format}`);
    }
  }

  return { handleExport };
}
