package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	hostName    = "vtop_bridge"
	extensionID = "vtop-widget@sandyyy888"
	// Fixed by the "key" in chrome/manifest.json, so it is the same on every computer.
	chromeExtensionID = "pflhhfiljmdbghchfaafmnedmjbmfpdl"
)

func installDir() string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			return filepath.Join(v, "VTOP-Widget")
		}
		return filepath.Join(home, "AppData", "Local", "VTOP-Widget")
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", "VTOP-Widget")
	default:
		if v := os.Getenv("XDG_DATA_HOME"); v != "" {
			return filepath.Join(v, "vtop-widget")
		}
		return filepath.Join(home, ".local", "share", "vtop-widget")
	}
}

// A browser the bridge registers with. Firefox and the Chromium family use
// different manifest fields, so each family gets its own manifest file.
type hostTarget struct {
	Browser  string
	Chromium bool
	Dir      string // macOS/Linux: where the browser looks for host manifests
	Needs    string // macOS/Linux: only register if this browser's profile folder exists
	RegKey   string // Windows: registry key pointing at the manifest
}

func hostTargets() []hostTarget {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		reg := func(browser, vendorPath string, chromium bool) hostTarget {
			return hostTarget{Browser: browser, Chromium: chromium, Dir: installDir(), RegKey: `HKCU\Software\` + vendorPath + `\NativeMessagingHosts\` + hostName}
		}
		return []hostTarget{
			reg("Firefox", `Mozilla`, false),
			reg("Chrome", `Google\Chrome`, true),
			reg("Edge", `Microsoft\Edge`, true),
			reg("Brave", `BraveSoftware\Brave-Browser`, true),
			reg("Chromium", `Chromium`, true),
		}
	case "darwin":
		as := filepath.Join(home, "Library", "Application Support")
		chromium := func(browser, folder string) hostTarget {
			return hostTarget{Browser: browser, Chromium: true, Dir: filepath.Join(as, folder, "NativeMessagingHosts"), Needs: filepath.Join(as, folder)}
		}
		return []hostTarget{
			{Browser: "Firefox", Dir: filepath.Join(as, "Mozilla", "NativeMessagingHosts")},
			chromium("Chrome", filepath.Join("Google", "Chrome")),
			chromium("Edge", "Microsoft Edge"),
			chromium("Brave", filepath.Join("BraveSoftware", "Brave-Browser")),
			chromium("Chromium", "Chromium"),
		}
	default:
		cfg := os.Getenv("XDG_CONFIG_HOME")
		if cfg == "" {
			cfg = filepath.Join(home, ".config")
		}
		chromium := func(browser, folder string) hostTarget {
			return hostTarget{Browser: browser, Chromium: true, Dir: filepath.Join(cfg, folder, "NativeMessagingHosts"), Needs: filepath.Join(cfg, folder)}
		}
		return []hostTarget{
			{Browser: "Firefox", Dir: filepath.Join(home, ".mozilla", "native-messaging-hosts")},
			// Firefox installed as a Flatpak reads its own copy of ~/.mozilla
			{Browser: "Firefox (Flatpak)", Dir: filepath.Join(home, ".var", "app", "org.mozilla.firefox", ".mozilla", "native-messaging-hosts"), Needs: filepath.Join(home, ".var", "app", "org.mozilla.firefox")},
			chromium("Chrome", "google-chrome"),
			chromium("Chromium", "chromium"),
			chromium("Edge", "microsoft-edge"),
			chromium("Brave", filepath.Join("BraveSoftware", "Brave-Browser")),
		}
	}
}

func (t hostTarget) manifestPath() string {
	if t.Chromium && runtime.GOOS == "windows" {
		return filepath.Join(t.Dir, hostName+".chromium.json")
	}
	return filepath.Join(t.Dir, hostName+".json")
}

func hostManifest(bridgePath string, chromium bool) []byte {
	m := map[string]any{
		"name":        hostName,
		"description": "VTOP Widget bridge (reuses cli-top's VTOP session)",
		"path":        bridgePath,
		"type":        "stdio",
	}
	if chromium {
		m["allowed_origins"] = []string{"chrome-extension://" + chromeExtensionID + "/"}
	} else {
		m["allowed_extensions"] = []string{extensionID}
	}
	data, _ := json.MarshalIndent(m, "", "  ")
	return data
}

// registerHosts writes the host manifests (and on Windows the registry keys)
// for every browser that is installed. It returns the browsers it registered.
func registerHosts(bridgePath string) (done []string, problems []string) {
	for _, t := range hostTargets() {
		if t.Needs != "" && runtime.GOOS != "windows" {
			if _, err := os.Stat(t.Needs); err != nil {
				continue
			}
		}
		if err := os.MkdirAll(t.Dir, 0o755); err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", t.Browser, err))
			continue
		}
		mp := t.manifestPath()
		if err := os.WriteFile(mp, hostManifest(bridgePath, t.Chromium), 0o644); err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", t.Browser, err))
			continue
		}
		if t.RegKey != "" {
			cmd := exec.Command("reg", "add", t.RegKey, "/ve", "/t", "REG_SZ", "/d", mp, "/f")
			hideWindow(cmd)
			if out, err := cmd.CombinedOutput(); err != nil {
				problems = append(problems, fmt.Sprintf("%s: %s %v", t.Browser, strings.TrimSpace(string(out)), err))
				continue
			}
		}
		done = append(done, t.Browser)
	}
	return done, problems
}

func unregisterHosts() {
	for _, t := range hostTargets() {
		_ = os.Remove(t.manifestPath())
		if t.RegKey != "" {
			cmd := exec.Command("reg", "delete", t.RegKey, "/f")
			hideWindow(cmd)
			_ = cmd.Run()
		}
	}
}

func savedPathsFile() string { return filepath.Join(installDir(), "bridge-settings.json") }

func loadSavedPaths() Paths {
	var p Paths
	data, err := os.ReadFile(savedPathsFile())
	if err == nil {
		_ = json.Unmarshal(data, &p)
	}
	return p
}

func copyFile(src, dst string) error {
	if same, _ := filepath.Abs(src); same != "" {
		if d, _ := filepath.Abs(dst); strings.EqualFold(d, same) {
			return nil
		}
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".new"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	_ = os.Remove(dst) // Windows rename cannot replace
	return os.Rename(tmp, dst)
}

func runInstall(args []string, interactive bool) int {
	var pinCli, pinCfg string
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--cli-top", "--clitop":
			if i+1 < len(args) {
				pinCli = args[i+1]
				i++
			}
		case "--config":
			if i+1 < len(args) {
				pinCfg = args[i+1]
				i++
			}
		}
	}
	fmt.Println("VTOP Widget bridge", version, "installer")
	fmt.Println(strings.Repeat("-", 40))

	self, err := os.Executable()
	if err != nil {
		fmt.Println("✗ cannot locate this program:", err)
		return 1
	}
	dir := installDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		fmt.Println("✗ cannot create", dir, ":", err)
		return 1
	}
	target := filepath.Join(dir, exeName("vtop-bridge"))
	if err := copyFile(self, target); err != nil {
		fmt.Println("✗ cannot copy the bridge to", target, ":", err)
		fmt.Println("  (close the browser and try again if it is running the old copy)")
		return 1
	}
	fmt.Println("✓ bridge installed at", target)

	browsers, problems := registerHosts(target)
	for _, p := range problems {
		fmt.Println("✗ could not register with", p)
	}
	if len(browsers) == 0 {
		fmt.Println("✗ could not register with any browser")
		return 1
	}
	fmt.Println("✓ registered with:", strings.Join(browsers, ", "))
	if runtime.GOOS != "windows" {
		fmt.Println("  (installed another browser later? run this again)")
	}

	// Find cli-top and its saved session.
	cli := findCliTop(pinCli)
	if cli == "" && interactive {
		fmt.Println("\n! cli-top was not found automatically.")
		fmt.Print("  Paste the full path to cli-top (or press Enter to skip): ")
		line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		line = strings.Trim(strings.TrimSpace(line), `"'`)
		if line != "" {
			pinCli = line
			cli = findCliTop(line)
		}
	}
	cfg := findConfig(cli, pinCfg)
	saved := Paths{}
	if pinCli != "" || cli != "" {
		saved.CliTop = cli
	}
	if cfg != "" {
		saved.Config = cfg
	}
	if b, err := json.MarshalIndent(saved, "", "  "); err == nil {
		_ = os.WriteFile(savedPathsFile(), b, 0o600)
	}

	fmt.Println()
	if cli != "" {
		fmt.Println("✓ cli-top found:", cli)
	} else {
		fmt.Println("✗ cli-top NOT found. Install it from https://cli-top.acmvit.in, then run this installer again")
		fmt.Println("  (or set its path later in the extension's Settings tab).")
	}
	if cfg != "" {
		fmt.Println("✓ cli-top login found:", cfg)
	} else {
		fmt.Println("! cli-top has no saved login yet. Open a terminal and run ONCE:")
		fmt.Println("      cli-top login")
		fmt.Println("      cli-top profile      (checks the login works)")
	}
	fmt.Println("\nDone. Restart your browser if the extension was already open.")
	return 0
}

func runUninstall() int {
	unregisterHosts()
	_ = os.Remove(savedPathsFile())
	fmt.Println("Unregistered from all browsers. You can delete", installDir())
	return 0
}

func runDoctor() int {
	sess := newSession()
	sess.configure(Paths{})
	fmt.Println("vtop-bridge", version)
	fmt.Println("install dir :", installDir())
	info := sess.status(true)
	keys := []string{"cliTopPath", "configPath", "regNo", "hasSession", "live", "liveError"}
	for _, k := range keys {
		if v, ok := info[k]; ok && fmt.Sprint(v) != "" {
			fmt.Printf("%-11s : %v\n", k, v)
		}
	}
	if live, _ := info["live"].(bool); live {
		fmt.Println("\n✓ Everything works: the extension can read VTOP.")
		return 0
	}
	fmt.Println("\n✗ The extension cannot read VTOP yet — see the error above.")
	return 1
}
