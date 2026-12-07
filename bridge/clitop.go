package main

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

const cliTopConfigName = "cli-top-config.env"

// Paths the user can pin from the extension's Settings page (or the installer).
type Paths struct {
	CliTop string `json:"cliTopPath,omitempty"`
	Config string `json:"configPath,omitempty"`
}

func exeName(base string) string {
	if runtime.GOOS == "windows" {
		return base + ".exe"
	}
	return base
}

func fileExists(p string) bool {
	if p == "" {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

// extraSearchDirs covers places a GUI-launched Firefox may not have on PATH
// (macOS apps started from the Dock get a minimal PATH, for example).
func extraSearchDirs() []string {
	home, _ := os.UserHomeDir()
	var dirs []string
	switch runtime.GOOS {
	case "windows":
		if v := os.Getenv("APPDATA"); v != "" {
			dirs = append(dirs, filepath.Join(v, "npm"))
		}
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			dirs = append(dirs, filepath.Join(v, "Programs", "cli-top"), filepath.Join(v, "cli-top"))
		}
		if home != "" {
			dirs = append(dirs, home, filepath.Join(home, "Downloads"), filepath.Join(home, "Desktop"),
				filepath.Join(home, "cli-top"), filepath.Join(home, "go", "bin"))
		}
	default:
		dirs = append(dirs, "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin")
		if home != "" {
			dirs = append(dirs, filepath.Join(home, ".local", "bin"), filepath.Join(home, "bin"),
				filepath.Join(home, "go", "bin"), filepath.Join(home, ".npm-global", "bin"),
				filepath.Join(home, "Downloads"), home)
		}
	}
	return dirs
}

// resolveNativeCliTop turns an npm shim (cli-top.cmd / cli-top.js symlink) into
// the real Go binary that the npm package downloads, so cli-top's own
// "next to the executable" config lookup matches ours.
func resolveNativeCliTop(p string) string {
	if p == "" {
		return ""
	}
	if resolved, err := filepath.EvalSymlinks(p); err == nil {
		p = resolved
	}
	lower := strings.ToLower(p)
	isShim := strings.HasSuffix(lower, ".cmd") || strings.HasSuffix(lower, ".ps1") ||
		strings.HasSuffix(lower, ".js") || strings.HasSuffix(lower, ".bat")
	if !isShim {
		// A plain "cli-top" sh shim written by npm on unix is a text file.
		if data, err := os.ReadFile(p); err == nil && len(data) < 4096 && bytes.HasPrefix(data, []byte("#!")) {
			isShim = true
		}
	}
	if !isShim {
		return p
	}
	dir := filepath.Dir(p)
	candidates := []string{
		filepath.Join(dir, "native", exeName("cli-top")),                                                       // .../npm/bin/cli-top.js
		filepath.Join(dir, "node_modules", "cli-top", "npm", "bin", "native", exeName("cli-top")),              // %APPDATA%\npm\cli-top.cmd
		filepath.Join(dir, "..", "lib", "node_modules", "cli-top", "npm", "bin", "native", exeName("cli-top")), // prefix/bin/cli-top
	}
	for _, c := range candidates {
		if fileExists(c) {
			return filepath.Clean(c)
		}
	}
	return p // fall back to the shim itself; it still works, just slower
}

// findCliTop returns the cli-top executable to run, or "" if none was found.
func findCliTop(pinned string) string {
	if pinned != "" {
		if fileExists(pinned) {
			return resolveNativeCliTop(pinned)
		}
		return ""
	}
	if p, err := exec.LookPath("cli-top"); err == nil {
		return resolveNativeCliTop(p)
	}
	names := []string{exeName("cli-top")}
	if runtime.GOOS == "windows" {
		names = append(names, "cli-top.cmd", "cli-top-windows-amd64.exe", "cli-top_windows_amd64.exe")
	} else {
		names = append(names, "cli-top-"+runtime.GOOS+"-"+runtime.GOARCH)
	}
	for _, dir := range extraSearchDirs() {
		for _, n := range names {
			c := filepath.Join(dir, n)
			if fileExists(c) {
				return resolveNativeCliTop(c)
			}
		}
	}
	return ""
}

// configCandidates mirrors cli-top's own lookup order (cwd, executable
// directory, user config dir, home). We cannot know the cwd the user ran
// cli-top from, so we also look in the usual terminal start folders.
func configCandidates(cliTop string, pinned string) []string {
	var out []string
	add := func(p string) {
		if p == "" {
			return
		}
		p = filepath.Clean(p)
		for _, e := range out {
			if e == p {
				return
			}
		}
		out = append(out, p)
	}
	add(pinned)
	if cliTop != "" {
		add(filepath.Join(filepath.Dir(cliTop), cliTopConfigName))
	}
	if d, err := os.UserConfigDir(); err == nil {
		add(filepath.Join(d, "cli-top", cliTopConfigName))
	}
	if home, err := os.UserHomeDir(); err == nil {
		add(filepath.Join(home, cliTopConfigName))
		add(filepath.Join(home, "Downloads", cliTopConfigName))
		add(filepath.Join(home, "Desktop", cliTopConfigName))
	}
	return out
}

// findConfig picks the pinned config if it exists, otherwise the most
// recently written candidate (the one cli-top is actually using).
func findConfig(cliTop string, pinned string) string {
	if pinned != "" {
		if fileExists(pinned) {
			return pinned
		}
		return ""
	}
	type cand struct {
		path string
		mod  time.Time
	}
	var found []cand
	for _, c := range configCandidates(cliTop, "") {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			found = append(found, cand{c, st.ModTime()})
		}
	}
	if len(found) == 0 {
		return ""
	}
	sort.SliceStable(found, func(i, j int) bool { return found[i].mod.After(found[j].mod) })
	return found[0].path
}

// parseEnvFile reads cli-top's viper/godotenv style KEY=value file. cli-top
// stores some values wrapped in an extra pair of quotes, so quotes are
// stripped defensively.
func parseEnvFile(path string) (map[string]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	vals := map[string]string{}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 4<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.ToUpper(strings.TrimSpace(k))
		vals[k] = cleanEnvValue(v)
	}
	return vals, sc.Err()
}

func cleanEnvValue(v string) string {
	v = strings.TrimSpace(v)
	for i := 0; i < 3; i++ {
		v = strings.TrimSpace(v)
		v = strings.TrimPrefix(v, `\`)
		v = strings.TrimSuffix(v, `\`)
		if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
			v = v[1 : len(v)-1]
			continue
		}
		v = strings.Trim(v, `"'\`)
	}
	return strings.TrimSpace(v)
}

// runCliTopLogin asks cli-top to validate/refresh its own session. Any
// portal-backed command does this; "profile" is the cheapest one. cli-top
// logs in with the credentials the user stored once via `cli-top login`.
func runCliTopLogin(cliTop, workDir string) (string, error) {
	if cliTop == "" {
		return "", fmt.Errorf("cli-top was not found")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, cliTop, "profile")
	// cli-top looks for its config in the working directory first, so run it
	// where the config we read lives. Without one, cli-top creates its config
	// in the user config directory regardless of the working directory.
	if workDir == "" {
		workDir, _ = os.UserHomeDir()
	}
	if st, err := os.Stat(workDir); err == nil && st.IsDir() {
		cmd.Dir = workDir
	}
	cmd.Env = append(os.Environ(), "NO_COLOR=1", "TERM=dumb")
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	cmd.Stdin = nil
	hideWindow(cmd)
	err := cmd.Run()
	text := stripANSI(out.String())
	if ctx.Err() == context.DeadlineExceeded {
		return text, fmt.Errorf("cli-top took too long to log in")
	}
	return text, err
}

func stripANSI(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b {
			// skip ESC [ ... letter  or ESC ] ... BEL
			if i+1 < len(s) && s[i+1] == '[' {
				j := i + 2
				for j < len(s) && !((s[j] >= 'A' && s[j] <= 'Z') || (s[j] >= 'a' && s[j] <= 'z')) {
					j++
				}
				i = j
				continue
			}
			if i+1 < len(s) && s[i+1] == ']' {
				j := i + 2
				for j < len(s) && s[j] != 0x07 {
					j++
				}
				i = j
				continue
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func tail(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) <= n {
		return s
	}
	return "…" + s[len(s)-n:]
}
