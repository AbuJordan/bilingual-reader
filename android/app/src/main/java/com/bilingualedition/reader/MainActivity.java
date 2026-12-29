package com.bilingualedition.reader;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.BridgeActivity;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

public class MainActivity extends BridgeActivity {
    private boolean upgradedAppVersion = false;
    private volatile String pendingAuthToken = null;
    private volatile String pendingAuthUserEncoded = null;
    private volatile String pendingGoogleSignInResultJson = null;
    private volatile String pendingImportPayloadJson = null;
    private LocalWifiTransferServer wifiTransferServer = null;

    private static final int PAPER_BG_COLOR = Color.parseColor("#F7F5F0");

    private void applyLightSystemBars() {
        try {
            android.view.Window window = getWindow();
            if (window == null) return;
            View decorView = window.getDecorView();
            if (decorView != null) {
                decorView.setBackgroundColor(PAPER_BG_COLOR);
                WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, decorView);
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(true);
                    controller.setAppearanceLightNavigationBars(true);
                }
            }
        } catch (Throwable ignored) {}
    }

    private void applyEdgeToEdgeInsets() {
        try {
            View container = null;
            if (bridge != null && bridge.getWebView() != null && bridge.getWebView().getParent() instanceof View) {
                container = (View) bridge.getWebView().getParent();
            }
            if (container == null) {
                container = findViewById(android.R.id.content);
            }
            if (container == null) return;

            container.setBackgroundColor(PAPER_BG_COLOR);
            ViewCompat.setOnApplyWindowInsetsListener(container, (v, insets) -> {
                Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
                boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
                int bottomInset = imeVisible ? Math.max(bars.bottom, ime.bottom) : bars.bottom;
                v.setPadding(bars.left, bars.top, bars.right, bottomInset);

                return new WindowInsetsCompat.Builder(insets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.of(0, 0, 0, 0)
                    )
                    .build();
            });
            ViewCompat.requestApplyInsets(container);
        } catch (Throwable ignored) {}
    }

    private void deleteRecursive(java.io.File fileOrDirectory) {
        if (fileOrDirectory == null || !fileOrDirectory.exists()) return;
        if (fileOrDirectory.isDirectory()) {
            java.io.File[] children = fileOrDirectory.listFiles();
            if (children != null) {
                for (java.io.File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        try {
            fileOrDirectory.delete();
        } catch (Throwable ignored) {}
    }

    private void clearStaleWebViewServiceWorkerOnUpgrade() {
        try {
            long currentVersionCode = 0L;
            android.content.pm.PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                currentVersionCode = pInfo.getLongVersionCode();
            } else {
                currentVersionCode = pInfo.versionCode;
            }

            android.content.SharedPreferences prefs = getSharedPreferences("be_app_meta", Context.MODE_PRIVATE);
            long lastVersionCode = prefs.getLong("last_version_code", -1L);
            if (lastVersionCode != currentVersionCode) {
                upgradedAppVersion = true;
                // Clear ONLY WebView Service Worker & HTTP caches so old PWA builds (e.g. build-179)
                // can never hijack local APK assets after an update. IndexedDB & LocalStorage are untouched.
                java.io.File appDataDir = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N)
                        ? getDataDir()
                        : new java.io.File(getApplicationInfo().dataDir);
                java.io.File webviewDir = new java.io.File(appDataDir, "app_webview");
                String[] stalePaths = new String[] {
                    "Service Worker",
                    "Default/Service Worker",
                    "Cache",
                    "Default/Cache",
                    "Code Cache",
                    "Default/Code Cache"
                };
                for (String rel : stalePaths) {
                    deleteRecursive(new java.io.File(webviewDir, rel));
                }
                prefs.edit().putLong("last_version_code", currentVersionCode).apply();
            }
        } catch (Throwable ignored) {}
    }

    private void applyCompactPhoneOrientationLock() {
        try {
            int swDp = getResources().getConfiguration().smallestScreenWidthDp;
            if (swDp > 0 && swDp < 600) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        clearStaleWebViewServiceWorkerOnUpgrade();
        super.onCreate(savedInstanceState);
        applyCompactPhoneOrientationLock();
        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        );
        applyLightSystemBars();
        applyEdgeToEdgeInsets();
        // Ensure zero-permission USB app-private folder exists immediately (Android/data/com.bilingualedition.reader/files)
        try {
            java.io.File appFilesDir = getExternalFilesDir(null);
            if (appFilesDir != null && !appFilesDir.exists()) {
                appFilesDir.mkdirs();
            }
        } catch (Throwable ignored) {}
        handleNotificationIntent(getIntent());
        handleIncomingAuthIntent(getIntent());
        handleIncomingFileIntent(getIntent());

        if (bridge != null && bridge.getWebView() != null) {
            // Prevent Android / E-Ink OS Force Dark from inverting book cover thumbnails into film negatives
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    getWindow().getDecorView().setForceDarkAllowed(false);
                    bridge.getWebView().setForceDarkAllowed(false);
                }
                android.webkit.WebSettings ws = bridge.getWebView().getSettings();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    ws.setAlgorithmicDarkeningAllowed(false);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ws.setForceDark(android.webkit.WebSettings.FORCE_DARK_OFF);
                }
            } catch (Throwable ignored) {}
            if (upgradedAppVersion) {
                try {
                    bridge.getWebView().clearCache(true);
                } catch (Throwable ignored) {}
            }
            bridge.getWebView().addJavascriptInterface(new AndroidNativeFileBridge(this), "AndroidNativeFileBridge");
            if (pendingAuthToken != null) {
                dispatchAuthTokenToWebView(pendingAuthToken, pendingAuthUserEncoded, 200L);
            }
            if (pendingImportPayloadJson != null) {
                dispatchPendingImportToWebView(pendingImportPayloadJson, 350L);
            }
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyLightSystemBars();
        if (pendingAuthToken != null) {
            dispatchAuthTokenToWebView(pendingAuthToken, pendingAuthUserEncoded, 250L);
        }
        if (pendingGoogleSignInResultJson != null) {
            dispatchPendingGoogleSignInResultToWebView(pendingGoogleSignInResultJson, 220L);
        }
        if (pendingImportPayloadJson != null) {
            dispatchPendingImportToWebView(pendingImportPayloadJson, 300L);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyLightSystemBars();
        }
    }

    private void handleIncomingAuthIntent(Intent intent) {
        if (intent == null) return;
        android.net.Uri uri = intent.getData();
        if (uri == null) return;
        if ("bilingualedition".equalsIgnoreCase(uri.getScheme()) && "auth".equalsIgnoreCase(uri.getHost())) {
            String token = uri.getQueryParameter("token");
            String userParam = uri.getQueryParameter("u");
            if (token != null && !token.trim().isEmpty()) {
                pendingAuthToken = token.trim();
                pendingAuthUserEncoded = (userParam != null && !userParam.trim().isEmpty()) ? userParam.trim() : null;
                // Delay slightly so MainActivity transitions past onNewIntent -> onResume before WebView runs JS
                dispatchAuthTokenToWebView(pendingAuthToken, pendingAuthUserEncoded, 180L);
            }
        }
    }

    private void dispatchAuthTokenToWebView(final String token, final String userEncoded, long delayMs) {
        if (token == null || bridge == null || bridge.getWebView() == null) return;
        final String safeToken = token.replace("\\", "\\\\").replace("'", "\\'");
        final String safeUser = userEncoded != null ? userEncoded.replace("\\", "\\\\").replace("'", "\\'") : "";
        bridge.getWebView().postDelayed(new Runnable() {
            @Override
            public void run() {
                if (bridge == null || bridge.getWebView() == null) return;
                String js = "try { window.dispatchEvent(new CustomEvent('nativeAuthTokenReceived', { detail: { token: '" + safeToken + "', u: '" + safeUser + "' } })); } catch(e) { console.error(e); }";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        }, Math.max(0L, delayMs));
    }

    public String consumePendingAuthTokenInternal() {
        String tok = pendingAuthToken;
        pendingAuthToken = null;
        pendingAuthUserEncoded = null;
        return tok != null ? tok : "";
    }

    public String consumePendingAuthPayloadInternal() {
        String tok = pendingAuthToken;
        String usr = pendingAuthUserEncoded;
        pendingAuthToken = null;
        pendingAuthUserEncoded = null;
        if (tok == null || tok.isEmpty()) return "";
        try {
            org.json.JSONObject obj = new org.json.JSONObject();
            obj.put("token", tok);
            if (usr != null && !usr.isEmpty()) {
                obj.put("u", usr);
            }
            return obj.toString();
        } catch (Exception e) {
            return "";
        }
    }

    public void ackPendingAuthTokenInternal(String token) {
        if (token != null && pendingAuthToken != null && pendingAuthToken.equals(token.trim())) {
            pendingAuthToken = null;
            pendingAuthUserEncoded = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == 9988 && resultCode == RESULT_OK && data != null) {
            android.net.Uri uri = data.getData();
            if (uri != null) {
                processAndImportUri(uri);
            }
        }
    }

    private String resolveDisplayFileName(android.net.Uri fileUri) {
        String rawFileName = null;
        if (fileUri == null) return "imported_book.be";
        try {
            if ("content".equalsIgnoreCase(fileUri.getScheme())) {
                android.database.Cursor cursor = getContentResolver().query(
                    fileUri,
                    new String[] { android.provider.OpenableColumns.DISPLAY_NAME },
                    null,
                    null,
                    null
                );
                if (cursor != null) {
                    try {
                        if (cursor.moveToFirst()) {
                            int idx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                            if (idx >= 0) {
                                String dn = cursor.getString(idx);
                                if (dn != null && !dn.trim().isEmpty()) {
                                    rawFileName = dn.trim();
                                }
                            }
                        }
                    } finally {
                        cursor.close();
                    }
                }
            }
        } catch (Throwable ignored) {}

        if (rawFileName == null || rawFileName.isEmpty()) {
            try {
                String seg = fileUri.getLastPathSegment();
                if (seg != null && !seg.trim().isEmpty()) {
                    int slash = seg.lastIndexOf('/');
                    if (slash >= 0) seg = seg.substring(slash + 1);
                    int colon = seg.lastIndexOf(':');
                    if (colon >= 0 && (seg.toLowerCase(java.util.Locale.US).endsWith(".be")
                            || seg.toLowerCase(java.util.Locale.US).endsWith(".zip")
                            || seg.toLowerCase(java.util.Locale.US).endsWith(".epub"))) {
                        seg = seg.substring(colon + 1);
                    }
                    rawFileName = seg.trim();
                }
            } catch (Throwable ignored) {}
        }

        if (rawFileName == null || rawFileName.isEmpty()) {
            rawFileName = "imported_book.be";
        }
        String lower = rawFileName.toLowerCase(java.util.Locale.US);
        if (!lower.endsWith(".be") && !lower.endsWith(".zip") && !lower.endsWith(".epub")) {
            rawFileName = rawFileName + ".be";
        }
        return rawFileName;
    }

    private void dispatchPendingImportToWebView(final String payloadJson, long delayMs) {
        if (payloadJson == null || payloadJson.isEmpty() || bridge == null || bridge.getWebView() == null) return;
        final String escapedJson = org.json.JSONObject.quote(payloadJson);
        bridge.getWebView().postDelayed(new Runnable() {
            @Override
            public void run() {
                if (bridge == null || bridge.getWebView() == null) return;
                String js = "try { var __d = JSON.parse(" + escapedJson + "); window.dispatchEvent(new CustomEvent('importFileFromNativeIntent', { detail: __d })); } catch(e){ console.error(e); }";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        }, Math.max(0L, delayMs));
    }

    public synchronized String consumePendingImportFileInternal() {
        String payload = pendingImportPayloadJson;
        pendingImportPayloadJson = null;
        return payload != null ? payload : "";
    }

    public void deleteTempImportFileInternal(String relativeCachePath) {
        try {
            if (relativeCachePath == null || !relativeCachePath.startsWith("incoming_imports/")) return;
            java.io.File target = new java.io.File(getCacheDir(), relativeCachePath);
            java.io.File allowedRoot = new java.io.File(getCacheDir(), "incoming_imports").getCanonicalFile();
            if (target.getCanonicalPath().startsWith(allowedRoot.getPath()) && target.exists()) {
                target.delete();
            }
        } catch (Throwable ignored) {}
    }

    private void processAndImportUri(final android.net.Uri fileUri) {
        if (fileUri == null) return;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    java.io.InputStream inputStream = getContentResolver().openInputStream(fileUri);
                    if (inputStream == null) return;

                    String displayName = resolveDisplayFileName(fileUri);
                    String safeDiskName = System.currentTimeMillis() + "_" + displayName.replaceAll("[^a-zA-Z0-9._-]", "_");
                    java.io.File importsDir = new java.io.File(getCacheDir(), "incoming_imports");
                    if (!importsDir.exists()) importsDir.mkdirs();
                    java.io.File outFile = new java.io.File(importsDir, safeDiskName);

                    long totalBytes = 0L;
                    java.io.FileOutputStream fos = new java.io.FileOutputStream(outFile);
                    try {
                        byte[] buf = new byte[32768];
                        int nRead;
                        while ((nRead = inputStream.read(buf, 0, buf.length)) != -1) {
                            fos.write(buf, 0, nRead);
                            totalBytes += nRead;
                        }
                        fos.flush();
                    } finally {
                        try { fos.close(); } catch (Throwable ignored) {}
                        try { inputStream.close(); } catch (Throwable ignored) {}
                    }

                    if (totalBytes <= 0) {
                        outFile.delete();
                        return;
                    }

                    org.json.JSONObject payload = new org.json.JSONObject();
                    payload.put("fileName", displayName);
                    payload.put("cachePath", "incoming_imports/" + safeDiskName);
                    payload.put("absolutePath", outFile.getAbsolutePath());
                    payload.put("size", totalBytes);

                    final String payloadJson = payload.toString();
                    pendingImportPayloadJson = payloadJson;
                    dispatchPendingImportToWebView(payloadJson, 150L);
                } catch (Exception e) {
                    android.util.Log.e("MainActivity", "Error staging incoming file URI", e);
                }
            }
        }).start();
    }

    public void requestEinkRepaintInternal() {
        runOnUiThread(() -> {
            try {
                View webView = (bridge != null) ? bridge.getWebView() : null;
                View decor = (getWindow() != null) ? getWindow().getDecorView() : null;
                if (webView != null) {
                    webView.invalidate();
                    webView.postInvalidateOnAnimation();
                    webView.postDelayed(() -> {
                        try {
                            webView.invalidate();
                            if (decor != null) decor.invalidate();
                        } catch (Throwable ignored) {}
                    }, 80L);
                }
                if (decor != null) {
                    decor.invalidate();
                }
            } catch (Throwable ignored) {}
        });
    }

    public static class AndroidNativeFileBridge {
        private final Context context;

        public AndroidNativeFileBridge(Context context) {
            this.context = context;
        }

        @JavascriptInterface
        public boolean isEinkDevice() {
            try {
                String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(java.util.Locale.US) : "";
                String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(java.util.Locale.US) : "";
                String model = Build.MODEL != null ? Build.MODEL.toLowerCase(java.util.Locale.US) : "";
                String device = Build.DEVICE != null ? Build.DEVICE.toLowerCase(java.util.Locale.US) : "";
                String product = Build.PRODUCT != null ? Build.PRODUCT.toLowerCase(java.util.Locale.US) : "";
                String display = Build.DISPLAY != null ? Build.DISPLAY.toLowerCase(java.util.Locale.US) : "";
                String fingerprint = Build.FINGERPRINT != null ? Build.FINGERPRINT.toLowerCase(java.util.Locale.US) : "";

                String combined = manufacturer + " " + brand + " " + model + " " + device + " " + product + " " + display + " " + fingerprint;

                String[] einkTokens = new String[] {
                    "onyx", "boox", "obook", "o-book", "ebook", "e-book", "boyue", "likebook", "meebook", "bigme",
                    "ratta", "supernote", "pocketbook", "tolino", "kobo", "ireader",
                    "moaan", "viwoods", "dasung", "hanvon", "inkpalm", "nook",
                    "kindle", "remarkable", "quaderno", "eink", "e-ink",
                    "jdread", "topjoy", "guoyue", "readmoo", "hyread", "bookeen", "vivlio", "inkbook", "tagus", "icarus"
                };
                for (String token : einkTokens) {
                    if (combined.contains(token)) {
                        return true;
                    }
                }

                // Hisense E-Ink phones and readers (A5, A6, A7, A9, Touch, Hi Reader, HiBreak)
                if (manufacturer.contains("hisense") || brand.contains("hisense")) {
                    if (model.contains("a5") || model.contains("a6") || model.contains("a7") || model.contains("a9")
                            || model.contains("touch") || model.contains("hireader") || model.contains("hi reader")
                            || model.contains("hibreak") || model.contains("hlte")) {
                        return true;
                    }
                }

                // Check kernel/sysfs EPD & Rockchip EBC (E-Ink Book Controller) markers
                String[] epdPaths = new String[] {
                    "/dev/epd",
                    "/dev/ebc",
                    "/dev/epdc",
                    "/dev/mxc_epdc_fb",
                    "/sys/class/ebc",
                    "/sys/module/ebc",
                    "/sys/devices/platform/ebc",
                    "/sys/devices/platform/epd",
                    "/sys/class/graphics/fb0/epd_mode",
                    "/sys/class/graphics/fb0/waveform_mode",
                    "/sys/class/graphics/fb0/epd_refresh",
                    "/sys/class/graphics/fb0/eink_mode"
                };
                for (String path : epdPaths) {
                    if (new java.io.File(path).exists()) {
                        return true;
                    }
                }

                // Check common E-Ink vendor & Rockchip EBC system properties safely via reflection
                try {
                    Class<?> sp = Class.forName("android.os.SystemProperties");
                    java.lang.reflect.Method getMethod = sp.getMethod("get", String.class, String.class);
                    String[] props = new String[] {
                        "ro.eink.version",
                        "ro.eink.panel",
                        "ro.build.eink",
                        "ro.product.eink",
                        "ro.rk.eink",
                        "ro.vendor.ebc",
                        "persist.sys.eink",
                        "persist.sys.eink_mode",
                        "persist.vendor.eink",
                        "sys.eink.mode",
                        "ro.epd.panel",
                        "ro.epd.version",
                        "ro.onyx.product",
                        "ro.obook.version"
                    };
                    for (String prop : props) {
                        String val = (String) getMethod.invoke(null, prop, "");
                        if (val != null && !val.trim().isEmpty()) {
                            return true;
                        }
                    }
                } catch (Throwable ignored) {}
            } catch (Throwable ignored) {}
            return false;
        }

        @JavascriptInterface
        public boolean hasSystemFilePicker() {
            try {
                android.content.pm.PackageManager pm = context.getPackageManager();
                Intent openDoc = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                openDoc.addCategory(Intent.CATEGORY_OPENABLE);
                openDoc.setType("*/*");
                if (openDoc.resolveActivity(pm) != null) return true;

                Intent getContent = new Intent(Intent.ACTION_GET_CONTENT);
                getContent.addCategory(Intent.CATEGORY_OPENABLE);
                getContent.setType("*/*");
                return getContent.resolveActivity(pm) != null;
            } catch (Throwable ignored) {
                return true;
            }
        }

        @JavascriptInterface
        public boolean isEinkBuild() {
            return isEinkDevice();
        }

        @JavascriptInterface
        public void requestEinkRepaint() {
            if (context instanceof MainActivity) {
                ((MainActivity) context).requestEinkRepaintInternal();
            }
        }

        @JavascriptInterface
        public void startNativeGoogleSignIn(String webClientId) {
            if (context instanceof MainActivity) {
                ((MainActivity) context).startNativeGoogleSignInInternal(webClientId);
            }
        }

        @JavascriptInterface
        public String consumePendingGoogleSignInResult() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).consumePendingGoogleSignInResultInternal();
            }
            return "";
        }

        @JavascriptInterface
        public void openExternalAuthUrl(String url) {
            try {
                if (url == null || url.trim().isEmpty()) return;
                Intent intent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url.trim()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            } catch (Exception e) {
                android.util.Log.e("MainActivity", "Error opening external auth URL", e);
            }
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            try {
                if (url == null || url.trim().isEmpty()) return;
                Intent intent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url.trim()));
                if (context instanceof MainActivity) {
                    // Launch from Activity without FLAG_ACTIVITY_NEW_TASK so pressing Back in the browser returns to our app
                    ((MainActivity) context).startActivity(intent);
                } else {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                }
            } catch (Exception e) {
                android.util.Log.e("MainActivity", "Error opening external URL", e);
            }
        }

        @JavascriptInterface
        public String consumePendingAuthToken() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).consumePendingAuthTokenInternal();
            }
            return "";
        }

        @JavascriptInterface
        public String consumePendingAuthPayload() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).consumePendingAuthPayloadInternal();
            }
            return "";
        }

        @JavascriptInterface
        public void ackPendingAuthToken(String token) {
            if (context instanceof MainActivity) {
                ((MainActivity) context).ackPendingAuthTokenInternal(token);
            }
        }

        @JavascriptInterface
        public String consumePendingImportFile() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).consumePendingImportFileInternal();
            }
            return "";
        }

        @JavascriptInterface
        public void deleteTempImportFile(String relativeCachePath) {
            if (context instanceof MainActivity) {
                ((MainActivity) context).deleteTempImportFileInternal(relativeCachePath);
            }
        }

        @JavascriptInterface
        public boolean isAllFilesPermissionGranted() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    android.content.pm.PackageInfo pInfo = context.getPackageManager().getPackageInfo(
                        context.getPackageName(),
                        android.content.pm.PackageManager.GET_PERMISSIONS
                    );
                    boolean declaresAllFiles = false;
                    if (pInfo != null && pInfo.requestedPermissions != null) {
                        for (String perm : pInfo.requestedPermissions) {
                            if (android.Manifest.permission.MANAGE_EXTERNAL_STORAGE.equals(perm)) {
                                declaresAllFiles = true;
                                break;
                            }
                        }
                    }
                    // Google Play builds use Storage Access Framework and do not declare MANAGE_EXTERNAL_STORAGE
                    if (!declaresAllFiles) return true;
                } catch (Throwable ignored) {}
                return android.os.Environment.isExternalStorageManager();
            }
            return true;
        }

        @JavascriptInterface
        public void openAllFilesSettings() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(android.net.Uri.parse("package:" + context.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                } catch (Exception e) {
                    try {
                        Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        context.startActivity(intent);
                    } catch (Exception ex) {}
                }
            }
        }

        @JavascriptInterface
        public void openNativeSafPicker() {
            try {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                if (context instanceof MainActivity) {
                    ((MainActivity) context).startActivityForResult(intent, 9988);
                }
            } catch (Exception e) {
                android.util.Log.e("MainActivity", "Error launching SAF file picker", e);
            }
        }

        @JavascriptInterface
        public String getAppInternalFilesPath() {
            java.io.File dir = context.getExternalFilesDir(null);
            if (dir != null) {
                return dir.getAbsolutePath();
            }
            return "/Android/data/" + context.getPackageName() + "/files";
        }

        @JavascriptInterface
        public String listFolder(String relativePath) {
            try {
                java.io.File targetDir;
                if (relativePath != null && (relativePath.equals("APP_FILES") || relativePath.startsWith("APP_FILES/"))) {
                    java.io.File appRoot = context.getExternalFilesDir(null);
                    if (appRoot == null) return "[]";
                    if (!appRoot.exists()) appRoot.mkdirs();
                    String sub = relativePath.equals("APP_FILES") ? "" : relativePath.substring("APP_FILES/".length());
                    targetDir = sub.isEmpty() ? appRoot : new java.io.File(appRoot, sub);
                    if (!targetDir.getCanonicalPath().startsWith(appRoot.getCanonicalPath())) {
                        return "[]";
                    }
                } else {
                    java.io.File storageDir = android.os.Environment.getExternalStorageDirectory();
                    if (relativePath == null || relativePath.isEmpty()) {
                        targetDir = storageDir;
                    } else {
                        targetDir = new java.io.File(storageDir, relativePath);
                        if (!targetDir.exists() || !targetDir.isDirectory()) {
                            targetDir = new java.io.File("/storage/emulated/0/" + relativePath);
                        }
                        if (!targetDir.exists() || !targetDir.isDirectory()) {
                            targetDir = new java.io.File("/sdcard/" + relativePath);
                        }
                    }
                }

                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    return "[]";
                }

                java.io.File[] files = targetDir.listFiles();
                if (files == null) return "[]";

                org.json.JSONArray arr = new org.json.JSONArray();
                for (java.io.File f : files) {
                    org.json.JSONObject obj = new org.json.JSONObject();
                    obj.put("name", f.getName());
                    obj.put("type", f.isDirectory() ? "directory" : "file");
                    obj.put("size", f.length());
                    arr.put(obj);
                }
                return arr.toString();
            } catch (Exception e) {
                return "[]";
            }
        }

        @JavascriptInterface
        public String readFileBase64(String relativePath) {
            try {
                java.io.File targetFile = null;
                if (relativePath != null && relativePath.startsWith("APP_FILES/")) {
                    java.io.File appRoot = context.getExternalFilesDir(null);
                    if (appRoot != null) {
                        String sub = relativePath.substring("APP_FILES/".length());
                        java.io.File candidate = new java.io.File(appRoot, sub);
                        if (candidate.getCanonicalPath().startsWith(appRoot.getCanonicalPath()) && candidate.exists() && candidate.isFile()) {
                            targetFile = candidate;
                        }
                    }
                } else {
                    java.io.File storageDir = android.os.Environment.getExternalStorageDirectory();
                    java.io.File[] candidateFiles = new java.io.File[] {
                        new java.io.File(storageDir, relativePath),
                        new java.io.File("/storage/emulated/0/" + relativePath),
                        new java.io.File("/sdcard/" + relativePath),
                        new java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DCIM), relativePath.replace("DCIM/", "")),
                        new java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), relativePath.replace("Download/", ""))
                    };
                    for (java.io.File f : candidateFiles) {
                        if (f != null && f.exists() && f.isFile()) {
                            targetFile = f;
                            break;
                        }
                    }
                }

                if (targetFile == null) {
                    return "ERROR: File not found at " + relativePath;
                }

                java.io.FileInputStream fis = new java.io.FileInputStream(targetFile);
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int read;
                while ((read = fis.read(buf)) != -1) {
                    bos.write(buf, 0, read);
                }
                fis.close();
                byte[] bytes = bos.toByteArray();
                return android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
            } catch (Exception e) {
                return "ERROR: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String startWifiTransferServer() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).startWifiTransferServerInternal();
            }
            return "{\"ok\":false,\"error\":\"Unavailable\"}";
        }

        @JavascriptInterface
        public void stopWifiTransferServer() {
            if (context instanceof MainActivity) {
                ((MainActivity) context).stopWifiTransferServerInternal();
            }
        }

        @JavascriptInterface
        public String getWifiTransferStatus() {
            if (context instanceof MainActivity) {
                return ((MainActivity) context).getWifiTransferStatusInternal();
            }
            return "{\"running\":false,\"url\":\"\"}";
        }

        @JavascriptInterface
        public String getClipboardText() {
            final String[] result = new String[] { "" };
            final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
            Runnable reader = new Runnable() {
                @Override
                public void run() {
                    try {
                        android.content.ClipboardManager cm =
                            (android.content.ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null && cm.hasPrimaryClip()) {
                            android.content.ClipData clip = cm.getPrimaryClip();
                            if (clip != null && clip.getItemCount() > 0) {
                                CharSequence cs = clip.getItemAt(0).coerceToText(context);
                                if (cs != null) {
                                    result[0] = cs.toString();
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                    } finally {
                        latch.countDown();
                    }
                }
            };
            try {
                if (context instanceof MainActivity) {
                    ((MainActivity) context).runOnUiThread(reader);
                } else {
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(reader);
                }
                latch.await(500L, java.util.concurrent.TimeUnit.MILLISECONDS);
            } catch (Throwable ignored) {}
            return result[0] != null ? result[0] : "";
        }
    }

    public synchronized String startWifiTransferServerInternal() {
        try {
            if (wifiTransferServer == null) {
                wifiTransferServer = new LocalWifiTransferServer(this, new LocalWifiTransferServer.FileReceivedListener() {
                    @Override
                    public void onFileReceived(String displayName, String cachePath, String absolutePath, long sizeBytes) {
                        notifyWifiUploadedFile(displayName, cachePath, absolutePath, sizeBytes);
                    }
                });
            }
            String url = wifiTransferServer.start();
            org.json.JSONObject obj = new org.json.JSONObject();
            obj.put("ok", true);
            obj.put("url", url);
            obj.put("ip", wifiTransferServer.getIp());
            obj.put("port", wifiTransferServer.getPort());
            return obj.toString();
        } catch (Throwable t) {
            try {
                org.json.JSONObject err = new org.json.JSONObject();
                err.put("ok", false);
                err.put("error", t.getMessage() != null ? t.getMessage() : "Could not start Wi-Fi transfer server");
                return err.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"Could not start Wi-Fi transfer server\"}";
            }
        }
    }

    public synchronized void stopWifiTransferServerInternal() {
        if (wifiTransferServer != null) {
            try { wifiTransferServer.stop(); } catch (Throwable ignored) {}
        }
    }

    public synchronized String getWifiTransferStatusInternal() {
        try {
            org.json.JSONObject obj = new org.json.JSONObject();
            boolean active = wifiTransferServer != null && wifiTransferServer.isRunning();
            obj.put("running", active);
            obj.put("url", active ? wifiTransferServer.getUrl() : "");
            return obj.toString();
        } catch (Exception e) {
            return "{\"running\":false,\"url\":\"\"}";
        }
    }

    private void notifyWifiUploadedFile(String displayName, String cachePath, String absolutePath, long totalBytes) {
        try {
            org.json.JSONObject payload = new org.json.JSONObject();
            payload.put("fileName", displayName);
            payload.put("cachePath", cachePath);
            payload.put("absolutePath", absolutePath);
            payload.put("size", totalBytes);
            payload.put("stayInLibrary", true);
            final String payloadJson = payload.toString();
            pendingImportPayloadJson = payloadJson;
            dispatchPendingImportToWebView(payloadJson, 80L);

            if (bridge != null && bridge.getWebView() != null) {
                final String escapedJson = org.json.JSONObject.quote(payloadJson);
                bridge.getWebView().post(new Runnable() {
                    @Override
                    public void run() {
                        if (bridge == null || bridge.getWebView() == null) return;
                        String js = "try { var __w = JSON.parse(" + escapedJson + "); window.dispatchEvent(new CustomEvent('wifiTransferFileReceived', { detail: __w })); } catch(e){}";
                        bridge.getWebView().evaluateJavascript(js, null);
                    }
                });
            }
        } catch (Throwable t) {
            android.util.Log.e("MainActivity", "Failed notifying Wi-Fi uploaded file", t);
        }
    }

    @Override
    public void onDestroy() {
        stopWifiTransferServerInternal();
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNotificationIntent(intent);
        handleIncomingAuthIntent(intent);
        handleIncomingFileIntent(intent);
    }

    private void handleIncomingFileIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) || Intent.ACTION_SEND.equals(action)) {
            android.net.Uri uri = intent.getData();
            if (uri == null && intent.hasExtra(Intent.EXTRA_STREAM)) {
                uri = (android.net.Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            if (uri != null) {
                // Skip our custom bilingualedition://auth OAuth deep link
                if ("bilingualedition".equalsIgnoreCase(uri.getScheme())) {
                    return;
                }
                processAndImportUri(uri);
            }
        }
    }

    private void handleNotificationIntent(Intent intent) {
        if (intent != null && intent.hasExtra("target_tab")) {
            String targetTab = intent.getStringExtra("target_tab");
            if ("Library".equals(targetTab)) {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(new Runnable() {
                        @Override
                        public void run() {
                            String js = "try { localStorage.setItem('bilingual_last_active_tab', 'Library'); window.dispatchEvent(new CustomEvent('switchTab', { detail: 'Library' })); } catch(e){}";
                            bridge.getWebView().evaluateJavascript(js, null);
                        }
                    });
                }
            }
        }
    }

    public synchronized String consumePendingGoogleSignInResultInternal() {
        String payload = pendingGoogleSignInResultJson;
        pendingGoogleSignInResultJson = null;
        return payload != null ? payload : "";
    }

    private boolean isLikelyPlayServicesAuthError(String msg) {
        if (msg == null || msg.trim().isEmpty()) return false;
        String lower = msg.toLowerCase(java.util.Locale.US);
        return lower.contains("reauth")
            || lower.contains("[16]")
            || lower.contains("16:")
            || lower.contains("[10]")
            || lower.contains("10:")
            || lower.contains("[28444]")
            || lower.contains("28444")
            || lower.contains("developer")
            || lower.contains("failed")
            || lower.contains("error")
            || lower.contains("not configured")
            || lower.contains("unable")
            || lower.contains("mismatch")
            || lower.contains("no credential");
    }

    public void startNativeGoogleSignInInternal(final String webClientId) {
        pendingGoogleSignInResultJson = null;
        final String cleanClientId = webClientId != null ? webClientId.trim() : "";
        if (cleanClientId.isEmpty()) {
            dispatchNativeGoogleSignInResult(false, null, false, true, "Missing Google Web Client ID");
            return;
        }
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    CredentialManager credentialManager = CredentialManager.create(MainActivity.this);
                    GetSignInWithGoogleOption googleOption =
                        new GetSignInWithGoogleOption.Builder(cleanClientId).build();
                    GetCredentialRequest request = new GetCredentialRequest.Builder()
                        .addCredentialOption(googleOption)
                        .build();

                    credentialManager.getCredentialAsync(
                        MainActivity.this,
                        request,
                        null,
                        ContextCompat.getMainExecutor(MainActivity.this),
                        new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                            @Override
                            public void onResult(@NonNull GetCredentialResponse result) {
                                try {
                                    Credential credential = result.getCredential();
                                    if (credential instanceof CustomCredential
                                            && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                        GoogleIdTokenCredential googleCred =
                                            GoogleIdTokenCredential.createFrom(credential.getData());
                                        String idToken = googleCred.getIdToken();
                                        if (idToken != null && !idToken.trim().isEmpty()) {
                                            dispatchNativeGoogleSignInResult(true, idToken.trim(), false, false, null);
                                            return;
                                        }
                                    }
                                    dispatchNativeGoogleSignInResult(false, null, false, true, "Unexpected Google credential type");
                                } catch (Throwable t) {
                                    android.util.Log.w("MainActivity", "Error handling Google credential", t);
                                    dispatchNativeGoogleSignInResult(false, null, false, true, t.getMessage());
                                }
                            }

                            @Override
                            public void onError(@NonNull GetCredentialException e) {
                                String errMsg = e.getMessage() != null ? e.getMessage() : "";
                                // Credential Manager wraps Play Services SHA-1 / reauth errors (e.g. "[16] Account reauth failed")
                                // inside GetCredentialCancellationException. Only treat genuine user dismissal as cancelled.
                                if (e instanceof GetCredentialCancellationException && !isLikelyPlayServicesAuthError(errMsg)) {
                                    android.util.Log.i("MainActivity", "Native Google Sign-In cancelled: " + errMsg);
                                    dispatchNativeGoogleSignInResult(false, null, true, false, errMsg);
                                    return;
                                }
                                android.util.Log.w("MainActivity", "Native Google Sign-In failed, falling back to browser: " + errMsg, e);
                                dispatchNativeGoogleSignInResult(false, null, false, true, errMsg);
                            }
                        }
                    );
                } catch (Throwable t) {
                    android.util.Log.w("MainActivity", "Native Google Sign-In threw exception, falling back to browser", t);
                    dispatchNativeGoogleSignInResult(false, null, false, true, t.getMessage());
                }
            }
        });
    }

    private void dispatchPendingGoogleSignInResultToWebView(final String rawPayloadJson, long delayMs) {
        if (rawPayloadJson == null || rawPayloadJson.isEmpty() || bridge == null || bridge.getWebView() == null) return;
        final String escapedJson = org.json.JSONObject.quote(rawPayloadJson);
        bridge.getWebView().postDelayed(new Runnable() {
            @Override
            public void run() {
                if (bridge == null || bridge.getWebView() == null) return;
                String js = "try { var __g = JSON.parse(" + escapedJson + "); window.dispatchEvent(new CustomEvent('nativeGoogleSignInResult', { detail: __g })); } catch(e) { console.error(e); }";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        }, Math.max(0L, delayMs));
    }

    private void dispatchNativeGoogleSignInResult(
            boolean success,
            String idToken,
            boolean cancelled,
            boolean fallbackToBrowser,
            String errorMessage) {
        try {
            org.json.JSONObject payload = new org.json.JSONObject();
            payload.put("success", success);
            if (idToken != null) payload.put("idToken", idToken);
            if (cancelled) payload.put("cancelled", true);
            if (fallbackToBrowser) payload.put("fallbackToBrowser", true);
            if (errorMessage != null && !errorMessage.isEmpty()) payload.put("error", errorMessage);
            String json = payload.toString();
            pendingGoogleSignInResultJson = json;
            // Delay slightly so MainActivity transitions cleanly back into foreground WebView
            dispatchPendingGoogleSignInResultToWebView(json, 180L);
        } catch (Throwable t) {
            android.util.Log.e("MainActivity", "Failed to dispatch native Google Sign-In result", t);
        }
    }

    @Override
    public void setTaskDescription(ActivityManager.TaskDescription taskDescription) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                super.setTaskDescription(taskDescription);
            } catch (Exception e) {
                // Prevent DeadObjectException in TaskOrganizerController
            }
        } else {
            super.setTaskDescription(taskDescription);
        }
    }
}
