import { useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { deletionConfirmation, getAccountDeletionStatus, requestAccountDeletion } from './api';
import type { AccountDeletionStatus } from './api';
import { Button, Field, Heading, Panel, useTheme } from './ui';

function openResource(path: '/privacy' | '/account-deletion' | '/terms') {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(new URL(path, window.location.origin).href, '_blank', 'noopener,noreferrer');
  } else if (process.env.EXPO_PUBLIC_API_URL?.startsWith('https://')) {
    void Linking.openURL(new URL(path, process.env.EXPO_PUBLIC_API_URL).href);
  }
}

export function PrivacyLinks() {
  const { styles } = useTheme();
  if (Platform.OS !== 'web' && !process.env.EXPO_PUBLIC_API_URL?.startsWith('https://')) return null;
  return <View style={styles.row}>
    <Text accessibilityRole="link" style={styles.label} onPress={() => openResource('/privacy')}>Privacy policy</Text>
    <Text accessibilityRole="link" style={styles.label} onPress={() => openResource('/terms')}>Terms of use</Text>
    <Text accessibilityRole="link" style={styles.label} onPress={() => openResource('/account-deletion')}>Account deletion information</Text>
  </View>;
}

export function AccountDataControl({ onPending, onUncertain }: {
  onPending: (status: AccountDeletionStatus) => void; onUncertain: () => void;
}) {
  const { styles, color } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const clear = () => { setExpanded(false); setConfirmation(''); setError(''); };
  const run = async (action: () => Promise<AccountDeletionStatus>, submitting = false) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await action();
      if (result.status !== 'none') onPending(result);
      else setError('No deletion request has been recorded. You can request deletion if you still want to proceed.');
    } catch {
      // A response may have been lost after committing. Reconcile using a
      // read before showing the ledger again; if that read also fails,
      // remove financial UI and require a fresh account status check.
      if (submitting) {
        try {
          const status = await getAccountDeletionStatus();
          if (status.status !== 'none') onPending(status);
          else setError('No deletion request has been recorded. You can request deletion if you still want to proceed.');
        } catch { onUncertain(); }
      } else setError('Could not check your request. Try again shortly.');
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  const submit = () => {
    if (confirmation !== deletionConfirmation || lock.current) return;
    void run(() => requestAccountDeletion(confirmation), true);
  };
  return <Panel>
    <Heading>Account and data</Heading>
    <Text style={styles.mute}>You can request the permanent removal of your account and its data.</Text>
    {!expanded ? <Button text="Request account deletion" variant="danger" onPress={() => setExpanded(true)} /> :
      <>
        <Text style={[styles.text, { color: color.error }]}>This is permanent and cannot be undone after processing. Your account will be locked while the deletion request is processed. Save the records you need first, including printable monthly summaries in View History. Your separately saved documents are not stored here or deleted by this request.</Text>
        <Text style={styles.mute}>Type DELETE MY ACCOUNT to confirm you intend to remove your account and all of its app records.</Text>
        <Field label="Deletion confirmation" value={confirmation} change={setConfirmation} disabled={busy}
          placeholder={deletionConfirmation} maxLength={deletionConfirmation.length} />
        <View style={styles.row}>
          <Button text="Submit deletion request" variant="danger" disabled={busy || confirmation !== deletionConfirmation} onPress={submit} />
          <Button text="Cancel" variant="line" disabled={busy} onPress={clear} />
          <Button text="Check request status" variant="line" disabled={busy} onPress={() => void run(getAccountDeletionStatus)} />
        </View>
        {error && <Text accessibilityRole="alert" style={{ color: color.error }}>{error}</Text>}
      </>}
  </Panel>;
}
