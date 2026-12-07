package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"sync"
	"time"
)

// coreClient 管理 Rust sidecar（primemark-core）的生命周期。
// 协议：一行一个 JSON 请求，一行一个 JSON 响应，走 stdin/stdout；日志走 stderr。
type coreClient struct {
	mu      sync.Mutex
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stdout  *bufio.Reader
	nextID  uint64
	started bool
	binPath string
}

type coreResponse struct {
	ID     uint64          `json:"id"`
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result"`
	Error  string          `json:"error"`
}

// Snippet 是已转义的高亮片段，命中处用 <mark> 包裹，前端可直接插入 DOM。
type Snippet struct {
	HTML string `json:"html"`
}

// SearchHit 是 sidecar 返回的单条搜索结果。
type SearchHit struct {
	Path    string  `json:"path"`
	Title   string  `json:"title"`
	Score   float32 `json:"score"`
	Snippet Snippet `json:"snippet"`
}

type SearchResult struct {
	Total     int         `json:"total"`
	Hits      []SearchHit `json:"hits"`
	ElapsedMS int64       `json:"elapsedMs"`
}

type IndexSyncReport struct {
	Added     int   `json:"added"`
	Updated   int   `json:"updated"`
	Removed   int   `json:"removed"`
	Unchanged int   `json:"unchanged"`
	ElapsedMS int64 `json:"elapsedMs"`
}

type OutlineItem struct {
	Level int    `json:"level"`
	Text  string `json:"text"`
	Line  int    `json:"line"`
}

type OutlineStats struct {
	Headings   int `json:"headings"`
	CodeBlocks int `json:"codeBlocks"`
	ListItems  int `json:"listItems"`
	Chars      int `json:"chars"`
	Words      int `json:"words"`
}

type OutlineReport struct {
	Outline []OutlineItem `json:"outline"`
	Stats   OutlineStats  `json:"stats"`
}

const coreCallTimeout = 20 * time.Second

// resolveCoreBinary 依次在打包目录、开发目录里找 sidecar 可执行文件。
func resolveCoreBinary() (string, error) {
	if fromEnv := os.Getenv("PRIMEMARK_CORE_BIN"); fromEnv != "" {
		if info, err := os.Stat(fromEnv); err == nil && !info.IsDir() {
			return fromEnv, nil
		}
	}

	name := "primemark-core"
	if goruntime.GOOS == "windows" {
		name += ".exe"
	}

	var candidates []string
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(dir, name),                              // macOS .app/Contents/MacOS、Windows 安装目录
			filepath.Join(dir, "..", "Resources", name),            // 备用位置
			filepath.Join(dir, "..", "Frameworks", name),
		)
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates,
			filepath.Join(cwd, "core", "target", "release", name),
			filepath.Join(cwd, "core", "target", "debug", name),
		)
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("找不到 sidecar 可执行文件 %s", name)
}

func (c *coreClient) ensureStarted() error {
	if c.started {
		return nil
	}
	binPath, err := resolveCoreBinary()
	if err != nil {
		return err
	}
	cmd := exec.Command(binPath)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动 sidecar 失败: %w", err)
	}
	c.cmd = cmd
	c.stdin = stdin
	c.stdout = bufio.NewReaderSize(stdoutPipe, 1<<20)
	c.binPath = binPath
	c.started = true
	return nil
}

func (c *coreClient) stop() {
	if !c.started {
		return
	}
	// 关 stdin 让 sidecar 自然退出，超时再强杀，避免残留进程。
	_ = c.stdin.Close()
	done := make(chan struct{})
	go func() {
		if c.cmd != nil {
			_ = c.cmd.Wait()
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		if c.cmd != nil && c.cmd.Process != nil {
			_ = c.cmd.Process.Kill()
		}
	}
	c.started = false
	c.cmd = nil
	c.stdin = nil
	c.stdout = nil
}

// call 发送一次请求并等待同 id 的响应。失败时重置进程，下次调用会自动重启。
func (c *coreClient) call(op string, params any, out any) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if err := c.ensureStarted(); err != nil {
		return err
	}

	type coreRequest struct {
		ID     uint64 `json:"id"`
		Op     string `json:"op"`
		Params any    `json:"params,omitempty"`
	}

	c.nextID++
	requestID := c.nextID
	payload, err := json.Marshal(coreRequest{ID: requestID, Op: op, Params: params})
	if err != nil {
		return err
	}
	payload = append(payload, '\n')

	type outcome struct {
		line []byte
		err  error
	}
	result := make(chan outcome, 1)
	go func() {
		if _, err := c.stdin.Write(payload); err != nil {
			result <- outcome{err: err}
			return
		}
		line, err := c.stdout.ReadBytes('\n')
		result <- outcome{line: line, err: err}
	}()

	select {
	case res := <-result:
		if res.err != nil {
			c.stop()
			return fmt.Errorf("sidecar 通信失败: %w", res.err)
		}
		var response coreResponse
		if err := json.Unmarshal(res.line, &response); err != nil {
			c.stop()
			return fmt.Errorf("sidecar 响应无法解析: %w", err)
		}
		if !response.OK {
			if response.Error == "" {
				response.Error = "未知错误"
			}
			return errors.New(response.Error)
		}
		if out != nil && len(response.Result) > 0 {
			return json.Unmarshal(response.Result, out)
		}
		return nil
	case <-time.After(coreCallTimeout):
		c.stop()
		return fmt.Errorf("sidecar 响应超时（%s）", coreCallTimeout)
	}
}

// indexDir 是全文索引的存放位置，跟数据库同级。
func (a *App) coreIndexDir() string {
	return filepath.Join(a.configDir, "search-index")
}

// searchRoots 返回允许建索引的目录，只认用户已授权的文档根。
func (a *App) searchRoots() []string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.docDir == "" {
		return nil
	}
	return []string{a.docDir}
}

var errNoSearchRoot = errors.New("还没有打开文件夹，无法搜索")

// SyncSearchIndex 手动触发一次增量索引（stat 比对，只重解析变化的文件）。
func (a *App) SyncSearchIndex() (IndexSyncReport, error) {
	roots := a.searchRoots()
	if len(roots) == 0 {
		return IndexSyncReport{}, errNoSearchRoot
	}
	report := IndexSyncReport{}
	err := a.core.call("index.sync", map[string]any{
		"indexDir": a.coreIndexDir(),
		"roots":    roots,
		"ignore":   []string{".git", "node_modules", "target", "dist", "build", ".obsidian"},
	}, &report)
	if err != nil {
		return IndexSyncReport{}, err
	}
	return report, nil
}

// SearchDocuments 在已索引的文档里做全文搜索；先做一次增量同步保证新鲜度。
func (a *App) SearchDocuments(query string, limit int) (SearchResult, error) {
	trimmed := strings.TrimSpace(query)
	if trimmed == "" {
		return SearchResult{Hits: []SearchHit{}}, nil
	}
	if len(a.searchRoots()) == 0 {
		return SearchResult{}, errNoSearchRoot
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if _, err := a.SyncSearchIndex(); err != nil {
		return SearchResult{}, err
	}
	params := map[string]any{
		"indexDir": a.coreIndexDir(),
		"query":    trimmed,
		"limit":    limit,
	}
	a.mu.RLock()
	root := a.docDir
	a.mu.RUnlock()
	if root != "" {
		params["root"] = root
	}
	result := SearchResult{}
	if err := a.core.call("index.search", params, &result); err != nil {
		return SearchResult{}, err
	}
	if result.Hits == nil {
		result.Hits = []SearchHit{}
	}
	return result, nil
}

// DocumentOutline 解析 Markdown 结构：标题大纲 + 基础统计。
func (a *App) DocumentOutline(path string) (OutlineReport, error) {
	if err := a.requireAllowedPath(path); err != nil {
		return OutlineReport{}, err
	}
	report := OutlineReport{}
	if err := a.core.call("doc.parse", map[string]any{"path": path}, &report); err != nil {
		return OutlineReport{}, err
	}
	if report.Outline == nil {
		report.Outline = []OutlineItem{}
	}
	return report, nil
}

// CorePing 用于诊断 sidecar 是否可用（设置页/排查用）。
func (a *App) CorePing() (map[string]any, error) {
	out := map[string]any{}
	if err := a.core.call("ping", nil, &out); err != nil {
		return nil, err
	}
	out["binPath"] = a.core.binPath
	return out, nil
}