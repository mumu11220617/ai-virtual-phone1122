package app.floatphone.apk;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;
import java.util.Map;
import android.content.SharedPreferences;

/**
 * 后台每日提醒（供自定义 APP 的 tasks.schedule repeat=daily 使用）。
 * 用 AlarmManager.setInexactRepeating 排每天一次，走系统闹钟，float 没开着也能响；
 * 到点用 NotificationManager 发系统通知，点通知回到 float。
 */
public class ReminderReceiver extends BroadcastReceiver {

    public static final String ACTION_FIRE = "app.floatphone.apk.REMINDER_FIRE";
    public static final String CHANNEL_ID = "float_daily_reminder";
    public static final String PREFS = "float_reminder_schedules";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        if (intent == null || !ACTION_FIRE.equals(intent.getAction())) return;
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        String id = intent.getStringExtra("id");
        if (title == null || title.trim().isEmpty()) {
            CharSequence label = null;
            try { label = context.getApplicationInfo().loadLabel(context.getPackageManager()); } catch (Throwable ignored) { }
            title = label == null ? "提醒" : label.toString();
        }
        showNotification(context, id, title, body == null ? "" : body);
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "每日提醒", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("自定义 APP 排的定时提醒");
        nm.createNotificationChannel(ch);
    }

    @SuppressWarnings("deprecation")
    static void showNotification(Context context, String id, String title, String body) {
        try {
            ensureChannel(context);
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Intent open = new Intent(context, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("reminder_open", true);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(context, ("open_" + (id == null ? "" : id)).hashCode(), open, piFlags);

            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(context, CHANNEL_ID)
                    : new Notification.Builder(context);
            b.setSmallIcon(context.getApplicationInfo().icon)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            int notifyId = ("rem_" + (id == null ? "default" : id)).hashCode();
            nm.notify(notifyId, b.build());
        } catch (Throwable ignored) { }
    }

    static boolean scheduleDaily(Context context, String id, int hour, int minute, String title, String body) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return false;
            String key = id == null || id.trim().isEmpty() ? "default" : id.trim();
            Intent i = new Intent(context, ReminderReceiver.class);
            i.setAction(ACTION_FIRE);
            i.putExtra("id", key);
            i.putExtra("title", title == null ? "" : title);
            i.putExtra("body", body == null ? "" : body);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(context, key.hashCode(), i, flags);

            Calendar cal = Calendar.getInstance();
            cal.set(Calendar.HOUR_OF_DAY, Math.max(0, Math.min(23, hour)));
            cal.set(Calendar.MINUTE, Math.max(0, Math.min(59, minute)));
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            if (cal.getTimeInMillis() <= System.currentTimeMillis()) {
                cal.add(Calendar.DAY_OF_YEAR, 1);
            }
            am.setInexactRepeating(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), AlarmManager.INTERVAL_DAY, pi);
            // 记下来，开机后重新注册（系统重启会清掉已排的闹钟）
            try {
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                        .putString(key, hour + "|" + minute + "|" + (title == null ? "" : title) + "|" + (body == null ? "" : body))
                        .apply();
            } catch (Throwable ignored) { }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** 开机 / 应用被系统重启后，把之前排的每日提醒重新挂回 AlarmManager */
    static void restoreAll(Context context) {
        try {
            SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            Map<String, ?> all = sp.getAll();
            for (Map.Entry<String, ?> entry : all.entrySet()) {
                Object raw = entry.getValue();
                if (raw == null) continue;
                String[] parts = String.valueOf(raw).split("\\|", 4);
                if (parts.length < 2) continue;
                int hour = 8, minute = 0;
                try { hour = Integer.parseInt(parts[0]); } catch (Throwable ignored) { }
                try { minute = Integer.parseInt(parts[1]); } catch (Throwable ignored) { }
                String title = parts.length > 2 ? parts[2] : "";
                String body = parts.length > 3 ? parts[3] : "";
                scheduleDaily(context, entry.getKey(), hour, minute, title, body);
            }
        } catch (Throwable ignored) { }
    }

    static boolean cancel(Context context, String id) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return false;
            String key = id == null || id.trim().isEmpty() ? "default" : id.trim();
            Intent i = new Intent(context, ReminderReceiver.class);
            i.setAction(ACTION_FIRE);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(context, key.hashCode(), i, flags);
            am.cancel(pi);
            pi.cancel();
            try { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(key).apply(); } catch (Throwable ignored) { }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }
}
