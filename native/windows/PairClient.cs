using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace AgentRoom;

internal static class PairClient
{
    private sealed record Session(string Origin, string Token);
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly HttpClient Client = new(new HttpClientHandler
    {
        AllowAutoRedirect = false, UseCookies = false,
        AutomaticDecompression = DecompressionMethods.All
    }) { Timeout = TimeSpan.FromSeconds(18), MaxResponseContentBufferSize = 2 * 1024 * 1024 };

    private const string AddressError = "인증서가 유효한 HTTPS 서버 주소만 입력해 주세요. 경로, 계정, 쿼리는 제외하세요.";
    private const string KeyError = "서버 주소와 소유자 키가 일치하지 않아요. 서버를 설정할 때 받은 키를 확인해 주세요.";
    private const string Invalid = "AgentRoom Community 서버의 응답을 확인하지 못했어요.";
    private const string Expired = "PC 연결이 만료됐어요. 서버 주소와 소유자 키를 다시 확인해 주세요.";

    internal static string OriginOf(string? input)
    {
        var text = input?.Trim() ?? "";
        if (text.Length > 275) throw new AppError(AddressError);
        var match = Regex.Match(text, @"\Ahttps://([A-Za-z0-9.-]+)(?::([1-9][0-9]{0,4}))?/?\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (!match.Success) throw new AppError(AddressError);
        var host = match.Groups[1].Value.ToLowerInvariant();
        var labels = host.Split('.');
        bool ip = labels.Length == 4 && labels.All(s => byte.TryParse(s, out byte n) && n.ToString() == s);
        bool domain = labels.Length >= 2 &&
            labels.All(s => Regex.IsMatch(s, @"\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z")) &&
            Regex.IsMatch(labels[^1], @"\A(?:[a-z]{2,63}|xn--[a-z0-9-]+)\z");
        if (host.Length > 253 || host == "appassets.androidplatform.net" || !(ip || domain || host == "localhost"))
            throw new AppError(AddressError);
        int port = match.Groups[2].Success ? int.Parse(match.Groups[2].Value) : 443;
        if (port > 65535) throw new AppError(AddressError);
        string origin = "https://" + host + (port == 443 ? "" : ":" + port);
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var parsed) || parsed.Host != host)
            throw new AppError(AddressError);
        return origin;
    }

    private static bool ValidKey(string key) => Regex.IsMatch(key, @"\A[a-f0-9]{64}\z");
    private static string Hint(string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(key))).ToLowerInvariant()[..16];
    private static object Status(string? origin) =>
        new { online = origin != null, cloud = true, origin = origin ?? "" };

    internal static async Task<object> Run(Vault vault, JsonElement input, bool testing)
    {
        await Gate.WaitAsync();
        try { return await Execute(vault, input, testing ? null : Client); }
        finally { Gate.Release(); }
    }

    internal static async Task<object> Execute(Vault vault, JsonElement input, HttpClient? http)
    {
        string? action = input.GetProperty("action").GetString();
        if (action == "leave")
        {
            // Also works if the saved record cannot be decrypted or the server is offline.
            vault.ForgetSession();
            return Status(null);
        }
        string? saved = vault.ReadSession();
        var session = saved == null ? null : JsonSerializer.Deserialize<Session>(saved) ?? throw new AppError(Invalid);
        if (session != null && (OriginOf(session.Origin) != session.Origin || !ValidKey(session.Token)))
            throw new AppError(Invalid);
        bool sync = action == "sync";
        if (action == "status" || (sync && session == null)) return Status(session?.Origin);
        if (http == null) throw new AppError("자체 검사에서는 서버에 요청하지 않아요.");

        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        if (action == "join")
        {
            if (session != null) throw new AppError("현재 서버 연결을 먼저 해제해 주세요.");
            var origin = OriginOf(input.GetProperty("url").GetString());
            var key = input.GetProperty("code").GetString()?.Trim().ToLowerInvariant() ?? "";
            if (!ValidKey(key)) throw new AppError(KeyError);
            // Reject wrong servers before sending the bearer. TLS is always required.
            using var discovery = new HttpRequestMessage(HttpMethod.Get, origin + "/.well-known/agentroom");
            using var check = await http.SendAsync(discovery, limit.Token);
            var info = await Body(check, key);
            if (!info.TryGetProperty("protocol", out var tag) || tag.GetString() != "agentroom-community-v1")
                throw new AppError(Invalid);
            if (!info.TryGetProperty("ownerHint", out var hint) || hint.GetString() != Hint(key))
                throw new AppError(KeyError);
            var candidate = new Session(origin, key);
            var verified = await Request(http, candidate, new { action = "verify" }, limit.Token, null);
            if (!verified.TryGetProperty("role", out var role) || role.GetString() != "owner")
                throw new AppError(KeyError);
            vault.SaveSession(JsonSerializer.Serialize(candidate));
            return Status(origin);
        }
        if (session == null) throw new AppError("서버 주소와 소유자 키를 먼저 등록해 주세요.");
        if (action == "send" && input.GetProperty("text").GetString()?.Contains(session.Token, StringComparison.OrdinalIgnoreCase) == true)
            throw new AppError("인증 키는 대화로 보낼 수 없어요.");
        object body = action switch
        {
            "sync" => new { action = "state", after = ReadCursor(input) },
            "state" or "clear" => new { action },
            "invite" or "revoke" => new { action, agent = input.GetProperty("agent").GetString() },
            "send" => new { action, text = input.GetProperty("text").GetString(),
                targets = input.GetProperty("targets"), clientId = input.GetProperty("clientId").GetString() },
            _ => throw new AppError("지원되지 않는 단톡방 요청이에요.")
        };
        var room = await Request(http, session, body, limit.Token, vault);
        if (sync) return new { online = true, origin = session.Origin, room };
        return room;
    }

    private static async Task<JsonElement> Request(HttpClient http, Session session, object body,
        CancellationToken ct, Vault? current)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, session.Origin + "/owner");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.Token);
        request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            current?.ForgetSession();
            throw new AppError(current == null ? KeyError : Expired);
        }
        return await Body(response, session.Token);
    }

    private static async Task<JsonElement> Body(HttpResponseMessage response, string secret)
    {
        if (response.StatusCode != HttpStatusCode.OK)
            throw new AppError(response.StatusCode switch
            {
                HttpStatusCode.TooManyRequests => "요청이 많아요. 잠시 후 다시 시도해 주세요.",
                HttpStatusCode.BadRequest => "요청을 처리할 수 없어요. 입력한 내용을 확인해 주세요.",
                HttpStatusCode.Conflict => "연결 또는 대기 중인 메시지를 확인해 주세요.",
                HttpStatusCode.Forbidden => "서버에서 접근을 거부했어요. 주소와 권한을 확인해 주세요.",
                _ => Invalid
            });
        if (response.Content.Headers.ContentType?.MediaType != "application/json") throw new AppError(Invalid);
        string raw = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        var result = doc.RootElement;
        if (result.ValueKind != JsonValueKind.Object || result.TryGetProperty("token", out _) ||
            result.TryGetProperty("error", out _) || raw.Contains(secret, StringComparison.Ordinal) ||
            JsonSerializer.Serialize(result).Contains(secret, StringComparison.Ordinal)) throw new AppError(Invalid);
        return result.Clone();
    }

    internal static long ReadCursor(JsonElement input) =>
        input.TryGetProperty("after", out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetInt64(out var seq) && seq is >= 0 and <= 9007199254740991L ? seq : 0;
}
