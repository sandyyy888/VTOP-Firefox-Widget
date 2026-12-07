package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const defaultVtopBase = "https://vtop.vit.ac.in"

// vtopBase can be pointed at a local mock server for automated tests only.
func vtopBase() string {
	if v := strings.TrimRight(os.Getenv("VTOP_BRIDGE_TEST_BASE_URL"), "/"); v != "" {
		return v
	}
	return defaultVtopBase
}

// reloginCooldown stops a broken VTOP from making us run cli-top in a loop:
// if a session cli-top opened seconds ago is already rejected, give up for now.
func reloginCooldown() time.Duration {
	if v := os.Getenv("VTOP_BRIDGE_TEST_COOLDOWN_MS"); v != "" {
		if ms, err := strconv.Atoi(v); err == nil {
			return time.Duration(ms) * time.Millisecond
		}
	}
	return 15 * time.Second
}

// Error kinds understood by the extension.
const (
	kindNoCliTop     = "no_clitop"     // cli-top binary not found
	kindNoConfig     = "no_config"     // cli-top never logged in on this machine
	kindLoginFailed  = "login_failed"  // cli-top ran but could not open a session
	kindNetwork      = "network"       // VTOP unreachable / timed out
	kindVtop         = "vtop_error"    // VTOP answered with an error status
	kindBadRequest   = "bad_request"   // the extension asked for something not allowed
	kindTooLarge     = "too_large"     // response cannot fit in a native message
	kindSessionStuck = "session_stuck" // fresh session still rejected
)

type bridgeError struct {
	Kind string
	Msg  string
}

func (e *bridgeError) Error() string { return e.Msg }

func berr(kind, format string, a ...any) *bridgeError {
	return &bridgeError{Kind: kind, Msg: fmt.Sprintf(format, a...)}
}

type cookies struct {
	JSESSIONID string
	SERVERID   string
	CSRF       string
	RegNo      string
}

func (c cookies) valid() bool { return c.JSESSIONID != "" && c.CSRF != "" }

type Session struct {
	mu         sync.Mutex
	paths      Paths
	cliTop     string
	configPath string
	ck         cookies
	generation int
	lastLogin  time.Time
	client     *http.Client
}

func newSession() *Session {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.MaxIdleConnsPerHost = 8
	return &Session{client: &http.Client{
		Transport: tr,
		Timeout:   60 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse // a redirect means "go log in" on VTOP
		},
	}}
}

// configure applies (possibly changed) user paths; it is cheap and called on every request.
func (s *Session) configure(p Paths) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p == s.paths && s.cliTop != "" && s.configPath != "" {
		return
	}
	s.paths = p
	s.cliTop = findCliTop(p.CliTop)
	if s.cliTop == "" && p.CliTop == "" {
		if saved := loadSavedPaths(); saved.CliTop != "" {
			s.cliTop = findCliTop(saved.CliTop)
		}
	}
	cfg := p.Config
	if cfg == "" {
		if saved := loadSavedPaths(); saved.Config != "" && fileExists(saved.Config) {
			cfg = saved.Config
		}
	}
	s.configPath = findConfig(s.cliTop, cfg)
}

func (s *Session) readConfigLocked() error {
	if s.configPath == "" {
		s.configPath = findConfig(s.cliTop, s.paths.Config)
	}
	if s.configPath == "" {
		return berr(kindNoConfig, "cli-top has no saved login on this computer")
	}
	vals, err := parseEnvFile(s.configPath)
	if err != nil {
		return berr(kindNoConfig, "could not read %s: %v", s.configPath, err)
	}
	s.ck = cookies{
		JSESSIONID: vals["JSESSIONID"],
		SERVERID:   vals["SERVERID"],
		CSRF:       vals["CSRF"],
		RegNo:      vals["REGNO"],
	}
	return nil
}

// current returns the cookies to use plus the generation they belong to.
func (s *Session) current() (cookies, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ck.valid() || s.ck.RegNo == "" {
		_ = s.readConfigLocked() // a missing file just means cli-top has to log in first
		if !s.ck.valid() || s.ck.RegNo == "" {
			if err := s.loginLocked(); err != nil {
				return cookies{}, s.generation, err
			}
		}
	}
	return s.ck, s.generation, nil
}

// recover is called when VTOP says the session is gone. Only one goroutine
// actually re-logs in; the others reuse its result.
func (s *Session) recover(usedGeneration int) (cookies, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.generation != usedGeneration && s.ck.valid() {
		return s.ck, s.generation, nil
	}
	old := s.ck
	// The user may have run cli-top by hand since we loaded the file.
	if err := s.readConfigLocked(); err == nil && s.ck.valid() && s.ck.JSESSIONID != old.JSESSIONID {
		s.generation++
		return s.ck, s.generation, nil
	}
	if err := s.loginLocked(); err != nil {
		return cookies{}, s.generation, err
	}
	return s.ck, s.generation, nil
}

func (s *Session) loginLocked() error {
	if s.cliTop == "" {
		s.cliTop = findCliTop(s.paths.CliTop)
	}
	if s.cliTop == "" {
		return berr(kindNoCliTop, "cli-top was not found. Install it from cli-top.acmvit.in or set its path in Settings")
	}
	if !s.lastLogin.IsZero() && time.Since(s.lastLogin) < reloginCooldown() {
		return berr(kindSessionStuck, "VTOP rejected a session cli-top opened moments ago; try again in a minute")
	}
	before := s.ck.JSESSIONID
	workDir := ""
	if s.configPath != "" {
		workDir = filepath.Dir(s.configPath)
	} else if s.paths.Config != "" {
		workDir = filepath.Dir(s.paths.Config)
	}
	output, runErr := runCliTopLogin(s.cliTop, workDir)
	s.lastLogin = time.Now()
	if s.configPath == "" || !fileExists(s.configPath) {
		s.configPath = findConfig(s.cliTop, s.paths.Config)
	}
	if err := s.readConfigLocked(); err != nil {
		return berr(kindNoConfig, "cli-top has no saved login. Open a terminal once and run:  cli-top login   (cli-top said: %s)", tail(output, 300))
	}
	if !s.ck.valid() || s.ck.RegNo == "" {
		return berr(kindLoginFailed, "cli-top could not log in to VTOP: %s", describeCliTopFailure(output, runErr))
	}
	if s.ck.JSESSIONID == before && before != "" {
		// cli-top considered its session valid but VTOP rejected ours; nothing new to try.
		lower := strings.ToLower(output)
		if strings.Contains(lower, "unable to log in") || strings.Contains(lower, "invalid") || strings.Contains(lower, "captcha") {
			return berr(kindLoginFailed, "cli-top could not log in to VTOP: %s", describeCliTopFailure(output, runErr))
		}
	}
	s.generation++
	return nil
}

func describeCliTopFailure(output string, err error) string {
	lower := strings.ToLower(output)
	switch {
	case strings.Contains(lower, "invalid loginid/password"), strings.Contains(lower, "invalid username/password"), strings.Contains(lower, "invalid credentials"):
		return "VTOP says the username/password stored in cli-top is wrong. Run  cli-top login  again."
	case strings.Contains(lower, "maximum fail attempts"):
		return "VTOP locked the account after too many failed logins. Reset the password on VTOP, then run  cli-top login."
	case strings.Contains(lower, "please login"), strings.Contains(lower, "stored credentials are invalid"):
		return "cli-top has no valid saved credentials. Run  cli-top login  once in a terminal."
	case strings.Contains(lower, "captcha"):
		return "cli-top could not get past VTOP's login step this time. Try again in a few minutes."
	case strings.Contains(lower, "decommissioned"):
		return "this cli-top version was decommissioned by ACM-VIT. Update cli-top (cli-top --update)."
	}
	msg := tail(output, 300)
	if msg == "" && err != nil {
		msg = err.Error()
	}
	if msg == "" {
		msg = "no output"
	}
	return msg
}

var loginMarkers = [][]byte{
	[]byte("Session Timed Out"),
	[]byte("HTTP Status 404"),
	[]byte("id=\"captchaBlock\""),
	[]byte("name=\"captchaStr\""),
	[]byte("id=\"vtopLoginForm\""),
	[]byte("You are logged out"),
}

func looksLoggedOut(status int, header http.Header, body []byte) bool {
	if status == http.StatusNotFound || status == http.StatusUnauthorized || status == http.StatusForbidden {
		return true
	}
	if status >= 300 && status < 400 {
		loc := strings.ToLower(header.Get("Location"))
		return loc == "" || strings.Contains(loc, "login") || strings.Contains(loc, "open/page") || strings.Contains(loc, "/vtop/")
	}
	for _, m := range loginMarkers {
		if bytes.Contains(body, m) {
			return true
		}
	}
	return false
}

var safePath = regexp.MustCompile(`^/vtop/[A-Za-z0-9_\-./]*$`)

func validatePath(p string) error {
	if !safePath.MatchString(p) || strings.Contains(p, "..") || strings.Contains(p, "//") {
		return berr(kindBadRequest, "refusing to request %q", p)
	}
	return nil
}

type vtopResponse struct {
	Status int
	Header http.Header
	Body   []byte
}

// Do performs an authenticated request, transparently re-logging in once.
func (s *Session) Do(method, path string, form map[string]string) (*vtopResponse, string, error) {
	if err := validatePath(path); err != nil {
		return nil, "", err
	}
	ck, gen, err := s.current()
	if err != nil {
		return nil, "", err
	}
	lastStatus := 0
	for attempt := 0; attempt < 2; attempt++ {
		resp, err := s.send(method, path, form, ck)
		if err != nil {
			return nil, ck.RegNo, err
		}
		lastStatus = resp.Status
		if !looksLoggedOut(resp.Status, resp.Header, resp.Body) {
			if resp.Status >= 400 {
				return resp, ck.RegNo, berr(kindVtop, "VTOP answered %d for %s", resp.Status, path)
			}
			return resp, ck.RegNo, nil
		}
		if attempt == 1 {
			break
		}
		ck, gen, err = s.recover(gen)
		if err != nil {
			return nil, "", err
		}
	}
	if lastStatus == http.StatusNotFound {
		return nil, ck.RegNo, berr(kindVtop, "VTOP answered 404 (not found) for %s even with a fresh session; VTOP may have changed this page", path)
	}
	return nil, ck.RegNo, berr(kindSessionStuck, "VTOP keeps rejecting the session even after cli-top logged in again")
}

func (s *Session) send(method, path string, form map[string]string, ck cookies) (*vtopResponse, error) {
	vals := url.Values{}
	for k, v := range form {
		vals.Set(k, v)
	}
	vals.Set("authorizedID", ck.RegNo)
	vals.Set("_csrf", ck.CSRF)
	base := vtopBase()
	var body io.Reader
	target := base + path
	if method == http.MethodGet {
		if len(form) > 0 {
			target += "?" + vals.Encode()
		}
	} else {
		method = http.MethodPost
		body = strings.NewReader(vals.Encode())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, berr(kindBadRequest, "%v", err)
	}
	setVtopHeaders(req, base)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	cookie := "JSESSIONID=" + ck.JSESSIONID
	if ck.SERVERID != "" {
		cookie = "SERVERID=" + ck.SERVERID + "; " + cookie
	}
	req.Header.Set("Cookie", cookie)

	resp, err := s.client.Do(req)
	if err != nil {
		var netErr interface{ Timeout() bool }
		if errors.As(err, &netErr) && netErr.Timeout() {
			return nil, berr(kindNetwork, "VTOP did not respond in time (it is often slow or down; will retry later)")
		}
		return nil, berr(kindNetwork, "could not reach VTOP: %v", err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return nil, berr(kindNetwork, "VTOP connection dropped: %v", err)
	}
	return &vtopResponse{Status: resp.StatusCode, Header: resp.Header, Body: data}, nil
}

func setVtopHeaders(req *http.Request, base string) {
	h := req.Header
	h.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	h.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	h.Set("Accept-Language", "en-US,en;q=0.9")
	h.Set("Origin", base)
	h.Set("Referer", base+"/vtop/content")
	h.Set("Sec-Fetch-Site", "same-origin")
	h.Set("Sec-Fetch-Mode", "cors")
	h.Set("Sec-Fetch-Dest", "empty")
	h.Set("X-Requested-With", "XMLHttpRequest")
}

// status gathers diagnostics for the Settings page; checkLive also confirms the
// session works by loading VTOP's home page.
func (s *Session) status(checkLive bool) map[string]any {
	s.mu.Lock()
	info := map[string]any{
		"cliTopPath": s.cliTop,
		"configPath": s.configPath,
	}
	if s.configPath != "" && !s.ck.valid() {
		_ = s.readConfigLocked()
	}
	info["hasSession"] = s.ck.valid()
	info["regNo"] = s.ck.RegNo
	s.mu.Unlock()
	if checkLive {
		resp, regNo, err := s.Do(http.MethodGet, "/vtop/init/page", nil)
		if err != nil {
			info["live"] = false
			if be, ok := err.(*bridgeError); ok {
				info["liveErrorKind"] = be.Kind
			}
			info["liveError"] = err.Error()
		} else {
			info["live"] = true
			info["regNo"] = regNo
			info["liveStatus"] = resp.Status
		}
		s.mu.Lock()
		info["cliTopPath"] = s.cliTop
		info["configPath"] = s.configPath
		s.mu.Unlock()
	}
	return info
}
