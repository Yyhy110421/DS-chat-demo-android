package com.deepseek.chatdemo;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends Activity {

    /** WebView 拉起系统文件选择器用的请求码。 */
    private static final int REQUEST_FILE_CHOOSER = 1001;

    /** 注入到页面里的 JS 桥名字，前端用 window.DSNative 取它。 */
    private static final String BRIDGE_NAME = "DSNative";

    private WebView webView;
    /** 等待系统文件选择器回调的 JS 端句柄；同一时刻只允许一个。 */
    private ValueCallback<Uri[]> filePathCallback;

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

        webView.setWebViewClient(new WebViewClient());

        // 关键：WebView 自带下载管理器缺失，导出 ZIP/图片时页面只能把字节交进来由原生写盘。
        webView.addJavascriptInterface(new NativeBridge(), BRIDGE_NAME);

        // 关键：WebView 默认不处理 <input type="file">。
        // 不重写 onShowFileChooser，页面里的「上传」按钮点了就毫无反应。
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view,
                                             ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) {
                    // 上一个选择器没回来又被点了一次，先把它释放掉，避免 WebView 卡死。
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                // 故意不按页面的 accept 过滤：部分系统不认识 .zip 扩展名，
                // 会把备份包置灰甚至选不中，所以放开成任意文件。
                intent.setType("*/*");
                // 关键：允许一次选多个文件/图片，否则系统选择器只让选一个。
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(intent, REQUEST_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }

            // 关键：页面里的 JS 报错默认不进 logcat，导出失败时无从排查。
            // 把 console 全部转给 logcat（tag=DSConsole），adb logcat -s DSConsole 即可看到原因。
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                android.util.Log.i("DSConsole", message.messageLevel() + " "
                        + message.message() + " @" + message.sourceId() + ":" + message.lineNumber());
                return true;
            }
        });

        webView.loadUrl("file:///android_asset/www/index.html");
    }

    /**
     * 前端 saveBlob() 的落盘通道：把 base64 字节写进系统「下载」目录。
     * Android 10 起走 MediaStore（无需存储权限），更老的系统直接写公共目录。
     */
    private class NativeBridge {

        @JavascriptInterface
        public String saveFile(String base64, String name, String mime) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String type = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
                String safeName = (name == null || name.isEmpty()) ? "download.bin" : name;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, type);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        return "error:insert";
                    }
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    if (out == null) {
                        return "error:stream";
                    }
                    out.write(data);
                    out.close();
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(uri, values, null, null);
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists() && !dir.mkdirs()) {
                        return "error:mkdir";
                    }
                    FileOutputStream out = new FileOutputStream(new File(dir, safeName));
                    out.write(data);
                    out.close();
                }
                return "ok:" + safeName;
            } catch (Exception e) {
                return "error:" + e;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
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
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
