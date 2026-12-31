import { CalendarDateField } from './CalendarDateField';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, ComponentRef } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  acceptPreviewNotice, getPreviewNotice, getAccountDeletionStatus, onAccountDeletionPending, setApiAccountIdentity, PossibleDuplicateExpense, add, dollars, getDashboard, initializeAccount, kinds, newHousehold, newPerson, changePerson, renamePerson, remove, update,
} from './api';
import type { AccountDeletionStatus, BenefitsPeriod, Dashboard, Kind, Mileage, Period, Person, Reminder, Totals, VehicleTotal } from './api';
import { Challenge } from './TurnstileChallenge';
import { auth, createRecoveryAuth, emailCodeLength, existingAccountsOnly, turnstileSiteKey, socialProviders, takeSocialCallback } from './auth';
import type { SocialProvider } from './auth';
import { ExpenseTagField, IncomeSourceField } from './IncomeSourceField';
import { DocumentResources } from './DocumentResources';
import { AccountDataControl, PrivacyLinks } from './AccountPrivacy';
import { MonthSummary } from './MonthSummary';
import { PrintableMonth } from './PrintableMonth';
import { WeeklySheet } from './WeeklySheet';
import { spreadsheetYear } from './reportDates';
import { datedMileageRate, mileageReferenceUrl } from './mileageRates';
import { groupRecentRecords } from './recentRecordGroups';
import { WeeklyRecentRecords } from './WeeklyRecentRecords';
import { RecordEditor } from './RecordEditor';
import type { RecordEditorMode } from './RecordEditor';
import { FirstRunTutorial } from './FirstRunTutorial';
import type { PracticeIncome } from './FirstRunTutorial';
import { MedicaidCard, PreviewNoticeText } from './Benefits';
import { ProfilePreferences } from './ProfilePreferences';
import { ExpectedEntries } from './ExpectedEntries';
import { ExpenseDuplicatePrompt, AppearanceSwitch, Button, Field, Heading, MileageEstimateNotice, Panel, SubmitFields, ThemeProvider, palettes, useTheme } from './ui';
import type { Palette } from './ui';

const demoPeriod: Period = { start: '2026-01-01', end: '2026-12-31', vehicle_method: 'actual', rate: datedMileageRate('2026-01-01','2026-12-31') };
const title: Record<Kind, string> = { income: 'Income', expense: 'Business expense', mileage: 'Mileage' };
const labels: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income', work: 'Other business expense', vehicle: 'Vehicle',
};
const categories = { income: ['paycheck', 'gig', 'other'], expense: ['vehicle', 'work'] };
const tabs = ['Overview', 'Log a record', 'View History', 'Profile'] as const;
const recentTitle: Record<Kind, string> = { income: 'Recent income', expense: 'Recent expenses', mileage: 'Recent mileage' };
type Tab = typeof tabs[number];
type SavedRecord = { kind: Kind; date: string; detail: string };
type Message = { text: string; error: boolean; saved?: SavedRecord };

function tutorialSeen(key: string) {
  try { return globalThis.localStorage?.getItem(key) === '1'; } catch { return false; }
}

function rememberTutorial(key: string) {
  try { globalThis.localStorage?.setItem(key, '1'); } catch { /* Session-only fallback. */ }
}
type LedgerRow = { id: string; main: string; sub: string; groupCategory: string; groupName: string; groupId?: string; record: Mileage };

function currentDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((p) => String(p).padStart(2, '0')).join('-');
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(month + '-01T00:00:00Z'));
}

function Line({ label, value }: { label: string; value: string }) {
  const { styles, mode } = useTheme();
  const screen = screens[mode];
  return <View style={screen.line}><Text style={[styles.mute, screen.lineLabel]}>{label}</Text>
    <Text style={[styles.label, screen.lineValue]}>{value}</Text></View>;
}

function milesText(work: string | null, total: string | null, percent: string | null) {
  if (total == null) return 'No records';
  return work + ' / ' + total + (percent == null ? ' (use unknown)' : ' (' + Number(percent) + '% business)');
}

function hasValue(value?: string | null) {
  return value != null && value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) !== 0;
}

function PersonCard({ person }: { person: Person }) {
  const { styles, mode } = useTheme();
  const screen = screens[mode];
  const amounts = [
    ['Paychecks (W-2)', person.paycheck_income],
    ['Self-employment', person.gig_income],
    ['Other income', person.other_income],
    ['Vehicle Expenses', person.vehicle_expenses],
    ['Business Expenses', person.business_expenses],
    ['Net Income', person.net],
    ['Net self-employment', person.self_employment_net],
  ] as const;
  const visible = amounts.filter(([, value]) => hasValue(value));
  const showMileage = hasValue(person.work_miles) || hasValue(person.total_miles);
  return <View style={screen.person}>
    <Text style={screen.personName}>{person.person_name}</Text>
    {showMileage && <Line label="Work / total miles" value={milesText(person.work_miles, person.total_miles, person.business_use_pct)} />}
    {visible.map(([label, value]) => <Line key={label} label={label} value={dollars(value)} />)}
    {!showMileage && !visible.length && <Text style={styles.mute}>No amounts to show for this period.</Text>}
  </View>;
}

function PeriodAmounts({ label, amounts }: { label: string; amounts: Totals }) {
  const { styles, mode } = useTheme();
  const screen = screens[mode];
  return <View style={screen.person}>
    <Text style={screen.personName}>{label}</Text>
    <Line label="Gross Income" value={dollars(amounts.gross)} />
    <Line label="Business Expenses" value={dollars(amounts.business_expenses)} />
    <Line label="Net Income" value={dollars(amounts.net)} />
    {amounts.mileage_missing && <MileageEstimateNotice period={amounts.mileage_missing_months?.map(monthLabel).join(', ') || label} />}
  </View>;
}

function VehicleAmounts({ label, amounts }: { label: string; amounts: VehicleTotal | null }) {
  const { styles, mode } = useTheme();
  const screen = screens[mode];
  return <View style={screen.person}>
    <Text style={screen.personName}>{label}</Text>
    {amounts?.vehicle_expenses != null ? <>
      <Line label="Vehicle Expenses" value={dollars(amounts.vehicle_expenses)} />
      <Line label="Business Expenses" value={dollars(amounts.business_expenses)} />
      <Line label="Net Income" value={dollars(amounts.net)} />
    </> : <Text style={styles.mute}>Not enough records to estimate this method.</Text>}
  </View>;
}

export default function App() {
  return <ThemeProvider><SafeAreaProvider>{auth ? <AccountGate /> : <AppShell />}</SafeAreaProvider></ThemeProvider>;
}

type LoginStep = 'login' | 'signup' | 'signup-code' | 'reset' | 'reset-code' | 'new-password';
const minPasswordLength = 8;
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Three ascending ledger bars, with the current period highlighted.
function BrandMark() {
  const { mode } = useTheme();
  const screen = screens[mode];
  return <View style={screen.mark} accessible={false}>
    <View style={[screen.markBar, { height: 8 }]} />
    <View style={[screen.markBar, { height: 13 }]} />
    <View style={[screen.markBar, screen.markBarLast, { height: 19 }]} />
  </View>;
}

function AuthAction({ label, disabled, onPress }: {
  label: string; disabled: boolean; onPress: () => void;
}) {
  const { mode } = useTheme();
  const screen = screens[mode];
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [screen.authAction, (pressed || disabled) && screen.authActionDim]}>
    <Text style={screen.authActionText}>{label}</Text>
  </Pressable>;
}

function AuthField(props: ComponentProps<typeof Field>) {
  const { mode } = useTheme();
  // Field's flex basis is a useful minimum width in rows, not a minimum height.
  return <View style={screens[mode].authField}><Field {...props} /></View>;
}

function AccountGate() {
  const { styles, color, mode } = useTheme();
  const screen = screens[mode];
  const [step, setStep] = useState<LoginStep>('login');
  const [email, setEmail] = useState('');
  const [target, setTarget] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [userId, setUserId] = useState<string>();
  const [ready, setReady] = useState(false);
  const [noticeVersion, setNoticeVersion] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deletionStatus, setDeletionStatus] = useState<AccountDeletionStatus>();
  const identity = useRef<string | undefined>(undefined);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaGeneration, setCaptchaGeneration] = useState(0);
  const resetChallenge = () => { setCaptchaToken(''); setCaptchaGeneration(n => n + 1); };
  const captchaOptions = () => {
    if (turnstileSiteKey && !captchaToken) throw new Error('Complete the security check first.');
    const options = captchaToken ? { captchaToken } : {};
    resetChallenge(); // token is single-use, including a failed request
    return options;
  };
  const lock = useRef(false);
  const recovery = useRef<ReturnType<typeof createRecoveryAuth> | null>(null);

  const applyDeletionStatus = (status: AccountDeletionStatus) => {
    setDeletionStatus(status);
    if (status.status !== 'none') {
      setReady(false);
      setNoticeVersion(undefined);
    }
  };
  const finish = async () => {
    // Query before opening the consent prompt or creating/loading a ledger.
    // A blocked or unverified account must never appear ready.
    const owner = identity.current;
    if (!owner) throw new Error('Sign in again to continue.');
    const status = await getAccountDeletionStatus();
    if (identity.current !== owner) return;
    applyDeletionStatus(status);
    if (status.status !== 'none') return;
    const agreement = await getPreviewNotice();
    if (identity.current !== owner) return;
    if (agreement.enabled && !agreement.accepted) {
      if (!agreement.version) throw new Error('The preview notice could not load.');
      setNoticeVersion(agreement.version);
      return;
    }
    await initializeAccount();
    if (identity.current !== owner) return;
    setNoticeVersion(undefined);
    setReady(true);
  };
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    const subscription = auth!.onAuthStateChange((_event, session) => {
      const nextId = session?.user.id;
      if (identity.current !== nextId) {
        setReady(false); setNoticeVersion(undefined); setDeletionStatus(undefined);
      }
      identity.current = nextId;
      setApiAccountIdentity(nextId);
      setUserId(nextId);
    });
    const stopDeletionListener = onAccountDeletionPending((accountId) => {
      if (identity.current !== accountId) return;
      // Another device may request deletion while this ledger is open.
      // Close it immediately on the server's lock response, then obtain
      // the confirmed timestamp/status without permitting stale accounts.
      applyDeletionStatus({ enabled: true, status: 'pending', requested_at: null });
      void getAccountDeletionStatus().then(status => {
        if (identity.current === accountId && status.status !== 'none') applyDeletionStatus(status);
      }).catch(() => { /* Remain locked; the user can check status again. */ });
    });
    const callback = takeSocialCallback();
    if (callback) void run(async () => {
      if (callback.failed || !callback.code) throw new Error('Social sign-in did not finish. Start again.');
      const result = await auth!.exchangeCodeForSession(callback.code);
      if (result.error || !result.data.session) throw new Error('Social sign-in did not finish. Start again.');
      await finish();
    });
    return () => { subscription.data.subscription.unsubscribe(); stopDeletionListener(); };
  }, []);

  useEffect(() => {
    if (now >= resendAt) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [now, resendAt]);

  const clearPasswords = () => { setPassword(''); setConfirm(''); };
  const next = (destination: LoginStep) => {
    setStep(destination); setCode(''); clearPasswords(); setError(''); setNotice(''); resetChallenge();
  };
  const cooldown = () => {
    const time = Date.now();
    setNow(time); setResendAt(time + 60_000); setCode('');
  };
  const leaveRecovery = async () => {
    const client = recovery.current;
    recovery.current = null;
    if (client) await client.signOut({ scope: 'local' });
  };
  const back = () => void run(async () => {
    await leaveRecovery();
    next('login');
  });
  const login = () => void run(async () => {
    const result = await auth!.signInWithPassword({ email: email.trim(), password, options: captchaOptions() });
    clearPasswords();
    if (result.error?.code === 'email_not_confirmed' && !existingAccountsOnly) {
      setTarget(email.trim()); next('signup-code'); return;
    }
    if (result.error?.status === 429) throw new Error('Too many sign-in requests. Wait a little and try again.');
    if (result.error || !result.data.session) {
      throw new Error('Could not sign in. Check your email and password, or reset your password.');
    }
    await finish();
  });
  const signup = () => void run(async () => {
    if (existingAccountsOnly || password.length < minPasswordLength || password !== confirm) return;
    const address = email.trim();
    const result = await auth!.signUp({ email: address, password, options: captchaOptions() });
    if (result.error?.status === 429) throw new Error('The email service is temporarily at its limit. Try again later.');
    if (result.error) throw new Error('Could not start sign-up. Check the address and try a stronger password.');
    if (result.data.session) {
      await auth!.signOut({ scope: 'local' });
      throw new Error('Email verification is not configured correctly. Contact support.');
    }
    setTarget(address); next('signup-code'); cooldown();
  });
  const reset = (address: string) => void run(async () => {
    recovery.current ??= createRecoveryAuth();
    const result = await recovery.current.resetPasswordForEmail(address, captchaOptions());
    if (result.error?.status === 429) throw new Error('The email service is temporarily at its limit. Try again later.');
    if (result.error) throw new Error('Could not request a code. Try again shortly.');
    setTarget(address); next('reset-code'); cooldown();
  });
  const resendSignup = () => void run(async () => {
    const result = await auth!.resend({ email: target, type: 'signup', options: captchaOptions() });
    if (result.error?.status === 429) throw new Error('The email service is temporarily at its limit. Try again later.');
    if (result.error) throw new Error('Could not resend a code. Try again shortly.');
    cooldown();
  });
  const verify = () => void run(async () => {
    const resetting = step === 'reset-code';
    const client = resetting ? recovery.current : auth;
    if (!client) throw new Error('Start again to request a new code.');
    const result = await client.verifyOtp({ email: target, token: code, type: resetting ? 'recovery' : 'email' });
    if (result.error || !result.data.session) throw new Error('That code was not accepted. Use the newest email or request a fresh code.');
    setCode('');
    if (resetting) next('new-password');
    else await finish();
  });
  const savePassword = () => void run(async () => {
    if (password.length < minPasswordLength || password !== confirm || !recovery.current) return;
    const result = await recovery.current.updateUser({ password });
    if (result.error?.code === 'same_password') throw new Error('Choose a different password.');
    if (result.error) throw new Error('Could not change your password. Try a stronger password or request a new reset code.');
    setEmail(target);
    await leaveRecovery();
    next('login');
    setNotice('Password updated. Sign in with your new password.');
  });
  const social = (provider: SocialProvider) => void run(async () => {
    const result = await auth!.signInWithOAuth({ provider, options: { redirectTo: window.location.origin + '/' } });
    if (result.error) throw new Error('Could not start social sign-in. Try signing in with your password.');
  });
  const signOut = () => void run(async () => {
    // Supabase can emit SIGNED_OUT before its promise settles. Do not mount
    // the next login form while this transition still owns the action lock.
    setSigningOut(true);
    setReady(false);
    setNoticeVersion(undefined);
    clearPasswords();
    try {
      const result = await auth!.signOut({ scope: 'local' });
      if (result.error) throw new Error('Could not sign out. Close the app or tab to clear this session.');
      next('login'); identity.current = undefined; setApiAccountIdentity(undefined); setUserId(undefined); setDeletionStatus(undefined);
    } finally {
      setSigningOut(false);
    }
  });

  if (signingOut) return <SafeAreaView style={screen.root}>
    <ScrollView contentContainerStyle={screen.authScroll}><View style={screen.authContent}><Panel>
      <Heading>Signing out</Heading>
      <ActivityIndicator accessibilityLabel="Working" color={color.accent} />
      <Text style={styles.mute}>Please wait before signing in again.</Text>
    </Panel></View></ScrollView>
  </SafeAreaView>;
  if (userId && deletionStatus && deletionStatus.status !== 'none') return <SafeAreaView style={screen.root}>
    <ScrollView contentContainerStyle={screen.authScroll}><View style={screen.authContent}><Panel>
      <Heading>{deletionStatus.status === 'completed' ? 'Account deletion completed' : 'Account deletion pending'}</Heading>
      <Text style={styles.text}>{deletionStatus.status === 'completed'
        ? 'Your account deletion has been completed. Sign out to clear this session.'
        : 'Your request has been recorded. Your app data is locked while the request is processed. This does not mean that your account or its data has already been erased.'}</Text>
      {deletionStatus.requested_at && <Text style={styles.mute}>Requested {new Date(deletionStatus.requested_at).toLocaleString()}</Text>}
      <Button text="Check request status" variant="line" disabled={busy} onPress={() => void run(async () => {
        const owner = identity.current;
        const status = await getAccountDeletionStatus();
        if (identity.current === owner && status.status !== 'none') applyDeletionStatus(status);
      })} />
      <Button text="Sign out" disabled={busy} onPress={signOut} />
      {error && <Text accessibilityRole="alert" style={screen.errorText}>{error}</Text>}
      <PrivacyLinks />
    </Panel></View></ScrollView>
  </SafeAreaView>;
  if (ready && userId && deletionStatus?.status === 'none') return <AppShell key={userId} accountId={userId} signOut={signOut} accountError={error}
    deletionEnabled={deletionStatus.enabled} onDeletionPending={status => {
      if (identity.current === userId) applyDeletionStatus(status);
    }} onDeletionUncertain={() => {
      if (identity.current !== userId) return;
      setReady(false); setNoticeVersion(undefined); setDeletionStatus(undefined);
      setError('Could not confirm your deletion request. Check account status before continuing.');
    }} />;
  if (noticeVersion && userId) return <SafeAreaView style={screen.root}>
    <ScrollView contentContainerStyle={screen.scroll}><View style={screen.content}><Panel>
      <Heading>{noticeVersion.startsWith('release-v1:') ? 'Before using Income Optimizer' : 'Before using the preview'}</Heading>
      {noticeVersion.startsWith('release-v1:') ? <>
        <Text style={styles.text}>Please review and accept the current Terms of Use and Privacy Policy before accessing your ledger.</Text>
        <PrivacyLinks />
        <Text style={styles.mute}>Income Optimizer is a recordkeeping tool, not an official benefits or tax determination. Keep your own supporting documents.</Text>
      </> : <PreviewNoticeText />}
      <Button text="I understand and accept" disabled={busy} onPress={() => void run(async () => {
        const result = await acceptPreviewNotice(noticeVersion);
        if (!result.accepted) throw new Error('The acknowledgment was not saved.');
        await finish();
      })} />
      <Button text="Decline and sign out" disabled={busy} variant="line" onPress={signOut} />
      {error && <Text accessibilityRole="alert" style={screen.errorText}>{error}</Text>}
    </Panel></View></ScrollView>
  </SafeAreaView>;
  const seconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const newPassword = step === 'signup' || step === 'new-password';
  const verifying = step === 'signup-code' || step === 'reset-code';
  const allowNew = password.length >= minPasswordLength && password === confirm;
  const validAddress = validEmail.test(email.trim());
  const needsChallenge = !!turnstileSiteKey && step !== 'new-password';
  const authDisabled = busy || (needsChallenge && !verifying && !captchaToken) || (step === 'login' ? !validAddress || !password
    : step === 'signup' ? !validAddress || !allowNew || existingAccountsOnly
    : step === 'reset' ? !validAddress || seconds > 0
    : verifying ? code.length !== emailCodeLength : !allowNew);
  const submitAuth = step === 'login' ? login : step === 'signup' ? signup
    : step === 'reset' ? () => reset(email.trim()) : verifying ? verify : savePassword;
  return <SafeAreaView style={screen.root}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={screen.authScroll}>
      <View style={screen.authContent}>
        <View style={screen.wordmark}><BrandMark /><Text style={screen.brand}>Income Optimizer</Text></View>
        <Panel>
          <Heading>{userId ? 'Open your household' : ({
            login: 'Sign in', signup: 'Create an account', 'signup-code': 'Verify your email',
            reset: 'Reset your password', 'reset-code': 'Enter your reset code', 'new-password': 'Choose a new password',
          })[step]}</Heading>
          {userId ? <>
            <Button text={deletionStatus ? "Open my household" : "Check account status"} disabled={busy} onPress={() => void run(finish)} />
            <AuthAction label="Sign out" disabled={busy} onPress={signOut} />
          </> : <SubmitFields submit={submitAuth} disabled={authDisabled}>
            {(step === 'login' || step === 'signup' || step === 'reset') &&
              <AuthField disabled={busy} label="Email address" value={email} change={setEmail} keyboardType="email-address"
                maxLength={254} autoComplete="email" />}
            {(step === 'login' || newPassword) && <AuthField disabled={busy} label={newPassword ? 'New password' : 'Password'}
              value={password} change={setPassword} secure maxLength={newPassword ? 72 : 256}
              autoComplete={newPassword ? 'new-password' : 'current-password'} />}
            {newPassword && <>
              <AuthField disabled={busy} label="Confirm new password" value={confirm} change={setConfirm} secure maxLength={72}
                autoComplete="new-password" />
              <Text style={styles.mute}>Use at least {minPasswordLength} characters.</Text>
            </>}
            {needsChallenge && (!verifying || seconds === 0) && <Challenge key={captchaGeneration}
              siteKey={turnstileSiteKey} onToken={setCaptchaToken} />}
            {verifying && <>
              <Text style={styles.text}>{step === 'reset-code'
                ? 'If that address has an account, a reset code was sent.'
                : 'Check your email for a verification code.'}</Text>
              <AuthField disabled={busy} label={`Email code (${emailCodeLength} digits)`} value={code}
                change={(value) => setCode(value.replace(/\D/g, '').slice(0, emailCodeLength))}
                maxLength={emailCodeLength} keyboardType="number-pad" autoComplete="one-time-code" />
              <Button text="Verify code" disabled={authDisabled} onPress={submitAuth} />
              <AuthAction label={seconds ? `Resend in ${seconds}s` : 'Resend code'}
                disabled={busy || seconds > 0 || (needsChallenge && !captchaToken)} onPress={step === 'reset-code' ? () => reset(target) : resendSignup} />
            </>}
            {step === 'signup' && <Button text="Create account" disabled={authDisabled} onPress={submitAuth} />}
            {step === 'reset' && <Button text="Send reset code" disabled={authDisabled}
              onPress={submitAuth} />}
            {step === 'new-password' && <Button text="Save new password" disabled={authDisabled} onPress={submitAuth} />}
            {step === 'login' ? <>
              <Button text="Sign in" disabled={authDisabled} onPress={submitAuth} />
              <View style={screen.authActions}>
                <AuthAction label="Forgot password?" disabled={busy} onPress={() => next('reset')} />
                {!existingAccountsOnly && <AuthAction label="Create an account" disabled={busy} onPress={() => next('signup')} />}
              </View>
              {socialProviders.length > 0 && <View style={screen.authSocial}>
                {socialProviders.map((provider) => <Button key={provider}
                  text={provider === 'google' ? 'Continue with Google' : 'Continue with GitHub'}
                  variant="line" disabled={busy} onPress={() => social(provider)} />)}
              </View>}
            </> : <AuthAction label="Back to sign in" disabled={busy} onPress={back} />}
          </SubmitFields>}
          {busy && <ActivityIndicator accessibilityLabel="Working" color={color.accent} />}
          {notice && <Text accessibilityRole="alert" style={styles.text}>{notice}</Text>}
          {error && <Text accessibilityRole="alert" style={screen.errorText}>{error}</Text>}
          <PrivacyLinks />
        </Panel>
      </View>
    </ScrollView>
  </SafeAreaView>;
}

function AppShell({ signOut, accountError, accountId, deletionEnabled, onDeletionPending, onDeletionUncertain }: {
  signOut?: () => void; accountError?: string; accountId?: string;
  deletionEnabled?: boolean; onDeletionPending?: (status: AccountDeletionStatus) => void; onDeletionUncertain?: () => void;
}) {
  const { styles, color, mode } = useTheme();
  const screen = screens[mode];
  const year = currentDate().slice(0, 4);
  const initialPeriod: Period = signOut ? { start: year + "-01-01", end: currentDate(), vehicle_method: "actual", rate: datedMileageRate(year + "-01-01", currentDate()) } : demoPeriod;
  const [data, setData] = useState<Dashboard>();
  const [draft, setDraft] = useState<Period>(initialPeriod);
  const [applied, setApplied] = useState<Period>(initialPeriod);
  const [tab, setTab] = useState<Tab>('Overview');
  const tutorialKey = 'income-optimizer:quick-guide:v1:' + (accountId ?? 'local');
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialDone, setTutorialDone] = useState(() => tutorialSeen(tutorialKey));
  const [historyFocus, setHistoryFocus] = useState<SavedRecord>();
  const [businessReview, setBusinessReview] = useState<BenefitsPeriod>();
  const reviewPeriod = useMemo<Period | undefined>(() => businessReview && ({start:businessReview.month + "-01", end:businessReview.as_of, vehicle_method:"actual", rate:""}), [businessReview]);
  const [printMonth, setPrintMonth] = useState<string>();
  const [historyMode, setHistoryMode] = useState<'monthly' | 'weekly'>('monthly');
  const [kind, setKind] = useState<Kind>('income');
  const [personId, setPersonId] = useState<number>();
  const [category, setCategory] = useState('paycheck');
  const [date, setDate] = useState(currentDate);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [expenseTag, setExpenseTag] = useState('');
  const [work, setWork] = useState('');
  const [total, setTotal] = useState('');
  const [householdName, setHouseholdName] = useState('');
  const [personName, setPersonName] = useState('');
  const [renaming, setRenaming] = useState<{ id: number; name: string }>();
  const [showRemoved, setShowRemoved] = useState(false);
  const [pendingPerson, setPendingPerson] = useState<number>();
  const [reportTools, setReportTools] = useState(false);
  const [editRate, setEditRate] = useState(false);
  const [rateInput, setRateInput] = useState(initialPeriod.rate);
  const [manualRate, setManualRate] = useState(false);
  const [byPerson, setByPerson] = useState(false);
  const [filterKind, setFilterKind] = useState<Kind>('income');
  const [recentEditor, setRecentEditor] = useState<{ key: string; mode: RecordEditorMode }>();
  const [duplicateExpense, setDuplicateExpense] = useState<{ message: string; fields: Record<string, string> }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const recentStart = useRef(0);
  // The selected source is moved to the first position in WeeklyRecentRecords.
  // Keep the bottom of the entry form in view so it remains easy to return.
  const showRecentTop = () => scroll.current?.scrollTo({ y: Math.max(0, recentStart.current - 72), animated: true });
  const lock = useRef(false);
  const loadGeneration = useRef(0);

  const household = data?.selected;
  // Recent arrays are household-wide, not restricted by the selected report dates.
  const emptyLedger = !!household && !!data &&
    [data.income, data.expenses, data.mileage].every((entries) => entries?.length === 0);
  const historyMonths = (data?.monthly ?? []).filter((row) => data?.history_months?.includes(row.month));
  const people = data?.rows || [];
  const comparison = data?.vehicle_comparison;
  const actualExpenses = comparison?.actual.vehicle_expenses;
  const mileageExpenses = comparison?.mileage?.vehicle_expenses;
  // A method with insufficient data is not the same as a $0 deduction.
  const bothAvailable = actualExpenses != null && mileageExpenses != null;
  const mileageFirst = mileageExpenses != null &&
    (actualExpenses == null || Number(mileageExpenses) > Number(actualExpenses));
  const sameEstimate = bothAvailable && Number(actualExpenses) === Number(mileageExpenses);
  const person = people.find((row) => row.person_id === personId) || people[0];
  const recordDisabled = busy || !!duplicateExpense || !person || !date.trim() ||
    (kind === 'mileage' ? !work.trim() || !total.trim()
      : !amount.trim() || (kind === 'income' ? !note.trim() : !expenseTag.trim()));

  const clear = () => { setAmount(''); setNote(''); setExpenseTag(''); setWork(''); setTotal(''); };
  const tell = (text: string, error = false, toTop = true) => {
    setMessage({ text, error });
    if (toTop) scroll.current?.scrollTo({ y: 0, animated: true });
  };

  const load = async (period: Period, id?: number) => {
    const generation = ++loadGeneration.current;
    const result = await getDashboard(period, id);
    if (generation === loadGeneration.current) {
      setData(result);
      setApplied(period);
    }
    return result;
  };

  const run = async (action: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    loadGeneration.current++;
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch (error) {
      tell(error instanceof Error ? error.message : 'Could not complete that request.', true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const committed = async (text: string, id?: number) => {
    try {
      await load(applied, id ?? household?.id);
      tell(text);
    } catch {
      tell(text + ' The dashboard could not refresh. Use Refresh before submitting again.', true);
    }
  };

  useEffect(() => { void run(() => load(initialPeriod)); }, []);
  // A different device can save while this one is open. Refresh when a data
  // view is revisited or the app comes back to the foreground, without
  // resetting a draft or allowing an older read to overwrite a newer write.
  const refreshVisible = () => {
    if (!household || lock.current) return;
    const nextGeneration = loadGeneration.current + 1;
    void load(applied, household.id).catch(() => {
      if (nextGeneration === loadGeneration.current) {
        setMessage({ text: 'Could not refresh your totals. Use Refresh to try again.', error: true });
      }
    });
  };
  useEffect(() => {
    if (!['Overview', 'View History', 'Log a record'].includes(tab)) return;
    if (Platform.OS === 'web') {
      const visible = () => { if (document.visibilityState === 'visible') refreshVisible(); };
      window.addEventListener('focus', visible);
      document.addEventListener('visibilitychange', visible);
      return () => { window.removeEventListener('focus', visible); document.removeEventListener('visibilitychange', visible); };
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshVisible();
    });
    return () => subscription.remove();
  }, [tab, household?.id, applied]);
  const selectTab = (next: Tab) => {
    setTab(next); setHistoryFocus(undefined); setBusinessReview(undefined); setDuplicateExpense(undefined); setRecentEditor(undefined); setPendingPerson(undefined); setRenaming(undefined); setShowRemoved(false); setMessage(undefined);
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (['Overview', 'View History', 'Log a record'].includes(next)) refreshVisible();
  };

  const openBusinessReview = (period: BenefitsPeriod) => {
    selectTab("View History");
    setHistoryMode("monthly");
    setBusinessReview(period);
  };

  const logReviewIncome = (period: BenefitsPeriod, personId: number) => {
    if (!people.some(row => row.person_id === personId)) return;
    if (amount || note || expenseTag || work || total) {
      selectTab('Log a record');
      tell('Finish your current draft first, then reopen the business review.');
      return;
    }
    clear();
    setKind('income'); setFilterKind('income'); setCategory('gig');
    setPersonId(personId); setDate(period.as_of);
    selectTab('Log a record');
  };

  const showTutorial = () => {
    setTutorialOpen(true);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const dismissTutorial = () => {
    setTutorialOpen(false);
    setTutorialDone(true);
    rememberTutorial(tutorialKey);
  };
  const startRealRecord = (choice?: PracticeIncome) => {
    if (choice && !amount && !note && !expenseTag && !work && !total) {
      setKind('income'); setFilterKind('income'); setCategory(choice); setDate(currentDate());
    }
    selectTab(household && person ? 'Log a record' : 'Profile');
  };
  const openReminderRecord = (reminder: Reminder) => {
    if (!household || !people.some((row) => row.person_id === reminder.person_id)) return;
    if (amount || note || expenseTag || work || total) {
      selectTab('Log a record');
      tell('Finish your current draft first, then reopen the expected entry.');
      return;
    }
    clear();
    setKind(reminder.kind); setFilterKind(reminder.kind);
    setPersonId(reminder.person_id);
    setDate(currentDate());
    if (reminder.kind !== 'mileage') {
      const valid = categories[reminder.kind];
      setCategory(reminder.record_category && valid.includes(reminder.record_category) ? reminder.record_category : valid[0]);
      if (reminder.kind === 'expense' && reminder.record_category) setExpenseTag(reminder.matching_note);
      else setNote(reminder.matching_note);
    }
    selectTab('Log a record');
  };
  const canShowSavedMonth = (saved: SavedRecord) => !!data?.as_of && saved.date <= data.as_of &&
    !!data.history_months?.includes(saved.date.slice(0, 7));
  const viewSaved = (saved: SavedRecord) => {
    if (canShowSavedMonth(saved)) {
      selectTab('View History');
      setHistoryMode('monthly');
      setHistoryFocus(saved);
    } else {
      // The recent view is bounded; old or future-dated entries are still
      // findable through the spreadsheet for their actual ISO week-year.
      selectTab('View History');
      setHistoryMode('weekly');
      setHistoryFocus(saved);
    }
  };

  const saveRecord = (confirmedFields?: Record<string, string>) => run(async () => {
    if (!household || !person || (!confirmedFields && recordDisabled)) return;
    const basic = { person: String(person.person_id), date };
    const fields: Record<string, string> = confirmedFields ? { ...confirmedFields, confirm_duplicate: 'yes' }
      : kind === 'mileage' ? { ...basic, work_miles: work, total_miles: total }
      : { ...basic, category, note, amount, ...(kind === 'expense' ? { tag: expenseTag } : {}) };
    try {
      await add(household.id, kind, fields);
    } catch (error) {
      if (error instanceof PossibleDuplicateExpense) {
        setDuplicateExpense({ fields, message: error.message });
        return;
      }
      setDuplicateExpense(undefined);
      throw error;
    }
    setDuplicateExpense(undefined);
    clear();
    // The API also accepts compact ISO dates. Formatting a confirmation
    // must never turn a successful write into a retry prompt.
    const savedDate = fields.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    const month = /^\d{4}-\d{2}-\d{2}$/.test(savedDate)
      ? monthLabel(savedDate.slice(0, 7)) : savedDate;
    const detail = kind === 'mileage'
      ? `${Number(fields.work_miles)} work / ${Number(fields.total_miles)} total miles · ${month}`
      : `${dollars(fields.amount.replace(/^(-?)\./, (_match, sign) => sign + '0.'))} · ${labels[fields.category] ?? title[kind]} · ${month}`;
    const outside = /^\d{4}-\d{2}-\d{2}$/.test(savedDate) && (savedDate < applied.start || savedDate > applied.end);
    let refreshed = true;
    try { await load(applied, household.id); } catch { refreshed = false; }
    setMessage({
      text: !refreshed ? 'Record saved. Use Refresh before submitting again.'
        : outside ? 'Record saved. Its date is outside the current report period.' : 'Record saved.',
      error: !refreshed,
      saved: refreshed ? { date: savedDate, kind, detail } : undefined,
    });
    scroll.current?.scrollTo({ y: 0, animated: true });
  });

  const changeHistoryRecord = async (month: string | undefined, recordKind: Kind, action: 'update' | 'remove', fields: Record<string, string>) => {
    if (!household || lock.current) throw new Error('Wait for the current request to finish.');
    lock.current = true;
    loadGeneration.current++;
    setBusy(true);
    try {
      await (action === 'update' ? update : remove)(household.id, recordKind, fields);
      const notice = action === 'update' ? 'Record updated.' : 'Record removed.';
      try {
        const updated = await load(applied, household.id);
        if ((month && !updated.history_months?.includes(month)) || (!month && recordKind === 'mileage')) tell(notice, false, false);
        return notice;
      } catch {
        const warning = notice + ' Use Refresh to reload your totals.';
        if (!month && recordKind === 'mileage') tell(warning, true, false);
        return warning;
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const saveHousehold = () => run(async () => {
    const result = await newHousehold(householdName);
    setHouseholdName('');
    setPersonId(undefined);
    await committed('Household created. Add a person to get started.', result.id);
  });

  const savePersonStatus = (id: number, action: 'archive' | 'restore') => run(async () => {
    if (!household) return;
    await changePerson(household.id, id, action);
    setPendingPerson(undefined);
    if (action === 'archive' && personId === id) setPersonId(undefined);
    await committed(action === 'archive' ? 'Member removed. Their records are still saved.' : 'Member restored.');
  });

  const savePersonName = () => run(async () => {
    if (!household || !renaming) return;
    await renamePerson(household.id, renaming.id, renaming.name);
    setRenaming(undefined);
    await committed('Name saved.');
  });

  const savePerson = () => run(async () => {
    if (!household) return;
    const result = await newPerson(household.id, personName);
    setPersonId(result.id);
    setPersonName('');
    await committed('Person added.');
  });

  const runReport = () => void run(async () => {
    if (!household) return;
    await load({ ...draft, rate: manualRate ? applied.rate : datedMileageRate(draft.start, draft.end) }, household.id); setReportTools(false);
  });
  const updateRate = () => void run(async () => {
    if (!household) return;
    await load({ ...applied, rate: rateInput.trim() }, household.id); setManualRate(true); setEditRate(false);
  });

  const useDatedRate = () => void run(async () => {
    if (!household) return;
    await load({ ...applied, rate: datedMileageRate(applied.start, applied.end) }, household.id);
    setManualRate(false); setEditRate(false);
  });

  const ledger: LedgerRow[] = (data?.mileage || []).map((row) => ({
      id: JSON.stringify([row.person_id, row.week_ending]),
      groupCategory: 'mileage', groupName: row.person, groupId: String(row.person_id),
      main: milesText(row.work_miles, row.total_miles, row.business_use_pct) + ' · Work / total miles',
      sub: row.person + ' · Week ending ' + row.week_ending,
      record: row,
    }));

  const ledgerGroups = groupRecentRecords(ledger);

  if (printMonth && household) {
    return <PrintableMonth key={household.id + ':' + printMonth} household={household.id} month={printMonth}
      reportEnd={applied.end} onClose={() => setPrintMonth(undefined)} />;
  }

  return <SafeAreaView style={screen.root}>
    <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={screen.scroll}>
      <View style={screen.content}>
        <View style={screen.header}>
          <View style={screen.wordmark}>
            <BrandMark />
            <Text accessibilityRole="header" style={screen.brand}>Income Optimizer</Text>
          </View>
          {signOut ? <Button text="Sign out" variant="line" onPress={signOut} /> : <Text style={screen.badge}>LOCAL DEMO</Text>}
        </View>
        {tutorialOpen ? <FirstRunTutorial onSkip={dismissTutorial}
          onStart={(choice) => { dismissTutorial(); startRealRecord(choice); }} /> : <>
        <View style={styles.row}>
          {tabs.map((item) => <Button key={item} text={item} variant="line" selected={tab === item}
            disabled={busy} onPress={() => selectTab(item)} />)}
        </View>
        {tab === 'Overview' && emptyLedger && <Panel>
          <Heading>Start with one record</Heading>
          <Text style={styles.text}>Add a paycheck, gig payment, business expense, or mileage. Monthly summaries will appear as you go.</Text>
          <View style={styles.row}>
            <Button text="Log my first record" disabled={busy} onPress={() => startRealRecord()} />
            {!tutorialDone && <Button text="Try the quick tutorial" variant="line" disabled={busy} onPress={showTutorial} />}
          </View>
        </Panel>}
        {tab === 'Overview' && <>
        <MedicaidCard key={'medicaid:' + (household?.id ?? 'default')} asOf={currentDate()} householdId={household?.id} refreshToken={data} onReviewChange={refreshVisible}
          openProfile={() => selectTab('Profile')} openReview={openBusinessReview} openRecord={(recordKind, asOf) => {
            if (!amount && !note && !expenseTag && !work && !total) {
              setKind(recordKind); setFilterKind(recordKind);
              if (recordKind === 'income') setCategory('paycheck');
              setDate(asOf);
            }
            startRealRecord();
          }} />
        {household && <ExpectedEntries key={'overview-reminders:' + household.id} household={household.id}
          people={people} asOf={currentDate()} revision={data} mode="overview" onLog={openReminderRecord} />}
        </>}
        {busy && <ActivityIndicator accessibilityLabel="Working" color={color.accent} />}
        {message && <View style={[screen.message, message.error && screen.error]}>
          <Text accessibilityRole="alert" style={message.error ? screen.errorText : styles.text}>{message.text}</Text>
          {message.saved && <><Text style={styles.mute}>{message.saved.detail}</Text>
            <View style={styles.row}><Button variant="line" disabled={busy}
              text={canShowSavedMonth(message.saved) ? 'View saved month' : 'View saved year'}
              onPress={() => { if (message.saved) viewSaved(message.saved); }} /></View></>}
        </View>}
        {accountError && <Text accessibilityRole="alert" style={screen.errorText}>{accountError}</Text>}
        {!data && !busy && <Panel><Heading>Load your ledger</Heading>
          {!signOut && <Text style={styles.mute}>Start the local Flask API, then retry.</Text>}
          <Button text="Retry" onPress={() => void run(() => load(applied))} /></Panel>}

        {data && (tab === 'Overview' || tab === 'View History' || tab === 'Log a record') && <View style={styles.row}>
          <Button text="Refresh" variant="line" disabled={busy}
            onPress={() => void run(() => load(applied, household?.id))} />
        </View>}

        {data && tab === 'Profile' && <>
          <ProfilePreferences />
          {household && <ExpectedEntries key={household.id} household={household.id} people={people}
            asOf={currentDate()} revision={data} mode="profile" />}
          <Panel>
            <Heading>Quick tutorial</Heading>
            <Text style={styles.mute}>Try logging a sample payment without changing your records.</Text>
            <View style={styles.row}><Button text="Replay tutorial" variant="line" disabled={busy} onPress={showTutorial} /></View>
          </Panel>
          <Panel>
            <Heading>Household members</Heading>
            {signOut && <Text style={styles.mute}>Names are for your records, not for signing in.</Text>}
            {data.households.length > 1 && <View style={styles.row}>
              {data.households.map((entry) => <Button key={entry.id} text={entry.name} variant="line"
                selected={household?.id === entry.id} disabled={busy}
                onPress={() => void run(async () => {
                  await load(applied, entry.id); setPersonId(undefined); clear();
                  setPendingPerson(undefined); setRenaming(undefined); setShowRemoved(false);
                })} />)}
            </View>}
            {people.map((member) => {
              const self = member.person_id === data.self_person_id;
              return <View key={member.person_id} style={screen.profileMember}>
                <Text style={styles.label}>{member.person_name}{self ? ' (you)' : ''}</Text>
                {renaming?.id === member.person_id ? <>
                  <Field label={self ? 'Your display name' : 'Member display name'} value={renaming.name}
                    change={(name) => setRenaming({ id: member.person_id, name })} maxLength={100}
                    onSubmit={() => void savePersonName()} submitDisabled={busy || !renaming.name.trim()} />
                  <View style={styles.row}>
                    <Button text="Save name" disabled={busy || !renaming.name.trim()}
                      onPress={() => void savePersonName()} />
                    <Button text="Cancel" variant="line" disabled={busy} onPress={() => setRenaming(undefined)} />
                  </View>
                </> : pendingPerson === member.person_id ? <>
                  <Text style={styles.mute}>Remove from household totals, history, and reminders? Their saved records won’t be deleted.</Text>
                  <View style={styles.row}>
                    <Button text="Confirm removal" variant="danger" disabled={busy}
                      onPress={() => void savePersonStatus(member.person_id, 'archive')} />
                    <Button text="Cancel" variant="line" disabled={busy} onPress={() => setPendingPerson(undefined)} />
                  </View>
                </> : <View style={styles.row}>
                  <Button text={self ? 'Edit my name' : `Rename ${member.person_name}`} variant="line" disabled={busy}
                    onPress={() => { setPendingPerson(undefined); setRenaming({ id: member.person_id, name: member.person_name }); }} />
                  {!self && <Button text={`Remove ${member.person_name}`} variant="line" disabled={busy}
                    onPress={() => { setRenaming(undefined); setPendingPerson(member.person_id); }} />}
                </View>}
              </View>;
            })}
            {household && <View style={styles.row}>
              <Field label="New member name" value={personName} change={setPersonName} maxLength={100} onSubmit={() => void savePerson()} submitDisabled={busy || !personName.trim()} />
              <Button text="Add member" disabled={busy || !personName.trim()} onPress={() => void savePerson()} />
            </View>}
            {!!data.archived_people?.length && <>
              <Button text={showRemoved ? 'Hide removed members' : 'Restore a removed member'} variant="line"
                expanded={showRemoved} onPress={() => setShowRemoved(!showRemoved)} />
              {showRemoved && data.archived_people.map((member) => <View key={member.id} style={styles.row}>
                <Text style={styles.label}>{member.name}</Text>
                <Button text={`Restore ${member.name}`} variant="line" disabled={busy}
                  onPress={() => void savePersonStatus(member.id, 'restore')} />
              </View>)}
            </>}
            {!signOut && <>
              <Field label="New household name" value={householdName} change={setHouseholdName} onSubmit={() => void saveHousehold()} submitDisabled={busy || !householdName.trim()} />
              <Button text="Create household" disabled={busy || !householdName.trim()} onPress={() => void saveHousehold()} />
            </>}
          </Panel>
          <DocumentResources />
        </>}
        {signOut && tab === 'Profile' && <>
          {deletionEnabled && onDeletionPending && onDeletionUncertain && <AccountDataControl onPending={onDeletionPending} onUncertain={onDeletionUncertain} />}
          <PrivacyLinks />
        </>}

        {household && tab === 'Overview' && !emptyLedger && <>
          {data?.as_of && <Panel>
            <Heading>Income summary</Heading>
            <Text style={styles.mute}>The previous-month figures use completed months. Year to date includes the current period through {data.as_of}.</Text>
            <View style={screen.cards}>
              {data.previous_month && <PeriodAmounts label={'Previous month · '  + monthLabel(data.previous_month.month)} amounts={data.previous_month} />}
              {data.trailing_average && <PeriodAmounts label="Previous 3 months · monthly average" amounts={data.trailing_average} />}
              {data.year_to_date_average && <PeriodAmounts label="Year-to-date monthly average" amounts={data.year_to_date_average} />}
            </View>
          </Panel>}
          <Panel>
            <Heading>Selected report</Heading>
            <Text style={styles.mute}>{applied.start} through {applied.end} · Ledger totals use recorded expenses</Text>
          <View style={screen.stats}>
            {[
              ['Gross Income', dollars(data?.gross)],
              ['Business Expenses', dollars(data?.business_expenses)],
              ['Net Income', dollars(data?.net)],
            ].map(([label, value]) => <View key={label} style={screen.stat}>
              <Text style={styles.mute}>{label}</Text><Text style={screen.statValue}>{value}</Text>
            </View>)}
          </View>
            {data?.household_total_miles != null && <Line label="Household work / total miles"
              value={milesText(data.household_work_miles ?? null, data.household_total_miles, data.household_business_use_pct ?? null)} />}
            {data?.mileage_missing && <MileageEstimateNotice period={applied.start + ' through ' + applied.end} />}
            <View style={styles.row}>
              <Button text={reportTools ? 'Hide report dates' : 'Report dates'} variant="line"
                expanded={reportTools} onPress={() => setReportTools((open) => !open)} />
              <Button text={byPerson ? 'Hide by person' : 'View by person'} variant="line"
                expanded={byPerson} onPress={() => setByPerson((open) => !open)} />
            </View>
          </Panel>
          {reportTools && <Panel>
            <Heading>Report settings</Heading>
            <View style={styles.row}>
              <CalendarDateField label="Start date" value={draft.start} disabled={busy} rowLayout
                change={(value) => setDraft({ ...draft, start: value })} onSubmit={runReport} submitDisabled={busy} />
              <CalendarDateField label="End date (inclusive)" value={draft.end} disabled={busy} rowLayout
                change={(value) => setDraft({ ...draft, end: value })} onSubmit={runReport} submitDisabled={busy} />
            </View>
             <Button text="Run report" disabled={busy} onPress={runReport} />
           </Panel>}
           {comparison && <Panel>
             <Heading>Vehicle deduction comparison</Heading>
             <Text style={styles.text}>{!bothAvailable ? (!applied.rate ? 'Select a mileage rate or a report period with one published rate to compare both methods.' : 'Not enough information to compare both methods.')
               : sameEstimate ? 'Both methods show the same estimated deduction.'
               : mileageFirst ? 'Standard mileage gives the larger estimated deduction.'
               : 'Actual work expenses give the larger estimated deduction.'}</Text>
             <View style={screen.cards}>
               {(mileageFirst ? ['mileage', 'actual'] as const : ['actual', 'mileage'] as const).map((method) =>
                 <VehicleAmounts key={method} label={method === 'actual' ? 'Actual work expenses' : 'Standard mileage deduction'}
                   amounts={comparison[method]} />)}
             </View>
             <Text style={styles.mute}>Actual costs use the household’s combined business-use percentage for the selected dates. Standard mileage counts each recorded work mile once. These are shared-vehicle estimates, not per-vehicle calculations.</Text>
             {applied.rate && <Text style={styles.mute}>Comparison rate: ${Number(applied.rate)} per business mile{manualRate ? ' (manual estimate)' : ' (dated IRS rate)'}.</Text>}
             <Text style={styles.mute}>IRS business rates: $0.725 January–June 2026, $0.76 July–December 2026, and $0.765 January–December 2027.</Text>
             <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(mileageReferenceUrl)}>Verify current IRS mileage rates</Text>
             {!datedMileageRate(applied.start, applied.end) &&
               <Text style={styles.mute}>These report dates span multiple rates or go outside the verified rate schedule. Choose separate date ranges or enter a single rate as a manual estimate.</Text>}
             <Text style={styles.mute}>Mileage is assigned by week-ending date, not prorated. If a week spans a rate change, use your daily mileage records to calculate the actual deduction.</Text>
             <View style={styles.row}>
               <Button text={editRate ? 'Cancel rate change' : 'Change mileage rate'} variant="line"
                 expanded={editRate} disabled={busy} onPress={() => {
                   setRateInput(applied.rate); setEditRate(!editRate);
                 }} />
               {manualRate && <Button text="Use dated IRS rate" variant="line" disabled={busy} onPress={useDatedRate} />}
             </View>
             {editRate && <>
               <Field label="Mileage rate for comparison" placeholder={datedMileageRate(applied.start, applied.end) || "Enter rate"} value={rateInput} maxLength={8}
                 keyboardType="decimal-pad" change={setRateInput} onSubmit={updateRate} submitDisabled={busy || !rateInput.trim()} />
               <View style={styles.row}>
                 <Button text="Update comparison" disabled={busy || !rateInput.trim()}
                   onPress={updateRate} />
               </View>
             </>}
           </Panel>}
          {byPerson && <>
          <Panel>
            <Heading>By person</Heading>
            <Text style={styles.mute}>{applied.start} through {applied.end}</Text>

            {!people.length && <Text style={styles.mute}>Add a person to start tracking this household.</Text>}
            <View style={screen.cards}>{people.map((row) => <PersonCard key={row.person_id}
              person={row} />)}</View>
          </Panel>
          </>}
        </>}

        {household && tab === 'View History' && businessReview && reviewPeriod && <Panel>
          <Heading>Review business records · {monthLabel(businessReview.month)}</Heading>
          <Text style={styles.text}>The estimate found business expenses greater than self-employment income. Check for missing income or incorrect costs. A real loss does not require changing accurate records.</Text>
          <Text style={styles.mute}>Only affected household members and the records for this month are shown. Return to Overview to see the recalculated estimate.</Text>
          <Button text="Back to Medicaid check" variant="line" disabled={busy} onPress={() => selectTab('Overview')} />
          <Button text="View all monthly history" variant="line" disabled={busy} onPress={() => setBusinessReview(undefined)} />
          {(businessReview.loss_members || []).map(member => <View key={household.id + ':' + businessReview.month + ':' + member.person_id} style={{gap: 6}}>
            <MonthSummary
            title={member.person_name} month={businessReview.month} household={household.id}
            period={reviewPeriod}
            reviewPerson={member.person_id} initialKind="expense" revision={data} locked={busy}
            onChangeRecord={(recordKind, action, fields) => changeHistoryRecord(undefined, recordKind, action, fields)} />
            <Button text={"Log self-employment income for " + member.person_name} variant="line" disabled={busy || !people.some(row => row.person_id === member.person_id)} onPress={() => logReviewIncome(businessReview, member.person_id)} />
          </View>)}
        </Panel>}
        {household && tab === 'View History' && !businessReview && <Panel>
          <View style={styles.row}>
            <Button text="Monthly view" variant="line" selected={historyMode === 'monthly'} onPress={() => setHistoryMode('monthly')} />
            <Button text="Spreadsheet view" variant="line" selected={historyMode === 'weekly'} onPress={() => setHistoryMode('weekly')} />
          </View>
          {historyMode === 'weekly' ? <WeeklySheet key={household.id} household={household.id}
            people={people} initialYear={spreadsheetYear(historyFocus?.date ?? initialPeriod.end)} revision={data} /> : <>
          <Heading>Monthly history</Heading>
          {historyMonths.some(row => row.benefits) && <Text style={styles.mute}>Colors compare recorded income with the saved state and household size, using actual business expenses. Green: under; orange: at limit or no estimate; red: over. Review items appear separately. Not an eligibility decision.</Text>}
          {historyMonths.length ? <Text style={styles.mute}>Monthly ledger figures through {data?.as_of}, using recorded expenses.</Text>
            : <Text style={styles.mute}>No records in this period.</Text>}
          {historyMonths.slice().reverse().sort((a, b) => {
            const focus = historyFocus?.date.slice(0, 7);
            return Number(b.month === focus) - Number(a.month === focus);
          }).map((row) => <MonthSummary
            key={household.id + ':' + row.month + ':' + JSON.stringify(applied) + (row.month === historyFocus?.date.slice(0, 7) ? ':' + historyFocus.kind : '')}
            initialKind={row.month === historyFocus?.date.slice(0, 7) ? historyFocus.kind : undefined}
            benefits={row.benefits} onReview={row.benefits?.loss_members?.length && !row.benefits.review_alerts?.some(alert => alert.kind === "business_loss" && alert.dismissed) ? () => openBusinessReview(row.benefits!) : undefined}
            openPrint={() => setPrintMonth(row.month)}
            household={household.id} period={applied} month={row.month} totals={row} revision={data} locked={busy}
            onChangeRecord={(recordKind, action, fields) => changeHistoryRecord(row.month, recordKind, action, fields)}
            title={monthLabel(row.month) + (row.month === data?.ongoing_month ? ' · Ongoing'
              : row.month === data?.partial_month ? ' · Partial month' : '')} />)}
          </>}
        </Panel>}

        {household && tab === 'Log a record' && <View style={[styles.panel, {padding: 12, gap: 8}]}>
          <Heading>Log a record</Heading>
          {!person ? <>
            <Text style={styles.mute}>Add a member in Profile to start logging records.</Text>
            <Button text="Open Profile" variant="line" onPress={() => selectTab('Profile')} />
          </> : <SubmitFields submit={() => void saveRecord()} disabled={recordDisabled}>
            <View style={styles.row}>
              <View style={{gap: 4, flexGrow: 1, minWidth: 0, maxWidth: '100%'}}>
                <Text style={styles.label}>Record type</Text>
                <View style={styles.row}>{kinds.map((option) => <Button key={option} text={title[option]}
                  variant="line" selected={kind === option} disabled={busy}
                  onPress={() => {
                    setFilterKind(option); setRecentEditor(undefined);
                    if (kind !== option) { setKind(option); if (option !== 'mileage') setCategory(categories[option][0]); clear(); }
                  }} />)}</View>
              </View>
              <View style={{gap: 4, flexGrow: 1, minWidth: 0, maxWidth: '100%'}}>
                <Text style={styles.label}>Person</Text>
                <View style={styles.row}>{people.map((row) => <Button key={row.person_id} text={row.person_name}
                  selected={person.person_id === row.person_id} variant="line" disabled={busy}
                  onPress={() => setPersonId(row.person_id)} />)}</View>
              </View>
            </View>
            {kind === 'mileage' ? <>
              <Text style={styles.mute}>Enter combined weekly mileage once. Household members can log separate mileage if it was not already included.</Text>
              <View style={styles.row}>
              <CalendarDateField label="Week ending" value={date} change={setDate} disabled={busy} rowLayout />
              <Field label="Work miles" value={work} change={setWork} keyboardType="decimal-pad" maxLength={15} />
              <Field label="Total miles" value={total} change={setTotal} keyboardType="decimal-pad" maxLength={15} />
              </View>
              {Number(total) > 0 && Number(work) >= 0 && Number(work) <= Number(total) &&
                <Text style={styles.mute}>{Number((Number(work) / Number(total) * 100).toFixed(2))}% business use</Text>}
            </> : <>
              <Text style={styles.label}>Category</Text>
              <View style={styles.row}>{categories[kind].map((option) => <Button key={option} text={labels[option]}
                variant="line" selected={category === option} disabled={busy} onPress={() => { setCategory(option); setExpenseTag(''); if (kind === 'income') setNote(''); }} />)}</View>
              <View style={styles.row}>
                <CalendarDateField label="Date" value={date} change={setDate} disabled={busy} rowLayout />
                <Field label={kind === 'income' ? 'Income amount ($)' : 'Expense amount ($)'}
                  value={amount} change={setAmount} keyboardType="numbers-and-punctuation" maxLength={16} />
              </View>
              {kind === 'income'
                ? <IncomeSourceField key={household.id + '/' + category} household={household.id} category={category}
                  value={note} change={setNote} disabled={busy} />
                : <>
                  <ExpenseTagField key={household.id + '/' + category} household={household.id} category={category}
                    value={expenseTag} change={setExpenseTag} disabled={busy} />
                  <Field label="Description (optional)" value={note} change={setNote} />
                </>}
              {kind === 'income' && category === 'gig' && <Text style={styles.mute}>
                Enter the amount you want counted. The app does not subtract platform fees.
              </Text>}
            </>}
            <Button text={'Save ' + title[kind].toLowerCase()} onPress={() => void saveRecord()} disabled={recordDisabled} />
            <ExpenseDuplicatePrompt message={duplicateExpense?.message} busy={busy}
              cancel={() => { if (!busy) setDuplicateExpense(undefined); }}
              confirm={() => { if (duplicateExpense) void saveRecord(duplicateExpense.fields); }} />
          </SubmitFields>}
        </View>}

        {household && tab === 'Log a record' && <View onLayout={event => { recentStart.current = event.nativeEvent.layout.y; }}><Panel>
          <Heading>Recent records</Heading>
          <Text style={styles.mute}>{filterKind === 'mileage' ? 'Latest 25 mileage records, grouped by person.' : 'Expand a source and week to view, edit, or remove its individual records.'}</Text>
          <View style={styles.row}>{kinds.map((option) => <Button key={option} text={recentTitle[option]} variant="line"
            selected={filterKind === option} disabled={busy} onPress={() => {
              if (filterKind !== option) { setFilterKind(option); setRecentEditor(undefined); }
            }} />)}</View>
          {filterKind !== 'mileage' ? <WeeklyRecentRecords key={household.id + ':' + filterKind}
            household={household.id} kind={filterKind} asOf={currentDate()} revision={data} locked={busy}
            onSourceOpen={showRecentTop} onChangeRecord={(recordKind, action, fields) => changeHistoryRecord(undefined, recordKind, action, fields)} /> : <>
          {!ledger.length && <Text style={styles.mute}>Nothing recorded yet.</Text>}
          {ledgerGroups.map((group) => <View key={group.key} style={screen.recordGroup}>
            <View style={screen.groupHeader}>
              <Text accessibilityRole="header" style={screen.groupName}>{group.name}</Text>
              <Text style={styles.mute}>{group.category !== 'mileage' ? (labels[group.category] || group.category) + ' · ' : ''}{group.rows.length} {group.rows.length === 1 ? 'record' : 'records'}</Text>
            </View>
            {group.rows.map((row) => <View key={row.id} style={screen.record}>
              <View style={screen.recordText}><Text style={styles.label}>{row.main}</Text><Text style={styles.mute}>{row.sub}</Text></View>
              <RecordEditor household={household.id} kind="mileage" row={row.record} locked={busy}
                mode={recentEditor?.key === row.id ? recentEditor.mode : undefined}
                onModeChange={next => setRecentEditor(next ? {key:row.id, mode:next} : undefined)}
                onChangeRecord={(recordKind, action, fields) => changeHistoryRecord(undefined, recordKind, action, fields)} />

            </View>)}
          </View>)}
          </>}
        </Panel></View>}
        <Text style={screen.footer}>{signOut ? 'For recordkeeping, not tax or benefits advice.' : 'Fictional data only · For recordkeeping, not tax or benefits advice.'}</Text>
        {tab === 'Overview' && <AppearanceSwitch />}
        </>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}

const makeScreen = (color: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: color.background },
  scroll: { alignItems: 'center' },
  content: { width: '100%', maxWidth: 1060, paddingHorizontal: 16, paddingVertical: 20, gap: 14 },
  header: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  mark: { backgroundColor: color.accent, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center',
    width: 38, height: 38, borderRadius: 12, gap: 2.5, paddingBottom: 10 },
  markBar: { width: 4.5, borderRadius: 2, backgroundColor: color.onAccent },
  markBarLast: { backgroundColor: color.pale },
  authScroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
  authContent: { width: '100%', maxWidth: 420, paddingHorizontal: 16, gap: 16 },
  authField: { flexDirection: 'row' },
  authActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, justifyContent: 'center' },
  authAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  authActionDim: { opacity: 0.55 },
  authActionText: { color: color.dark, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  authSocial: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8,
    borderTopColor: color.border, borderTopWidth: 1, paddingTop: 12 },
  brand: { color: color.dark, fontWeight: '900', letterSpacing: -0.25, fontSize: 21, flexShrink: 1 },
  profileMember: { gap: 6, borderBottomWidth: 1, borderColor: color.border, paddingBottom: 10 },
  badge: { color: color.dark, backgroundColor: color.tint, paddingHorizontal: 9, paddingVertical: 5,
    borderRadius: 14, fontWeight: '800', fontSize: 11, letterSpacing: 0.8 },
  stats: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  stat: { flexBasis: 160, flexGrow: 1, backgroundColor: color.tint, borderRadius: 13, padding: 14, gap: 4 },
  statValue: { color: color.dark, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  person: { flexBasis: 260, flexGrow: 1, borderRadius: 12, borderColor: color.border, borderWidth: 1, padding: 12, gap: 5 },
  personName: { color: color.ink, fontSize: 17, fontWeight: '800', marginBottom: 4 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  lineLabel: { flexShrink: 1 },
  lineValue: { flexShrink: 1, textAlign: 'right' },
  subtotal: { borderTopColor: color.border, borderTopWidth: 1, marginTop: 4, paddingTop: 6 },
  message: { backgroundColor: color.tint, borderRadius: 10, padding: 12 },
  error: { backgroundColor: color.errorBg },
  errorText: { color: color.error, fontSize: 15 },
  recordGroup: { borderWidth: 1, borderColor: color.border, borderRadius: 12, padding: 10, gap: 8 },
  groupHeader: { backgroundColor: color.tint, borderRadius: 8, padding: 10, gap: 3 },
  groupName: { color: color.dark, fontSize: 16, fontWeight: '800' },
  record: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
    borderTopWidth: 1, borderTopColor: color.border, paddingTop: 8 },
  recordText: { flexBasis: 200, flexGrow: 1, gap: 2 },
  footer: { color: color.mute, fontSize: 13, marginBottom: 16 },
});

const screens = { light: makeScreen(palettes.light), dark: makeScreen(palettes.dark) };
