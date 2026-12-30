package app.keeper.household;

import android.app.NotificationManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(PdfExporterPlugin.class);
        registerPlugin(QrScannerPlugin.class);
        super.onCreate(savedInstanceState);
        syncNativeNightModeToWebView(getResources().getConfiguration());
    }

    @Override
    public void onResume() {
        super.onResume();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancelAll();
        }
        syncNativeNightModeToWebView(getResources().getConfiguration());
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        syncNativeNightModeToWebView(newConfig);
    }

    private void syncNativeNightModeToWebView(Configuration config) {
        if (config == null || this.bridge == null) return;
        WebView webView = this.bridge.getWebView();
        if (webView == null) return;
        final boolean isNight =
            (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        webView.post(() -> {
            String js = "window.__KEEPER_NATIVE_DARK__=" + isNight + ";" +
                "window.dispatchEvent(new CustomEvent('keeper-native-theme',{detail:{dark:" + isNight + "}}));";
            webView.evaluateJavascript(js, null);
        });
    }
}
