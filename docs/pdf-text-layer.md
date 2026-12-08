# PDF 导出与文本层修复

导出 PDF 走的是应用自产，不用系统的打印面板：`WKWebView.printOperation` 设成「存文件」并关掉面板，落到用户选的路径，随后应用自己改 PDF 的文本层。这样做的原因是系统打印链路会把中文字符映射成康熙部首或部首补充区的异体（`⼀`、`⼈`、`⺫`），复制出来是乱码。

## 链路

1. 前端 `main.js` 的 `printMarkdownHtml` 先问保存路径（`pickPdfPath`），再挂打印视图 `mountPrintDocument`（带 `is-printing` 样式、等公式与 Mermaid 渲染完、等两帧）。
2. `pdf_export_path` 在 `spawn_blocking` 里调 `render_to_pdf`，走 `src-tauri/native/print_pdf.m` 的 `pm_print_webview_to_pdf`：自建 `NSPrintInfo`，`setJobDisposition:NSPrintSaveJob`，落盘路径写进打印属性字典的 `NSPrintJobSavingURL` 键；用模态版 `runOperationModalForWindow:delegate:didRunSelector:contextInfo:`，完成后回调 C 函数指针。
3. 落盘成功后调 `pdftext::fix_document` 修文本层。

## 文本层修复怎么做的

只做**就地替换**，不重建整张 ToUnicode 表：一旦丢了条目，阅读器会退回按字形猜字，实测把「口」猜成「又」。原表的结构、codespace、注释、其余条目逐字节保留。

- 遍历所有带 `/ToUnicode` 的流，解压后解析 `beginbfchar` / `beginbfrange`（含 `<lo> <hi> [ … ]` 数组形式）。
- 目标码位里的康熙部首（U+2F00–U+2FDF）按 NFKC 换成正字。
- 部首补充区（U+2E80–U+2EFF）在 Unicode 里没有兼容分解，查 `RADICAL_SUPPLEMENT` 表。
- 展开式区间（`<lo> <hi> <dst>` 且 lo≠hi）里只要命中，就拆成逐项区间，因为「起点 + 递增」的写法塞不进不连续的码位。
- 语法超出预期就整张放弃、原样保留：宁可这段仍是部首，也不能把整篇映射弄坏。

## RADICAL_SUPPLEMENT 表怎么来的

部首补充区没有 NFKC 分解，现有 Unicode 数据文件（含 `CJKRadicals.txt`）也只给 29 条，覆盖不全。表是从系统字体自身的 cmap 反推的：同一字形被登记成多个码位时，取其中的汉字那一个。这正是 WebKit 把字认错的根源，所以反推出来的就是想要的答案。

生成步骤（macOS）：

1. 遍历 `/System/Library/Fonts` 与 `/System/Library/Fonts/Supplemental` 下的 Heiti / Songti / Hiragino Sans GB / PingFang 等字体，解析 sfnt 的 `cmap`（format 4 与 12），得到码位 → 字形号。
2. 反转成字形号 → 码位列表，取同时含补充区码位（0x2E80–0x2EFF）和汉字码位（0x4E00–0x9FFF）的字形，汉字取最小值。
3. 多个字体投票，取多数。
4. 字体里没反推出的少数条目手工补：`⺎→兀`、`⺕→彐`、`⻆→角`、`⻣→骨`。

表按码位升序排列，运行时二分查找。

## 验证方法

`swift` 脚本用 PDFKit 抽全文，对比源文档逐字：

```bash
# 抽字：输出字数、康熙部首数、部首补充数、全文
swift /tmp/pdftext.swift a.pdf
```

实测数据（本机 macOS，打包版 `Prime Mark.app`）：

| 样本 | 字体 | 结果 |
| --- | --- | --- |
| 2,629 个常用字 | PingFang SC | 逐字零差异，部首残留 0，A4 三页 |
| 214 个部首正字 | PingFang SC | 逐字零差异，部首残留 0 |
| 214 个部首正字 | Songti SC | 1 处（「口」被系统标成「又」） |
| 214 个部首正字 | Heiti SC | 1 处（「广」被系统标成「干」） |

补表前 PingFang 有 5 处（`⺐⺓⺕⻆⻑`）、Heiti 有 5 处。

## 已知限制

- 宋体、黑体走的是简单 TrueType 子集，WebKit 反向查表时个别字会标成相邻的字（不是部首）。这类错误在 PDF 内部无从推断，修不了；苹方走 CID 字体没有这个问题，所以打印字体默认苹方。
- KaTeX 公式本身是排版出来的字形组合，复制得到的是零散符号（`E= mc2`），这是公式排版的固有问题。
- 纸型与页边距固定为 A4（210×297mm），上下 18mm、左右 16mm，与前端 `@page` 的取值一致。关掉打印面板后用户已无法再调，所以不再继承本机默认纸型——否则同一份文档在美国机器（Letter）和国内机器上导出尺寸不同。

CSS 里的 `@page` 在 WKWebView 的 `NSPrintOperation` 链路下不生效（它按当前视图内容出图，不重新按 print 媒体排版），因此纸型必须由 `NSPrintInfo` 决定。