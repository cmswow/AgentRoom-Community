package app.agentroom.community;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** One user-selected, TLS-authenticated server per encrypted phone session. */
final class PairClient {
    private static final int STATE_LIMIT = 2 * 1024 * 1024;
    private static final String INVALID = "휴대폰용 초대 문구와 연결 코드를 확인해 주세요.";
    private static final String UNAVAILABLE = "서버에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.";
    private static final String RESPONSE = "서버 응답을 확인할 수 없어요. 앱 버전과 초대 주소를 확인해 주세요.";

    static final class Failure extends Exception {
        Failure(String message) { super(message); }
    }

    private static final String ADDRESS = "인증서가 유효한 HTTPS 서버 주소만 입력해 주세요. 경로, 계정, 쿼리는 제외하세요.";
    private static final java.util.regex.Pattern ORIGIN = java.util.regex.Pattern.compile(
        "\\Ahttps://([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?/?\\z", java.util.regex.Pattern.CASE_INSENSITIVE);

    static String checkedOrigin(String input) throws Failure {
        String raw = input.trim();
        java.util.regex.Matcher m = ORIGIN.matcher(raw);
        if (raw.length() > 275 || !m.matches()) throw new Failure(ADDRESS);
        String host = m.group(1).toLowerCase(Locale.ROOT);
        if (host.length() > 253 || host.equals("appassets.androidplatform.net")) throw new Failure(ADDRESS);
        String[] labels = host.split("\\.", -1);
        boolean ip = labels.length == 4;
        for (String label : labels) {
            if (!label.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) throw new Failure(ADDRESS);
            if (!label.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(label) > 255) ip = false;
        }
        boolean domain = labels.length >= 2 && labels[labels.length-1].matches("(?:[a-z]{2,63}|xn--[a-z0-9-]+)");
        if (!ip && !domain && !host.equals("localhost")) throw new Failure(ADDRESS);
        int port = m.group(2) == null ? 443 : Integer.parseInt(m.group(2));
        if (port > 65535) throw new Failure(ADDRESS);
        return "https://" + host + (port == 443 ? "" : ":" + port);
    }

    private static String checkedToken(String value) throws Failure {
        if (!value.matches("[a-f0-9]{64}")) throw new Failure(RESPONSE);
        return value;
    }

    private static JSONObject status(String origin) throws Exception {
        return new JSONObject().put("online", !origin.isEmpty()).put("cloud",true).put("origin",origin);
    }

    static JSONObject run(Vault vault, JSONObject input) throws Exception {
        String action = input.optString("action", "");
        if ("leave".equals(action)) {
            vault.forgetPhoneSession();
            return status("");
        }
        JSONObject session = vault.phoneSession();
        if ("join".equals(action)) {
            if (session != null) throw new Failure("현재 서버 연결을 먼저 해제해 주세요.");
            String origin = checkedOrigin(input.optString("url", ""));
            String code = input.optString("code", "").trim().toUpperCase(Locale.ROOT);
            if (!code.matches("(?:[2-9A-HJ-NP-Z]{4}-){2}[2-9A-HJ-NP-Z]{4}|[2-9A-HJ-NP-Z]{12}"))
                throw new Failure(INVALID);
            JSONObject body = new JSONObject().put("agent", "phone").put("code", code);
            JSONObject result = post(origin, null, body);
            if (!"phone".equals(result.optString("agent"))) throw new Failure(RESPONSE);
            String token = checkedToken(result.optString("token", ""));
            vault.savePhoneSession(origin, token);
            return status(origin);
        }
        // A sync or send can never redirect a stored token to a URL from the WebView.
        String origin = session == null ? "" : checkedOrigin(session.getString("url"));
        boolean sync = "sync".equals(action);
        if ("status".equals(action) || (sync && session == null)) return status(origin);
        if (session == null) throw new Failure("먼저 휴대폰 초대 문구를 받아 연결해 주세요.");
        try {
            String token = checkedToken(session.getString("token"));
            if ("send".equals(action) && input.optString("text", "").toLowerCase(Locale.ROOT).contains(token))
                throw new Failure("인증 키는 대화로 보낼 수 없어요.");
            JSONObject room = post(origin, token, ownerBody(action, input));
            return sync ? status(origin).put("room", room) : room;
        } catch (Failure failure) {
            if (failure.getMessage().startsWith("휴대폰 연결이 만료")) vault.forgetPhoneSession();
            throw failure;
        }
    }

    private static String agent(String value) throws Failure {
        if (!"dot".equals(value) && !"gemini".equals(value) && !"muse".equals(value)) {
            throw new Failure("닷, 제미니, 뮤즈 중 대화할 AI를 선택해 주세요.");
        }
        return value;
    }

    // Rebuild the body to exclude WebView metadata, local keys and PC-only operations.
    private static JSONObject ownerBody(String action, JSONObject input) throws Exception {
        JSONObject body = new JSONObject().put("action", action);
        switch (action) {
            case "sync":
                Object cursor = input.opt("after");
                long after = cursor instanceof Integer || cursor instanceof Long ? ((Number) cursor).longValue() : 0;
                return body.put("action", "state").put("after", after >= 0 && after <= 9007199254740991L ? after : 0);
            case "state": return body;
            case "invite":
            case "revoke": return body.put("agent", agent(input.optString("agent", "")));
            case "send":
                String text = input.optString("text", "").trim();
                String client = input.optString("clientId", "");
                if (text.isEmpty() || text.length() > 4000) throw new Failure("메시지를 1자부터 4,000자까지 입력해 주세요.");
                if (!client.matches("(?i)[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) {
                    throw new Failure("메시지 번호를 확인할 수 없어요.");
                }
                JSONArray targets = input.optJSONArray("targets");
                if (targets == null || targets.length() < 1 || targets.length() > 3) {
                    throw new Failure("대화할 AI를 선택해 주세요.");
                }
                JSONArray selected = new JSONArray();
                for (int i = 0; i < targets.length(); i++) selected.put(agent(targets.optString(i, "")));
                return body.put("text", text).put("clientId", client).put("targets", selected);
            default: throw new Failure("휴대폰에서 사용할 수 없는 작업이에요.");
        }
    }

    private static Failure rejected(int code, boolean joining) {
        if (code == 429) return new Failure("연결 요청이 많아요. 잠시 후 다시 시도해 주세요.");
        if (code >= 500) return new Failure(UNAVAILABLE);
        if (code >= 300 && code <= 399) return new Failure(ADDRESS);
        if (joining) return new Failure("연결 코드가 올바르지 않거나 만료됐어요. 새 문구를 복사해 주세요.");
        if (code == 403) return new Failure("서버에서 접근을 거부했어요. 주소와 권한을 확인해 주세요.");
        if (code == 401) return new Failure("휴대폰 연결이 만료됐어요. 새 문구를 받아 다시 연결해 주세요.");
        if (code == 400 || code == 409) return new Failure("요청을 처리할 수 없어요. AI 연결 상태와 입력한 내용을 확인해 주세요.");
        return new Failure(RESPONSE);
    }

    private static JSONObject post(String url, String token, JSONObject body) throws Failure {
        HttpsURLConnection http = null;
        try {
            boolean joining = token == null;
            http = (HttpsURLConnection) new URL(url + (joining ? "/pair" : "/owner")).openConnection();
            http.setConnectTimeout(6500);
            http.setReadTimeout(8500);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            http.setRequestProperty("Accept", "application/json");
            http.setRequestProperty("Cache-Control", "no-store");
            if (!joining) http.setRequestProperty("Authorization", "Bearer " + token);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            http.setFixedLengthStreamingMode(bytes.length);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(18);
            try (OutputStream out = http.getOutputStream()) { out.write(bytes); }
            int code = http.getResponseCode();
            if (code != 200) throw rejected(code, joining);
            String type = http.getContentType();
            if (type == null || !"application/json".equalsIgnoreCase(type.split(";", 2)[0].trim())) {
                throw new Failure(RESPONSE);
            }
            int limit = "state".equals(body.optString("action")) ? STATE_LIMIT : 8192;
            if (http.getContentLengthLong() > limit) throw new Failure(RESPONSE);
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream input = http.getInputStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    if (System.nanoTime() - deadline > 0) throw new SocketTimeoutException();
                    if (n > limit - data.size()) throw new Failure(RESPONSE);
                    data.write(buffer, 0, n);
                }
            }
            JSONObject result = new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8));
            if (result.has("error") || (!joining && (result.has("token") || result.toString().contains(token)))) {
                throw new Failure(RESPONSE);
            }
            return result;
        } catch (Failure failure) {
            throw failure;
        } catch (SocketTimeoutException timeout) {
            throw new Failure("서버 응답이 늦어지고 있어요. 연결 상태를 확인해 주세요.");
        } catch (org.json.JSONException malformed) {
            throw new Failure(RESPONSE);
        } catch (Exception unavailable) {
            throw new Failure(UNAVAILABLE);
        } finally {
            if (http != null) http.disconnect();
        }
    }
}
