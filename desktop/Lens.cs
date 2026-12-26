using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class LensWindow : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [DllImport("shell32.dll")] static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    readonly WebView2 view = new WebView2();
    readonly string root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\.."));
    Process server;
    bool closing;

    [STAThread]
    static void Main()
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        SetCurrentProcessExplicitAppUserModelID("OsuLens.ReplayCoach");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\OsuLens.ReplayCoach.Show", out first))
        {
            if (!first) { activate.Set(); return; }
            using (var window = new LensWindow())
            {
                var wait = ThreadPool.RegisterWaitForSingleObject(activate, (state, timeout) => {
                    if (window.IsHandleCreated && !window.closing)
                        window.BeginInvoke(new Action(() => {
                            if (window.WindowState == FormWindowState.Minimized)
                                window.WindowState = FormWindowState.Normal;
                            window.Activate();
                        }));
                }, null, Timeout.Infinite, false);
                Application.Run(window);
                wait.Unregister(null);
            }
        }
    }

    LensWindow()
    {
        Text = "osu!lens";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(7, 7, 8);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(420, 400);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(1440, area.Width - 48), Math.Min(960, area.Height - 48));
        view.DefaultBackgroundColor = BackColor;
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        Shown += Open;
    }

    async void Open(object sender, EventArgs args)
    {
        try {
            int dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, 4);
            server = Process.Start(new ProcessStartInfo {
                FileName = Interpreter.Python,
                Arguments = "-E -s -u desktop_server.py",
                WorkingDirectory = root,
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true
            });
            server.BeginErrorReadLine();
            var ready = server.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(ready, Task.Delay(15000)) != ready || ready.Result == null)
                throw new Exception("Could not start the local library. Check Python 3.13 and port 8767.");
            var parts = ready.Result.Split(' ');
            if (parts.Length != 2 || parts[0] != "8767" || parts[1].Length != 43)
                throw new Exception("Unexpected local server response.");
            const string address = "http://127.0.0.1:8767/";
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "local", "window-data"));
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsWebMessageEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsSwipeNavigationEnabled = true;
            web.NewWindowRequested += (s,e) => e.Handled = true;
            web.DownloadStarting += (s,e) => e.Cancel = true;
            web.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            web.NavigationStarting += (s,e) => e.Cancel =
                e.Uri != address && !e.Uri.StartsWith(address + "#", StringComparison.Ordinal);
            web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            web.WebResourceRequested += (s,e) => {
                if (e.Request.Uri.StartsWith(address, StringComparison.Ordinal))
                    e.Request.Headers.SetHeader("X-OsuLens-Window", parts[1]);
                else
                    e.Response = env.CreateWebResourceResponse(null, 403, "Blocked", "");
            };
            web.DocumentTitleChanged += (s,e) => Text = web.DocumentTitle;
            web.NavigationCompleted += (s,e) => {
                if (!closing && !e.IsSuccess) Fail("osu!lens could not load its local interface.");
            };
            server.Exited += (s,e) => {
                if (!closing && IsHandleCreated)
                    BeginInvoke(new Action(() => Fail("The local server stopped. Reopen osu!lens to retry.")));
            };
            server.EnableRaisingEvents = true;
            web.Navigate(address);
            view.Focus();
        } catch (Exception ex) { Fail(ex.Message); }
    }

    void Fail(string message)
    {
        if (closing) return;
        MessageBox.Show(this, message, "osu!lens", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        closing = true;
        view.Dispose();
        if (server != null) {
            server.StandardInput.Close();
            server.WaitForExit(2500);
            server.Dispose();
        }
        base.OnFormClosed(e);
    }
}
