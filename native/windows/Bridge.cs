using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AgentRoom;

internal sealed class Bridge(Vault vault, Form owner, bool testing, Action<object> post)
{
    private readonly Dictionary<string, CancellationTokenSource> active = new();

    internal void CancelAll()
    {
        foreach (var source in active.Values.ToArray()) source.Cancel();
    }

    internal void OpenExternal(string value)
    {
        if (testing || !Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps || uri.Host.Length == 0 || uri.UserInfo.Length > 0)
            throw new AppError("HTTPS 링크만 열 수 있어요.");
        Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    internal async Task Receive(string json)
    {
        string id = "";
        try
        {
            using var document = JsonDocument.Parse(json);
            var request = document.RootElement;
            string? Optional(string name) => request.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.String
                ? item.GetString() : null;
            string Field(string name) => Optional(name) ?? throw new AppError("필수 입력값을 확인해 주세요.");
            id = Field("id");
            if (id.Length is < 1 or > 160) return;
            object? result = true;
            switch (Field("op"))
            {
                case "pair": result = await PairClient.Run(vault, request, testing); break;
                case "load": result = vault.Load(); break;
                case "save": vault.Save(Field("value")); break;
                case "keys": result = vault.Summary(); break;
                case "putKey": vault.Put(Field("provider"), Field("apiKey")); break;
                case "deleteKey": vault.Delete(Field("provider")); break;
                case "cancel":
                    if (active.TryGetValue(Field("target"), out var pending)) pending.Cancel();
                    break;
                case "stream":
                {
                    if (testing) throw new AppError("테스트에서는 외부 모델을 호출하지 않아요.");
                    string provider = Vault.Provider(Field("provider"));
                    string? supplied = Optional("apiKey");
                    string key = !string.IsNullOrWhiteSpace(supplied) ? Vault.ValidKey(supplied)
                        : vault.Key(provider) ?? throw new AppError("설정에서 API 키를 먼저 연결해 주세요.");
                    using var source = new CancellationTokenSource(TimeSpan.FromMinutes(4));
                    if (!active.TryAdd(id, source)) throw new AppError("이미 처리 중인 요청이에요.");
                    try
                    {
                        await Api.Stream(provider, Field("route"), Field("model"), Field("body"),
                            key, chunk => post(new { id, chunk }), source.Token);
                    }
                    finally { active.Remove(id); }
                    break;
                }
                case "external": OpenExternal(Field("url")); break;
                case "copy" when !testing:
                {
                    var data = new DataObject();
                    data.SetText(Field("value"), TextDataFormat.UnicodeText);
                    using var flag = new MemoryStream(new byte[4]);
                    data.SetData("ExcludeClipboardContentFromMonitorProcessing", false, flag);
                    Clipboard.SetDataObject(data, true, 4, 40);
                    break;
                }
                case "export" when !testing:
                    result = Export(Field("value"), Field("filename"));
                    break;
                default: throw new AppError("지원하지 않는 요청이에요.");
            }
            post(new { id, result });
        }
        catch (Exception e)
        {
            string error = e switch
            {
                AppError => e.Message,
                OperationCanceledException => "응답이 중단되었거나 시간이 초과됐어요.",
                HttpRequestException => "제공사에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.",
                CryptographicException => "저장된 데이터를 열 수 없어요. Windows 사용자 계정을 확인해 주세요.",
                UnauthorizedAccessException or IOException => "파일을 읽거나 저장할 수 없어요.",
                _ => "요청을 처리하지 못했어요."
            };
            if (id.Length is > 0 and <= 160) post(new { id, error });
        }
    }

    private bool Export(string value, string filename)
    {
        using var parsed = JsonDocument.Parse(value);
        string name = Path.GetFileNameWithoutExtension(filename);
        if (name.Length is < 1 or > 100 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) name = "AgentRoom";
        using var picker = new SaveFileDialog
        {
            FileName = name + ".json",
            Filter = "JSON 파일 (*.json)|*.json",
            AddExtension = true,
            DefaultExt = "json",
            OverwritePrompt = true,
            RestoreDirectory = true
        };
        if (picker.ShowDialog(owner) != DialogResult.OK) return false;
        if (!picker.FileName.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            throw new AppError("파일 확장자를 .json으로 지정해 주세요.");
        File.WriteAllText(picker.FileName, value, new UTF8Encoding(false));
        return true;
    }
}
