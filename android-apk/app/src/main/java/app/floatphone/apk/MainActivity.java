package app.floatphone.apk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * float 的内嵌壳：页面全部来自 APK 里的 assets/www（不是远程网址）。
 *
 * 做法：WebView 一律去请求 https://appassets.androidplatform.net/...，
 * 由 shouldInterceptRequest 把请求映射回 assets/www 里的文件。
 * 用 https 假域名是为了拿一个「安全来源」——IndexedDB、crypto.subtle、
 * 剪贴板 API 这些在 file:// 下不全好用，在 https 来源下就正常。
 *
 * User-Agent 里会带 FloatAPK/1.0，页面里的 shim 靠它来判断「我在 APK 里」，
 * 从而把相对的 /api/xxx 改写到线上站点。
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/index.html";
    private static final String ASSET_ROOT = "www";
    private static final int REQ_FILE = 7001;

    private WebView web;
    private String pendingShareText = null;
    private boolean mainPageLoaded = false;
    private String lastClipboardText = null;
    private boolean firstResume = true;
    private FrameLayout root;
    private LinearLayout shopRoot;
    private WebView shopWeb;
    private TextView shopTitle;
    private boolean shopVisible = false;
    private String shopPlatform = "pdd";
    private static final String SHOP_PDD_HOME = "https://mobile.yangkeduo.com/";
    private static final String SHOP_TAOBAO_HOME = "https://m.taobao.com/";
    private ValueCallback<Uri[]> fileCb;
    /** 拍照分支：相机把照片写到这个 MediaStore uri；非 null 说明本次是拍照 */
    private Uri pendingCameraUri = null;
    private int lastIme = -1;
    private HealthConnectBridge healthBridge;
    private String pendingHealthPermissionCallback;
    private static final int REQ_HEALTH_PERM = 7002;
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private static final int REQ_GEO_PERM = 7003;
    private static final int REQ_SAVE_PERM = 7004;
    private static final int REQ_NOTIF_PERM = 7005;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        pendingShareText = extractSharedText(getIntent());

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 沉浸模式下系统的 adjustResize 不生效：键盘高度得自己让出来。
        // 用 bottomMargin 让 WebView 真的变矮（不能用 padding）——
        // 页面里 position:fixed;bottom:0 的东西是按视口算的，
        // WebView 变矮视口才会跟着缩，输入框才会跳到键盘上面。
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int ime;
                if (Build.VERSION.SDK_INT >= 30) {
                    ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
                } else {
                    ime = insets.getSystemWindowInsetBottom();
                }
                if (ime != lastIme) {
                    lastIme = ime;
                    ViewGroup.LayoutParams lp = web.getLayoutParams();
                    if (lp instanceof FrameLayout.LayoutParams) {
                        ((FrameLayout.LayoutParams) lp).bottomMargin = ime;
                        web.setLayoutParams(lp);
                    }
                    if (shopRoot != null) {
                        ViewGroup.LayoutParams slp = shopRoot.getLayoutParams();
                        if (slp instanceof FrameLayout.LayoutParams) {
                            ((FrameLayout.LayoutParams) slp).bottomMargin = ime;
                            shopRoot.setLayoutParams(slp);
                        }
                    }
                    if (ime == 0) {
                        // 键盘收起后系统栏可能又冒回来，重新沉浸一次
                        root.post(new Runnable() {
                            @Override
                            public void run() {
                                goFullscreen();
                            }
                        });
                    }
                }
                return insets;
            }
        });

        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // 页面里的 shim 靠这个标记识别「我在 APK 里」
        s.setUserAgentString(s.getUserAgentString() + " FloatAPK/1.0");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    Uri uri = request.getUrl();
                    if (uri != null && HOST.equals(uri.getHost())) {
                        return serveAsset(uri, request);
                    }
                } catch (Throwable t) {
                    t.printStackTrace();
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                if (HOST.equals(uri.getHost())) return false; // 应用内，照常加载
                // 外链交给系统浏览器
                try {
                    view.getContext().startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Throwable ignored) { }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // 只做一件事：留个钩子，将来排查用
                view.evaluateJavascript("window.__floatapk = true;", null);
                mainPageLoaded = true;
                if (pendingShareText != null && !pendingShareText.isEmpty()) {
                    final String shared = pendingShareText;
                    pendingShareText = null;
                    // 等 React 把聊天输入框挂出来再投递；晚一点再投一次兜底
                    web.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            deliverSharedText(shared);
                        }
                    }, 1500);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                // 语音/录音类功能需要在 WebView 层放行
                request.grant(request.getResources());
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                // 实时感知「真实定位」：WebView 的 navigator.geolocation 需要先在这里放行
                boolean granted = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                if (granted) {
                    callback.invoke(origin, true, false);
                    return;
                }
                pendingGeoOrigin = origin;
                pendingGeoCallback = callback;
                requestPermissions(new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }, REQ_GEO_PERM);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCb != null) {
                    try { fileCb.onReceiveValue(null); } catch (Throwable ignored) { }
                }
                fileCb = callback;
                pendingCameraUri = null;
                boolean capture = params != null && params.isCaptureEnabled();
                String[] accepts = params != null ? params.getAcceptTypes() : null;
                String first = "";
                boolean wantsImage = accepts == null || accepts.length == 0;
                if (accepts != null) {
                    for (String a : accepts) {
                        if (a == null || a.trim().isEmpty()) continue;
                        String s = a.toLowerCase(Locale.ROOT);
                        if (first.isEmpty()) first = s;
                        if (s.startsWith("image") || s.equals("*/*")) wantsImage = true;
                    }
                }
                boolean multi = params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                // 页面里的「拍一张」按钮（<input capture>）→ 直接开系统相机
                if (capture && launchCamera()) return true;
                // 选图片 → 直接开相册（不再先落到「文件」列表）
                if (wantsImage && launchGallery(multi)) return true;
                // 其它文件（导入配置等）保持原来的文件选择
                // accept=".json" 这类后缀写法不能直接当 MIME 给 Intent（会找不到任何应用，
                // 弹「没有应用可执行此操作」）——没有 "/" 就退回 */*，让系统文件选择器自己过滤。
                String mime = first.isEmpty() ? "*/*" : first;
                if (!mime.contains("/")) mime = "*/*";
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime);
                if (multi) {
                    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(Intent.createChooser(i, "选择文件"), REQ_FILE);
                    return true;
                } catch (Throwable t) {
                    fileCb = null;
                    return false;
                }
            }
        });

        goFullscreen();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        try {
            if (Build.VERSION.SDK_INT >= 34) healthBridge = new HealthConnectBridge(this);
        } catch (Throwable ignored) { }
        web.addJavascriptInterface(new HealthJs(), "AndroidHealth");
        web.addJavascriptInterface(new SaveJs(), "AndroidSaver");
        web.addJavascriptInterface(new ShopJs(), "AndroidShop");
        web.addJavascriptInterface(new AlarmJs(), "AndroidAlarm");
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            try {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
            } catch (Throwable ignored) { }
        }
        web.loadUrl(START_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCb != null) {
                Uri[] results = null;
                Uri camUri = pendingCameraUri;
                pendingCameraUri = null;
                if (camUri != null) {
                    // 拍照：相片已经由相机写到 EXTRA_OUTPUT 里
                    if (resultCode == RESULT_OK) {
                        results = new Uri[]{camUri};
                    } else {
                        try { getContentResolver().delete(camUri, null, null); } catch (Throwable ignored) { }
                    }
                } else if (resultCode == RESULT_OK && data != null) {
                    if (data.getClipData() != null) {
                        int n = data.getClipData().getItemCount();
                        results = new Uri[n];
                        for (int i = 0; i < n; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    }
                }
                fileCb.onReceiveValue(results);
                fileCb = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** 直接开相册：优先传统图库（ACTION_PICK + MediaStore 图片库），不行再用 Android 13+ 系统照片选择器 */
    private boolean launchGallery(boolean multi) {
        try {
            Intent pick = new Intent(Intent.ACTION_PICK);
            pick.setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*");
            if (multi) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(pick, REQ_FILE);
            return true;
        } catch (Throwable ignored) { }
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Intent picker = new Intent(MediaStore.ACTION_PICK_IMAGES);
                picker.setType("image/*");
                if (multi) picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 12);
                startActivityForResult(picker, REQ_FILE);
                return true;
            } catch (Throwable ignored) { }
        }
        return false;
    }

    /** 直接开系统相机拍一张：先在 MediaStore 里占个位，把 uri 当 EXTRA_OUTPUT 给相机 */
    private boolean launchCamera() {
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, "float_" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= 29) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Float");
            }
            Uri out = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (out == null) return false;
            Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            cam.putExtra(MediaStore.EXTRA_OUTPUT, out);
            cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            cam.setClipData(ClipData.newRawUri("output", out));
            pendingCameraUri = out;
            startActivityForResult(cam, REQ_FILE);
            return true;
        } catch (Throwable t) {
            pendingCameraUri = null;
            return false;
        }
    }

    private void goFullscreen() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            w.setDecorFitsSystemWindows(false);
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            w.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) goFullscreen();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String shared = extractSharedText(intent);
        if (shared != null && !shared.isEmpty()) {
            if (mainPageLoaded && web != null) {
                deliverSharedText(shared);
            } else {
                pendingShareText = shared;
            }
        }
    }

    /** 从「分享到 Float」的 Intent 里取文字（拼多多/淘宝分享文案通常带标题+链接） */
    private String extractSharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return null;
        CharSequence body = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        String t = body == null ? "" : body.toString().trim();
        String s = subject == null ? "" : subject.toString().trim();
        if (t.isEmpty() && s.isEmpty()) return null;
        if (!s.isEmpty() && !t.contains(s)) return s + "\n" + t;
        return t.isEmpty() ? s : t;
    }

    /** 把分享来的文字放进聊天输入框（同时设一个待取变量，防止聊天页还没挂载时事件丢失） */
    private void deliverSharedText(String text) {
        if (text == null || text.trim().isEmpty()) return;
        hideShop();
        if (web == null) return;
        String quoted = JSONObject.quote(text);
        String js = "(function(){try{window.__floatPendingShareText=" + quoted
                + ";window.dispatchEvent(new CustomEvent('float-shop-result',{detail:{text:" + quoted
                + "}}));}catch(e){}})();";
        web.evaluateJavascript(js, null);
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("float分享", text));
        } catch (Throwable ignored) { }
        Toast.makeText(this, "分享内容已放进聊天输入框", Toast.LENGTH_LONG).show();
    }

    @Override
    public void onBackPressed() {
        if (shopVisible) {
            handleShopBack();
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // 从拼多多/淘宝 App 复制分享链接后切回 Float：自动把剪贴板里的购物分享塞进聊天输入框
        if (firstResume) {
            firstResume = false;
            lastClipboardText = readClipboardText();
            return;
        }
        String clip = readClipboardText();
        if (clip != null && !clip.isEmpty()
                && !clip.equals(lastClipboardText)
                && looksLikeShoppingShare(clip)) {
            lastClipboardText = clip;
            deliverSharedText(clip);
        } else if (clip != null) {
            lastClipboardText = clip;
        }
    }

    private String readClipboardText() {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip()) return "";
            ClipData clip = cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence cs = clip.getItemAt(0).coerceToText(this);
            return cs == null ? "" : cs.toString().trim();
        } catch (Throwable t) {
            return "";
        }
    }

    private boolean looksLikeShoppingShare(String text) {
        if (text == null) return false;
        if (text.length() < 6 || text.length() > 2500) return false;
        return text.matches("(?is).*(pinduoduo|yangkeduo|goods_id=|拼多多|tb\\.cn|taobao|tmall|淘宝|天猫|p\\.pinduoduo\\.com).*");
    }

    @Override
    protected void onPause() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) { }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) { }
        if (shopWeb != null) {
            shopWeb.destroy();
            shopWeb = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    // ── 购物网页（可登录 WebView，提取页面文字/链接送进聊天） ─────────────

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private class ShopJs {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void open() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showShopChooser();
                }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                        openShopUrl(url);
                    } else {
                        showShopChooser();
                    }
                }
            });
        }

        @JavascriptInterface
        public void openAppUrl(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
                    if (!launchShoppingApp(url)) {
                        openShopUrl(url); // 没装 App 就退回内置网页
                    }
                }
            });
        }
    }

    private void showShopChooser() {
        if (shopRoot == null) ensureShop();
        new AlertDialog.Builder(this)
                .setTitle("打开购物网页（登录一次后会自动记住）")
                .setItems(new String[]{"拼多多", "淘宝"}, (dialog, which) -> {
                    openShopUrl(which == 0 ? SHOP_PDD_HOME : SHOP_TAOBAO_HOME);
                })
                .setNegativeButton("取消", null)
                .show();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void ensureShop() {
        if (shopRoot != null) return;

        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setBackgroundColor(Color.WHITE);
        overlay.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlay.setVisibility(View.GONE);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.rgb(248, 248, 248));
        bar.setPadding(dp(4), dp(16), dp(4), dp(4));

        TextView back = new TextView(this);
        back.setText("‹");
        back.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
        back.setTextColor(Color.rgb(30, 30, 30));
        back.setGravity(Gravity.CENTER);
        back.setOnClickListener(v -> handleShopBack());
        bar.addView(back, new LinearLayout.LayoutParams(dp(44), dp(40)));

        shopTitle = new TextView(this);
        shopTitle.setText("购物网页");
        shopTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        shopTitle.setTextColor(Color.rgb(30, 30, 30));
        shopTitle.setSingleLine(true);
        shopTitle.setEllipsize(TextUtils.TruncateAt.END);
        bar.addView(shopTitle, new LinearLayout.LayoutParams(0, dp(40), 1f));

        TextView switchBtn = shopBarButton("换");
        switchBtn.setOnClickListener(v -> toggleShopPlatform());
        bar.addView(switchBtn, new LinearLayout.LayoutParams(dp(34), dp(40)));

        TextView openAppBtn = shopBarButton("去App");
        openAppBtn.setOnClickListener(v -> openShopInApp());
        bar.addView(openAppBtn, new LinearLayout.LayoutParams(dp(48), dp(40)));

        TextView extractBtn = shopBarButton("发给角色");
        extractBtn.setOnClickListener(v -> extractShopPage());
        bar.addView(extractBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)));

        overlay.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        shopWeb = new WebView(this);
        shopWeb.setBackgroundColor(Color.WHITE);
        WebSettings ss = shopWeb.getSettings();
        ss.setJavaScriptEnabled(true);
        ss.setDomStorageEnabled(true);
        ss.setDatabaseEnabled(true);
        ss.setAllowFileAccess(false);
        ss.setJavaScriptCanOpenWindowsAutomatically(true);
        ss.setSupportMultipleWindows(false);
        ss.setLoadWithOverviewMode(true);
        ss.setUseWideViewPort(true);
        ss.setSupportZoom(false);
        ss.setTextZoom(100);
        ss.setMediaPlaybackRequiresUserGesture(false);
        ss.setCacheMode(WebSettings.LOAD_DEFAULT);
        // 去掉 WebView 的 "; wv" 标记，按普通手机 Chrome 访问（很多站会拦 WebView UA）
        ss.setUserAgentString("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36");
        ss.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(shopWeb, true);

        shopWeb.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    return false; // 所有网页跳转都留在小浏览器里（包括登录/搜索）
                }
                // 拼多多/淘宝的 pinduoduo:// taobao:// 等：拦住，别把用户弹去 App
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(MainActivity.this,
                                "已拦住跳转 App，留在网页里", Toast.LENGTH_SHORT).show();
                    }
                });
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (shopTitle != null) {
                    String t = view.getTitle();
                    if (t == null || t.trim().isEmpty()) t = url;
                    shopTitle.setText(t);
                }
                // 拼多多网页版被风控时会统一显示“商品已售罄”，提示可以一键去 App 看
                view.evaluateJavascript(
                        "(function(){try{return document.body&&document.body.innerText.indexOf('商品已售罄')>=0}catch(e){return false}})()",
                        value -> {
                            if ("true".equals(value)) {
                                Toast.makeText(MainActivity.this,
                                        "网页版被限制显示了，点右上「去App」看这个商品",
                                        Toast.LENGTH_LONG).show();
                            }
                        });
            }
        });

        shopWeb.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                request.grant(request.getResources());
            }
        });

        overlay.addView(shopWeb, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(overlay);
        shopRoot = overlay;
    }

    private TextView shopBarButton(String label) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tv.setTextColor(Color.rgb(0, 102, 204));
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(dp(6), 0, dp(6), 0);
        return tv;
    }

    private void openShopUrl(String url) {
        if (shopRoot == null) ensureShop();
        shopPlatform = url.contains("taobao") || url.contains("tmall") || url.contains("tb.cn") ? "taobao" : "pdd";
        shopRoot.setVisibility(View.VISIBLE);
        shopVisible = true;
        if (shopWeb != null) {
            if (url.equals(shopWeb.getUrl())) {
                // 已经在同一页，保留登录/滚动状态
            } else {
                shopWeb.loadUrl(url);
            }
        }
    }

    private void toggleShopPlatform() {
        if (shopWeb == null) return;
        if ("taobao".equals(shopPlatform)) {
            shopPlatform = "pdd";
            shopWeb.loadUrl(SHOP_PDD_HOME);
        } else {
            shopPlatform = "taobao";
            shopWeb.loadUrl(SHOP_TAOBAO_HOME);
        }
    }

    /** 把当前网页地址转成对应购物 App 的 scheme，直接拉起 App（不经过系统浏览器） */
    /** 把拼多多/淘宝链接转成 App scheme 并拉起真 App；成功返回 true */
    private boolean launchShoppingApp(String url) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return false;
        Uri uri = Uri.parse(url);
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.US);
        boolean isTaobao = host.contains("taobao") || host.contains("tmall") || host.contains("tb.cn");
        boolean isPdd = host.contains("pinduoduo") || host.contains("yangkeduo");
        if (!isTaobao && !isPdd) return false;
        String pkg = isTaobao ? "com.taobao.taobao" : "com.xunmeng.pinduoduo";
        if (getPackageManager().getLaunchIntentForPackage(pkg) == null) return false;
        Uri target;
        if (isTaobao) {
            target = Uri.parse("taobao://" + url.replaceFirst("^https?://", ""));
        } else {
            String path = uri.getPath();
            if (path == null || path.isEmpty()) path = "/";
            String q = uri.getQuery();
            target = Uri.parse("pinduoduo://com.xunmeng.pinduoduo" + path
                    + (q != null && !q.isEmpty() ? "?" + q : ""));
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, target);
            i.setPackage(pkg);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private void openShopInApp() {
        if (shopWeb == null) return;
        String url = shopWeb.getUrl();
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            Toast.makeText(this, "当前页面不能打开 App", Toast.LENGTH_SHORT).show();
            return;
        }
        if (launchShoppingApp(url)) return;
        Uri uri = Uri.parse(url);
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.US);
        boolean isTaobao = host.contains("taobao") || host.contains("tmall") || host.contains("tb.cn");
        Toast.makeText(this,
                isTaobao ? "没装淘宝 App" : "没装拼多多 App", Toast.LENGTH_SHORT).show();
    }

    private void handleShopBack() {
        if (shopWeb != null && shopWeb.canGoBack()) {
            shopWeb.goBack();
        } else {
            hideShop();
        }
    }

    private void hideShop() {
        if (shopRoot != null) shopRoot.setVisibility(View.GONE);
        shopVisible = false;
        if (shopWeb != null) shopWeb.clearFocus();
    }

    private static final String SHOP_EXTRACT_JS =
            "(function(){try{" +
            "var cl=function(s){return (s||'').replace(/\\s+/g,' ').trim();};" +
            "var out={url:location.href||'',title:document.title||'',text:'',items:[]};" +
            "out.text=cl(document.body?document.body.innerText:'').slice(0,6000);" +
            "var seen={},arr=[];" +
            "var as=document.querySelectorAll('a[href]');" +
            "for(var i=0;i<as.length;i++){var a=as[i],h=a.href||'';" +
            "if(!/(goods|item|detail|taobao|tmall|yangkeduo|pinduoduo)/i.test(h))continue;" +
            "var t=cl(a.innerText);if(!t){var im=a.querySelector('img');if(im)t=cl(im.getAttribute('alt')||'');}" +
            "if(t.length>240)t=t.slice(0,240);if(!t||t.length<4)continue;" +
            "var k=h.split('#')[0];if(seen[k])continue;seen[k]=1;" +
            "if(arr.length<25)arr.push({title:t,href:h});}" +
            "var html=document.documentElement?document.documentElement.innerHTML:'';" +
            "var re=/goods_id[^0-9]{0,6}(\\d{6,})/g,m;" +
            "while((m=re.exec(html))&&arr.length<40){var u='https://mobile.yangkeduo.com/goods.html?goods_id='+m[1];if(!seen[u]){seen[u]=1;arr.push({title:'(商品 '+m[1]+')',href:u});}}" +
            "var re2=/item\\.htm\\?id=(\\d+)/g;" +
            "while((m=re2.exec(html))&&arr.length<55){var u2='https://item.taobao.com/item.htm?id='+m[1];if(!seen[u2]){seen[u2]=1;arr.push({title:'(商品 '+m[1]+')',href:u2});}}" +
            "out.items=arr;return JSON.stringify(out);" +
            "}catch(e){return JSON.stringify({error:String(e)});}})()";

    private void extractShopPage() {
        if (shopWeb == null || !shopVisible) return;
        shopWeb.evaluateJavascript(SHOP_EXTRACT_JS, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                try {
                    if (value == null || "null".equals(value)) {
                        Toast.makeText(MainActivity.this, "没读到页面内容", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    Object decoded = new JSONTokener(value).nextValue();
                    if (!(decoded instanceof String)) {
                        Toast.makeText(MainActivity.this, "页面内容格式不对", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    JSONObject obj = new JSONObject((String) decoded);
                    if (obj.has("error")) {
                        Toast.makeText(MainActivity.this,
                                "读取失败：" + obj.optString("error"), Toast.LENGTH_SHORT).show();
                        return;
                    }
                    String title = obj.optString("title", "");
                    String url = obj.optString("url", "");
                    StringBuilder sb = new StringBuilder();
                    sb.append("【购物页面摘取】\n");
                    sb.append("平台：").append("taobao".equals(shopPlatform) ? "淘宝" : "拼多多").append("\n");
                    if (!title.isEmpty()) sb.append("标题：").append(title).append("\n");
                    if (!url.isEmpty()) sb.append("网址：").append(url).append("\n");
                    JSONArray items = obj.optJSONArray("items");
                    if (items != null && items.length() > 0) {
                        sb.append("候选链接：\n");
                        for (int i = 0; i < items.length(); i++) {
                            JSONObject it = items.optJSONObject(i);
                            if (it == null) continue;
                            sb.append("- ").append(it.optString("title", "")).append(" | ")
                                    .append(it.optString("href", "")).append("\n");
                        }
                    }
                    String text = obj.optString("text", "");
                    if (!text.isEmpty()) {
                        sb.append("页面文字：\n").append(text);
                    }
                    String payload = sb.toString();
                    if (payload.length() > 8000) payload = payload.substring(0, 8000) + "\n…（已截断）";
                    deliverShopResult(payload);
                } catch (Throwable t) {
                    Toast.makeText(MainActivity.this,
                            "读取失败：" + t.getMessage(), Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void deliverShopResult(String payload) {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("float购物页面", payload));
        } catch (Throwable ignored) { }
        hideShop();
        if (web != null) {
            String js = "(function(){try{window.dispatchEvent(new CustomEvent('float-shop-result',{detail:{text:"
                    + JSONObject.quote(payload)
                    + "}}));}catch(e){}})();";
            web.evaluateJavascript(js, null);
        }
        Toast.makeText(this, "已送进聊天输入框，回去加上想买的要求就能发", Toast.LENGTH_LONG).show();
    }

    // ── assets/www 的服务逻辑 ──────────────────────────────────────

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html");
        MIME.put("htm", "text/html");
        MIME.put("js", "application/javascript");
        MIME.put("mjs", "application/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("txt", "text/plain");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("webp", "image/webp");
        MIME.put("gif", "image/gif");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("otf", "font/otf");
        MIME.put("mp3", "audio/mpeg");
        MIME.put("wav", "audio/wav");
        MIME.put("ogg", "audio/ogg");
        MIME.put("m4a", "audio/mp4");
        MIME.put("mp4", "video/mp4");
        MIME.put("webm", "video/webm");
        MIME.put("glb", "model/gltf-binary");
        MIME.put("gltf", "model/gltf+json");
        MIME.put("wasm", "application/wasm");
        MIME.put("webmanifest", "application/manifest+json");
        MIME.put("xml", "application/xml");
        MIME.put("csv", "text/csv");
    }

    private static String mimeOf(String path) {
        int dot = path.lastIndexOf('.');
        if (dot < 0) return "application/octet-stream";
        String ext = path.substring(dot + 1).toLowerCase(Locale.US);
        String m = MIME.get(ext);
        return m != null ? m : "application/octet-stream";
    }

    private WebResourceResponse serveAsset(Uri uri, WebResourceRequest request) {
        String p = uri.getPath();
        if (p == null) p = "/";
        if (p.startsWith("/")) p = p.substring(1);
        try {
            p = java.net.URLDecoder.decode(p, "UTF-8");
        } catch (Throwable ignored) { }
        if (p.contains("..")) return notFound();

        InputStream in = openAsset(p);
        if (in == null) {
            // 没有后缀的路径，试试加 .html / /index.html（Next 静态导出的产物是 xxx.html）
            if (!p.contains(".")) {
                in = openAsset(p + ".html");
                if (in == null) in = openAsset(p + "/index.html");
            } else if (!p.endsWith("/")) {
                in = openAsset(p + "/index.html");
            }
        }
        if (in == null) {
            // 只有「页面跳转」才兜底回首页（保持 SPA 行为）；
            // 缺的 js/css/图片必须真的 404，不能拿 index.html 冒充。
            String accept = "";
            try {
                Map<String, String> h = request.getRequestHeaders();
                if (h != null) {
                    String v = h.get("Accept");
                    if (v == null) v = h.get("accept");
                    if (v != null) accept = v;
                }
            } catch (Throwable ignored) { }
            if (accept.contains("text/html")) {
                InputStream fallback = openAsset("index.html");
                if (fallback != null) {
                    return new WebResourceResponse("text/html", "utf-8", 200, "OK", null, fallback);
                }
            }
            return notFound();
        }

        WebResourceResponse r = new WebResourceResponse(mimeOf(p), "utf-8", 200, "OK", null, in);
        // 字体/资源允许缓存，减少重复读包
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        r.setResponseHeaders(headers);
        return r;
    }

    private InputStream openAsset(String rel) {
        if (rel == null || rel.isEmpty()) rel = "index.html";
        try {
            return getAssets().open(ASSET_ROOT + "/" + rel);
        } catch (IOException e) {
            return null;
        }
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null,
                new ByteArrayInputStream("404".getBytes()));
    }

    // ── 保存到相册/下载：WebView 里 a[download]+blob: 不会启动下载，必须走原生桥 ──

    private class SaveJs {
        // 分块写盘会话：大文件（备份 368MB 这种）整块 base64 字符串会把 WebView 内存撑爆直接闪退，
        // 改成一文件一个会话，JS 每次只传 ~1MB 的 base64 片段过来流式写。
        private final java.util.HashMap<String, WriteSession> writes = new java.util.HashMap<>();
        private int writeSeq = 0;

        private class WriteSession {
            OutputStream os;
            File file;
            Uri uri;
            String mime;
            String path;
        }

        @android.webkit.JavascriptInterface
        public String beginFile(String filename, String mime) {
            try {
                String safeName = sanitizeFilename(filename);
                String safeMime = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime.trim();
                WriteSession session = new WriteSession();
                session.mime = safeMime;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        && (safeMime.startsWith("image/") || safeMime.startsWith("video/"))) {
                    // 图片/视频 → MediaStore（相册可见）
                    boolean isVideo = safeMime.startsWith("video/");
                    Uri collection = isVideo ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                    String bucket = (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                            + "/AA慕容专属/float专属下载";
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, safeMime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, bucket);
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    android.content.ContentResolver resolver = getContentResolver();
                    Uri item = resolver.insert(collection, values);
                    if (item == null) return "ERR:MediaStore";
                    OutputStream os = resolver.openOutputStream(item);
                    if (os == null) {
                        try { resolver.delete(item, null, null); } catch (Throwable ignored) { }
                        return "ERR:openOutputStream";
                    }
                    session.uri = item;
                    session.os = os;
                    session.path = Environment.getExternalStorageDirectory().getAbsolutePath() + "/" + bucket + "/" + safeName;
                } else {
                    // 其他文件 → 用户指定文件夹 /sdcard/AA慕容专属/float专属下载（需要「所有文件访问」权限）
                    boolean canWrite;
                    if (Build.VERSION.SDK_INT >= 30) {
                        canWrite = Environment.isExternalStorageManager();
                    } else {
                        canWrite = checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
                    }
                    if (!canWrite) {
                        requestSavePermissionAsync();
                        return "ERR:permission";
                    }
                    File dir = new File(Environment.getExternalStorageDirectory(), "AA慕容专属/float专属下载");
                    if (!dir.exists()) dir.mkdirs();
                    File out = uniqueFile(dir, safeName);
                    session.file = out;
                    session.os = new FileOutputStream(out);
                    session.path = out.getAbsolutePath();
                }

                String token;
                synchronized (writes) {
                    token = "w" + (++writeSeq) + "_" + System.currentTimeMillis();
                    writes.put(token, session);
                }
                return "OK:" + token;
            } catch (Throwable t) {
                return "ERR:" + (t.getMessage() == null ? t.toString() : t.getMessage());
            }
        }

        @android.webkit.JavascriptInterface
        public String writeChunk(String token, String base64) {
            WriteSession session;
            synchronized (writes) { session = writes.get(token); }
            if (session == null) return "ERR:no_session";
            try {
                byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                if (data.length > 0) session.os.write(data);
                return "OK";
            } catch (Throwable t) {
                return "ERR:" + (t.getMessage() == null ? t.toString() : t.getMessage());
            }
        }

        @android.webkit.JavascriptInterface
        public String endFile(String token) {
            WriteSession session;
            synchronized (writes) { session = writes.remove(token); }
            if (session == null) return "ERR:no_session";
            try {
                try { session.os.flush(); } catch (Throwable ignored) { }
                session.os.close();
                if (session.uri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContentResolver().update(session.uri, done, null, null);
                } else if (session.file != null && (session.mime.startsWith("image/") || session.mime.startsWith("video/"))) {
                    sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(session.file)));
                }
                return "OK:" + session.path;
            } catch (Throwable t) {
                return "ERR:" + (t.getMessage() == null ? t.toString() : t.getMessage());
            }
        }

        @android.webkit.JavascriptInterface
        public void abortFile(String token) {
            WriteSession session;
            synchronized (writes) { session = writes.remove(token); }
            if (session == null) return;
            try { session.os.close(); } catch (Throwable ignored) { }
            try {
                if (session.uri != null) getContentResolver().delete(session.uri, null, null);
                else if (session.file != null && session.file.exists()) session.file.delete();
            } catch (Throwable ignored) { }
        }

        /** 没权限时拉起「所有文件访问」授权页（从后台线程切回主线程） */
        private void requestSavePermissionAsync() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (Build.VERSION.SDK_INT >= 30) {
                            Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                            i.setData(Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                        } else {
                            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_SAVE_PERM);
                        }
                    } catch (Throwable t) {
                        try {
                            startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                        } catch (Throwable ignored) { }
                    }
                }
            });
        }

        @android.webkit.JavascriptInterface
        public String saveBase64(String filename, String mime, String base64) {
            try {
                String safeName = sanitizeFilename(filename);
                String safeMime = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime.trim();
                byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                if (data.length == 0) return "ERR:empty";

                // 图片/视频（Android 10+）走 MediaStore：登记进系统媒体库，
                // 相册里才能看到（直接写 /sdcard 下自定义文件夹，系统不会索引 → 相册不显示）。
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        && (safeMime.startsWith("image/") || safeMime.startsWith("video/"))) {
                    return saveMediaViaMediaStore(safeName, safeMime, data);
                }

                // 其他文件保存到用户指定的文件夹：内部存储根目录 / AA慕容专属/float专属下载
                // （Android 11+ 需要「所有文件访问」权限；没有就先拉起授权页）
                boolean canWrite;
                if (Build.VERSION.SDK_INT >= 30) {
                    canWrite = Environment.isExternalStorageManager();
                } else {
                    canWrite = checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
                }
                if (!canWrite) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                if (Build.VERSION.SDK_INT >= 30) {
                                    Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                                    i.setData(Uri.parse("package:" + getPackageName()));
                                    startActivity(i);
                                } else {
                                    requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_SAVE_PERM);
                                }
                            } catch (Throwable t) {
                                try {
                                    startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                                } catch (Throwable ignored) { }
                            }
                        }
                    });
                    return "ERR:permission";
                }
                File dir = new File(Environment.getExternalStorageDirectory(), "AA慕容专属/float专属下载");
                if (!dir.exists()) dir.mkdirs();
                File out = uniqueFile(dir, safeName);
                FileOutputStream fos = new FileOutputStream(out);
                try {
                    fos.write(data);
                } finally {
                    try { fos.close(); } catch (IOException ignored) { }
                }
                if (safeMime.startsWith("image/") || safeMime.startsWith("video/")) {
                    sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(out)));
                }
                return "OK:" + out.getAbsolutePath();
            } catch (Throwable t) {
                return "ERR:" + (t.getMessage() == null ? t.toString() : t.getMessage());
            }
        }

        /**
         * 把图片/视频通过 MediaStore 存进相册（Android 10+ 不需要「所有文件访问」权限也能写）。
         * 落盘位置：/sdcard/Pictures/AA慕容专属/float专属下载（视频在 Movies 下），相册里能直接看到。
         */
        private String saveMediaViaMediaStore(String name, String mime, byte[] data) throws Exception {
            boolean isVideo = mime.startsWith("video/");
            Uri collection = isVideo ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            String bucket = (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                    + "/AA慕容专属/float专属下载";
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, bucket);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            android.content.ContentResolver resolver = getContentResolver();
            Uri item = resolver.insert(collection, values);
            if (item == null) return "ERR:MediaStore";
            try {
                OutputStream os = resolver.openOutputStream(item);
                if (os == null) {
                    resolver.delete(item, null, null);
                    return "ERR:openOutputStream";
                }
                try {
                    os.write(data);
                    os.flush();
                } finally {
                    try { os.close(); } catch (IOException ignored) { }
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(item, done, null, null);
            } catch (Throwable t) {
                try { resolver.delete(item, null, null); } catch (Throwable ignored) { }
                if (t instanceof Exception) throw (Exception) t;
                throw new Exception(String.valueOf(t));
            }
            return "OK:" + Environment.getExternalStorageDirectory().getAbsolutePath() + "/" + bucket + "/" + name;
        }

        /** 同名文件已存在时自动加 (1)(2)…，不覆盖旧文件 */
        private File uniqueFile(File dir, String name) {
            File f = new File(dir, name);
            if (!f.exists()) return f;
            int dot = name.lastIndexOf('.');
            String base = dot > 0 ? name.substring(0, dot) : name;
            String ext = dot > 0 ? name.substring(dot) : "";
            for (int i = 1; i < 1000; i++) {
                File g = new File(dir, base + " (" + i + ")" + ext);
                if (!g.exists()) return g;
            }
            return f;
        }

        private String sanitizeFilename(String filename) {
            String name = (filename == null || filename.trim().isEmpty())
                    ? ("float-" + System.currentTimeMillis()) : filename.trim();
            name = name.replace('\\', '_').replace('/', '_').replace(':', '_').replace('*', '_')
                    .replace('?', '_').replace('"', '_').replace('<', '_').replace('>', '_').replace('|', '_');
            if (name.length() > 120) name = name.substring(0, 120);
            return name;
        }
    }

    /** 网页/自定义 APP 排的每日提醒 → 系统闹钟（float 没开着也能弹通知） */
    private class AlarmJs {
        @JavascriptInterface
        public boolean scheduleDaily(String id, int hour, int minute, String title, String body) {
            return ReminderReceiver.scheduleDaily(MainActivity.this, id, hour, minute, title, body);
        }

        @JavascriptInterface
        public boolean cancel(String id) {
            return ReminderReceiver.cancel(MainActivity.this, id);
        }

        @JavascriptInterface
        public boolean post(String title, String body) {
            try {
                ReminderReceiver.showNotification(MainActivity.this, "manual", title == null ? "" : title, body == null ? "" : body);
                return true;
            } catch (Throwable t) {
                return false;
            }
        }
    }

    private class HealthJs {
        @android.webkit.JavascriptInterface
        public boolean isSupported() {
            try { return healthBridge != null && healthBridge.isSupported(); } catch (Throwable t) { return false; }
        }

        @android.webkit.JavascriptInterface
        public boolean hasPermissions() {
            try { return healthBridge != null && healthBridge.hasPermissions(); } catch (Throwable t) { return false; }
        }

        @android.webkit.JavascriptInterface
        public void requestPermissions(final String callbackId) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (healthBridge == null) {
                            deliverHealth(callbackId, "{\"error\":\"unsupported\"}");
                            return;
                        }
                        Intent intent = new Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS");
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        intent.putExtra("android.intent.extra.PACKAGE_NAME", getPackageName());
                        startActivity(intent);
                        deliverHealth(callbackId, "{\"error\":\"permission_settings\"}");
                    } catch (Throwable t) {
                        try {
                            Intent fallback = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            fallback.setData(Uri.parse("package:" + getPackageName()));
                            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fallback);
                            deliverHealth(callbackId, "{\"error\":\"permission_settings\"}");
                        } catch (Throwable t2) {
                            deliverHealth(callbackId, "{\"error\":\"request_failed\"}");
                        }
                    }
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void readDay(final String callbackId, final String dateKey) {
            if (healthBridge == null) {
                deliverHealth(callbackId, "{\"error\":\"unsupported\"}");
                return;
            }
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String json = healthBridge.readDayJson(dateKey);
                    deliverHealth(callbackId, json);
                }
            }).start();
        }
    }

    private void deliverHealth(final String callbackId, final String json) {
        if (callbackId == null) return;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                String js = "window.__floatHealthCallbacks&&window.__floatHealthCallbacks["
                        + JSONObject.quote(callbackId) + "](" + JSONObject.quote(json) + ")";
                web.evaluateJavascript(js, null);
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_GEO_PERM && pendingGeoCallback != null) {
            boolean granted = false;
            for (int result : grantResults) {
                if (result == PackageManager.PERMISSION_GRANTED) { granted = true; break; }
            }
            pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
            pendingGeoOrigin = null;
            pendingGeoCallback = null;
        }
        if (requestCode == REQ_HEALTH_PERM && pendingHealthPermissionCallback != null) {
            String callbackId = pendingHealthPermissionCallback;
            pendingHealthPermissionCallback = null;
            boolean granted = false;
            try { granted = healthBridge != null && healthBridge.hasPermissions(); } catch (Throwable ignored) { }
            deliverHealth(callbackId, granted ? "{\"granted\":true}" : "{\"error\":\"permission\"}");
        }
    }
}
