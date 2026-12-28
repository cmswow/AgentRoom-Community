package app.agentroom.community;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class MainActivity extends Activity implements StreamCall.Sink {
    private static final String BASE = "https://appassets.androidplatform.net/";
    private static final String HOME = BASE + "index.html";
    private static final int EXPORT = 100;
    private static final ExecutorService STORAGE = Executors.newSingleThreadExecutor();
    // Serialize joins, requests and disconnects, also across Activity recreation.
    private static final ExecutorService PAIRING = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newFixedThreadPool(6);
    private final Map<String, StreamCall> active = new ConcurrentHashMap<>();
    private WebView web;
    private Vault vault;
    private volatile boolean closed;
    private volatile boolean localPage;
    private JSONObject pendingExport;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        vault = new Vault(getApplicationContext());
        FrameLayout root = new FrameLayout(this);
        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        web.setSaveEnabled(false);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        applyInsets(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        CookieManager.getInstance().setAcceptCookie(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new LocalClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage ignored) { return true; }
        });
        web.addJavascriptInterface(new Bridge(), "AgentRoom");
        web.loadUrl(HOME);
    }

    private void applyInsets(FrameLayout root) {
        boolean dark = (getResources().getConfiguration().uiMode &
                Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int color = dark ? 0xff161719 : 0xffffffff;
        root.setBackgroundColor(color);
        web.setBackgroundColor(color);
        // On Android 10 the platform fits the bars and adjustResize handles the IME.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : flags, flags);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                // Do not let WebView apply a second IME/safe-area padding.
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        }
    }

    @Override public void onConfigurationChanged(Configuration next) {
        super.onConfigurationChanged(next);
        applyInsets((FrameLayout) web.getParent());
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private final class LocalClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String path = request.getUrl().getEncodedPath();
            if (!"GET".equals(request.getMethod()) || path == null || !path.startsWith("/") ||
                    !(BASE + path.substring(1)).equals(request.getUrl().toString())) return denied();
            String mime;
            switch (path) {
                case "/index.html":
                    if (!request.isForMainFrame()) return denied();
                    mime = "text/html"; break;
                case "/app.js": mime = "text/javascript"; break;
                case "/app.css": mime = "text/css"; break;
                case "/font.woff2":
                case "/font-semibold.woff2":
                case "/font-bold.woff2": mime = "font/woff2"; break;
                case "/icons/brand.svg": mime = "image/svg+xml"; break;
                case "/icons/192.png":
                case "/icons/512.png": mime = "image/png"; break;
                default: return denied();
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Cache-Control", "no-store");
            headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self'; " +
                    "style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; " +
                    "frame-ancestors 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'");
            try {
                return new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null,
                        200, "OK", headers, getAssets().open(path.substring(1)));
            } catch (Exception unavailable) {
                return denied();
            }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request.isForMainFrame() && request.hasGesture()) {
                try { external(request.getUrl().toString()); } catch (Exception ignored) { }
            }
            return true;
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            localPage = HOME.equals(url);
            if (!localPage) view.stopLoading();
        }
    }

    public final class Bridge {
        @JavascriptInterface public void postMessage(String payload) {
            if (closed || !localPage || payload == null) return;
            String id = null;
            try {
                JSONObject request = new JSONObject(payload);
                id = request.getString("id");
                if (id.isEmpty() || id.length() > 128) return;
                dispatch(id, request.getString("op"), request);
            } catch (Exception invalid) {
                if (id != null) error(id, "요청 형식이 올바르지 않아요.");
            }
        }
    }

    private void dispatch(String id, String op, JSONObject request) throws Exception {
        switch (op) {
            case "pair":
                PAIRING.execute(() -> {
                    if (closed) return;
                    try {
                        result(id, PairClient.run(vault, request));
                    } catch (PairClient.Failure invalid) {
                        error(id, invalid.getMessage());
                    } catch (Exception unavailable) {
                        error(id, "휴대폰의 연결 정보를 읽거나 저장할 수 없어요. 잠금과 여유 공간을 확인해 주세요.");
                    }
                });
                return;
            case "cancel":
                StreamCall current = active.get(request.getString("target"));
                if (current != null) current.cancel();
                result(id, true);
                return;
            case "stream":
                StreamCall call = new StreamCall(id, this);
                if (active.putIfAbsent(id, call) != null) return;
                STORAGE.execute(() -> {
                    try {
                        String override = request.optString("apiKey", "");
                        String key = override.isEmpty() ? vault.apiKey(request.getString("provider")) : override;
                        network.execute(() -> call.run(request, key));
                    } catch (Exception unavailable) {
                        finish(id, "저장된 API 키를 열 수 없어요. 키 설정을 확인해 주세요.");
                    }
                });
                return;
            case "copy":
            case "export":
            case "external":
                runOnUiThread(() -> userAction(id, op, request));
                return;
            default:
                STORAGE.execute(() -> {
                    try {
                        switch (op) {
                            case "load": result(id, vault.load()); return;
                            case "save": vault.save(request.getString("value")); break;
                            case "keys": result(id, vault.summary()); return;
                            case "putKey": vault.putKey(request.getString("provider"), request.getString("apiKey")); break;
                            case "deleteKey": vault.deleteKey(request.getString("provider")); break;
                            default: error(id, "지원하지 않는 요청이에요."); return;
                        }
                        result(id, true);
                    } catch (IllegalArgumentException badKey) {
                        error(id, "제공자와 API 키 형식을 확인해 주세요.");
                    } catch (Exception unavailable) {
                        error(id, "기기의 암호화 저장소를 열거나 저장하지 못했어요. 잠금과 여유 공간을 확인해 주세요.");
                    }
                });
        }
    }

    private void external(String url) throws Exception {
        URI target = new URI(url);
        if (!"https".equalsIgnoreCase(target.getScheme()) || target.getHost() == null ||
                target.getUserInfo() != null || "appassets.androidplatform.net".equalsIgnoreCase(target.getHost())) {
            throw new IllegalArgumentException();
        }
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(target.toASCIIString()))
                .addCategory(Intent.CATEGORY_BROWSABLE));
    }

    private void userAction(String id, String op, JSONObject request) {
        if (closed) return;
        try {
            if ("external".equals(op)) {
                external(request.getString("url"));
            } else if ("copy".equals(op)) {
                ClipData clip = ClipData.newPlainText("AgentRoom", request.getString("value"));
                PersistableBundle metadata = new PersistableBundle();
                metadata.putBoolean("android.content.extra.IS_SENSITIVE", true);
                clip.getDescription().setExtras(metadata);
                getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            } else {
                if (pendingExport != null) {
                    error(id, "저장 위치를 먼저 선택해 주세요.");
                    return;
                }
                String name = request.optString("filename", "AgentRoom.json")
                        .replaceAll("[^\\p{L}\\p{N}_. -]", "_");
                if (!name.endsWith(".json")) name += ".json";
                pendingExport = request;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .setType("application/json")
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_TITLE, name), EXPORT);
                return;
            }
            result(id, true);
        } catch (Exception unavailable) {
            if ("export".equals(op)) pendingExport = null;
            error(id, "기기에서 요청한 작업을 실행할 수 없어요.");
        }
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code != EXPORT || pendingExport == null) return;
        JSONObject request = pendingExport;
        pendingExport = null;
        String id = request.optString("id");
        Uri uri = data == null ? null : data.getData();
        if (status != RESULT_OK || uri == null || !"content".equals(uri.getScheme())) {
            error(id, "내보내기를 취소했어요.");
            return;
        }
        STORAGE.execute(() -> {
            try {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new java.io.IOException();
                    out.write(request.getString("value").getBytes(StandardCharsets.UTF_8));
                }
                result(id, true);
            } catch (Exception failure) {
                error(id, "선택한 위치에 대화 파일을 저장할 수 없어요.");
            }
        });
    }

    @Override public void chunk(String id, String value) { respond(id, "chunk", value); }
    @Override public void finish(String id, String failure) {
        active.remove(id);
        if (failure == null) result(id, true);
        else error(id, failure);
    }
    private void result(String id, Object value) { respond(id, "result", value); }
    private void error(String id, String message) { respond(id, "error", message); }

    private void respond(String id, String field, Object value) {
        if (closed) return;
        try {
            String packet = new JSONObject().put("id", id).put(field, value == null ? JSONObject.NULL : value)
                    .toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
            runOnUiThread(() -> {
                if (!closed && localPage && HOME.equals(web.getUrl())) {
                    web.evaluateJavascript("window.agentRoomReceive && window.agentRoomReceive(" + packet + ")", null);
                }
            });
        } catch (org.json.JSONException ignored) { }
    }

    @Override public void onBackPressed() { back(); }

    private void back() {
        web.evaluateJavascript("typeof window.agentRoomBack==='function' && window.agentRoomBack()", handled -> {
            if (!closed && !"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        closed = true;
        localPage = false;
        for (StreamCall call : active.values()) STORAGE.execute(call::cancel);
        network.shutdownNow();
        web.removeJavascriptInterface("AgentRoom");
        web.destroy();
        super.onDestroy();
    }
}
