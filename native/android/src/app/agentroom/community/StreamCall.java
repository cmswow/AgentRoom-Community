package app.agentroom.community;

import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class StreamCall {
    interface Sink {
        void chunk(String id, String text);
        void finish(String id, String error);
    }

    private final String id;
    private final Sink sink;
    private volatile boolean cancelled;
    private volatile HttpsURLConnection connection;

    StreamCall(String id, Sink sink) {
        this.id = id;
        this.sink = sink;
    }

    void cancel() {
        cancelled = true;
        HttpsURLConnection active = connection;
        if (active != null) active.disconnect();
    }

    private static String endpoint(String provider, String route, String model) {
        if ("openai".equals(provider) || "meta".equals(provider)) {
            String base = "openai".equals(provider) ? "https://api.openai.com/v1/" : "https://api.meta.ai/v1/";
            if ("chat".equals(route)) return base + "chat/completions";
            if ("responses".equals(route)) return base + "responses";
        }
        if ("gemini".equals(provider) && "gemini".equals(route)) {
            model = model.replaceFirst("^models/", "");
            if (!model.matches("[a-zA-Z0-9][a-zA-Z0-9._-]{0,160}")) throw new IllegalArgumentException();
            return "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":streamGenerateContent?alt=sse";
        }
        if ("anthropic".equals(provider) && "anthropic".equals(route)) return "https://api.anthropic.com/v1/messages";
        throw new IllegalArgumentException();
    }

    void run(JSONObject request, String key) {
        String failure = null;
        try {
            if (cancelled) return;
            if (key == null || key.trim().isEmpty()) {
                failure = "먼저 API 키를 등록해 주세요.";
                return;
            }
            key = Vault.validateKey(key.trim());
            String provider = request.getString("provider");
            String route = request.getString("route");
            String model = request.getString("model");
            String body = request.getString("body");
            JSONObject payload = new JSONObject(body);
            if (!"gemini".equals(provider) &&
                    (!model.equals(payload.getString("model")) || !payload.optBoolean("stream"))) {
                throw new IllegalArgumentException();
            }

            URL url = new URL(endpoint(provider, route, model));
            HttpsURLConnection http = (HttpsURLConnection) url.openConnection();
            connection = http;
            if (cancelled) return;
            http.setConnectTimeout(20000);
            http.setReadTimeout(120000);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setRequestProperty("Accept", "text/event-stream");
            http.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            if ("gemini".equals(provider)) {
                http.setRequestProperty("x-goog-api-key", key);
            } else if ("anthropic".equals(provider)) {
                http.setRequestProperty("x-api-key", key);
                http.setRequestProperty("anthropic-version", "2023-06-01");
            } else {
                http.setRequestProperty("Authorization", "Bearer " + key);
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            http.setFixedLengthStreamingMode(bytes.length);
            if (cancelled) return;
            try (OutputStream output = http.getOutputStream()) {
                if (cancelled) return;
                output.write(bytes);
            }

            int code = http.getResponseCode();
            if (code < 200 || code >= 300) {
                String hint = code == 401 || code == 403 ? "API 키와 권한을 확인해 주세요."
                        : code == 429 ? "이용 한도와 잔액을 확인해 주세요."
                        : code == 400 || code == 404 ? "모델 이름과 옵션을 확인해 주세요."
                        : "요청을 처리할 수 없어요. 잠시 후 다시 시도해 주세요.";
                failure = "API 오류 (" + code + ") · " + hint;
                return;
            }
            String type = http.getContentType();
            if (type == null || !type.split(";", 2)[0].trim().equalsIgnoreCase("text/event-stream")) {
                failure = "제공자가 스트리밍 형식으로 응답하지 않았어요.";
                return;
            }
            readStream(http, key);
        } catch (SocketTimeoutException timeout) {
            failure = "응답 대기 시간이 초과됐어요.";
        } catch (IllegalArgumentException | org.json.JSONException badRequest) {
            failure = "모델, 제공자와 API 키 형식을 확인해 주세요.";
        } catch (Exception e) {
            failure = "응답을 받을 수 없어요. 네트워크 연결을 확인해 주세요.";
        } finally {
            HttpsURLConnection active = connection;
            connection = null;
            if (active != null) active.disconnect();
            sink.finish(id, cancelled ? "응답 생성을 중지했어요." : failure);
        }
    }

    private void readStream(HttpsURLConnection http, String key) throws Exception {
        // Decode network fragments incrementally. Withhold any possible partial
        // key prefix if a provider echoes a credential in its output.
        try (InputStreamReader input = new InputStreamReader(http.getInputStream(), StandardCharsets.UTF_8)) {
            char[] buffer = new char[4096];
            String tail = "";
            int count;
            while (!cancelled && (count = input.read(buffer)) >= 0) {
                if (count == 0 || cancelled) continue;
                String text = tail + new String(buffer, 0, count);
                if (text.contains(key)) throw new java.io.IOException();
                int end = Math.max(0, text.length() - key.length() + 1);
                while (end < text.length() && (text.charAt(end) != key.charAt(0) ||
                        !key.startsWith(text.substring(end)))) end++;
                if (end > 0 && Character.isHighSurrogate(text.charAt(end - 1))) end--;
                tail = text.substring(end);
                if (end > 0) sink.chunk(id, text.substring(0, end));
            }
            if (!cancelled && !tail.isEmpty()) sink.chunk(id, tail);
        }
    }
}
