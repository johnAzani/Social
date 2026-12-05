package social.kora.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;

/**
 * Exposes the FCM token to the Kora web app (running in the WebView) so it can
 * register this device with the server for push notifications when signed in.
 */
public class AndroidPushBridge {
    private final SharedPreferences prefs;

    public AndroidPushBridge(Context context) {
        this.prefs = context.getSharedPreferences("kora_push", Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public String getFcmToken() {
        return prefs.getString("fcm_token", "");
    }
}
