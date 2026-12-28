using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace AgentRoom;

internal static class Api
{
    private static readonly HttpClient Client = new(new HttpClientHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.All
    }) { Timeout = Timeout.InfiniteTimeSpan };

    internal static Uri Endpoint(string provider, string route, string model)
    {
        if (provider == "gemini" && model.StartsWith("models/", StringComparison.Ordinal))
            model = model[7..];
        if (!Regex.IsMatch(model, @"\A[A-Za-z0-9_.-]{1,200}\z"))
            throw new AppError("모델 이름을 확인해 주세요.");
        return new Uri((provider, route) switch
        {
            ("openai", "chat") => "https://api.openai.com/v1/chat/completions",
            ("openai", "responses") => "https://api.openai.com/v1/responses",
            ("meta", "chat") => "https://api.meta.ai/v1/chat/completions",
            ("meta", "responses") => "https://api.meta.ai/v1/responses",
            ("gemini", "gemini") => $"https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse",
            ("anthropic", "anthropic") => "https://api.anthropic.com/v1/messages",
            _ => throw new AppError("제공사와 요청 방식이 맞지 않아요.")
        });
    }

    internal static HttpRequestMessage Request(string provider, string route, string model, string body, string key)
    {
        using (var payload = JsonDocument.Parse(body))
        {
            if (payload.RootElement.ValueKind != JsonValueKind.Object)
                throw new AppError("요청 내용을 확인해 주세요.");
        }
        var request = new HttpRequestMessage(HttpMethod.Post, Endpoint(provider, route, model));
        switch (provider)
        {
            case "anthropic":
                request.Headers.Add("x-api-key", key);
                request.Headers.Add("anthropic-version", "2023-06-01");
                break;
            case "gemini":
                request.Headers.Add("x-goog-api-key", key);
                break;
            default:
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
                break;
        }
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        return request;
    }

    internal static async Task Stream(string provider, string route, string model, string body,
        string key, Action<string> receive, CancellationToken token)
    {
        using var request = Request(provider, route, model, body, key);
        using var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        if (!response.IsSuccessStatusCode)
        {
            throw new AppError((int)response.StatusCode switch
            {
                401 or 403 => "API 키와 모델 사용 권한을 확인해 주세요.",
                429 => "제공사의 사용 한도나 잔액을 확인해 주세요.",
                400 or 404 or 422 => "모델 이름과 요청 설정을 확인해 주세요.",
                var code => $"제공사가 요청을 처리하지 못했어요. (HTTP {code})"
            });
        }
        if (!string.Equals(response.Content.Headers.ContentType?.MediaType, "text/event-stream", StringComparison.OrdinalIgnoreCase))
            throw new AppError("제공사의 응답 형식이 올바르지 않아요.");

        await using var input = await response.Content.ReadAsStreamAsync(token);
        await ForwardSse(input, key, receive, token);
    }

    // UTF-8 can span reads. Hold back a partial secret or surrogate pair across message boundaries.
    internal static async Task ForwardSse(Stream input, string key, Action<string> receive, CancellationToken token)
    {
        using var reader = new StreamReader(input, new UTF8Encoding(false, true), false, 4096, true);
        var buffer = new char[4096];
        string pending = "";
        int size;
        while ((size = await reader.ReadAsync(buffer.AsMemory(), token)) != 0)
        {
            token.ThrowIfCancellationRequested();
            string text = pending + new string(buffer, 0, size);
            if (text.Contains(key, StringComparison.Ordinal))
                throw new AppError("민감한 정보가 감지되어 응답을 중단했어요.");
            int end = text.Length;
            if (char.IsHighSurrogate(text[^1])) end--;
            else
                for (int i = Math.Max(0, end - key.Length + 1); i < end; i++)
                    if (text[i] == key[0] && key.AsSpan().StartsWith(text.AsSpan(i)))
                    {
                        end = i;
                        break;
                    }
            if (end > 0) receive(text[..end]);
            pending = text[end..];
        }
        if (pending.Length > 0) receive(pending);
    }
}
