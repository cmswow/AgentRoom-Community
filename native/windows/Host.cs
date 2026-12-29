using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AgentRoom;

internal sealed class Host : Form
{
    private const string Origin = "https://appassets.androidplatform.net/";
    private const string Entry = Origin + "index.html";
    private const string Policy =
        "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n" +
        "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n";
    private static readonly Dictionary<string, string> Assets = new()
    {
        ["index.html"] = "text/html; charset=utf-8",
        ["app.js"] = "text/javascript; charset=utf-8",
        ["app.css"] = "text/css; charset=utf-8",
        ["font.woff2"] = "font/woff2",
        ["font-semibold.woff2"] = "font/woff2",
        ["font-bold.woff2"] = "font/woff2",
        ["icons/brand.svg"] = "image/svg+xml",
        ["icons/192.png"] = "image/png",
        ["icons/512.png"] = "image/png"
    };
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    private readonly Bridge bridge;
    private readonly string directory;
    private bool closing;
    private int recoveries;
    internal string Stage = "window";

    internal void BringForward()
    {
        if (closing || IsDisposed) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        Activate();
    }

    internal Host(string directory, bool testing)
    {
        this.directory = directory;
        bridge = new Bridge(new Vault(directory), this, testing, Post);
        Text = "AgentRoom Community 1.7";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1300, 860);
        MinimumSize = new Size(420, 540);
        ShowInTaskbar = !testing;
        Controls.Add(browser);
        FormClosing += (_, _) => { closing = true; bridge.CancelAll(); };
    }

    private static bool Trusted(string uri) => uri == Entry || uri.StartsWith(Entry + "#", StringComparison.Ordinal);

    private void Post(object response)
    {
        if (closing || browser.IsDisposed) return;
        var web = browser.CoreWebView2;
        if (web != null && Trusted(web.Source))
            web.PostWebMessageAsJson(JsonSerializer.Serialize(response));
    }

    private void Follow(string url)
    {
        try { bridge.OpenExternal(url); }
        catch { /* Ignore unsupported schemes and blocked popups. */ }
    }

    internal async Task<CoreWebView2> StartBrowser()
    {
        Stage = "runtime";
        _ = browser.Handle;
        var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(directory, "WebView2"));
        var options = environment.CreateCoreWebView2ControllerOptions();
        options.IsInPrivateModeEnabled = true;
        Stage = "controller";
        await browser.EnsureCoreWebView2Async(environment, options);
        var web = browser.CoreWebView2;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.AreDevToolsEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsStatusBarEnabled = false;
        web.Settings.AreDefaultContextMenusEnabled = false;
        // The trusted app uses confirm() before deleting conversations and keys.
        web.Settings.AreDefaultScriptDialogsEnabled = true;
        web.Settings.AreBrowserAcceleratorKeysEnabled = false;
        web.Settings.IsWebMessageEnabled = true;
        web.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        web.DownloadStarting += (_, e) => e.Cancel = true;
        web.FrameNavigationStarting += (_, e) => e.Cancel = true;
        web.NavigationStarting += (_, e) =>
        {
            if (Trusted(e.Uri)) return;
            e.Cancel = true;
            if (e.IsUserInitiated) Follow(e.Uri);
        };
        web.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (e.IsUserInitiated) Follow(e.Uri);
        };
        web.ProcessFailed += (_, e) =>
        {
            // A dead renderer leaves a blank window. Reload it, but never loop forever.
            if (closing || e.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.RenderProcessExited
                or CoreWebView2ProcessFailedKind.BrowserProcessExited)) return;
            bool reload = e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && ++recoveries <= 3;
            BeginInvoke(() =>
            {
                if (closing) return;
                bridge.CancelAll();
                if (reload) { web.Navigate(Entry); return; }
                MessageBox.Show(this, "앱 화면이 중단됐어요. AgentRoom을 다시 실행해 주세요.", "AgentRoomCommunity");
                Close();
            });
        };
        web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        web.WebResourceRequested += (_, e) =>
        {
            string uri = e.Request.Uri;
            string path = uri.StartsWith(Origin, StringComparison.Ordinal) ? uri[Origin.Length..] : "";
            if (e.Request.Method == "GET" && Assets.TryGetValue(path, out string? mime)
                && Assembly.GetExecutingAssembly().GetManifestResourceStream(path) is Stream asset)
            {
                e.Response = environment.CreateWebResourceResponse(asset, 200, "OK", Policy + "Content-Type: " + mime + "\r\n");
            }
            else e.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", Policy);
        };
        web.WebMessageReceived += (_, e) =>
        {
            if (!Trusted(e.Source) || !Trusted(web.Source)) return;
            string json = e.WebMessageAsJson;
            // Dispatch outside the WebView callback so a file picker can run its modal loop.
            BeginInvoke(async () =>
            {
                if (!closing && Trusted(web.Source)) await bridge.Receive(json);
            });
        };
        Stage = "navigation";
        var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        web.NavigationCompleted += (_, e) => loaded.TrySetResult(e.IsSuccess);
        web.Navigate(Entry);
        if (!await loaded.Task || !Trusted(web.Source)) throw new AppError("앱 화면을 열지 못했어요.");
        return web;
    }
}
