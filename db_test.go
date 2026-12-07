package main

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecycleBinRestore(t *testing.T) {
	configDir := t.TempDir()
	docDir := t.TempDir()
	db, err := NewDB(configDir)
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	defer db.Close()

	app := &App{
		configDir: configDir,
		db:        db,
		allowed:   make(map[string]struct{}),
	}
	app.setDocumentRoot(docDir)
	path := filepath.Join(docDir, "note.md")
	if err := os.WriteFile(path, []byte("content"), 0644); err != nil {
		t.Fatalf("write source file: %v", err)
	}
	if err := db.AddRecentFile(path, "note.md"); err != nil {
		t.Fatalf("AddRecentFile: %v", err)
	}

	if err := app.DeleteDocument(path); err != nil {
		t.Fatalf("DeleteDocument: %v", err)
	}
	recent, err := db.ListRecentFiles(10)
	if err != nil {
		t.Fatalf("ListRecentFiles after delete: %v", err)
	}
	if len(recent) != 0 {
		t.Fatalf("recent count after delete = %d; want 0", len(recent))
	}
	items, err := app.ListRecycleBin(10)
	if err != nil {
		t.Fatalf("ListRecycleBin: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("recycle item count = %d; want 1", len(items))
	}
	if err := app.RestoreRecycleItem(items[0].ID); err != nil {
		t.Fatalf("RestoreRecycleItem: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("restored file read: %v", err)
	}
	if string(data) != "content" {
		t.Fatalf("restored content = %q; want content", data)
	}
	recent, err = db.ListRecentFiles(10)
	if err != nil {
		t.Fatalf("ListRecentFiles after restore: %v", err)
	}
	if len(recent) != 1 || recent[0].Path != path || recent[0].Name != "note.md" {
		t.Fatalf("recent after restore = %+v; want %s", recent, path)
	}
}

func TestRenameDocumentMigratesRecentFile(t *testing.T) {
	configDir := t.TempDir()
	docDir := t.TempDir()
	db, err := NewDB(configDir)
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	defer db.Close()

	app := &App{configDir: configDir, db: db, allowed: make(map[string]struct{})}
	app.setDocumentRoot(docDir)
	oldPath := filepath.Join(docDir, "old.md")
	newPath := filepath.Join(docDir, "new.md")
	if err := os.WriteFile(oldPath, []byte("content"), 0644); err != nil {
		t.Fatalf("write source file: %v", err)
	}
	if err := db.AddRecentFile(oldPath, "old.md"); err != nil {
		t.Fatalf("AddRecentFile: %v", err)
	}

	doc, err := app.RenameDocument(oldPath, "new")
	if err != nil {
		t.Fatalf("RenameDocument: %v", err)
	}
	if doc.Path != newPath || doc.Name != "new.md" {
		t.Fatalf("renamed document = %+v; want path %s name new.md", doc, newPath)
	}
	recent, err := db.ListRecentFiles(10)
	if err != nil {
		t.Fatalf("ListRecentFiles: %v", err)
	}
	if len(recent) != 1 || recent[0].Path != newPath || recent[0].Name != "new.md" {
		t.Fatalf("recent = %+v; want only %s", recent, newPath)
	}
}

func TestRenameDocumentRejectsExistingDestinationWithoutOverwrite(t *testing.T) {
	docDir := t.TempDir()
	app := &App{allowed: make(map[string]struct{})}
	app.setDocumentRoot(docDir)
	oldPath := filepath.Join(docDir, "old.md")
	newPath := filepath.Join(docDir, "new.md")
	if err := os.WriteFile(oldPath, []byte("source content"), 0644); err != nil {
		t.Fatalf("write source: %v", err)
	}
	if err := os.WriteFile(newPath, []byte("destination content"), 0644); err != nil {
		t.Fatalf("write destination: %v", err)
	}

	if _, err := app.RenameDocument(oldPath, "new"); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("RenameDocument error = %v; want destination already exists", err)
	}
	for path, want := range map[string]string{oldPath: "source content", newPath: "destination content"} {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		if string(data) != want {
			t.Fatalf("%s content = %q; want %q", path, data, want)
		}
	}
}

func TestRenameDocumentRejectsNonMarkdownExtension(t *testing.T) {
	docDir := t.TempDir()
	app := &App{allowed: make(map[string]struct{})}
	app.setDocumentRoot(docDir)
	oldPath := filepath.Join(docDir, "old.md")
	if err := os.WriteFile(oldPath, []byte("content"), 0644); err != nil {
		t.Fatalf("write source: %v", err)
	}

	for _, newName := range []string{"notes.txt", "notes.markdown", "notes.MD"} {
		if _, err := app.RenameDocument(oldPath, newName); err == nil {
			t.Fatalf("RenameDocument(%q) succeeded; want extension error", newName)
		}
		if _, err := os.Stat(oldPath); err != nil {
			t.Fatalf("source missing after rejected rename %q: %v", newName, err)
		}
	}
	entries, err := os.ReadDir(docDir)
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	if len(entries) != 1 || entries[0].Name() != "old.md" {
		t.Fatalf("directory changed after rejected renames: %+v", entries)
	}
}

func TestRenameDocumentRejectsHiddenFile(t *testing.T) {
	docDir := t.TempDir()
	app := &App{allowed: make(map[string]struct{})}
	app.setDocumentRoot(docDir)
	oldPath := filepath.Join(docDir, "old.md")
	if err := os.WriteFile(oldPath, []byte("content"), 0644); err != nil {
		t.Fatalf("write source: %v", err)
	}

	if _, err := app.RenameDocument(oldPath, ".hidden.md"); err == nil || !strings.Contains(err.Error(), "hidden") {
		t.Fatalf("RenameDocument hidden file error = %v; want hidden-file error", err)
	}
	if _, err := os.Stat(oldPath); err != nil {
		t.Fatalf("source missing after hidden-file rejection: %v", err)
	}
}

func TestRenameDocumentAllowsCaseOnlyRename(t *testing.T) {
	docDir := t.TempDir()
	app := &App{allowed: make(map[string]struct{})}
	app.setDocumentRoot(docDir)
	oldPath := filepath.Join(docDir, "note.md")
	if err := os.WriteFile(oldPath, []byte("content"), 0644); err != nil {
		t.Fatalf("write source: %v", err)
	}

	doc, err := app.RenameDocument(oldPath, "NOTE.md")
	if err != nil {
		t.Fatalf("case-only RenameDocument: %v", err)
	}
	if doc.Name != "NOTE.md" {
		t.Fatalf("renamed name = %q; want NOTE.md", doc.Name)
	}
	if _, err := os.Stat(doc.Path); err != nil {
		t.Fatalf("case-renamed file missing: %v", err)
	}
}

func TestRenameRecentFileMergesExistingDestination(t *testing.T) {
	configDir := t.TempDir()
	db, err := NewDB(configDir)
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	defer db.Close()

	oldPath := filepath.Join(t.TempDir(), "old.md")
	newPath := filepath.Join(t.TempDir(), "new.md")
	if err := db.AddRecentFile(oldPath, "old.md"); err != nil {
		t.Fatalf("AddRecentFile old: %v", err)
	}
	if _, err := db.conn.Exec("UPDATE recent_files SET opened_at='2026-01-01 00:00:00' WHERE path=?", oldPath); err != nil {
		t.Fatalf("age old entry: %v", err)
	}
	if err := db.AddRecentFile(newPath, "new.md"); err != nil {
		t.Fatalf("AddRecentFile new: %v", err)
	}

	if err := db.RenameRecentFile(oldPath, newPath, "renamed.md"); err != nil {
		t.Fatalf("RenameRecentFile: %v", err)
	}
	recent, err := db.ListRecentFiles(10)
	if err != nil {
		t.Fatalf("ListRecentFiles: %v", err)
	}
	if len(recent) != 1 {
		t.Fatalf("recent count = %d; want 1: %+v", len(recent), recent)
	}
	if recent[0].Path != newPath || recent[0].Name != "renamed.md" {
		t.Fatalf("merged recent = %+v; want %s renamed.md", recent[0], newPath)
	}
	var openedAt string
	if err := db.conn.QueryRow("SELECT opened_at FROM recent_files WHERE path=?", newPath).Scan(&openedAt); err != nil {
		t.Fatalf("query opened_at: %v", err)
	}
	if openedAt == "2026-01-01 00:00:00" {
		t.Fatal("merged recent did not preserve the newer destination timestamp")
	}
}

func TestMigrateDropsRetiredTables(t *testing.T) {
	dir := t.TempDir()
	db, err := NewDB(dir)
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	defer db.Close()

	// 模拟旧版本遗留的表与数据
	seeds := []string{
		`CREATE TABLE IF NOT EXISTS file_versions (
			id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, revision INTEGER NOT NULL,
			content TEXT NOT NULL, content_hash TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(path, revision))`,
		`CREATE TABLE IF NOT EXISTS document_versions (
			id INTEGER PRIMARY KEY AUTOINCREMENT, document_id INTEGER NOT NULL, revision INTEGER NOT NULL,
			name TEXT NOT NULL, content TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(document_id, revision))`,
		`CREATE TABLE IF NOT EXISTS file_revisions (
			path TEXT PRIMARY KEY, revision INTEGER NOT NULL, content_hash TEXT NOT NULL,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
		`CREATE TABLE IF NOT EXISTS documents (
			id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			revision INTEGER NOT NULL DEFAULT 1, deleted_at DATETIME)`,
	}
	for _, seed := range seeds {
		if _, err := db.conn.Exec(seed); err != nil {
			t.Fatalf("seed legacy table: %v", err)
		}
	}
	if _, err := db.conn.Exec("DELETE FROM schema_migrations WHERE version IN (3, 4)"); err != nil {
		t.Fatalf("reset migrations: %v", err)
	}
	if err := db.migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	for _, table := range []string{"file_versions", "document_versions", "file_revisions", "documents"} {
		var name string
		if err := db.conn.QueryRow("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", table).Scan(&name); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("retired table %s still present (err=%v)", table, err)
		}
	}
}
