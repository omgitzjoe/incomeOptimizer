# Income Optimizer Android launcher

This Android 9+ APK launches the same private Vercel page that the desktop
browser uses. A supported browser uses a Custom Tab; other browsers open the
page normally. Vercel protection and Supabase login are unchanged. The APK
contains the deployment URL, not API keys, access cookies, or database access.
The browser owns its sign-in session.

The package ID and signing identity are deliberately unchanged from prototype
0.1.0. Update in place and do not uninstall the old version first. This app
does not open the older WebView or clear, transfer, or modify its offline
records. Those records do not appear in the hosted ledger. If the APK points
to a unique deployment URL, replacing that URL requires another APK unless
a protected, app-allowlisted stable alias is configured separately.

Prerequisites: Java, Eclipse ECJ, the Android API 35 platform and Build Tools,
and Python 3. Set the paths and the target described at the top of build.sh.
Use the original signing identity and never commit key or password files.

After updating, open Income Optimizer and sign in to Vercel in the browser
if prompted. Then sign in to Income Optimizer with your usual Supabase email
and its 8-digit email code. Verify the same data by saving a fictional
payment from Android, reloading the desktop preview, and removing it.
