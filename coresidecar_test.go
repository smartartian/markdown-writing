package main

import (
	"os"
	"path/filepath"
	"testing"
)

// 这些测试需要真实的 sidecar 二进制：先 `cd core && cargo build --release`。
// 找不到二进制时跳过，保证纯前端/纯 Go 环境下 `go test` 仍然可用。
func newCoreTestApp(t *testing.T, docs string) *App {
	t.Helper()
	bin, err := resolveCoreBinary()
	if err != nil {
		t.Skip("未找到 primemark-core，跳过 sidecar 集成测试")
	}
	configDir := t.TempDir()
	app := &App{
		configDir: configDir,
		docDir:    docs,
		allowed:   make(map[string]struct{}),
	}
	t.Cleanup(app.core.stop)
	if _, err := os.Stat(bin); err != nil {
		t.Skip("sidecar 不可执行，跳过")
	}
	return app
}

func TestCorePing(t *testing.T) {
	app := newCoreTestApp(t, t.TempDir())
	info, err := app.CorePing()
	if err != nil {
		t.Fatalf("ping 失败: %v", err)
	}
	if info["name"] != "primemark-core" {
		t.Fatalf("意外的 sidecar 标识: %v", info["name"])
	}
}

func TestSearchDocumentsFindsChineseText(t *testing.T) {
	docs := t.TempDir()
	if err := os.MkdirAll(filepath.Join(docs, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(docs, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("部署说明.md", "# 部署说明\n\n## 安装包制作\n\n使用脚本生成安装包。\n")
	write("性能记录.md", "# 性能记录\n\n超大文档打开时内存占用接近 500MB。\n")

	app := newCoreTestApp(t, docs)

	report, err := app.SyncSearchIndex()
	if err != nil {
		t.Fatalf("同步索引失败: %v", err)
	}
	if report.Added != 2 {
		t.Fatalf("首次同步应索引 2 个文件，实际 %+v", report)
	}

	result, err := app.SearchDocuments("安装包", 10)
	if err != nil {
		t.Fatalf("搜索失败: %v", err)
	}
	if len(result.Hits) != 1 || filepath.Base(result.Hits[0].Path) != "部署说明.md" {
		t.Fatalf("中文检索结果不符合预期: %+v", result.Hits)
	}

	// 再同步一次应全部命中缓存，不重复解析。
	again, err := app.SyncSearchIndex()
	if err != nil {
		t.Fatalf("二次同步失败: %v", err)
	}
	if again.Added != 0 || again.Updated != 0 || again.Unchanged != 2 {
		t.Fatalf("增量同步未生效: %+v", again)
	}

	// 改文件后应只重解析一条。
	if err := os.WriteFile(filepath.Join(docs, "性能记录.md"), []byte("# 性能记录\n\n已优化虚拟滚动。\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	third, err := app.SyncSearchIndex()
	if err != nil {
		t.Fatalf("三次同步失败: %v", err)
	}
	if third.Updated != 1 || third.Unchanged != 1 {
		t.Fatalf("改动后增量同步不符合预期: %+v", third)
	}
}

func TestSearchWithoutRootFails(t *testing.T) {
	app := &App{configDir: t.TempDir(), allowed: make(map[string]struct{})}
	if _, err := app.SearchDocuments("任意", 5); err == nil {
		t.Fatal("没有文档根时应返回错误")
	}
	app.core.stop()
}

func TestDocumentOutline(t *testing.T) {
	docs := t.TempDir()
	path := filepath.Join(docs, "outline.md")
	body := "# 一级标题\n\n正文一段。\n\n## 二级标题\n\n- 列表项\n\n```go\nfmt.Println()\n```\n"
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	app := newCoreTestApp(t, docs)
	app.allowFile(path)

	report, err := app.DocumentOutline(path)
	if err != nil {
		t.Fatalf("解析失败: %v", err)
	}
	if len(report.Outline) != 2 {
		t.Fatalf("应解析出 2 个标题，实际 %+v", report.Outline)
	}
	if report.Outline[1].Level != 2 || report.Outline[1].Text != "二级标题" {
		t.Fatalf("二级标题解析不对: %+v", report.Outline[1])
	}
	if report.Stats.CodeBlocks != 1 || report.Stats.ListItems != 1 {
		t.Fatalf("统计不符合预期: %+v", report.Stats)
	}
}

func TestDocumentOutlineRejectsUnauthorizedPath(t *testing.T) {
	app := newCoreTestApp(t, t.TempDir())
	if _, err := app.DocumentOutline("/etc/hosts"); err == nil {
		t.Fatal("未授权路径应被拒绝")
	}
}