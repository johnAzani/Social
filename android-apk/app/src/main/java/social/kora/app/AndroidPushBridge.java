package social.kora.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.webkit.JavascriptInterface;

/**
 * Exposes the FCM token and app version to the Kora web app (running in the WebView)
 * so it can register this device with the server for push notifications and know
 * when a newer APK is available.
 */
public class AndroidPushBridge {
    private final SharedPreferences prefs;
    private final Context context;

    public AndroidPushBridge(Context context) {
        this.prefs = context.getSharedPreferences("kora_push", Context.MODE_PRIVATE);
        this.context = context;
    }

    @JavascriptInterface
    public String getFcmToken() {
        return prefs.getString("fcm_token", "");
    }

    @JavascriptInterface
    public int getAppVersionCode() {
        try {
            android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    @JavascriptInterface
    public String getAppVersionName() {
        try {
            android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "";
        } catch (Exception e) {
            return "";
        }
    }
}
