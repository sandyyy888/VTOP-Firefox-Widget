// vtop-bridge is the native-messaging helper (Firefox, Chrome, Edge) for the VTOP Widget
// extension. It never sees or stores your VTOP password: it reuses the VTOP
// session that ACM-VIT's cli-top keeps in its config file, and when that
// session expires it asks cli-top to log in again with the credentials you
// gave cli-top once (`cli-top login`).
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

const version = "1.0.0"

type request struct {
	ID       int               `json:"id"`
	Op       string            `json:"op"`
	Method   string            `json:"method,omitempty"`
	Path     string            `json:"path,omitempty"`
	Form     map[string]string `json:"form,omitempty"`
	Paths    Paths             `json:"paths,omitempty"`
	Live     bool              `json:"live,omitempty"`
	Folder   string            `json:"folder,omitempty"`
	FileName string            `json:"fileName,omitempty"`
	Open     bool              `json:"open,omitempty"`
}

type response struct {
	ID        int            `json:"id"`
	OK        bool           `json:"ok"`
	Error     string         `json:"error,omitempty"`
	ErrorKind string         `json:"errorKind,omitempty"`
	Status    int            `json:"status,omitempty"`
	Body      string         `json:"body,omitempty"`
	Encoding  string         `json:"encoding,omitempty"`
	RegNo     string         `json:"regNo,omitempty"`
	File      string         `json:"file,omitempty"`
	Info      map[string]any `json:"info,omitempty"`
	Version   string         `json:"version"`
}

func main() {
	args := os.Args[1:]
	if len(args) > 0 {
		switch strings.TrimLeft(strings.ToLower(args[0]), "-") {
		case "install":
			os.Exit(runInstall(args[1:], false))
		case "uninstall":
			os.Exit(runUninstall())
		case "doctor", "status":
			os.Exit(runDoctor())
		case "version":
			fmt.Println("vtop-bridge", version)
			return
		case "help", "h":
			printHelp()
			return
		}
	}
	if isLaunchedByBrowser(args) {
		serve(os.Stdin, os.Stdout)
		return
	}
	// Double-clicked (or run with no arguments in a terminal): install.
	code := runInstall(nil, true)
	waitForEnter()
	os.Exit(code)
}

func printHelp() {
	fmt.Print(`vtop-bridge ` + version + ` — helper for the VTOP Widget browser extension

  vtop-bridge install [--cli-top PATH] [--config PATH]   register with Firefox, Chrome, Edge, Brave
  vtop-bridge doctor                                      check cli-top + VTOP session
  vtop-bridge uninstall                                   unregister from all browsers

Running it with no arguments (e.g. double-clicking it) installs it.
`)
}

// Firefox starts native hosts with the manifest path and the extension ID as
// arguments; Chrome and Edge with "chrome-extension://<id>/" (and on Windows
// --parent-window=N). Both connect stdin/stdout to pipes.
func isLaunchedByBrowser(args []string) bool {
	for _, a := range args {
		if strings.HasSuffix(strings.ToLower(a), ".json") || strings.Contains(a, "@") || strings.HasPrefix(a, "chrome-extension://") {
			return true
		}
	}
	st, err := os.Stdin.Stat()
	if err != nil {
		return true
	}
	return st.Mode()&os.ModeCharDevice == 0
}

func serve(in io.Reader, out io.Writer) { serveWith(in, out, true) }

// serveSync handles requests one at a time (used by tests for determinism).
func serveSync(in io.Reader, out io.Writer) { serveWith(in, out, false) }

func serveWith(in io.Reader, out io.Writer, concurrent bool) {
	sess := newSession()
	w := &messageWriter{w: out}
	r := bufio.NewReaderSize(in, 64*1024)
	for {
		raw, err := readMessage(r)
		if err != nil {
			return // the browser closed the port
		}
		var req request
		if err := json.Unmarshal(raw, &req); err != nil {
			_ = w.write(response{OK: false, ErrorKind: kindBadRequest, Error: "malformed request", Version: version})
			continue
		}
		run := func(req request) {
			resp := handle(sess, req)
			resp.ID = req.ID
			resp.Version = version
			if err := w.write(resp); err != nil {
				_ = w.write(response{ID: req.ID, OK: false, ErrorKind: kindTooLarge, Error: err.Error(), Version: version})
			}
		}
		if concurrent {
			go run(req)
		} else {
			run(req)
		}
	}
}

func fail(err error) response {
	var be *bridgeError
	if errors.As(err, &be) {
		return response{OK: false, ErrorKind: be.Kind, Error: be.Msg}
	}
	return response{OK: false, ErrorKind: kindVtop, Error: err.Error()}
}

func handle(sess *Session, req request) (resp response) {
	defer func() {
		if r := recover(); r != nil {
			resp = response{OK: false, ErrorKind: kindVtop, Error: fmt.Sprintf("bridge crashed: %v", r)}
		}
	}()
	sess.configure(req.Paths)
	switch req.Op {
	case "ping":
		return response{OK: true, Info: sess.status(req.Live)}
	case "fetch":
		method := strings.ToUpper(req.Method)
		if method != http.MethodGet {
			method = http.MethodPost
		}
		res, regNo, err := sess.Do(method, req.Path, req.Form)
		if err != nil {
			return fail(err)
		}
		enc, err := packBody(res.Body)
		if err != nil {
			return fail(err)
		}
		return response{OK: true, Status: res.Status, Body: enc, Encoding: "gzip+base64", RegNo: regNo}
	case "download":
		return download(sess, req)
	case "relogin":
		sess.mu.Lock()
		err := sess.loginLocked()
		sess.mu.Unlock()
		if err != nil {
			return fail(err)
		}
		return response{OK: true, Info: sess.status(false)}
	case "openFolder":
		dir := downloadRoot()
		_ = os.MkdirAll(dir, 0o755)
		if err := openPath(dir); err != nil {
			return fail(err)
		}
		return response{OK: true, File: dir}
	default:
		return response{OK: false, ErrorKind: kindBadRequest, Error: "unknown op " + req.Op}
	}
}

func packBody(body []byte) (string, error) {
	var buf bytes.Buffer
	zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if _, err := zw.Write(body); err != nil {
		return "", err
	}
	if err := zw.Close(); err != nil {
		return "", err
	}
	enc := base64.StdEncoding.EncodeToString(buf.Bytes())
	if len(enc) > maxOutgoingMessage-4096 {
		return "", berr(kindTooLarge, "VTOP page is too large to pass to the browser (%d KB compressed)", len(enc)/1024)
	}
	return enc, nil
}

// ---------- downloads (DA question papers) ----------

var unsafeName = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]+`)

var validExt = regexp.MustCompile(`^\.[a-z0-9]{1,5}$`)

// hasExt reports whether name already ends in a real file extension
// ("Report v1.2 final" does not; "notes.pdf" does).
func hasExt(name string) bool { return validExt.MatchString(strings.ToLower(filepath.Ext(name))) }

func sanitize(name string) string {
	name = unsafeName.ReplaceAllString(name, "_")
	name = strings.Trim(strings.TrimSpace(name), ". ")
	if len(name) > 120 {
		name = name[:120]
	}
	if name == "" {
		name = "file"
	}
	return name
}

func downloadRoot() string {
	home, err := os.UserHomeDir()
	if err != nil {
		home = os.TempDir()
	}
	return filepath.Join(home, "Downloads", "VTOP Widget")
}

func download(sess *Session, req request) response {
	res, _, err := sess.Do(http.MethodPost, req.Path, req.Form)
	if err != nil {
		return fail(err)
	}
	ctype := strings.ToLower(res.Header.Get("Content-Type"))
	if strings.Contains(ctype, "text/html") && !bytes.HasPrefix(bytes.TrimSpace(res.Body), []byte("%PDF")) {
		return response{OK: false, ErrorKind: kindVtop, Error: "VTOP did not return a file (no question paper uploaded, or VTOP refused the download)"}
	}
	name := sanitize(req.FileName)
	if !hasExt(name) {
		ext := ""
		if _, params, err := mime.ParseMediaType(res.Header.Get("Content-Disposition")); err == nil {
			if e := strings.ToLower(filepath.Ext(params["filename"])); validExt.MatchString(e) {
				ext = e
			}
		}
		if ext == "" {
			ext = guessExt(ctype, res.Body)
		}
		name += ext
	}
	parts := []string{downloadRoot()}
	for _, seg := range strings.Split(req.Folder, "/") {
		if s := sanitize(seg); s != "file" {
			parts = append(parts, s)
		}
	}
	dir := filepath.Join(parts...)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fail(err)
	}
	target := filepath.Join(dir, name)
	if err := os.WriteFile(target, res.Body, 0o644); err != nil {
		return fail(err)
	}
	if req.Open {
		_ = openPath(target)
	}
	return response{OK: true, File: target}
}

func guessExt(ctype string, body []byte) string {
	switch {
	case bytes.HasPrefix(body, []byte("%PDF")):
		return ".pdf"
	case bytes.HasPrefix(body, []byte("PK\x03\x04")):
		if strings.Contains(ctype, "word") {
			return ".docx"
		}
		if strings.Contains(ctype, "presentation") {
			return ".pptx"
		}
		if strings.Contains(ctype, "sheet") {
			return ".xlsx"
		}
		return ".zip"
	case bytes.HasPrefix(body, []byte{0xD0, 0xCF, 0x11, 0xE0}):
		return ".doc"
	case bytes.HasPrefix(body, []byte{0xFF, 0xD8, 0xFF}):
		return ".jpg"
	case bytes.HasPrefix(body, []byte("\x89PNG")):
		return ".png"
	}
	if exts, _ := mime.ExtensionsByType(strings.Split(ctype, ";")[0]); len(exts) > 0 {
		return exts[0]
	}
	return ".bin"
}

func openPath(p string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer.exe", p)
	case "darwin":
		cmd = exec.Command("open", p)
	default:
		cmd = exec.Command("xdg-open", p)
	}
	hideWindow(cmd)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func waitForEnter() {
	fmt.Print("\nPress Enter to close this window...")
	done := make(chan struct{})
	go func() {
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Minute):
	}
}
