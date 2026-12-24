package app.floatphone.apk;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 开机后把每日提醒重新挂上（AlarmManager 的闹钟在重启后会被系统清掉） */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            ReminderReceiver.restoreAll(context);
        }
    }
}
