package app.tradepulsar.demo;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.CookieManager;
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
    private String host;
    private WebView web;
    private ValueCallback<Uri[]> picked;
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
            if (url.startsWith(getString(R.string.website))) { // the only other place that the app has links to
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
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
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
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

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK || picked == null) return;
        picked.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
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
