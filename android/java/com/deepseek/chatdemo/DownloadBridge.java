package com.deepseek.chatdemo;

import android.Manifest;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** One bounded transfer at a time. Never publish an incomplete export. */
public final class DownloadBridge {
    private final MainActivity owner;
    private OutputStream out;
    private Uri pending;
    private File legacy;
    private long remaining;
    private boolean closed;

    DownloadBridge(MainActivity owner) { this.owner = owner; }

    @JavascriptInterface
    public String getVersionName() {
        try {
            return owner.getPackageManager().getPackageInfo(owner.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException error) {
            return "";
        }
    }

    @JavascriptInterface
    public boolean ensureDownloadAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ||
                owner.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        owner.runOnUiThread(owner::requestDownloadAccess);
        return false;
    }

    private static String safeName(String name) {
        String value = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (value.isEmpty() || value.equals(".") || value.equals("..")) return "download.bin";
        if (value.getBytes(StandardCharsets.UTF_8).length > 220) {
            value = "download-" + value.substring(value.offsetByCodePoints(value.length(), -48));
        }
        return value;
    }

    @JavascriptInterface
    public synchronized String beginSave(String name, String mime, long size) {
        if (closed || out != null || size < 0) return "error:busy";
        try {
            String safe = safeName(name);
            remaining = size;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                pending = owner.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (pending == null) throw new IOException();
                out = owner.getContentResolver().openOutputStream(pending);
                if (out == null) throw new IOException();
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                int dot = safe.lastIndexOf('.');
                String stem = dot > 0 ? safe.substring(0, dot) : safe;
                String ext = dot > 0 ? safe.substring(dot) : "";
                File target = new File(dir, safe);
                for (int copy = 1; !target.createNewFile(); copy++) {
                    if (copy > 9999) throw new IOException();
                    target = new File(dir, stem + " (" + copy + ")" + ext);
                }
                legacy = target;
                out = new FileOutputStream(target);
            }
            return "ok";
        } catch (IOException | RuntimeException error) {
            cancelSave();
            return "error:open";
        }
    }

    @JavascriptInterface
    public synchronized String appendSave(String chunk) {
        try {
            if (out == null || chunk == null || chunk.length() > 262144) throw new IOException();
            byte[] data = Base64.decode(chunk, Base64.NO_WRAP);
            if (data.length > remaining) throw new IOException();
            out.write(data);
            remaining -= data.length;
            return "ok";
        } catch (IOException | RuntimeException error) {
            cancelSave();
            return "error:write";
        }
    }

    @JavascriptInterface
    public synchronized String finishSave() {
        try {
            if (out == null || remaining != 0) throw new IOException();
            out.close();
            out = null;
            if (pending != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                if (owner.getContentResolver().update(pending, values, null, null) != 1) throw new IOException();
            }
            pending = null;
            legacy = null;
            return "ok";
        } catch (IOException | RuntimeException error) {
            cancelSave();
            return "error:finish";
        }
    }

    @JavascriptInterface
    public synchronized void cancelSave() {
        try { if (out != null) out.close(); } catch (IOException | RuntimeException ignored) {}
        try {
            if (pending != null) owner.getContentResolver().delete(pending, null, null);
            if (legacy != null) legacy.delete();
        } catch (RuntimeException ignored) {}
        out = null;
        pending = null;
        legacy = null;
    }

    synchronized void close() {
        closed = true;
        cancelSave();
    }
}
