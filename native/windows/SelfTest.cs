using System.Text;
using System.Text.Json;

namespace AgentRoom;

internal static class SelfTest
{
    // Exercise the actual postMessage interface without touching the user's app directory.
    private const string Probe = """
        (() => {
          const port = window.chrome.webview;
          function call(op, params = {}) {
            const id = crypto.randomUUID();
            return new Promise((resolve, reject) => {
              const check = ({data}) => {
                if (data.id !== id) return;
                port.removeEventListener("message", check);
                if (data.error) reject();
                else resolve(data.result);
              };
              port.addEventListener("message", check);
              port.postMessage({...params, id, op});
            });
          }
          (async () => {
            const status = await call("pair", {action:"status"});
            if (status.online || !status.cloud || status.origin !== "") throw Error();
            const sync = await call("pair", {action:"sync",after:17});
            if (sync.online || sync.room || sync.origin !== status.origin) throw Error();
            const value = "AgentRoom 임시 저장 확인";
            await call("save", {value});
            if (await call("load") !== value) throw Error();
            await call("putKey", {provider:"openai", apiKey:"fake-test-9281"});
            const keys = await call("keys");
            if (keys.openai !== "9281" || Object.keys(keys).length !== 1) throw Error();
            window.__hostProbe = "passed";
          })().catch(() => window.__hostProbe = "failed");
        })()
        """;

    internal static int Run(string resultFile)
    {
        string temp = Directory.CreateTempSubdirectory("AgentRoom-self-test-").FullName;
        string stage = "startup";
        string? error = null;
        bool ok = false;
        try
        {
            using var host = new Host(temp, true);
            _ = host.Handle;
            host.BeginInvoke(async () =>
            {
                try
                {
                    await Check(host, temp).WaitAsync(TimeSpan.FromSeconds(35));
                    stage = "complete";
                    ok = true;
                }
                catch (Exception e)
                {
                    stage = host.Stage;
                    error = e.GetType().Name + "/" + e.HResult.ToString("X8");
                }
                finally { Application.ExitThread(); }
            });
            Application.Run(); // The test form never becomes visible.
        }
        catch (Exception e) { error = e.GetType().Name; }
        try
        {
            string path = Path.GetFullPath(resultFile);
            if (!path.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) return 2;
            File.WriteAllText(path, JsonSerializer.Serialize(new { ok, stage, error, network = false }));
        }
        finally
        {
            // Only the unique path returned by Directory.CreateTempSubdirectory is disposable.
            for (int i = 0; i < 20; i++)
            {
                try { Directory.Delete(temp, true); break; }
                catch (IOException) { Thread.Sleep(100); }
                catch (UnauthorizedAccessException) { Thread.Sleep(100); }
            }
        }
        return ok ? 0 : 1;
    }

    private static async Task Check(Host host, string root)
    {
        host.Stage = "community-server";
        await TestConnection(new Vault(root));
        var web = await host.StartBrowser();
        host.Stage = "react";
        while (await web.ExecuteScriptAsync("!!document.querySelector('textarea,.connectBoard,.pairApp')") != "true")
            await Task.Delay(100);

        host.Stage = "bridge";
        await web.ExecuteScriptAsync(Probe);
        while (true)
        {
            string outcome = await web.ExecuteScriptAsync("window.__hostProbe");
            if (outcome == "\"passed\"") break;
            if (outcome == "\"failed\"") throw new InvalidDataException();
            await Task.Delay(75);
        }

        host.Stage = "dpapi";
        var vault = new Vault(root);
        if (vault.Key("openai") != "fake-test-9281" || vault.Load() != "AgentRoom 임시 저장 확인")
            throw new InvalidDataException();
        foreach (string file in Directory.EnumerateFiles(root, "*.dpapi"))
        {
            string data = Encoding.UTF8.GetString(File.ReadAllBytes(file));
            if (data.Contains("synthetic-only") || data.Contains("임시 저장")) throw new InvalidDataException();
        }
        vault.Delete("openai");
        if (vault.Key("openai") != null) throw new InvalidDataException();

        host.Stage = "offline-requests";
        foreach (var (provider, route, domain, path, header) in new[]
        {
            ("openai", "chat", "api.openai.com", "/v1/chat/completions", "Authorization"),
            ("openai", "responses", "api.openai.com", "/v1/responses", "Authorization"),
            ("meta", "chat", "api.meta.ai", "/v1/chat/completions", "Authorization"),
            ("meta", "responses", "api.meta.ai", "/v1/responses", "Authorization"),
            ("gemini", "gemini", "generativelanguage.googleapis.com", "/v1beta/models/test:streamGenerateContent?alt=sse", "x-goog-api-key"),
            ("anthropic", "anthropic", "api.anthropic.com", "/v1/messages", "x-api-key")
        })
        {
            using var request = Api.Request(provider, route, "test", "{}", "synthetic-key");
            if (request.RequestUri?.AbsoluteUri != "https://" + domain + path
                || request.Headers.GetValues(header).Single() != (header == "Authorization" ? "Bearer synthetic-key" : "synthetic-key"))
                throw new InvalidDataException();
        }

        host.Stage = "offline-sse";
        const string payload = "data: 한글 🌱\r\n\r\ndata: [DONE]\r\n\r\n";
        using var input = new FragmentedStream(Encoding.UTF8.GetBytes(payload));
        string output = "";
        await Api.ForwardSse(input, "synthetic-key", part => output += part, CancellationToken.None);
        if (output != payload) throw new InvalidDataException();
        using var echo = new FragmentedStream("data: synthetic-key\r\n\r\n"u8.ToArray());
        try
        {
            await Api.ForwardSse(echo, "synthetic-key", part => output += part, CancellationToken.None);
            throw new InvalidDataException();
        }
        catch (AppError) when (!output.Contains("synthetic")) { }
        try
        {
            _ = Api.Endpoint("gemini", "gemini", "bad/path");
            throw new InvalidDataException();
        }
        catch (AppError) { }
    }

    private sealed class TestRelay(string key) : HttpMessageHandler
    {
        internal int Sent;
        internal System.Net.HttpStatusCode Status = System.Net.HttpStatusCode.OK;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.RequestUri.Host != "room.example.invalid") throw new InvalidDataException();
            string body;
            if (path == "/.well-known/agentroom")
            {
                if (request.Headers.Authorization != null || request.Method != HttpMethod.Get) throw new InvalidDataException();
                var hint = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.ASCII.GetBytes(key))).ToLowerInvariant()[..16];
                body = JsonSerializer.Serialize(new { protocol = "agentroom-community-v1", ownerHint = hint });
            }
            else
            {
                if (path != "/owner" || request.Headers.Authorization?.Parameter != key) throw new InvalidDataException();
                Sent++;
                body = Sent == 1 ? "{\"role\":\"owner\"}" : "{\"messages\":[],\"cursor\":0}";
            }
            return Task.FromResult(new HttpResponseMessage(Status)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        }
    }

    private static async Task TestConnection(Vault vault)
    {
        foreach (string invalid in new[] { "", "http://box.invalid", "https://u@room.invalid",
            "https://box.invalid/other", "https://room.invalid?x", "https://a.invalid#hi",
            "https://bad.invalid:70000", "https://a.invalid\\@room.invalid", "https://0177.0.0.1",
            "https://appassets.androidplatform.net" })
        {
            try { PairClient.OriginOf(invalid); throw new InvalidDataException(); }
            catch (AppError) { }
        }
        if (PairClient.OriginOf("https://Room.Example.invalid:443/") != "https://room.example.invalid" ||
            PairClient.OriginOf("https://localhost:8443/") != "https://localhost:8443") throw new InvalidDataException();
        string key = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var relay = new TestRelay(key);
        using var http = new HttpClient(relay);
        Task<object> Run(object args) => PairClient.Execute(vault, JsonSerializer.SerializeToElement(args), http);
        async Task Reject(object args)
        {
            try { await Run(args); throw new InvalidDataException(); }
            catch (AppError) { }
        }
        string url = "https://room.example.invalid";
        await Reject(new { action = "join", url, code = new string('0',64) });
        if (relay.Sent != 0 || vault.ReadSession() != null) throw new InvalidDataException();
        object joined = await Run(new { action = "join", url, code = key });
        if (relay.Sent != 1 || JsonSerializer.Serialize(joined).Contains(key) || vault.ReadSession() == null)
            throw new InvalidDataException();
        await Reject(new { action = "join", url = "https://another.invalid", code = key });
        var synced = await Run(new { action = "sync", after = 0, url = "https://another.invalid" });
        if (relay.Sent != 2 || JsonSerializer.Serialize(synced).Contains(key)) throw new InvalidDataException();
        relay.Status = System.Net.HttpStatusCode.ServiceUnavailable;
        await Reject(new { action = "sync" });
        if (vault.ReadSession() == null) throw new InvalidDataException();
        relay.Status = System.Net.HttpStatusCode.Unauthorized;
        await Reject(new { action = "sync" });
        if (vault.ReadSession() != null) throw new InvalidDataException();
        await Run(new { action = "leave" });
    }

    private sealed class FragmentedStream(byte[] data) : MemoryStream(data)
    {
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
            => base.ReadAsync(buffer[..1], token);
    }
}
