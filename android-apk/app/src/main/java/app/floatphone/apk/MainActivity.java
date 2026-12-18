package app.floatphone.apk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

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
    private ValueCallback<Uri[]> fileCb;
    private int lastIme = -1;
    private HealthConnectBridge healthBridge;
    private String pendingHealthPermissionCallback;
    private static final int REQ_HEALTH_PERM = 7002;
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private static final int REQ_GEO_PERM = 7003;
    private static final int REQ_SAVE_PERM = 7004;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        FrameLayout root = new FrameLayout(this);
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
                fileCb = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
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
        web.loadUrl(START_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCb != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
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
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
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
