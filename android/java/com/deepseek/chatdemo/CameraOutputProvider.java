package com.deepseek.chatdemo;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.regex.Pattern;

/** Provides one temporary JPEG per camera request without exposing the app's cache directory. */
public final class CameraOutputProvider extends ContentProvider {
    private static final Pattern FILE_NAME = Pattern.compile("photo-[a-zA-Z0-9_-]+\\.jpg");
    private static final String[] DEFAULT_COLUMNS = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "camera-attachments");
    }

    static File newOutput(Context context) throws IOException {
        File directory = directory(context);
        if (!directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Unable to create the camera output directory");
        }
        return File.createTempFile("photo-", ".jpg", directory);
    }

    static Uri uriFor(Context context, File output) {
        return new Uri.Builder()
                .scheme("content")
                .authority(context.getPackageName() + ".camera")
                .appendPath(output.getName())
                .build();
    }

    @Override
    public boolean onCreate() {
        // The new WebView process cannot have drafts pointing to JPEGs from the previous process.
        File[] oldOutputs = directory(getContext()).listFiles(
                (folder, name) -> FILE_NAME.matcher(name).matches());
        if (oldOutputs != null) {
            for (File output : oldOutputs) {
                output.delete();
            }
        }
        return true;
    }

    private File outputFor(Uri uri) {
        String name = uri.getLastPathSegment();
        if (uri.getPathSegments().size() != 1 || name == null || !FILE_NAME.matcher(name).matches()) {
            throw new IllegalArgumentException("Invalid camera output URI");
        }
        return new File(directory(getContext()), name);
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File output = outputFor(uri);
        if (!output.isFile()) {
            throw new FileNotFoundException(uri.toString());
        }
        return ParcelFileDescriptor.open(output, ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public String getType(Uri uri) {
        outputFor(uri);
        return "image/jpeg";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs,
                        String sortOrder) {
        File output = outputFor(uri);
        String[] columns = projection != null ? projection : DEFAULT_COLUMNS;
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        if (output.isFile()) {
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String column : columns) {
                if (OpenableColumns.DISPLAY_NAME.equals(column)) {
                    row.add(output.getName());
                } else if (OpenableColumns.SIZE.equals(column)) {
                    row.add(output.length());
                } else {
                    row.add(null);
                }
            }
        }
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }
}
