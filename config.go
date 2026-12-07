package main

import (
	"io"
	"os"
	"path/filepath"
)

// 应用标识。改名到 Prime Mark 之后，配置目录与数据库文件名都跟着变；
// 旧版本留下的 md-editor-desktop / markdown-writing.db 会在首次启动时迁移。
const (
	appConfigDirName    = "Prime Mark"
	legacyConfigDirName = "md-editor-desktop"
	dbFileName          = "primemark.db"
	legacyDBFileName    = "markdown-writing.db"
)

// userConfigDir 返回本应用的配置目录（不保证已创建）。
func userConfigDir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, appConfigDirName), nil
}

// migrateLegacyConfigDir 把旧配置目录整体搬到新目录。
// 只有在新目录还不存在、旧目录存在时才执行，避免覆盖用户在 Prime Mark 下已有的数据。
func migrateLegacyConfigDir(configDir string) error {
	if configDir == "" {
		return nil
	}
	if _, err := os.Stat(configDir); err == nil {
		return nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	legacy := filepath.Join(base, legacyConfigDirName)
	info, err := os.Stat(legacy)
	if err != nil || !info.IsDir() {
		return nil
	}
	if err := os.Rename(legacy, configDir); err != nil {
		// 跨卷等无法 rename 的情况退化为递归复制，旧目录保留下来不影响启动。
		if err := copyTree(legacy, configDir); err != nil {
			return err
		}
	}
	return renameLegacyDB(configDir)
}

// renameLegacyDB 把旧数据库文件（含 WAL/SHM 旁路文件）重命名为新名字。
func renameLegacyDB(dir string) error {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		oldPath := filepath.Join(dir, legacyDBFileName+suffix)
		if _, err := os.Stat(oldPath); err != nil {
			continue
		}
		if err := os.Rename(oldPath, filepath.Join(dir, dbFileName+suffix)); err != nil {
			return err
		}
	}
	return nil
}

// copyTree 递归复制目录，用于旧目录与新目录不在同一卷时的迁移兜底。
func copyTree(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, info.Mode().Perm())
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		return copyFile(path, target, info.Mode().Perm())
	})
}

func copyFile(src, dst string, perm os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}