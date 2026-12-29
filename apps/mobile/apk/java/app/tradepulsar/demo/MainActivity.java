package app.tradepulsar.demo;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Trade Pulsar in a WebView. The pages are files inside this app, shown at https://(api_host)/_app/. So they
 * have the same address as the backend: calls to /api/ and the session cookie work as on one website, and the
 * backend needs no change. Only /api/ on that host goes to the internet; everything else is refused.
 */
public class MainActivity extends Activity {
    private static final String PAGES = "/_app/";
    private static final int PICK = 1;
    private static final int SAVE = 2;
    private String host;
    private WebView web;
    private ValueCallback<Uri[]> picked;
    private byte[] file; // waits until the person has chosen where to save it
    private long backAt = -10000;
    private boolean visible;
    private boolean gone;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        host = getString(R.string.api_host);
        open();
    }

    private void open() {
        WebView old = web;
        gone = false;
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Files());
        web.addJavascriptInterface(new Saver(), "tpFiles");
        setContentView(web);
        if (old != null) old.destroy();
        web.loadUrl("https://" + host + PAGES + "index.html");
    }

    private final class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String scheme = url.getScheme();
            if (!"https".equals(scheme) && !"http".equals(scheme)) return null; // photos the page made itself (data:, blob:)
            String path = url.getPath();
            boolean ours = "https".equals(scheme) && host.equals(url.getHost()) && path != null;
            if (ours && path.startsWith("/api/")) return null; // the backend answers
            // The website's pages ask for a stock's logo as /logos/NAME.png. The app has the same pictures, smaller, as .webp.
            if (ours && path.startsWith("/logos/") && path.endsWith(".png")) path = PAGES + "site-" + path.substring(1, path.length() - 3) + "webp";
            if (ours && path.startsWith(PAGES)) {
                try {
                    String type = typeOf(path);
                    return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, getAssets().open(path.substring(PAGES.length())));
                } catch (IOException missing) {
                    // answered below
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }

        /**
         * Android ends the page's own process when memory is short, or after a crash in it. Without an answer here the
         * whole app would close. Android 8 and later call this; it is not in the android.jar of the build, see stubs/.
         */
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;
            gone = true;
            if (visible) open(); // otherwise when the person comes back
            return true;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (url.startsWith("https://" + host + PAGES)) return false;
            // A stock's page on the website, the source of a news story, NSE's own lists: never in here, always in the phone's browser
            if (url.startsWith("https://") || url.startsWith("http://")) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException noBrowser) {
                    // nothing on this phone can open it
                }
            }
            return true;
        }
    }

    private static String typeOf(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".webp")) return "image/webp"; // the stock logos
        return path.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
    }

    private final class Files extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picked != null) picked.onReceiveValue(null);
            picked = callback;
            List<String> types = new ArrayList<String>();
            for (String type : params.getAcceptTypes()) {
                if (type.contains("/")) types.add(type);
                else if (type.equals(".pdf")) types.add("application/pdf");
            }
            boolean several = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, several);
            if (!types.isEmpty()) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            try {
                startActivityForResult(intent, PICK);
            } catch (ActivityNotFoundException none) {
                picked = null;
                Toast.makeText(MainActivity.this, "This phone has no app to choose a file.", Toast.LENGTH_LONG).show();
                return false;
            }
            return true;
        }
    }

    /** The page makes a file (a backup of the journal, a table for Excel): the person chooses where the phone keeps it. */
    private final class Saver {
        @JavascriptInterface
        public void save(final String name, String base64) {
            final byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    file = bytes;
                    String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1));
                    try {
                        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(type == null ? "application/octet-stream" : type).putExtra(Intent.EXTRA_TITLE, name), SAVE);
                    } catch (ActivityNotFoundException none) {
                        file = null;
                        say("This phone has no app to save a file.");
                    }
                }
            });
        }
    }

    private void write(Uri place) {
        try (OutputStream out = getContentResolver().openOutputStream(place)) {
            out.write(file);
            say("File saved.");
        } catch (IOException | RuntimeException failed) {
            say("The file could not be saved. Please try again.");
        }
    }

    private void say(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == SAVE) {
            if (result != RESULT_OK || data == null || data.getData() == null) say("The file was not saved.");
            else write(data.getData()); // without the file (Android had closed the app meanwhile) this says that it failed
            file = null;
        }
        if (code != PICK || picked == null) return;
        ClipData several = result == RESULT_OK && data != null ? data.getClipData() : null;
        if (several == null) {
            picked.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        } else {
            Uri[] all = new Uri[several.getItemCount()];
            for (int i = 0; i < all.length; i++) all[i] = several.getItemAt(i).getUri();
            picked.onReceiveValue(all);
        }
        picked = null;
    }

    /** The page closes what is open first (a dialog, the menu, a chat). On the first page, twice leaves the app. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.tpBack?window.tpBack():false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if ("true".equals(handled)) return;
                long now = SystemClock.elapsedRealtime();
                if (now - backAt < 2500) {
                    finish();
                } else {
                    backAt = now;
                    Toast.makeText(MainActivity.this, "Press back again to close", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        visible = false;
        web.onPause();
        CookieManager.getInstance().flush(); // the session, so the person stays signed in
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        if (gone) open();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
