package app.agentroom.community;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

// The real PairClient runs in a separate JVM. Vault and HTTPS are in memory.
final class Vault {
    JSONObject session;
    int reads;
    int writes;
    JSONObject phoneSession() { reads++; return session; }
    void forgetPhoneSession() { writes++; session = null; }
    void savePhoneSession(String url, String token) throws Exception {
        writes++;
        session = new JSONObject().put("url", url).put("token", token);
    }
}

public final class PairClientProbe {
    private static final String HOST = "relay.invalid";
    private static final String TOKEN = "f".repeat(64);
    private static int code = 200;
    private static int requests;
    private static String response = "{\"messages\":[],\"agents\":[],\"cursor\":7}";
    private static ByteArrayOutputStream sent;

    private static final class Local extends HttpsURLConnection {
        Local(URL url) {
            super(url);
            assert url.getHost().equals(HOST) && (url.getPath().equals("/owner") || url.getPath().equals("/pair"));
            sent = new ByteArrayOutputStream();
            requests++;
        }
        public OutputStream getOutputStream() {
            assert getRequestMethod().equals("POST");
            assert !getInstanceFollowRedirects() && !getUseCaches();
            if (url.getPath().equals("/pair")) {assert getRequestProperty("Authorization") == null;}
            else assert ("Bearer " + TOKEN).equals(getRequestProperty("Authorization"));
            return sent;
        }
        public int getResponseCode() { return code; }
        public String getContentType() { return "application/json"; }
        public InputStream getInputStream() {
            return new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8));
        }
        public void connect() {}
        public void disconnect() {}
        public boolean usingProxy() { return false; }
        public String getCipherSuite() { return null; }
        public Certificate[] getLocalCertificates() { return null; }
        public Certificate[] getServerCertificates() { return null; }
    }

    private static JSONObject sync(Vault vault, Object after) throws Exception {
        JSONObject data = new JSONObject().put("action", "sync").put("after", after)
                .put("token", "unexpected").put("url", "https://other.invalid");
        return PairClient.run(vault, new JSONObject(data.toString()));
    }

    // The local HTTPS fixture is opt-in. Trust only its ephemeral certificate
    // in this test JVM, leaving the OS and the shipped client unchanged.
    private static void live() throws Exception {
        JSONObject input = new JSONObject(new String(System.in.readAllBytes(), StandardCharsets.UTF_8));
        String origin = input.getString("url");
        assert origin.matches("https://127\\.0\\.0\\.1:[0-9]+");
        byte[] der = java.util.Base64.getDecoder().decode(input.getString("certificate"));
        Certificate root = java.security.cert.CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(der));
        java.security.KeyStore trust = java.security.KeyStore.getInstance("PKCS12");
        trust.load(null, null);
        trust.setCertificateEntry("test", root);
        javax.net.ssl.TrustManagerFactory tm = javax.net.ssl.TrustManagerFactory.getInstance(
                javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm());
        tm.init(trust);
        javax.net.ssl.SSLContext ctx = javax.net.ssl.SSLContext.getInstance("TLS");
        ctx.init(null, tm.getTrustManagers(), null);
        HttpsURLConnection.setDefaultSSLSocketFactory(ctx.getSocketFactory());
        Vault vault = new Vault();
        JSONObject join = new JSONObject().put("action","join").put("url",origin).put("code",input.getString("code"));
        JSONObject joined = PairClient.run(vault,join);
        assert joined.getBoolean("online") && origin.equals(joined.getString("origin"));
        JSONObject room = sync(vault,0).getJSONObject("room");
        assert room.getBoolean("phone") && room.getJSONArray("messages").length() == 1;
        JSONObject send = new JSONObject().put("action","send").put("text","mobile sync")
                .put("targets",new org.json.JSONArray().put("muse")).put("clientId",java.util.UUID.randomUUID().toString());
        PairClient.run(vault, send);
        JSONObject next = sync(vault,room.getLong("cursor")).getJSONObject("room");
        assert next.getJSONArray("messages").length() == 1;
        assert next.getJSONArray("messages").getJSONObject(0).getString("text").equals("mobile sync");
        System.out.println("PASS Android PairClient on isolated HTTPS, invitation + sync + send");
    }

    public static void main(String[] args) throws Exception {
        if (!PairClientProbe.class.desiredAssertionStatus()) throw new IllegalStateException("Enable assertions");
        if (args.length == 1 && args[0].equals("--loopback")) {live();return;}
        URL.setURLStreamHandlerFactory(protocol -> new URLStreamHandler() {
            protected URLConnection openConnection(URL url) {
                if (!protocol.equals("https")) throw new AssertionError("Unexpected protocol");
                return new Local(url);
            }
        });
        Vault vault = new Vault();
        assert !sync(vault, 0).getBoolean("online");
        assert requests == 0;
        for (String url : new String[]{"http://room.example.org","https://example.org?a","https://user@example.org","https://a.b./test",
            "https://bad.invalid:65536","https://0177.0.0.1","https://a.invalid\\@b.invalid","https://appassets.androidplatform.net"}) {
            try {PairClient.checkedOrigin(url);throw new AssertionError("Invalid origin accepted");}
            catch (PairClient.Failure expected) {assert requests == 0;}
        }
        assert PairClient.checkedOrigin("https://LOCALHOST:8443/").equals("https://localhost:8443");
        assert PairClient.checkedOrigin("https://127.0.0.1:443/").equals("https://127.0.0.1");
        JSONObject join = new JSONObject().put("action","join").put("url","https://"+HOST+"/").put("code","ABCD-2345-EFGH");
        String normal = response;
        code=403;
        try { PairClient.run(vault,join); throw new AssertionError("Join failure accepted"); }
        catch (PairClient.Failure expected) {assert vault.session == null && vault.writes == 0;}
        code=200;
        response = new JSONObject().put("agent","phone").put("token",TOKEN).toString();
        assert !PairClient.run(vault,join).toString().contains(TOKEN);
        assert vault.session.getString("url").equals("https://"+HOST);
        assert new JSONObject(sent.toString(StandardCharsets.UTF_8)).getString("agent").equals("phone");
        try {PairClient.run(vault,join.put("url","https://other.invalid"));throw new AssertionError("Replaced server");}
        catch (PairClient.Failure expected) {assert vault.writes == 1;}
        response=normal;
        for (Object value : new Object[] {0, 7, 4200000000L, -1, 1.5, "7", 9007199254740992L}) {
            int before = vault.reads;
            JSONObject result = sync(vault, value);
            assert vault.reads == before + 1 && vault.writes == 1;
            assert result.getBoolean("online") && result.getJSONObject("room").getInt("cursor") == 7;
            assert !result.toString().contains(TOKEN);
            JSONObject wire = new JSONObject(sent.toString(StandardCharsets.UTF_8));
            assert wire.length() == 2 && wire.getString("action").equals("state");
            long expected = value.equals(7) ? 7 : value.equals(4200000000L) ? 4200000000L : 0;
            assert wire.getLong("after") == expected;
        }
        response = "{\"messages\":[],\"agents\":[]}";
        assert !sync(vault, 7).getJSONObject("room").has("cursor");
        int before = requests;
        try {
            PairClient.run(vault, new JSONObject().put("action", "clear"));
            throw new AssertionError("PC-only action accepted");
        } catch (PairClient.Failure expected) {
            assert requests == before;
        }
        for (int status : new int[] {503, 429, 302, 403, 200, 401}) {
            code = status;
            response = "{\"token\":\"" + TOKEN + "\"}";
            try {
                sync(vault, 7);
                throw new AssertionError("Invalid response accepted");
            } catch (PairClient.Failure expected) {
                assert !expected.getMessage().contains(TOKEN);
                assert (vault.session == null) == (status == 401);
                assert vault.writes == (status == 401 ? 2 : 1);
            }
        }
        System.out.println("PASS Android PairClient JVM, existing session, one read, cursor, legacy, errors and revocation");
    }
}
