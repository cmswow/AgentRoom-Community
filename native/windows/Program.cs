namespace AgentRoom;

internal static class Program
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int process);

    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length == 1 && args[0] == "--check-relay")
        {
            try
            {
                string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentRoomCommunity");
                using var input = System.Text.Json.JsonDocument.Parse("{\"action\":\"state\"}");
                var state = Task.Run(() => PairClient.Run(new Vault(path), input.RootElement, false)).GetAwaiter().GetResult();
                return state is System.Text.Json.JsonElement result && result.GetProperty("agents").GetArrayLength() == 3 ? 0 : 1;
            }
            catch { return 1; }
        }
        bool testing = args.Length >= 1 && args[0] == "--self-test";
        if (testing) return SelfTest.Run(args.Length > 1 ? args[1] : "agentroom-self-test.json");
        using var mutex = new Mutex(true, @"Local\AgentRoom.Community.Windows.v1", out bool created);
        const string showName = @"Local\AgentRoom.Community.Windows.v1.show";
        if (!created)
        {
            // Let the running window come forward instead of explaining that it exists.
            if (EventWaitHandle.TryOpenExisting(showName, out var running))
            {
                using (running) { AllowSetForegroundWindow(-1); running.Set(); }
                return 0;
            }
            MessageBox.Show("AgentRoom Community가 이미 열려 있어요.", "AgentRoomCommunity");
            return 0;
        }
        try
        {
            string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentRoomCommunity");
            Directory.CreateDirectory(directory);
            using var host = new Host(directory, false);
            using var show = new EventWaitHandle(false, EventResetMode.AutoReset, showName);
            var wait = ThreadPool.RegisterWaitForSingleObject(show, (_, _) =>
            {
                try { host.BeginInvoke(host.BringForward); }
                catch (InvalidOperationException) { /* The window is opening or closing. */ }
            }, null, Timeout.Infinite, false);
            host.Shown += async (_, _) =>
            {
                try { await host.StartBrowser(); }
                catch
                {
                    if (host.IsDisposed) return;
                    MessageBox.Show(host, "앱 화면을 열지 못했어요. Microsoft Edge WebView2 런타임을 확인해 주세요.", "AgentRoomCommunity");
                    host.Close();
                }
            };
            Application.Run(host);
            wait.Unregister(null);
            return 0;
        }
        catch
        {
            MessageBox.Show("앱을 시작할 수 없어요. Windows 사용자 폴더 권한을 확인해 주세요.", "AgentRoomCommunity");
            return 1;
        }
    }
}
