import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ComponentType } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { acceptPreviewNotice, getPreviewNotice, getAccountDeletionStatus, onAccountDeletionPending, setApiAccountIdentity, initializeAccount } from './api';
import type { AccountDeletionStatus } from './api';
import { auth, createRecoveryAuth, emailCodeLength, existingAccountsOnly, turnstileSiteKey, socialProviders, takeSocialCallback } from './auth';
import type { SocialProvider } from './auth';
import { Challenge } from './TurnstileChallenge';
import { PreviewNoticeText } from './Benefits';
import { PrivacyLinks } from './AccountPrivacy';
import { Button, Field, Heading, Panel, SubmitFields, useTheme } from './ui';
import { BrandMark, screens } from './screenLayout';

export type LedgerAccountProps = {
  signOut?: () => void; accountError?: string; accountId?: string;
  deletionEnabled?: boolean; onDeletionPending?: (status: AccountDeletionStatus) => void; onDeletionUncertain?: () => void;
};

type LoginStep = 'login' | 'signup' | 'signup-code' | 'reset' | 'reset-code' | 'new-password';
const minPasswordLength = 8;
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

export function AccountGate({ Ledger }: { Ledger: ComponentType<LedgerAccountProps> }) {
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
  if (ready && userId && deletionStatus?.status === 'none') return <Ledger key={userId} accountId={userId} signOut={signOut} accountError={error}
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
