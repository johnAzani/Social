package social.kora.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    /**
     * Package-visible on purpose: ElskuMessagingService builds a push tap's deep
     * link against the same origin, and two copies of this string is how a push
     * starts landing somewhere the WebView refuses to route.
     */
    static final String APP_URL = "https://elsku.com";
    private static final int FILE_CHOOSER_REQ = 1001;
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0b141a"));
        getWindow().setNavigationBarColor(Color.parseColor("#0b141a"));
        ensureNotificationChannel();
        requestNotificationPermissionIfNeeded();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b141a"));
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString().replace("; wv", "") + " ElskuApp/" + BuildConfig.VERSION_NAME);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost() != null ? uri.getHost() : "";
                if (host.endsWith("elsku.com") || host.endsWith("workers.dev") || host.endsWith("google.com") || host.endsWith("googleapis.com") || host.endsWith("flutterwave.com")) {
                    return false;
                }
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER_REQ);
                } catch (Exception e) {
                    // Answer anyway. A callback left dangling is an input that
                    // waits for ever: no change, no cancel, just silence — the
                    // exact report this bridge has been producing.
                    cb.onReceiveValue(null);
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        setContentView(webView);
        webView.addJavascriptInterface(new AndroidPushBridge(this), "AndroidPush");
        // Capability, not version string: the web composer offers multi-select
        // photo picks only to a bridge that ferries them correctly. Bump this
        // number whenever onShowFileChooser or onActivityResult change behaviour.
        webView.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface
            public int filePickerVersion() {
                return 2;
            }
        }, "ElskuBridge");
        if (!handleAuthIntent(getIntent()) && !handleWebLinkIntent(getIntent())
                && !handlePushExtrasIntent(getIntent())) {
            webView.loadUrl(APP_URL);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (!handleAuthIntent(intent) && !handleWebLinkIntent(intent)) {
            handlePushExtrasIntent(intent);
        }
    }

    /**
     * App Links: https://elsku.com/... opened from another app, a QR code or a
     * notification lands here once domain verification (assetlinks.json) succeeds.
     * Until then the filter still matches, so route the URL either way.
     */
    private boolean handleWebLinkIntent(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data == null || webView == null) return false;
        if (!"https".equals(data.getScheme())) return false;
        String host = data.getHost() != null ? data.getHost() : "";
        if (!host.equals("elsku.com") && !host.equals("www.elsku.com")) return false;
        webView.loadUrl(data.toString());
        return true;
    }

    /**
     * A push tapped while the app was CLOSED.
     *
     * FCM renders that notification itself (this is the case that has to work
     * even when our own service never runs) and hands the tap to the launcher
     * activity with the message's data payload in the intent EXTRAS — not as
     * intent data — so neither handler above ever sees it, and the tap used to
     * land on the home feed no matter what the notification was about. Telling
     * somebody "@ama liked your post" and then opening a feed they have to search
     * is a promise the tap does not keep.
     *
     * `url` is the same path the server wrote into the tray's deep link
     * ("/?post=...", "/?chat=...", "/?u=..."), so it is glued onto our own origin
     * and loaded. Host-checked like every other inbound link: an absolute URL to
     * anywhere else is refused and the home feed loads instead.
     */
    private boolean handlePushExtrasIntent(Intent intent) {
        if (intent == null || webView == null) return false;
        String url = null;
        try {
            url = intent.getStringExtra("url");
        } catch (Throwable ignored) {
            // An extra of the wrong type is a refusal, not a crash.
        }
        if (url == null || url.isEmpty()) return false;
        Uri target;
        try {
            target = url.startsWith("/") ? Uri.parse(APP_URL + url) : Uri.parse(url);
        } catch (Throwable ignored) {
            return false;
        }
        if (!"https".equals(target.getScheme())) return false;
        String host = target.getHost() != null ? target.getHost() : "";
        if (!host.equals("elsku.com") && !host.equals("www.elsku.com")) return false;
        webView.loadUrl(target.toString());
        return true;
    }

    /**
     * Handles elsku://auth/complete?code=... deep links bounced back from Google sign-in.
     * Loads the code-exchange endpoint inside the WebView, which sets the session cookie.
     */
    private boolean handleAuthIntent(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data == null) return false;
        if ("elsku".equals(data.getScheme()) && "auth".equals(data.getHost()) && "/complete".equals(data.getPath())) {
            String code = data.getQueryParameter("code");
            if (code != null && !code.isEmpty() && webView != null) {
                webView.loadUrl(APP_URL + "/api/auth/google/complete?code=" + Uri.encode(code));
                return true;
            }
        }
        return false;
    }

    /** Tell the page a pick came back empty, so silence is never the answer. */
    private void tellPagePickEmpty() {
        if (webView != null) {
            webView.evaluateJavascript("(window.__elskuPickEmpty && window.__elskuPickEmpty())", null);
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.NotificationChannel channel = new android.app.NotificationChannel(
                    ElskuMessagingService.CHANNEL_ID,
                    ElskuMessagingService.CHANNEL_NAME,
                    android.app.NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Chat messages, likes, comments and other Elsku alerts");
            channel.enableVibration(true);
            channel.setLightColor(Color.parseColor("#00a884"));
            android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
            nm.createNotificationChannel(channel);
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 42);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            // A RESULT_OK with nothing in it is what a misbehaving OEM gallery
            // returns for a multi-select pick: parseResult yields null and the
            // WebView turns a null callback into a silent cancel. Read the
            // result ourselves — clipData first, then data — before believing it.
            if (resultCode == RESULT_OK && (results == null || results.length == 0) && data != null) {
                android.content.ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) results[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            if (resultCode == RESULT_OK && (results == null || results.length == 0)) tellPagePickEmpty();
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            } else if (resultCode == RESULT_OK) {
                // The activity was recreated while the picker was up and the
                // callback died with the old instance. The bytes are gone, but
                // the page deserves to know a pick happened and died in transit.
                tellPagePickEmpty();
            }
        } else {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
