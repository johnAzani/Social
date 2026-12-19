package social.kora.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/**
 * Receives FCM messages (app in foreground) and handles token refresh.
 * Notification messages sent while the app is closed are displayed automatically
 * by the system on the "elsku_alerts" channel.
 *
 * WHAT THE TRAY IS ALLOWED TO SHOW, and why this class exists:
 *
 * The server already sends the two pictures a notification is worth. FCM carries
 * them in different places because they are different kinds of thing:
 *
 *   - `notification.image` / `android.notification.image` — an absolute https URL
 *     of the post's photo. When the app is closed, the SYSTEM renders the message
 *     and turns this into a big picture; nothing here runs at all.
 *   - `data.icon` — an absolute https URL of the sender's face. FCM's own
 *     `notification.icon` field cannot carry it: that field is the name of a
 *     drawable resource INSIDE the APK, and a URL there resolves to nothing. So
 *     the face rides in `data`, and this class is the only thing that can wear it.
 *
 * Which means: while the app is in the foreground, `onMessageReceived` runs and
 * WE build the notification. Before this rewrite that builder read the title and
 * the body and threw everything else away — a stock Android info glyph for an
 * icon, no face, no photo, no deep link (the tap landed on the home feed), and a
 * `System.currentTimeMillis() % 100000` id, so two unrelated alerts could not
 * find each other to replace one another. The phone the pulse diary reports
 * (`shell=apk`) was therefore getting the poorest push in the fleet from the
 * richest payload.
 *
 * The rules this builder keeps:
 *
 *   1. The face is the LARGE icon, not the small one. A small icon is reduced to
 *      a monochrome silhouette by the system, so a photograph there becomes a
 *      grey blob; the large icon slot is where WhatsApp and Telegram put a
 *      contact's face and where it actually renders as a picture.
 *   2. The post's photo is the big picture, and it REPLACES the large icon when
 *      expanded (`bigLargeIcon(null)`) rather than competing with it.
 *   3. The tap deep-links. The intent is explicit — this activity, with the URL as
 *      its data — so it can never be answered by a browser or a disambiguation
 *      sheet, and MainActivity's existing `handleWebLinkIntent` loads it.
 *   4. The tag is the server's per-EVENT tag, and the id is derived from it, so a
 *      second alert about the same event replaces the first instead of stacking
 *      duplicates, and an alert about a different event does not evict it.
 *   5. Decoration is bounded and best-effort. Two pictures are fetched over the
 *      radio inside a hard budget (see DECORATION_BUDGET_MS) because FCM does not
 *      give a message handler unlimited time; if a fetch is slow, refused, too
 *      big or not a picture, the notification is still posted with the words.
 *      A push that arrives plain is a push that arrived. A push that waits for a
 *      picture that never comes is neither.
 */
public class ElskuMessagingService extends FirebaseMessagingService {
    public static final String CHANNEL_ID = "elsku_alerts";
    public static final String CHANNEL_NAME = "Elsku Alerts";

    /** Same accent the notification channel lights up with, and the brand's. */
    private static final String ACCENT = "#00a884";

    /**
     * Total time the two fetches may take before we post what we have. FCM hands
     * `onMessageReceived` a background thread but not an unlimited one, and a
     * notification posted nine seconds late is a notification about something
     * that already happened.
     */
    private static final long DECORATION_BUDGET_MS = 6000L;
    private static final int CONNECT_TIMEOUT_MS = 1500;
    private static final int READ_TIMEOUT_MS = 2500;
    /** A phone's memory is not a server's: refuse anything bigger than this. */
    private static final int MAX_IMAGE_BYTES = 6 * 1024 * 1024;
    /** Decoded down to what a tray can actually show, never the upload's size. */
    private static final int BIG_PICTURE_MAX_SIDE = 1024;
    private static final int LARGE_ICON_MAX_SIDE = 192;

    @Override
    public void onNewToken(String token) {
        getSharedPreferences("elsku_push", MODE_PRIVATE)
                .edit()
                .putString("fcm_token", token)
                .apply();
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        String title = "Elsku";
        String body = "You have a new update on Elsku";
        if (message.getNotification() != null) {
            if (message.getNotification().getTitle() != null) title = message.getNotification().getTitle();
            if (message.getNotification().getBody() != null) body = message.getNotification().getBody();
        } else if (message.getData().get("body") != null) {
            body = message.getData().get("body");
            if (message.getData().get("title") != null) title = message.getData().get("title");
        }
        Map<String, String> data = message.getData();
        showNotification(
                title,
                body,
                data.get("tag"),
                data.get("icon"),
                data.get("image"),
                data.get("url")
        );
    }

    private void showNotification(String title, String body, String tag, String iconUrl, String imageUrl, String deepLink) {
        final long deadline = SystemClock.elapsedRealtime() + DECORATION_BUDGET_MS;
        // The post's picture first: it is the larger half of the promise, and if
        // the budget runs out the face is what gets dropped.
        Bitmap picture = fetchBitmap(imageUrl, BIG_PICTURE_MAX_SIDE, deadline);
        Bitmap face = timeLeft(deadline) ? fetchBitmap(iconUrl, LARGE_ICON_MAX_SIDE, deadline) : null;

        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        // Explicit component, so the deep link can never be answered by a browser
        // or a chooser: MainActivity reads intent.getData() and loads it itself.
        Uri link = absoluteUri(deepLink);
        if (link != null) intent.setData(link);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, intent, flags);

        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Chat messages, likes, comments and other Elsku alerts");
            channel.enableVibration(true);
            channel.setLightColor(Color.parseColor(ACCENT));
            nm.createNotificationChannel(channel);

            android.app.Notification.Builder builder = new android.app.Notification.Builder(this, CHANNEL_ID);
            decorate(builder, title, body, face, picture, pendingIntent);
            nm.notify(notifyTag(tag), notifyId(tag), builder.build());
        } else {
            android.app.Notification.Builder builder = new android.app.Notification.Builder(this);
            decorate(builder, title, body, face, picture, pendingIntent);
            nm.notify(notifyTag(tag), notifyId(tag), builder.build());
        }
    }

    /**
     * The parts both builders share. Written against `Notification.Builder` (not
     * NotificationCompat) because this APK carries no appcompat dependency, and
     * every call here exists on the platform builder at minSdk 23.
     */
    private void decorate(android.app.Notification.Builder builder, String title, String body,
                          Bitmap face, Bitmap picture, PendingIntent pendingIntent) {
        builder.setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(smallIcon())
                .setColor(Color.parseColor(ACCENT))
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setPriority(android.app.Notification.PRIORITY_HIGH);
        // The face goes in the large-icon slot. Not the small one: the system
        // flattens a small icon to a silhouette, which turns a photograph into a
        // grey blob and is worse than the stock glyph it replaces.
        if (face != null) builder.setLargeIcon(face);
        if (picture != null) {
            builder.setStyle(new android.app.Notification.BigPictureStyle()
                    .bigPicture(picture)
                    .setSummaryText(body)
                    // Expanded, the photo IS the picture: keeping the face beside
                    // it crowds the tray for no extra information. Collapsed, the
                    // large icon above still shows who knocked.
                    .bigLargeIcon((Bitmap) null));
        } else {
            builder.setStyle(new android.app.Notification.BigTextStyle().bigText(body));
        }
    }

    /**
     * Our own launcher mark rather than the stock Android info glyph the tray wore
     * before. Read from the installed application info so this class never has to
     * name a resource id that only exists once CI has generated res/ at build time.
     */
    private int smallIcon() {
        int icon = 0;
        try {
            icon = getApplicationInfo().icon;
        } catch (Throwable ignored) {
        }
        return icon != 0 ? icon : android.R.drawable.sym_def_app_icon;
    }

    /**
     * The server's tag identifies the EVENT, so it is the tray's replacement key
     * too. Null means "no grouping", which is what FCM's own renderer does with a
     * message that carries no tag.
     */
    private static String notifyTag(String tag) {
        return (tag != null && !tag.isEmpty()) ? tag : null;
    }

    /**
     * Derived from the tag, so the same event always lands on the same slot and
     * replaces itself. The old `currentTimeMillis() % 100000` id made every alert
     * a new one and could collide with an unrelated alert by accident.
     */
    private static int notifyId(String tag) {
        if (tag == null || tag.isEmpty()) return (int) (System.currentTimeMillis() % 100000);
        return tag.hashCode();
    }

    private static boolean timeLeft(long deadline) {
        return SystemClock.elapsedRealtime() < deadline;
    }

    /**
     * `data.url` is a path ("/?post=..."), and MainActivity only routes https
     * URLs on our own host, so the path is glued onto the same origin the WebView
     * loads. An already-absolute https URL is passed through and left to
     * MainActivity's host check to accept or refuse.
     */
    private static Uri absoluteUri(String url) {
        if (url == null || url.isEmpty()) return null;
        if (url.startsWith("https://")) return Uri.parse(url);
        if (url.startsWith("/")) return Uri.parse(MainActivity.APP_URL + url);
        return null;
    }

    /**
     * Fetch and decode one picture, or return null. Never throws: a picture that
     * cannot be had must cost the notification nothing but the picture.
     *
     * Runs on FCM's own background thread, so the network call here is not a
     * NetworkOnMainThreadException — but it is still bounded, twice over: by the
     * socket timeouts and by the shared deadline the caller passes in.
     */
    private static Bitmap fetchBitmap(String url, int maxSide, long deadline) {
        if (url == null || url.isEmpty()) return null;
        // https only, and never a relative path: this fetch has no session and no
        // origin of ours to resolve against, so a path could only 404.
        if (!url.startsWith("https://")) return null;
        int remaining = (int) (deadline - SystemClock.elapsedRealtime());
        if (remaining <= 0) return null;
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(Math.min(CONNECT_TIMEOUT_MS, remaining));
            conn.setReadTimeout(Math.min(READ_TIMEOUT_MS, remaining));
            conn.setRequestProperty("Accept", "image/*");
            conn.setInstanceFollowRedirects(true);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            in = conn.getInputStream();
            byte[] bytes = readAtMost(in, MAX_IMAGE_BYTES);
            if (bytes == null || bytes.length == 0) return null;

            // Read the dimensions before paying for the pixels: an upload can be
            // 4000px across and the tray can show 1024.
            BitmapFactory.Options probe = new BitmapFactory.Options();
            probe.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, probe);
            if (probe.outWidth <= 0 || probe.outHeight <= 0) return null;
            int longest = Math.max(probe.outWidth, probe.outHeight);
            int sample = 1;
            while (longest / (sample * 2) >= maxSide) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        } catch (Throwable t) {
            // Refused, redirected to something that is not a picture, timed out,
            // too big, out of memory, not a URL at all: same answer either way.
            return null;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Throwable ignored) {
                }
            }
            if (conn != null) conn.disconnect();
        }
    }

    /** Reads at most `cap` bytes, and returns null if the stream wanted to give more. */
    private static byte[] readAtMost(InputStream in, int cap) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        try {
            while (true) {
                int n = in.read(buf);
                if (n < 0) break;
                total += n;
                if (total > cap) return null;
                out.write(buf, 0, n);
            }
        } catch (Throwable t) {
            return null;
        }
        return out.toByteArray();
    }
}
