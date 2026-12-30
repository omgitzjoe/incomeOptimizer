#!/usr/bin/env bash
set -euo pipefail
if [[ "${VERCEL_ENV:-}" == preview && "${INCOME_VERCEL_PREVIEW:-}" == 1 ]]; then
  :
elif [[ "${VERCEL_ENV:-}" == production && "${INCOME_VERCEL_RELEASE:-}" == 1 && "${INCOME_VERCEL_PREVIEW:-}" != 1 ]]; then
  python -c 'from pathlib import Path; from release_config import load_release; load_release(Path("static"))'
else
  echo "No approved hosted mode for this environment; skipping Expo build."
  exit 0
fi

cd frontend
export EXPO_OFFLINE=1
if [[ "${VERCEL_ENV:-}" == production && "${INCOME_RELEASE_MODE:-}" == public ]]; then
  export EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=0
else
  export EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=1
fi
: "${EXPO_PUBLIC_SUPABASE_URL:?Set the test Supabase URL}"
: "${EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:?Set the test Supabase publishable key}"
: "${EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH:?Match the hosted email OTP length}"
npm ci --no-audit --no-fund
npm run typecheck
npm run build:web
