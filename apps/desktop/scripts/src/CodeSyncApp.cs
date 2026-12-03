using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.WinForms;

static class CodeSyncApp {
    private static Process nodeProcess = null;
    private static int desktopPort = 7995;

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("shcore.dll")]
    private static extern int SetProcessDpiAwareness(int awareness);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

    private static void EnableHighDpi() {
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
        } catch { }
        try {
            if (SetProcessDpiAwareness(2) == 0) return; // PROCESS_PER_MONITOR_DPI_AWARE
        } catch { }
        try {
            SetProcessDPIAware();
        } catch { }
    }

    [STAThread]
    static void Main(string[] args) {
        EnableHighDpi();

        if (args != null && args.Length > 0 && args[0] == "--pick-folder") {
            RunFolderPickerMode(args);
            return;
        }

        int configuredPort;
        if (int.TryParse(Environment.GetEnvironmentVariable("CODIWI_DESKTOP_PORT"), out configuredPort)
            && configuredPort > 0 && configuredPort <= 65535) desktopPort = configuredPort;
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string logFile = Path.Combine(baseDir, "CodiwiApp.log");

        Mutex instanceMutex = null;
        try {
            File.WriteAllText(logFile, "Codiwi starting at " + DateTime.Now.ToString("HH:mm:ss.fff") + "\n");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string deepLink = null;
            bool background = false;
            foreach (string arg in args) {
                if (arg.StartsWith("codiwi://", StringComparison.OrdinalIgnoreCase) ||
                    arg.StartsWith("codesync://", StringComparison.OrdinalIgnoreCase)) deepLink = arg;
                if (arg == "--background") background = true;
            }
            bool created;
            instanceMutex = new Mutex(true, "Local\\CodiwiDesktop-" + desktopPort, out created);
            bool running = IsPortOpen("127.0.0.1", desktopPort, 150);
            if (!created || running) {
                for (int attempt = 0; !running && attempt < 60; attempt++) {
                    Thread.Sleep(50);
                    running = IsPortOpen("127.0.0.1", desktopPort, 50);
                }
                if (deepLink != null) ForwardDeepLink(deepLink);
                if (!background || deepLink != null) {
                    IntPtr hwnd = FindWindow(null, "Codiwi");
                    if (hwnd == IntPtr.Zero) hwnd = FindWindow(null, "Codiwi — Real-Time Automatic Code Synchronization");
                    if (hwnd != IntPtr.Zero) {
                        ShowWindow(hwnd, 9);
                        SetForegroundWindow(hwnd);
                    }
                }
                return;
            }

            // Set WebView2 user data folder to persistent AppData\Codiwi
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string customConfig = Environment.GetEnvironmentVariable("CODESYNC_CONFIG_DIR");
            string webView2UserData = Path.Combine(string.IsNullOrEmpty(customConfig)
                ? Path.Combine(appData, "Codiwi") : customConfig, "webview2_data");
            Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", webView2UserData);

            // 1. Resolve payload & launch Node.js server IMMEDIATELY
            string workingDir = baseDir;
            string scriptPath = Path.Combine(baseDir, "dist", "src", "bin", "desktop.js");
            string nodeExe = Path.Combine(baseDir, "node.exe");

            if (!File.Exists(scriptPath)) {
                string appFilesScript = Path.Combine(baseDir, "app-files", "dist", "src", "bin", "desktop.js");
                if (File.Exists(appFilesScript)) {
                    scriptPath = appFilesScript;
                    workingDir = Path.Combine(baseDir, "app-files");
                    nodeExe = Path.Combine(workingDir, "node.exe");
                } else {
                    string parentScript = Path.Combine(baseDir, "..", "dist", "src", "bin", "desktop.js");
                    if (File.Exists(parentScript)) {
                        scriptPath = parentScript;
                        workingDir = Path.GetFullPath(Path.Combine(baseDir, ".."));
                    }
                }
            }

            if (!File.Exists(nodeExe)) {
                string appFilesNode = Path.Combine(baseDir, "app-files", "node.exe");
                nodeExe = File.Exists(appFilesNode) ? appFilesNode : "node";
            }

            if (!File.Exists(scriptPath)) {
                MessageBox.Show("Error: Codiwi Desktop payload missing at:\n" + scriptPath, "Codiwi Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "\"" + scriptPath + "\"";
            psi.WorkingDirectory = workingDir;
            psi.UseShellExecute = false;
            psi.RedirectStandardInput = true;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.EnvironmentVariables["CODIWI_APP_EXE"] = Application.ExecutablePath;

            nodeProcess = Process.Start(psi);
            File.AppendAllText(logFile, "Node process launched immediately (PID: " + nodeProcess.Id + ")\n");

            string targetUrl = "http://127.0.0.1:" + desktopPort;
            bool startHidden = deepLink == null && (background || StartInTray());
            float dpiScale = 1.0f;
            try {
                using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) {
                    if (g.DpiX > 0) dpiScale = g.DpiX / 96.0f;
                }
            } catch { }

            Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
            int targetWidth = Math.Min((int)Math.Round(1180 * dpiScale), Math.Max(720, workArea.Width - 48));
            int targetHeight = Math.Min((int)Math.Round(780 * dpiScale), Math.Max(520, workArea.Height - 48));

            Form mainForm = new Form();
            mainForm.Text = "Codiwi";
            mainForm.AutoScaleMode = AutoScaleMode.Dpi;
            mainForm.Width = targetWidth;
            mainForm.Height = targetHeight;
            mainForm.MinimumSize = new Size(Math.Min((int)Math.Round(860 * dpiScale), workArea.Width), Math.Min((int)Math.Round(560 * dpiScale), workArea.Height));
            mainForm.StartPosition = FormStartPosition.CenterScreen;
            mainForm.BackColor = Color.White;

            Icon appIcon = null;
            string icoPath = Path.Combine(baseDir, "Codiwi.ico");
            if (File.Exists(icoPath)) {
                try { appIcon = new Icon(icoPath); } catch { }
            }
            if (appIcon == null) {
                try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }
            if (appIcon != null) mainForm.Icon = appIcon;

            bool quitting = false;
            NotifyIcon trayIcon = new NotifyIcon();
            try {
                trayIcon.Icon = appIcon ?? SystemIcons.Application;
                trayIcon.Text = "Codiwi";
                trayIcon.Visible = true;

                ContextMenu trayMenu = new ContextMenu();
                trayMenu.MenuItems.Add("Open Codiwi", (s, e) => {
                    mainForm.Show();
                    if (mainForm.WindowState == FormWindowState.Minimized) mainForm.WindowState = FormWindowState.Normal;
                    mainForm.Activate();
                });
                trayMenu.MenuItems.Add("-");
                trayMenu.MenuItems.Add("Quit Codiwi (pause sync)", (s, e) => {
                    quitting = true;
                    mainForm.Close();
                });
                trayIcon.ContextMenu = trayMenu;
                trayIcon.DoubleClick += (s, e) => {
                    mainForm.Show();
                    if (mainForm.WindowState == FormWindowState.Minimized) mainForm.WindowState = FormWindowState.Normal;
                    mainForm.Activate();
                };
            } catch { }

            WebView2 webView = null;
            WebBrowser fallbackBrowser = null;

            try {
                webView = new WebView2();
                webView.Dock = DockStyle.Fill;
                webView.DefaultBackgroundColor = Color.White;
                webView.CoreWebView2InitializationCompleted += (s, ce) => {
                    try {
                        if (ce.IsSuccess && webView.CoreWebView2 != null) {
                            webView.CoreWebView2.NewWindowRequested += (sender, nArgs) => {
                                nArgs.Handled = true;
                                try {
                                    Process.Start(new ProcessStartInfo(nArgs.Uri) { UseShellExecute = true });
                                } catch { }
                            };
                        }
                    } catch { }
                };
                mainForm.Controls.Add(webView);
                // Begin WebView2 initialization immediately
                webView.EnsureCoreWebView2Async(null);
            } catch (Exception wvEx) {
                File.AppendAllText(logFile, "WebView2 unavailable (" + wvEx.Message + "), using WebBrowser fallback.\n");
                webView = null;
                fallbackBrowser = new WebBrowser();
                fallbackBrowser.Dock = DockStyle.Fill;
                fallbackBrowser.ScriptErrorsSuppressed = true;
                mainForm.Controls.Add(fallbackBrowser);
            }

            // Wait asynchronously for localhost:7995 (25ms intervals) then navigate immediately without blocking Form creation!
            Thread bootThread = new Thread(() => {
                for (int i = 0; i < 200; i++) {
                    if (IsPortOpen("127.0.0.1", desktopPort, 50)) {
                        File.AppendAllText(logFile, "Port 7995 ready at " + DateTime.Now.ToString("HH:mm:ss.fff") + "\n");
                        if (deepLink != null) ForwardDeepLink(deepLink);
                        ReportVisibility(startHidden);
                        break;
                    }
                    Thread.Sleep(25);
                }
                try {
                    if (!mainForm.IsDisposed) {
                        mainForm.BeginInvoke((Action)(() => {
                            try {
                                if (webView != null) {
                                    webView.Source = new Uri(targetUrl);
                                } else if (fallbackBrowser != null) {
                                    fallbackBrowser.Navigate(targetUrl);
                                }
                            } catch { }
                        }));
                    }
                } catch { }
            });
            bootThread.IsBackground = true;
            IntPtr windowHandle = mainForm.Handle;
            bootThread.Start();

            bool? reportedHidden = null;
            Action<bool> updateWebVisibility = hidden => {
                if (webView != null && webView.CoreWebView2 != null) {
                    try { webView.ExecuteScriptAsync("if(window.codiwiSetWindowHidden) window.codiwiSetWindowHidden(" + (hidden ? "true" : "false") + ");"); } catch { }
                }
            };
            if (webView != null) webView.NavigationCompleted += (s, e) => updateWebVisibility(!mainForm.Visible || mainForm.WindowState == FormWindowState.Minimized);
            EventHandler reportVisibility = (s, e) => {
                bool hidden = !mainForm.Visible || mainForm.WindowState == FormWindowState.Minimized;
                if (reportedHidden.HasValue && reportedHidden.Value == hidden) return;
                reportedHidden = hidden;
                updateWebVisibility(hidden);
                ThreadPool.QueueUserWorkItem(state => ReportVisibility(hidden));
            };
            mainForm.VisibleChanged += reportVisibility;
            mainForm.Resize += reportVisibility;
            System.Windows.Forms.Timer statusTimer = new System.Windows.Forms.Timer();
            statusTimer.Interval = 30000;
            statusTimer.Tick += (s, e) => {
                ThreadPool.QueueUserWorkItem(state => {
                    try {
                        using (WebClient client = new WebClient()) {
                            client.Encoding = System.Text.Encoding.UTF8;
                            string value = client.DownloadString(targetUrl + "/api/window/tray-status").Trim();
                            if (value.Length > 63) value = value.Substring(0, 63);
                            mainForm.BeginInvoke((Action)(() => trayIcon.Text = value));
                        }
                    } catch { }
                });
            };
            statusTimer.Start();

            ApplicationContext context = new ApplicationContext(mainForm);
            mainForm.FormClosing += (s, e) => {
                if (!quitting && trayIcon.Visible && e.CloseReason == CloseReason.UserClosing) {
                    e.Cancel = true;
                    mainForm.Hide();
                    if (MarkFirstTrayClose()) trayIcon.ShowBalloonTip(3500, "Codiwi is running in the tray", "Project sync continues in the background. Choose Quit Codiwi to pause it.", ToolTipIcon.Info);
                    return;
                }
                statusTimer.Dispose();
                trayIcon.Dispose();
                if (nodeProcess != null && !nodeProcess.HasExited) {
                    try {
                        nodeProcess.StandardInput.Close();
                        if (!nodeProcess.WaitForExit(3000)) nodeProcess.Kill();
                    } catch { }
                }
            };

            if (!startHidden || !trayIcon.Visible) mainForm.Show();
            Application.Run(context);

        } catch (Exception ex) {
            File.AppendAllText(logFile, "CRASH: " + ex.ToString() + "\n");
        } finally {
            if (instanceMutex != null) instanceMutex.Dispose();
        }
    }

    private static bool StartInTray() {
        try {
            string settings = File.ReadAllText(Path.Combine(ConfigDirectory(), "settings.json"));
            return System.Text.RegularExpressions.Regex.IsMatch(settings, @"""startInTray""\s*:\s*true");
        } catch { return false; }
    }

    private static string ConfigDirectory() {
        string directory = Environment.GetEnvironmentVariable("CODESYNC_CONFIG_DIR");
        return string.IsNullOrEmpty(directory) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "CodeSync") : directory;
    }

    private static bool MarkFirstTrayClose() {
        try {
            string directory = ConfigDirectory();
            Directory.CreateDirectory(directory);
            using (FileStream notice = new FileStream(Path.Combine(directory, "tray-notice-shown"), FileMode.CreateNew)) { }
            return true;
        } catch { return false; }
    }

    private static void ForwardDeepLink(string deepLink) {
        PostLocal("/api/protocol-handler", "{\"url\":\"" + deepLink.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"}");
    }

    private static void ReportVisibility(bool hidden) {
        PostLocal("/api/window/state", hidden ? "{\"hidden\":true}" : "{\"hidden\":false}");
    }

    private static void PostLocal(string route, string json) {
        try {
            byte[] data = System.Text.Encoding.UTF8.GetBytes(json);
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + desktopPort + route);
            request.Method = "POST";
            request.ContentType = "application/json";
            request.ContentLength = data.Length;
            request.Timeout = 1500;
            using (Stream stream = request.GetRequestStream()) stream.Write(data, 0, data.Length);
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse()) { }
        } catch { }
    }

    private static bool IsPortOpen(string host, int port, int timeoutMs) {
        try {
            using (TcpClient client = new TcpClient()) {
                IAsyncResult ar = client.BeginConnect(host, port, null, null);
                bool success = ar.AsyncWaitHandle.WaitOne(timeoutMs, false);
                if (!success) return false;
                client.EndConnect(ar);
                return true;
            }
        } catch {
            return false;
        }
    }

    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialogRCW { }

    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
        void AddPlace(IShellItem psi, int alignment);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        void Close(int hr);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr pFilter);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    private static void RunFolderPickerMode(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string title = (args.Length > 1 && !string.IsNullOrEmpty(args[1])) ? args[1] : "Select Folder Location";
        string outFile = (args.Length > 2 && !string.IsNullOrEmpty(args[2])) ? args[2] : null;
        string initialDir = (args.Length > 3 && !string.IsNullOrEmpty(args[3])) ? args[3].Replace('/', '\\') : null;
        string resultText = "CANCELED";

        try {
            IntPtr owner = FindWindow(null, "Codiwi");
            if (owner != IntPtr.Zero) {
                ShowWindow(owner, 9);
                SetForegroundWindow(owner);
            }

            try {
                IFileDialog dlg = (IFileDialog)new FileOpenDialogRCW();
                uint opts;
                dlg.GetOptions(out opts);
                dlg.SetOptions(opts | 0x00000020 | 0x00000040 | 0x00000008); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR
                dlg.SetTitle(title);
                dlg.SetOkButtonLabel("Select Folder");
                if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir)) {
                    try {
                        Guid shellItemGuid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                        IShellItem initItem;
                        if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref shellItemGuid, out initItem) == 0 && initItem != null) {
                            dlg.SetFolder(initItem);
                        }
                    } catch { }
                }
                int hr = dlg.Show(owner);
                if (hr == 0) {
                    IShellItem item;
                    dlg.GetResult(out item);
                    if (item != null) {
                        string path;
                        item.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
                        if (!string.IsNullOrEmpty(path)) {
                            resultText = "PATH:" + path;
                        }
                    }
                }
            } catch {
                using (Form topOwner = new Form()) {
                    topOwner.TopMost = true;
                    topOwner.ShowInTaskbar = false;
                    topOwner.Opacity = 0;
                    topOwner.Width = 1;
                    topOwner.Height = 1;
                    topOwner.StartPosition = FormStartPosition.CenterScreen;
                    topOwner.Show();
                    topOwner.Activate();
                    OpenFileDialog ofd = new OpenFileDialog();
                    ofd.Title = title;
                    ofd.ValidateNames = false;
                    ofd.CheckFileExists = false;
                    ofd.CheckPathExists = true;
                    ofd.FileName = "Select Folder";
                    if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir)) {
                        ofd.InitialDirectory = initialDir;
                    }
                    if (ofd.ShowDialog(topOwner) == DialogResult.OK) {
                        string p = ofd.FileName;
                        if (Directory.Exists(p)) resultText = "PATH:" + p;
                        else {
                            string parent = Path.GetDirectoryName(p);
                            if (!string.IsNullOrEmpty(parent)) resultText = "PATH:" + parent;
                        }
                    }
                }
            }
        } catch { }

        if (!string.IsNullOrEmpty(outFile)) {
            try { File.WriteAllText(outFile, resultText, System.Text.Encoding.UTF8); } catch { }
        }
    }
}
