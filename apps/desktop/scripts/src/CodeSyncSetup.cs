using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class CodeSyncSetup {
    [DllImport("kernel32.dll")]
    private static extern bool AttachConsole(int dwProcessId);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();
    private const int ATTACH_PARENT_PROCESS = -1;

    private static string logFile = null;

    private static void EnableHighDpi() {
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch { }
        try {
            SetProcessDPIAware();
        } catch { }
    }

    [STAThread]
    static void Main(string[] args) {
        EnableHighDpi();
        bool isSilent = false;
        bool noLaunch = false;
        bool noRegistration = false;
        string customTargetDir = null;
        bool launchOnStartup = true;

        foreach (string arg in args) {
            string lower = arg.ToLowerInvariant();
            if (lower == "/s" || lower == "-s" || lower == "--silent" || lower == "/silent") {
                isSilent = true;
            }
            if (lower == "/no-launch" || lower == "--no-launch") {
                noLaunch = true;
            }
            if (lower == "--no-registration") noRegistration = true;
            if (lower == "/no-startup" || lower == "--no-startup") {
                launchOnStartup = false;
            }
            if (lower.StartsWith("/target-dir:") || lower.StartsWith("--target-dir=")) {
                int colon = arg.IndexOfAny(new char[] { ':', '=' });
                if (colon != -1) {
                    customTargetDir = arg.Substring(colon + 1).Trim('"', '\'');
                }
            }
        }

        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string appDataSync = Environment.GetEnvironmentVariable("CODESYNC_CONFIG_DIR");
        if (string.IsNullOrEmpty(appDataSync)) appDataSync = Path.Combine(appData, "Codiwi");
        try {
            if (!Directory.Exists(appDataSync)) Directory.CreateDirectory(appDataSync);
            logFile = Path.Combine(appDataSync, "setup.log");
        } catch { }

        Log("Codiwi Setup started. isSilent=" + isSilent + ", noLaunch=" + noLaunch);

        string installerBaseDir = AppDomain.CurrentDomain.BaseDirectory;
        string stagePayloadDir = Path.Combine(installerBaseDir, "app-files");

        // Determine version from bundled package.json
        string version = "unknown";
        string pkgJsonPath = Path.Combine(stagePayloadDir, "package.json");
        try {
            using (Stream metadata = Assembly.GetExecutingAssembly().GetManifestResourceStream("Codiwi.Metadata")) {
                string text = metadata == null
                    ? File.ReadAllText(pkgJsonPath) : new StreamReader(metadata, Encoding.UTF8).ReadToEnd();
                int idx = text.IndexOf("\"version\"");
                if (idx != -1) {
                    int start = text.IndexOf("\"", idx + 9) + 1;
                    int end = text.IndexOf("\"", start);
                    if (start > 0 && end > start) {
                        version = text.Substring(start, end - start);
                    }
                }
            }
        } catch { }

        if (isSilent) {
            try { AttachConsole(ATTACH_PARENT_PROCESS); } catch { }

            Console.WriteLine("====================================================");
            Console.WriteLine("⚡ Codiwi Desktop v" + version + " — Silent Setup (x64)");
            Console.WriteLine("====================================================");

            try {
                ExecuteInstall(stagePayloadDir, installerBaseDir, version, customTargetDir, launchOnStartup, (val, msg) => {
                    Console.WriteLine("  [" + val + "%] " + msg);
                }, noRegistration);
                Console.WriteLine("✓ Codiwi Desktop v" + version + " Installation Complete!");

                if (!noLaunch) {
                    string defaultDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Codiwi");
                    string installDir = string.IsNullOrEmpty(customTargetDir) ? defaultDir : customTargetDir;
                    string targetExe = Path.Combine(installDir, "Codiwi.exe");
                    if (File.Exists(targetExe)) {
                        Log("Launching " + targetExe);
                        Process.Start(new ProcessStartInfo {
                            FileName = targetExe,
                            WorkingDirectory = installDir,
                            UseShellExecute = true
                        });
                    }
                }
            } catch (Exception ex) {
                Log("Silent Installation Error: " + ex.ToString());
                Console.WriteLine("Installation Error: " + ex.Message);
                Environment.Exit(1);
            }
            return;
        }

        // GUI Interactive Mode: Launch modern native setup window with zero command prompt / shell
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SetupForm(stagePayloadDir, installerBaseDir, version, noLaunch, customTargetDir));
    }

    public static void Log(string msg) {
        try {
            if (logFile != null) {
                File.AppendAllText(logFile, "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + msg + "\r\n");
            }
        } catch { }
    }

    public static void ExecuteInstall(string stagePayloadDir, string installerBaseDir, string version, string customInstallDir, bool launchOnStartup, Action<int, string> progressCallback, bool noRegistration = false) {
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string installDir = string.IsNullOrEmpty(customInstallDir) ? Path.Combine(localAppData, "Programs", "Codiwi") : customInstallDir;

        Log("ExecuteInstall started. Version: " + version);
        Log("Target installDir: " + installDir);

        if (IsWebView2RuntimeInstalled()) {
            Log("Microsoft Edge WebView2 Evergreen runtime detected.");
        } else {
            Log("Notice: WebView2 Evergreen runtime not detected. Application will use built-in rendering fallback.");
        }

        if (progressCallback != null) progressCallback(15, "Terminating running instances...");
        if (!noRegistration) TerminateRunningApp(installDir);
        Log("Process termination complete.");

        if (!Directory.Exists(installDir)) {
            Directory.CreateDirectory(installDir);
        }

        if (progressCallback != null) progressCallback(40, "Deploying application packages & runtimes...");
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Codiwi.Payload")) {
            if (payload != null) {
                ExtractPayload(payload, installDir);
            } else if (Directory.Exists(stagePayloadDir)) {
                CopyDirectoryFast(stagePayloadDir, installDir);
            } else {
                throw new InvalidDataException("Codiwi installer payload is missing.");
            }
        }
        string targetExe = Path.Combine(installDir, "Codiwi.exe");
        if (!File.Exists(targetExe)) throw new InvalidDataException("Codiwi application is missing from the payload.");
        if (noRegistration) {
            if (progressCallback != null) progressCallback(100, "Installation complete.");
            return;
        }

        // Configure Windows Startup Run key
        try {
            string runKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
            using (RegistryKey rk = Registry.CurrentUser.OpenSubKey(runKeyPath, true)) {
                if (rk != null) {
                    if (launchOnStartup) {
                        rk.SetValue("Codiwi", "\"" + targetExe + "\" --background", RegistryValueKind.String);
                        Log("Configured startup run key for CodeSync.");
                    } else {
                        rk.DeleteValue("Codiwi", false);
                    }
                }
            }
        } catch (Exception ex) {
            Log("Notice startup run key: " + ex.Message);
        }

        // Register codiwi:// and codesync:// protocol handlers in HKCU
        foreach (string scheme in new string[] { "codiwi", "codesync" }) {
            try {
                string protocolPath = @"Software\Classes\" + scheme;
                using (RegistryKey protoKey = Registry.CurrentUser.CreateSubKey(protocolPath)) {
                    if (protoKey != null) {
                        protoKey.SetValue("", "URL:Codiwi Protocol", RegistryValueKind.String);
                        protoKey.SetValue("URL Protocol", "", RegistryValueKind.String);
                        using (RegistryKey iconKey = protoKey.CreateSubKey("DefaultIcon")) {
                            if (iconKey != null) iconKey.SetValue("", "\"" + targetExe + "\",0", RegistryValueKind.String);
                        }
                        using (RegistryKey cmdKey = protoKey.CreateSubKey(@"shell\open\command")) {
                            if (cmdKey != null) cmdKey.SetValue("", "\"" + targetExe + "\" \"%1\"", RegistryValueKind.String);
                        }
                        Log("Configured " + scheme + ":// URL protocol handler.");
                    }
                }
            } catch (Exception ex) {
                Log("Notice protocol handler registration (" + scheme + "): " + ex.Message);
            }
        }

        if (progressCallback != null) progressCallback(75, "Registering uninstaller...");
        string uninstallScript = Path.Combine(installDir, "uninstall.cmd");
        string uninstallBatch = "@echo off\r\n" +
            "echo Uninstalling Codiwi Desktop...\r\n" +
            "taskkill /F /IM CodeSync.exe >nul 2>&1\r\n" +
            "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CodeSync\" /f >nul 2>&1\r\n" +
            "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /v Codiwi /f >nul 2>&1\r\n" +
            "del /f /q \"%USERPROFILE%\\Desktop\\CodeSync.lnk\" >nul 2>&1\r\n" +
            "del /f /q \"%USERPROFILE%\\Desktop\\Codiwi Desktop.lnk\" >nul 2>&1\r\n" +
            "del /f /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\CodeSync.lnk\" >nul 2>&1\r\n" +
            "del /f /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Codiwi Desktop.lnk\" >nul 2>&1\r\n" +
            "echo CodeSync has been uninstalled. User data preserved in %APPDATA%\\CodeSync.\r\n" +
            "pause\r\n";
        try {
            File.WriteAllText(uninstallScript, uninstallBatch);
        } catch { }

        RegisterWindowsUninstall(installDir, targetExe, uninstallScript, version);
        Log("Uninstaller registered.");

        if (progressCallback != null) progressCallback(90, "Configuring desktop and Start Menu shortcuts...");
        UpdateShortcuts("Codiwi", targetExe, installDir);
        Log("Shortcuts updated.");

        if (progressCallback != null) progressCallback(100, "Installation complete!");
        Log("ExecuteInstall completed successfully.");
    }

    public static bool IsWebView2RuntimeInstalled() {
        try {
            string regKey1 = @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-F501-47DD-9A06-2474C2E7C7BB}";
            string regKey2 = @"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-F501-47DD-9A06-2474C2E7C7BB}";
            using (RegistryKey k1 = Registry.LocalMachine.OpenSubKey(regKey1)) {
                if (k1 != null && k1.GetValue("pv") != null) return true;
            }
            using (RegistryKey k2 = Registry.LocalMachine.OpenSubKey(regKey2)) {
                if (k2 != null && k2.GetValue("pv") != null) return true;
            }
            string path32 = @"C:\Program Files (x86)\Microsoft\EdgeWebView\Application";
            string path64 = @"C:\Program Files\Microsoft\EdgeWebView\Application";
            if (Directory.Exists(path32) || Directory.Exists(path64)) return true;
        } catch { }
        return false;
    }

    private static void ExtractPayload(Stream payload, string installDir) {
        string root = Path.GetFullPath(installDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (GZipStream contents = new GZipStream(payload, CompressionMode.Decompress))
        using (BinaryReader reader = new BinaryReader(contents, Encoding.UTF8)) {
            byte[] buffer = new byte[65536];
            int nameLength;
            while ((nameLength = reader.ReadInt32()) != 0) {
                int length = reader.ReadInt32();
                if (nameLength < 0 || nameLength > 4096 || length < 0) throw new InvalidDataException("Invalid Codiwi payload entry.");
                string relative = Encoding.UTF8.GetString(reader.ReadBytes(nameLength));
                string destination = Path.GetFullPath(Path.Combine(root, relative));
                if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase)) {
                    throw new InvalidDataException("Codiwi payload path is outside the installation folder.");
                }
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using (FileStream file = new FileStream(destination, FileMode.Create, FileAccess.Write)) {
                    while (length > 0) {
                        int bytes = reader.Read(buffer, 0, Math.Min(buffer.Length, length));
                        if (bytes == 0) throw new EndOfStreamException("Incomplete Codiwi payload.");
                        file.Write(buffer, 0, bytes);
                        length -= bytes;
                    }
                }
            }
        }
    }

    private static void TerminateRunningApp(string installDir) {
        try {
            foreach (string procName in new string[] { "Codiwi", "CodeSync" }) {
                Process[] appProcs = Process.GetProcessesByName(procName);
                foreach (Process p in appProcs) {
                    try {
                        p.Kill();
                        p.WaitForExit(2000);
                    } catch { }
                }
            }

            Process[] nodeProcs = Process.GetProcessesByName("node");
            foreach (Process p in nodeProcs) {
                try {
                    string mod = "";
                    try { mod = p.MainModule != null ? p.MainModule.FileName : ""; } catch { }
                    if (!string.IsNullOrEmpty(mod) && mod.StartsWith(installDir, StringComparison.OrdinalIgnoreCase)) {
                        p.Kill();
                        p.WaitForExit(2000);
                    }
                } catch { }
            }
            Thread.Sleep(300);
        } catch { }
    }

    private static void RegisterWindowsUninstall(string installDir, string targetExe, string uninstallCmd, string version) {
        try {
            string regPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Codiwi";
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(regPath)) {
                if (key != null) {
                    key.SetValue("DisplayName", "Codiwi", RegistryValueKind.String);
                    key.SetValue("DisplayVersion", version, RegistryValueKind.String);
                    key.SetValue("Publisher", "Codiwi", RegistryValueKind.String);
                    key.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                    key.SetValue("DisplayIcon", targetExe, RegistryValueKind.String);
                    key.SetValue("UninstallString", "\"" + uninstallCmd + "\"", RegistryValueKind.String);
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
        } catch (Exception ex) {
            Log("Notice RegisterWindowsUninstall: " + ex.Message);
        }
    }

    private static void UpdateShortcuts(string canonicalName, string targetPath, string workingDir) {
        try {
            string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Microsoft", "Windows", "Start Menu", "Programs");
            string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);

            string[] legacyNames = new string[] { "CodeSync.lnk", "CodeSync Desktop.lnk", "Codiwi Desktop.lnk" };
            foreach (string leg in legacyNames) {
                string legSm = Path.Combine(startMenuDir, leg);
                string legDt = Path.Combine(desktopDir, leg);
                try { if (File.Exists(legSm)) File.Delete(legSm); } catch { }
                try { if (File.Exists(legDt)) File.Delete(legDt); } catch { }
            }

            string startMenuLink = Path.Combine(startMenuDir, canonicalName + ".lnk");
            string desktopLink = Path.Combine(desktopDir, canonicalName + ".lnk");

            CreateWshShortcut(startMenuLink, targetPath, workingDir);
            CreateWshShortcut(desktopLink, targetPath, workingDir);
        } catch (Exception ex) {
            Log("Notice UpdateShortcuts: " + ex.Message);
        }
    }

    private static void CreateWshShortcut(string shortcutPath, string targetPath, string workingDir) {
        try {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = targetPath;
            shortcut.WorkingDirectory = workingDir;
            string icoPath = Path.Combine(workingDir, "Codiwi.ico");
            shortcut.IconLocation = File.Exists(icoPath) ? icoPath : (targetPath + ",0");
            shortcut.Description = "Codiwi — Real-Time Automatic Code Synchronization";
            shortcut.Save();
        } catch { }
    }

    private static void CopyDirectoryFast(string sourceDir, string destinationDir) {
        if (!Directory.Exists(destinationDir)) {
            Directory.CreateDirectory(destinationDir);
        }

        foreach (string file in Directory.GetFiles(sourceDir)) {
            string fileName = Path.GetFileName(file);
            string dest = Path.Combine(destinationDir, fileName);
            try {
                if (File.Exists(dest)) {
                    FileInfo srcInfo = new FileInfo(file);
                    FileInfo destInfo = new FileInfo(dest);
                    if (srcInfo.Length == destInfo.Length && Math.Abs((srcInfo.LastWriteTimeUtc - destInfo.LastWriteTimeUtc).TotalSeconds) < 2) {
                        continue;
                    }
                }
                File.Copy(file, dest, true);
                try {
                    FileInfo sInfo = new FileInfo(file);
                    File.SetLastWriteTimeUtc(dest, sInfo.LastWriteTimeUtc);
                } catch { }
            } catch {
                try {
                    Thread.Sleep(150);
                    File.Copy(file, dest, true);
                } catch { }
            }
        }

        foreach (string dir in Directory.GetDirectories(sourceDir)) {
            string dest = Path.Combine(destinationDir, Path.GetFileName(dir));
            CopyDirectoryFast(dir, dest);
        }
    }
}

class SetupForm : Form {
    private ProgressBar progressBar;
    private Label lblStatus;
    private Panel panelConfig;
    private Panel panelProgress;
    private TextBox txtInstallDir;
    private CheckBox chkStartup;
    private CheckBox chkLaunchNow;
    private Button btnInstall;
    private Button btnFinish;

    private string stagePayloadDir;
    private string installerBaseDir;
    private string version;
    private bool noLaunch;

    public SetupForm(string stagePayloadDir, string installerBaseDir, string version, bool noLaunch, string initialCustomDir) {
        this.stagePayloadDir = stagePayloadDir;
        this.installerBaseDir = installerBaseDir;
        this.version = version;
        this.noLaunch = noLaunch;

        this.Text = "Codiwi Setup";
        this.Width = 520;
        this.Height = 350;
        this.StartPosition = FormStartPosition.CenterScreen;
        this.FormBorderStyle = FormBorderStyle.None;
        this.BackColor = Color.FromArgb(0, 0, 0); // Dark navy canvas #090d16
        this.ForeColor = Color.White;
        this.DoubleBuffered = true;

        try {
            this.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
        } catch { }

        // Brand Header panel
        Panel headerPanel = new Panel();
        headerPanel.Location = new Point(0, 0);
        headerPanel.Size = new Size(520, 85);
        headerPanel.BackColor = Color.FromArgb(10, 10, 10); // Elevated slate surface #0f172a
        this.Controls.Add(headerPanel);

        Label lblTitle = new Label();
        lblTitle.Text = "Codiwi";
        lblTitle.Font = new Font("Segoe UI", 18, FontStyle.Bold);
        lblTitle.ForeColor = Color.FromArgb(255, 255, 255); // Cyan accent #38bdf8
        lblTitle.Location = new Point(28, 16);
        lblTitle.AutoSize = true;
        headerPanel.Controls.Add(lblTitle);

        Label lblSub = new Label();
        lblSub.Text = "Real-Time Automatic Code Synchronization  •  v" + version;
        lblSub.Font = new Font("Segoe UI", 9, FontStyle.Regular);
        lblSub.ForeColor = Color.FromArgb(148, 163, 184); // Slate 400
        lblSub.Location = new Point(31, 52);
        lblSub.AutoSize = true;
        headerPanel.Controls.Add(lblSub);

        // Close 'X' button
        Label btnClose = new Label();
        btnClose.Text = "✕";
        btnClose.Font = new Font("Segoe UI", 11, FontStyle.Regular);
        btnClose.ForeColor = Color.FromArgb(148, 163, 184);
        btnClose.Location = new Point(485, 12);
        btnClose.Size = new Size(24, 24);
        btnClose.Cursor = Cursors.Hand;
        btnClose.Click += (s, e) => Application.Exit();
        headerPanel.Controls.Add(btnClose);

        // CONFIGURATION PANEL (Stage 1)
        panelConfig = new Panel();
        panelConfig.Location = new Point(28, 95);
        panelConfig.Size = new Size(464, 240);
        this.Controls.Add(panelConfig);

        Label lblPathHeader = new Label();
        lblPathHeader.Text = "INSTALLATION LOCATION";
        lblPathHeader.Font = new Font("Segoe UI", 8, FontStyle.Bold);
        lblPathHeader.ForeColor = Color.FromArgb(100, 116, 139);
        lblPathHeader.Location = new Point(0, 10);
        lblPathHeader.AutoSize = true;
        panelConfig.Controls.Add(lblPathHeader);

        string defaultDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Codiwi");
        txtInstallDir = new TextBox();
        txtInstallDir.Text = string.IsNullOrEmpty(initialCustomDir) ? defaultDir : initialCustomDir;
        txtInstallDir.Location = new Point(0, 32);
        txtInstallDir.Size = new Size(365, 23);
        txtInstallDir.BackColor = Color.FromArgb(10, 10, 10);
        txtInstallDir.ForeColor = Color.FromArgb(226, 232, 240);
        txtInstallDir.BorderStyle = BorderStyle.FixedSingle;
        panelConfig.Controls.Add(txtInstallDir);

        Button btnBrowse = new Button();
        btnBrowse.Text = "Browse...";
        btnBrowse.Location = new Point(375, 30);
        btnBrowse.Size = new Size(85, 26);
        btnBrowse.FlatStyle = FlatStyle.Flat;
        btnBrowse.FlatAppearance.BorderColor = Color.FromArgb(30, 41, 59);
        btnBrowse.BackColor = Color.FromArgb(20, 20, 20);
        btnBrowse.ForeColor = Color.FromArgb(226, 232, 240);
        btnBrowse.Cursor = Cursors.Hand;
        btnBrowse.Click += (s, e) => {
            using (FolderBrowserDialog fbd = new FolderBrowserDialog()) {
                fbd.Description = "Select Codiwi Installation Directory";
                fbd.SelectedPath = txtInstallDir.Text;
                if (fbd.ShowDialog() == DialogResult.OK) {
                    txtInstallDir.Text = fbd.SelectedPath;
                }
            }
        };
        panelConfig.Controls.Add(btnBrowse);

        chkStartup = new CheckBox();
        chkStartup.Text = "Launch Codiwi automatically on Windows startup";
        chkStartup.Checked = true;
        chkStartup.Font = new Font("Segoe UI", 9, FontStyle.Regular);
        chkStartup.ForeColor = Color.FromArgb(226, 232, 240);
        chkStartup.Location = new Point(0, 72);
        chkStartup.Size = new Size(450, 24);
        panelConfig.Controls.Add(chkStartup);

        Label lblLicense = new Label();
        lblLicense.Text = "By continuing, you agree to the Codiwi Terms of Service and MIT Open Source License.";
        lblLicense.Font = new Font("Segoe UI", 8, FontStyle.Regular);
        lblLicense.ForeColor = Color.FromArgb(100, 116, 139);
        lblLicense.Location = new Point(0, 120);
        lblLicense.Size = new Size(460, 32);
        panelConfig.Controls.Add(lblLicense);

        btnInstall = new Button();
        btnInstall.Text = "Install Codiwi";
        btnInstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
        btnInstall.Location = new Point(310, 175);
        btnInstall.Size = new Size(150, 34);
        btnInstall.FlatStyle = FlatStyle.Flat;
        btnInstall.FlatAppearance.BorderSize = 0;
        btnInstall.BackColor = Color.FromArgb(255, 255, 255);
        btnInstall.ForeColor = Color.FromArgb(0, 0, 0);
        btnInstall.Cursor = Cursors.Hand;
        btnInstall.Click += (s, e) => StartInstallation();
        panelConfig.Controls.Add(btnInstall);

        Button btnCancel = new Button();
        btnCancel.Text = "Cancel";
        btnCancel.Font = new Font("Segoe UI", 9, FontStyle.Regular);
        btnCancel.Location = new Point(215, 175);
        btnCancel.Size = new Size(85, 34);
        btnCancel.FlatStyle = FlatStyle.Flat;
        btnCancel.FlatAppearance.BorderColor = Color.FromArgb(30, 41, 59);
        btnCancel.BackColor = Color.FromArgb(10, 10, 10);
        btnCancel.ForeColor = Color.FromArgb(148, 163, 184);
        btnCancel.Cursor = Cursors.Hand;
        btnCancel.Click += (s, e) => Application.Exit();
        panelConfig.Controls.Add(btnCancel);

        // PROGRESS PANEL (Stage 2)
        panelProgress = new Panel();
        panelProgress.Location = new Point(28, 95);
        panelProgress.Size = new Size(464, 240);
        panelProgress.Visible = false;
        this.Controls.Add(panelProgress);

        lblStatus = new Label();
        lblStatus.Text = "Preparing installation...";
        lblStatus.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
        lblStatus.ForeColor = Color.FromArgb(226, 232, 240);
        lblStatus.Location = new Point(0, 30);
        lblStatus.Size = new Size(460, 24);
        panelProgress.Controls.Add(lblStatus);

        progressBar = new ProgressBar();
        progressBar.Location = new Point(0, 65);
        progressBar.Size = new Size(460, 10);
        progressBar.Minimum = 0;
        progressBar.Maximum = 100;
        progressBar.Value = 15;
        panelProgress.Controls.Add(progressBar);

        chkLaunchNow = new CheckBox();
        chkLaunchNow.Text = "Launch Codiwi Desktop now";
        chkLaunchNow.Checked = true;
        chkLaunchNow.Font = new Font("Segoe UI", 9, FontStyle.Regular);
        chkLaunchNow.ForeColor = Color.FromArgb(226, 232, 240);
        chkLaunchNow.Location = new Point(0, 105);
        chkLaunchNow.Size = new Size(300, 24);
        chkLaunchNow.Visible = false;
        panelProgress.Controls.Add(chkLaunchNow);

        btnFinish = new Button();
        btnFinish.Text = "Finish";
        btnFinish.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
        btnFinish.Location = new Point(340, 160);
        btnFinish.Size = new Size(120, 34);
        btnFinish.FlatStyle = FlatStyle.Flat;
        btnFinish.FlatAppearance.BorderSize = 0;
        btnFinish.BackColor = Color.FromArgb(255, 255, 255);
        btnFinish.ForeColor = Color.FromArgb(0, 0, 0);
        btnFinish.Cursor = Cursors.Hand;
        btnFinish.Visible = false;
        btnFinish.Click += (s, e) => FinishInstallation();
        panelProgress.Controls.Add(btnFinish);
    }

    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        using (Pen pen = new Pen(Color.FromArgb(30, 41, 59), 1)) {
            e.Graphics.DrawRectangle(pen, 0, 0, this.Width - 1, this.Height - 1);
        }
    }

    private void StartInstallation() {
        panelConfig.Visible = false;
        panelProgress.Visible = true;

        string targetDir = txtInstallDir.Text.Trim();
        bool startup = chkStartup.Checked;

        Thread worker = new Thread(() => {
            try {
                Thread.Sleep(200);
                CodeSyncSetup.ExecuteInstall(stagePayloadDir, installerBaseDir, version, targetDir, startup, UpdateProgress);

                UpdateProgress(100, "CodeSync v" + version + " successfully installed!");
                Thread.Sleep(400);

                this.Invoke(new Action(() => {
                    chkLaunchNow.Visible = true;
                    btnFinish.Visible = true;
                    if (!noLaunch) {
                        // Automatically complete after brief delay or user click
                        var timer = new System.Windows.Forms.Timer();
                        timer.Interval = 1200;
                        timer.Tick += (sender, args) => {
                            timer.Stop();
                            FinishInstallation();
                        };
                        timer.Start();
                    }
                }));
            } catch (Exception ex) {
                CodeSyncSetup.Log("Installation Worker Error: " + ex.ToString());
                this.Invoke(new Action(() => {
                    lblStatus.ForeColor = Color.FromArgb(239, 68, 68);
                    lblStatus.Text = "Installation failed: " + ex.Message;
                    MessageBox.Show("CodeSync Setup Error:\n" + ex.Message, "Codiwi Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }));
            }
        });
        worker.IsBackground = true;
        worker.Start();
    }

    private void FinishInstallation() {
        try {
            if (chkLaunchNow.Checked && !noLaunch) {
                string targetDir = txtInstallDir.Text.Trim();
                string targetExe = Path.Combine(targetDir, "Codiwi.exe");
                if (File.Exists(targetExe)) {
                    CodeSyncSetup.Log("Launching application: " + targetExe);
                    Process.Start(new ProcessStartInfo {
                        FileName = targetExe,
                        WorkingDirectory = targetDir,
                        UseShellExecute = true
                    });
                }
            }
        } catch { }
        this.Close();
        Application.Exit();
    }

    private void UpdateProgress(int value, string message) {
        if (this.InvokeRequired) {
            this.Invoke(new Action<int, string>(UpdateProgress), value, message);
            return;
        }
        progressBar.Value = Math.Min(100, Math.Max(0, value));
        lblStatus.Text = message;
    }
}
