// Store and QA builds share the native app but have separate package identifiers.
module.exports = ({ config }) => {
  const variant = process.env.INCOME_ANDROID_VARIANT || 'development';
  if (!['development', 'fixture', 'store'].includes(variant)) throw new Error('Invalid Android build variant');
  if (variant === 'development') return config;

  if (variant === 'fixture') {
    // CI must never have real auth credentials or a live ledger target.
    if (process.env.EXPO_PUBLIC_API_URL !== 'https://example.invalid' ||
        process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY) {
      throw new Error('Fixture build must use the reserved invalid domain and no auth credentials');
    }
  } else {
    const origin = process.env.EXPO_PUBLIC_API_URL;
    const host = process.env.INCOME_ANDROID_RELEASE_HOST;
    if (host !== 'income-optimizer-app.vercel.app' || origin !== 'https://' + host) {
      throw new Error('Store builds require an explicitly approved stable HTTPS API host');
    }
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(process.env.EXPO_PUBLIC_SUPABASE_URL || '') ||
        !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '') ||
        process.env.EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH !== '8' ||
        process.env.EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY !== '0' ||
        !/^[a-zA-Z0-9_-]{10,100}$/.test(process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY || '')) {
      throw new Error('Store candidate requires configured publishable auth, eight-digit codes, public enrollment and Turnstile');
    }
  }
  return {
    ...config,
    name: variant === 'fixture' ? 'Income Optimizer (Build QA)' : 'Income Optimizer',
    version: '0.25.0',
    icon: './assets/income-optimizer-icon.png',
    android: {
      ...config.android,
      package: variant === 'fixture' ? 'com.incomeoptimizer.buildqa' : 'com.incomeoptimizer.app',
      versionCode: 25,
      allowBackup: false,
      blockedPermissions: [
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.READ_CONTACTS',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.VIBRATE'
      ],
    },
  };
};
