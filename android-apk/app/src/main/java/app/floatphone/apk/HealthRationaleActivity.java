package app.floatphone.apk;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;
import android.view.Gravity;

public class HealthRationaleActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TextView tv = new TextView(this);
        tv.setText("float 生活记录需要读取 Health Connect 中的步数、睡眠、活动消耗和锻炼数据，用来同步到你的生活手札。");
        tv.setPadding(60, 160, 60, 60);
        tv.setTextSize(16);
        tv.setGravity(Gravity.CENTER_HORIZONTAL);
        setContentView(tv);
    }
}
