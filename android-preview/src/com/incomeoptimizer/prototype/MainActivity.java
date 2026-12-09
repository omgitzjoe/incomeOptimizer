package com.incomeoptimizer.prototype;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final String CUSTOM_TABS_SESSION = "android.support.customtabs.extra.SESSION";
    private static final String CUSTOM_TABS_TITLE = "android.support.customtabs.extra.TITLE_VISIBILITY";
    private static final String CUSTOM_TABS_BAR_COLOR = "android.support.customtabs.extra.TOOLBAR_COLOR";
    private static final int NAVY = Color.rgb(20, 36, 49);
    private TextView status;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        root.setPadding(padding, padding, padding, padding);
        root.setBackgroundColor(Color.rgb(244, 248, 248));

        TextView title = new TextView(this);
        title.setText("Income Optimizer");
        title.setTextColor(NAVY);
        title.setTextSize(30);
        root.addView(title);
        status = new TextView(this);
        status.setText("Open your private ledger.");
        status.setTextColor(NAVY);
        status.setTextSize(16);
        root.addView(status);
        Button open = new Button(this);
        open.setText("Open Income Optimizer");
        open.setOnClickListener(view -> openLedger());
        root.addView(open);
        setContentView(root);

        if (savedInstanceState == null) openLedger();
    }

    private void openLedger() {
        // Browser-owned session supports Google/Vercel sign-in and shares the
        // user's normal browser profile. There is deliberately no WebView and
        // no code that reads, migrates, or clears old on-device records.
        Uri url = Uri.parse(PreviewConfig.URL);
        Intent browser = new Intent(Intent.ACTION_VIEW, url);
        browser.addCategory(Intent.CATEGORY_BROWSABLE);
        Bundle tabExtras = new Bundle();
        tabExtras.putBinder(CUSTOM_TABS_SESSION, null);
        tabExtras.putInt(CUSTOM_TABS_TITLE, 1);
        tabExtras.putInt(CUSTOM_TABS_BAR_COLOR, NAVY);
        browser.putExtras(tabExtras);
        try {
            startActivity(browser);
            status.setText("Open your private ledger.");
        } catch (ActivityNotFoundException unavailable) {
            status.setText("Install an HTTPS-capable browser to open your ledger.");
        }
    }
}
