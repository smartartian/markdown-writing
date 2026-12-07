package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMigrateLegacyConfigDirRenamesDirAndDB(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	base, err := os.UserConfigDir()
	if err != nil {
		t.Fatalf("UserConfigDir: %v", err)
	}
	legacy := filepath.Join(base, legacyConfigDirName)
	if err := os.MkdirAll(filepath.Join(legacy, "themes"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "themes", "paper.json"), []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{legacyDBFileName, legacyDBFileName + "-wal", legacyDBFileName + "-shm"} {
		if err := os.WriteFile(filepath.Join(legacy, name), []byte("x"), 0644); err != nil {
			t.Fatal(err)
		}
	}

	target := filepath.Join(base, appConfigDirName)
	if err := migrateLegacyConfigDir(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatalf("legacy dir should be gone, stat err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "themes", "paper.json")); err != nil {
		t.Fatalf("themes not migrated: %v", err)
	}
	for _, name := range []string{dbFileName, dbFileName + "-wal", dbFileName + "-shm"} {
		if _, err := os.Stat(filepath.Join(target, name)); err != nil {
			t.Fatalf("%s not renamed: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(target, legacyDBFileName)); !os.IsNotExist(err) {
		t.Fatalf("legacy db should be renamed, stat err = %v", err)
	}
}

func TestMigrateLegacyConfigDirKeepsExistingData(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	base, err := os.UserConfigDir()
	if err != nil {
		t.Fatalf("UserConfigDir: %v", err)
	}
	legacy := filepath.Join(base, legacyConfigDirName)
	target := filepath.Join(base, appConfigDirName)
	for _, dir := range []string{legacy, target} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	marker := filepath.Join(target, "keep.txt")
	if err := os.WriteFile(marker, []byte("new"), 0644); err != nil {
		t.Fatal(err)
	}

	if err := migrateLegacyConfigDir(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("existing config dir must be untouched: %v", err)
	}
	if _, err := os.Stat(legacy); err != nil {
		t.Fatalf("legacy dir should be left alone: %v", err)
	}
}

func TestCopyTreeCopiesFiles(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "prime-mark")
	if err := os.MkdirAll(filepath.Join(src, "plugins"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "plugins", "p.json"), []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := copyTree(src, dst); err != nil {
		t.Fatalf("copyTree: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dst, "plugins", "p.json")); err != nil {
		t.Fatalf("file not copied: %v", err)
	}
}