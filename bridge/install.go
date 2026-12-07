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

// Where Firefox looks for the host manifest (Windows uses the registry instead).
func manifestDirs() []string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		return []string{installDir()}
	case "darwin":
		return []string{filepath.Join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts")}
	default:
		return []string{
			filepath.Join(home, ".mozilla", "native-messaging-hosts"),
			// Firefox installed as a Flatpak reads its own copy of ~/.mozilla
			filepath.Join(home, ".var", "app", "org.mozilla.firefox", ".mozilla", "native-messaging-hosts"),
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
		fmt.Println("  (close Firefox and try again if it is running the old copy)")
		return 1
	}
	fmt.Println("✓ bridge installed at", target)

	manifest := map[string]any{
		"name":               hostName,
		"description":        "VTOP Widget bridge (reuses cli-top's VTOP session)",
		"path":               target,
		"type":               "stdio",
		"allowed_extensions": []string{extensionID},
	}
	data, _ := json.MarshalIndent(manifest, "", "  ")
	var written []string
	for _, md := range manifestDirs() {
		if err := os.MkdirAll(md, 0o755); err != nil {
			continue
		}
		mp := filepath.Join(md, hostName+".json")
		if err := os.WriteFile(mp, data, 0o644); err == nil {
			written = append(written, mp)
		}
	}
	if len(written) == 0 {
		fmt.Println("✗ could not write the Firefox host manifest")
		return 1
	}
	for _, mp := range written {
		fmt.Println("✓ Firefox manifest written:", mp)
	}
	if runtime.GOOS == "windows" {
		key := `HKCU\Software\Mozilla\NativeMessagingHosts\` + hostName
		cmd := exec.Command("reg", "add", key, "/ve", "/t", "REG_SZ", "/d", written[0], "/f")
		hideWindow(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			fmt.Println("✗ could not register with Firefox:", strings.TrimSpace(string(out)), err)
			return 1
		}
		fmt.Println("✓ registered with Firefox (", key, ")")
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
	fmt.Println("\nDone. Restart Firefox if the extension was already open.")
	return 0
}

func runUninstall() int {
	for _, md := range manifestDirs() {
		_ = os.Remove(filepath.Join(md, hostName+".json"))
	}
	if runtime.GOOS == "windows" {
		cmd := exec.Command("reg", "delete", `HKCU\Software\Mozilla\NativeMessagingHosts\`+hostName, "/f")
		hideWindow(cmd)
		_ = cmd.Run()
	}
	_ = os.Remove(savedPathsFile())
	fmt.Println("Unregistered from Firefox. You can delete", installDir())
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
