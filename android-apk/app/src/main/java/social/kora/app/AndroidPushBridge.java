package social.kora.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;

/**
 * Exposes the FCM token and app version to the Elsku web app (running in the WebView)
 * so it can register this device with the server for push notifications and know
 * when a newer APK is available.
 */
public class AndroidPushBridge {
    private final SharedPreferences prefs;
    private final Context context;

    public AndroidPushBridge(Context context) {
        this.prefs = context.getSharedPreferences("elsku_push", Context.MODE_PRIVATE);
        this.context = context;
    }

    /**
     * Opens the Google sign-in page in a Chrome Custom Tab. Custom Tabs share the
     * browser's cookie jar, so Google shows the account chooser with the Gmail
     * accounts already connected on this phone — same as signing in on the web.
     * The OAuth callback bounces to elsku://auth/complete, which the app handles natively.
     */
    @JavascriptInterface
    public void openGoogleSignIn() {
        String url = "https://kora-social.tagme-int.workers.dev/api/auth/google?apk=1";
        try {
            androidx.browser.customtabs.CustomTabsIntent intent =
                new androidx.browser.customtabs.CustomTabsIntent.Builder().setShowTitle(false).build();
            intent.launchUrl(context, Uri.parse(url));
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
            } catch (Exception ignored) {
                // no browser available — nothing else we can do
            }
        }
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
