package social.kora.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * Receives FCM messages (app in foreground) and handles token refresh.
 * Notification messages sent while the app is closed are displayed automatically
 * by the system on the "elsku_alerts" channel.
 */
public class ElskuMessagingService extends FirebaseMessagingService {
    public static final String CHANNEL_ID = "elsku_alerts";
    public static final String CHANNEL_NAME = "Elsku Alerts";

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
        showNotification(title, body);
    }

    private void showNotification(String title, String body) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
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
            channel.setLightColor(Color.parseColor("#00a884"));
            nm.createNotificationChannel(channel);

            android.app.Notification notification = new android.app.Notification.Builder(this, CHANNEL_ID)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentIntent(pendingIntent)
                    .setAutoCancel(true)
                    .setStyle(new android.app.Notification.BigTextStyle().bigText(body))
                    .setPriority(android.app.Notification.PRIORITY_HIGH)
                    .build();
            nm.notify((int) (System.currentTimeMillis() % 100000), notification);
        } else {
            android.app.Notification notification = new android.app.Notification.Builder(this)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentIntent(pendingIntent)
                    .setAutoCancel(true)
                    .setStyle(new android.app.Notification.BigTextStyle().bigText(body))
                    .setPriority(android.app.Notification.PRIORITY_HIGH)
                    .build();
            nm.notify((int) (System.currentTimeMillis() % 100000), notification);
        }
    }
}
