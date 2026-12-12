package com.deepseek.chatdemo;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.IOException;

public class MainActivity extends Activity {

    /** WebView 拉起系统文件选择器用的请求码。 */
    private static final int REQUEST_FILE_CHOOSER = 1001;
    private static final int REQUEST_CAMERA = 1002;
    private static final int REQUEST_AUDIO = 1003;
    private static final int REQUEST_DOWNLOAD = 1004;
    private static final String APP_PAGE = "file:///android_asset/www/index.html";
    private static final int CAMERA_URI_FLAGS =
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    /** 注入到页面里的 JS 桥名字，前端用 window.DSNative 取它。 */
    private static final String BRIDGE_NAME = "DSNative";

    private WebView webView;
    /** 等待系统文件选择器回调的 JS 端句柄；同一时刻只允许一个。 */
    private ValueCallback<Uri[]> filePathCallback;
    private File cameraOutput;
    private PermissionRequest pendingAudio;
    private DownloadBridge downloads;
    private boolean requestingStorage;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // 关键：允许 file:// 页面发起跨域请求，否则无法调用 DeepSeek API
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        // 应用数据沿用原 file:// 地址。外部网页一律交给浏览器，不能替换聊天页面。
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return true;
                if (APP_PAGE.equals(uri.toString())) return false;
                String scheme = uri.getScheme();
                if ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException | SecurityException error) {
                        Toast.makeText(MainActivity.this, R.string.browser_unavailable, Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }
        });

        // 关键：WebView 自带下载管理器缺失，导出 ZIP/图片时页面只能把字节交进来由原生写盘。
        downloads = new DownloadBridge(this);
        webView.addJavascriptInterface(downloads, BRIDGE_NAME);

        // 关键：WebView 默认不处理 <input type="file">。
        // 不重写 onShowFileChooser，页面里的「上传」按钮点了就毫无反应。
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view,
                                             ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) {
                    callback.onReceiveValue(null);
                    return true;
                }
                filePathCallback = callback;

                String[] types = params.getAcceptTypes();
                boolean photosOnly = types != null && types.length == 1 && "image/*".equals(types[0]);
                if (photosOnly && params.isCaptureEnabled()) {
                    openCamera();
                } else {
                    openFiles(photosOnly, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                }
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                Uri origin = request.getOrigin();
                String[] resources = request.getResources();
                if (pendingAudio != null || !onAppPage() || origin == null ||
                        !"file".equals(origin.getScheme()) || resources.length != 1 ||
                        !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                } else {
                    pendingAudio = request;
                    requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQUEST_AUDIO);
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingAudio == request) pendingAudio = null;
            }
        });
        webView.loadUrl(APP_PAGE);
    }

    private boolean onAppPage() {
        return webView != null && APP_PAGE.equals(webView.getUrl()) && !isFinishing() && !isDestroyed();
    }

    void requestDownloadAccess() {
        if (!onAppPage() || requestingStorage) return;
        requestingStorage = true;
        requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, REQUEST_DOWNLOAD);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        boolean granted = results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (code == REQUEST_AUDIO && pendingAudio != null) {
            PermissionRequest request = pendingAudio;
            pendingAudio = null;
            if (granted && onAppPage()) {
                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            } else {
                request.deny();
            }
        } else if (code == REQUEST_DOWNLOAD) {
            requestingStorage = false;
            if (onAppPage()) {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('ds-download-access', {detail:" +
                        granted + "}))", null);
            }
        }
    }

    @Override
    protected void onStop() {
        if (onAppPage()) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('ds-app-hidden'))", null);
        }
        super.onStop();
    }

    private void openCamera() {
        try {
            cameraOutput = CameraOutputProvider.newOutput(this);
            Uri output = CameraOutputProvider.uriFor(this, cameraOutput);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, output);
            intent.setClipData(ClipData.newRawUri("photo", output));
            intent.addFlags(CAMERA_URI_FLAGS);
            startActivityForResult(intent, REQUEST_CAMERA);
        } catch (ActivityNotFoundException | SecurityException | IOException error) {
            finishCamera(Activity.RESULT_CANCELED);
            Toast.makeText(this, R.string.camera_unavailable, Toast.LENGTH_SHORT).show();
        }
    }

    private void openFiles(boolean photosOnly, boolean multiple) {
        if (photosOnly && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
            if (multiple) {
                intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit());
            }
            try {
                startActivityForResult(intent, REQUEST_FILE_CHOOSER);
                return;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // 部分系统没有独立照片选择器，改用该系统的图片文件选择器。
            }
        }
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // 通用文件入口保留 */*，避免系统因不认识 .zip 类型而禁用备份导入文件。
        intent.setType(photosOnly ? "image/*" : "*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        try {
            startActivityForResult(intent, REQUEST_FILE_CHOOSER);
        } catch (ActivityNotFoundException | SecurityException error) {
            finishFileChooser(null);
            Toast.makeText(this, R.string.file_picker_unavailable, Toast.LENGTH_SHORT).show();
        }
    }

    private void finishFileChooser(Uri[] results) {
        ValueCallback<Uri[]> callback = filePathCallback;
        filePathCallback = null;
        if (callback != null) {
            callback.onReceiveValue(results);
        }
    }

    private void finishCamera(int resultCode) {
        File output = cameraOutput;
        cameraOutput = null;
        if (output == null) {
            finishFileChooser(null);
            return;
        }

        Uri uri = CameraOutputProvider.uriFor(this, output);
        revokeUriPermission(uri, CAMERA_URI_FLAGS);
        if (resultCode == Activity.RESULT_OK && output.length() > 0) {
            finishFileChooser(new Uri[] {uri});
        } else {
            output.delete();
            finishFileChooser(null);
            if (resultCode == Activity.RESULT_OK) {
                Toast.makeText(this, R.string.camera_capture_failed, Toast.LENGTH_SHORT).show();
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_CAMERA) {
            finishCamera(resultCode);
            return;
        }
        if (requestCode == REQUEST_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK && data != null) {
                    // 多选时系统把结果放在 ClipData 里，单选才是 data.getData()。
                    ClipData clip = data.getClipData();
                    if (clip != null && clip.getItemCount() > 0) {
                        results = new Uri[clip.getItemCount()];
                        for (int i = 0; i < clip.getItemCount(); i++) {
                            results[i] = clip.getItemAt(i).getUri();
                        }
                    } else {
                        results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                    }
                }
                finishFileChooser(results);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "window.dispatchEvent(new Event('ds-native-back', { cancelable: true }))",
                result -> {
                    if ("false".equals(result) || webView == null) {
                        return;
                    }
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        super.onBackPressed();
                    }
                });
    }

    @Override
    protected void onDestroy() {
        if (cameraOutput != null) {
            finishCamera(Activity.RESULT_CANCELED);
        } else {
            finishFileChooser(null);
        }
        if (pendingAudio != null) {
            pendingAudio.deny();
            pendingAudio = null;
        }
        if (downloads != null) downloads.close();
        if (webView != null) {
            webView.removeJavascriptInterface(BRIDGE_NAME);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
