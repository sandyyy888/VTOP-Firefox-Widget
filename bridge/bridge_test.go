package main

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestCleanEnvValue(t *testing.T) {
	cases := map[string]string{
		`"abc"`:          "abc",
		`"\"abc\""`:      "abc",
		`'abc'`:          "abc",
		` abc `:          "abc",
		`"\"7f-1a-c3\""`: "7f-1a-c3",
	}
	for in, want := range cases {
		if got := cleanEnvValue(in); got != want {
			t.Errorf("cleanEnvValue(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestParseEnvFile(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, cliTopConfigName)
	os.WriteFile(p, []byte("csrf=\"\\\"tok-1\\\"\"\nJSESSIONID=\"ABC\"\n# c\nREGNO=\"\"23BME0001\"\"\n"), 0o600)
	v, err := parseEnvFile(p)
	if err != nil {
		t.Fatal(err)
	}
	if v["CSRF"] != "tok-1" || v["JSESSIONID"] != "ABC" || v["REGNO"] != "23BME0001" {
		t.Fatalf("unexpected %#v", v)
	}
}

func TestValidatePath(t *testing.T) {
	ok := []string{"/vtop/processViewStudentAttendance", "/vtop/examinations/doDownloadQuestion/"}
	bad := []string{"/etc/passwd", "/vtop/../x", "https://evil/vtop/x", "/vtop//x", "/vtop/a?b=c"}
	for _, p := range ok {
		if validatePath(p) != nil {
			t.Errorf("%s should be allowed", p)
		}
	}
	for _, p := range bad {
		if validatePath(p) == nil {
			t.Errorf("%s should be refused", p)
		}
	}
}

// writeFakeCliTop creates a script that behaves like `cli-top profile`:
// it writes a fresh session into cli-top-config.env in its working dir.
func writeFakeCliTop(t *testing.T, dir string) string {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fake")
	}
	p := filepath.Join(dir, "cli-top")
	script := "#!/bin/sh\necho profile ok\ncat > cli-top-config.env <<'X'\nJSESSIONID=\"\\\"good\\\"\"\nSERVERID=\"\\\"s1\\\"\"\nCSRF=\"\\\"csrf-good\\\"\"\nREGNO=\"\\\"23BME0001\\\"\"\nX\n"
	if err := os.WriteFile(p, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func fakeVtop(t *testing.T) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, _ := r.Cookie("JSESSIONID")
		r.ParseForm()
		if c == nil || c.Value != "good" || r.Form.Get("_csrf") != "csrf-good" && r.Method == http.MethodPost {
			w.Write([]byte("<html>Session Timed Out</html>"))
			return
		}
		switch r.URL.Path {
		case "/vtop/init/page":
			w.Write([]byte(`<script>let id = "23BME0001";</script>`))
		case "/vtop/processViewStudentAttendance":
			if r.Form.Get("authorizedID") != "23BME0001" || r.Form.Get("semesterSubId") != "VL1" {
				http.Error(w, "bad form", 400)
				return
			}
			w.Write([]byte("<table id=\"AttendanceDetailDataTable\"></table>"))
		case "/vtop/examinations/doDownloadQuestion/":
			w.Header().Set("Content-Type", "application/pdf")
			w.Write([]byte("%PDF-1.4 fake"))
		default:
			w.WriteHeader(404)
			w.Write([]byte("HTTP Status 404"))
		}
	}))
}

func TestExpiredSessionIsRefreshedThroughCliTop(t *testing.T) {
	srv := fakeVtop(t)
	defer srv.Close()
	t.Setenv("VTOP_BRIDGE_TEST_BASE_URL", srv.URL)
	home := t.TempDir()
	t.Setenv("HOME", home)
	dir := t.TempDir()
	cli := writeFakeCliTop(t, dir)
	cfg := filepath.Join(dir, cliTopConfigName)
	// stale session on disk
	os.WriteFile(cfg, []byte("JSESSIONID=\"old\"\nCSRF=\"old\"\nREGNO=\"23BME0001\"\n"), 0o600)

	s := newSession()
	s.configure(Paths{CliTop: cli, Config: cfg})
	res, regNo, err := s.Do("POST", "/vtop/processViewStudentAttendance", map[string]string{"semesterSubId": "VL1"})
	if err != nil {
		t.Fatalf("Do: %v", err)
	}
	if regNo != "23BME0001" || !strings.Contains(string(res.Body), "AttendanceDetailDataTable") {
		t.Fatalf("unexpected response %q %q", regNo, res.Body)
	}
	if s.generation != 1 {
		t.Fatalf("expected exactly one re-login, generation=%d", s.generation)
	}
	// a second request reuses the session without running cli-top again
	if _, _, err := s.Do("GET", "/vtop/init/page", nil); err != nil || s.generation != 1 {
		t.Fatalf("second request: %v gen=%d", err, s.generation)
	}
	// unknown page => 404 reported as a VTOP error, not an endless relogin
	s.lastLogin = s.lastLogin.Add(-1e12)
	_, _, err = s.Do("POST", "/vtop/doesNotExist", nil)
	if be, ok := err.(*bridgeError); !ok || (be.Kind != kindVtop && be.Kind != kindSessionStuck) {
		t.Fatalf("expected vtop error, got %v", err)
	}
}

func TestNoCliTopGivesClearError(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	t.Setenv("XDG_DATA_HOME", filepath.Join(home, ".data"))
	s := newSession()
	s.configure(Paths{CliTop: filepath.Join(home, "missing-cli-top")})
	_, _, err := s.Do("POST", "/vtop/x", nil)
	if be, ok := err.(*bridgeError); !ok || be.Kind != kindNoCliTop {
		t.Fatalf("expected no_clitop, got %v", err)
	}
}

func frame(t *testing.T, v any) []byte {
	data, _ := json.Marshal(v)
	var b bytes.Buffer
	l := uint32(len(data))
	b.Write([]byte{byte(l), byte(l >> 8), byte(l >> 16), byte(l >> 24)})
	b.Write(data)
	return b.Bytes()
}

func TestServeProtocolEndToEnd(t *testing.T) {
	srv := fakeVtop(t)
	defer srv.Close()
	t.Setenv("VTOP_BRIDGE_TEST_BASE_URL", srv.URL)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	dir := t.TempDir()
	cli := writeFakeCliTop(t, dir)
	paths := Paths{CliTop: cli, Config: filepath.Join(dir, cliTopConfigName)}

	var in bytes.Buffer
	in.Write(frame(t, request{ID: 1, Op: "fetch", Path: "/vtop/processViewStudentAttendance", Form: map[string]string{"semesterSubId": "VL1"}, Paths: paths}))
	in.Write(frame(t, request{ID: 2, Op: "download", Path: "/vtop/examinations/doDownloadQuestion/", Form: map[string]string{"code": "1"}, Folder: "DA/BMEE301L Design", FileName: "DA 1: Gears", Paths: paths}))
	in.Write(frame(t, request{ID: 3, Op: "fetch", Path: "/etc/passwd", Paths: paths}))
	var out bytes.Buffer
	serveSync(&in, &out)

	got := map[int]response{}
	for out.Len() > 0 {
		raw, err := readMessage(&out)
		if err != nil {
			t.Fatal(err)
		}
		var r response
		json.Unmarshal(raw, &r)
		got[r.ID] = r
	}
	r1 := got[1]
	if !r1.OK {
		t.Fatalf("fetch failed: %+v", r1)
	}
	gz, _ := base64.StdEncoding.DecodeString(r1.Body)
	zr, _ := gzip.NewReader(bytes.NewReader(gz))
	html, _ := io.ReadAll(zr)
	if !strings.Contains(string(html), "AttendanceDetailDataTable") {
		t.Fatalf("body %q", html)
	}
	r2 := got[2]
	if !r2.OK || !strings.HasSuffix(r2.File, filepath.Join("DA", "BMEE301L Design", "DA 1_ Gears.pdf")) {
		t.Fatalf("download: %+v", r2)
	}
	if b, _ := os.ReadFile(r2.File); !bytes.HasPrefix(b, []byte("%PDF")) {
		t.Fatalf("file content wrong")
	}
	if got[3].OK || got[3].ErrorKind != kindBadRequest {
		t.Fatalf("path traversal not refused: %+v", got[3])
	}
}

func TestRegistersWithInstalledBrowsersOnly(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("paths checked are the Linux ones")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	os.MkdirAll(filepath.Join(home, ".config", "google-chrome"), 0o755) // Chrome installed, Edge not
	done, problems := registerHosts("/opt/vtop-bridge")
	if len(problems) > 0 {
		t.Fatal(problems)
	}
	if strings.Join(done, ",") != "Firefox,Chrome" {
		t.Fatalf("registered with %v", done)
	}
	var ff, cr map[string]any
	b, _ := os.ReadFile(filepath.Join(home, ".mozilla", "native-messaging-hosts", "vtop_bridge.json"))
	json.Unmarshal(b, &ff)
	b, _ = os.ReadFile(filepath.Join(home, ".config", "google-chrome", "NativeMessagingHosts", "vtop_bridge.json"))
	json.Unmarshal(b, &cr)
	if ff["allowed_extensions"].([]any)[0] != extensionID || ff["allowed_origins"] != nil {
		t.Fatalf("firefox manifest %v", ff)
	}
	if cr["allowed_origins"].([]any)[0] != "chrome-extension://"+chromeExtensionID+"/" || cr["path"] != "/opt/vtop-bridge" {
		t.Fatalf("chrome manifest %v", cr)
	}
	if _, err := os.Stat(filepath.Join(home, ".config", "microsoft-edge")); err == nil {
		t.Fatal("must not create folders for browsers that are not installed")
	}
	unregisterHosts()
	if _, err := os.Stat(filepath.Join(home, ".config", "google-chrome", "NativeMessagingHosts", "vtop_bridge.json")); err == nil {
		t.Fatal("uninstall left the Chrome manifest")
	}
}

func TestChromeLaunchIsHostMode(t *testing.T) {
	if !isLaunchedByBrowser([]string{"chrome-extension://" + chromeExtensionID + "/", "--parent-window=0"}) {
		t.Fatal("Chrome launch not recognised")
	}
}
