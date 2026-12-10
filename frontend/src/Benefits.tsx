import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { compareMedicaid, dollars, readBenefitsHousehold, storeBenefitsHousehold } from './api';
import type { MedicaidComparison } from './api';
import { Button, Field, Heading, Panel, styles } from './ui';

export function PreviewNoticeText() {
  return <>
    <Text style={styles.text}>Income Optimizer is an independent recordkeeping tool. It is not affiliated with a benefits agency, and it does not make eligibility decisions or submit documents.</Text>
    <Text style={styles.text}>Use estimates at your own risk. Limits, rules, and proof requirements can change. Check with the agency before relying on an estimate or submitting information.</Text>
    <Text style={styles.text}>Keep your own copies. No online storage is risk-free. Do not upload real documents to this test preview. Nothing in this notice limits rights or duties that cannot be waived by law.</Text>
  </>;
}

const status = { under_limit: 'Under the published limit', at_limit: 'At the published limit', over_limit: 'Over the published limit' };
export function MedicaidCard({ initialMonth }: { initialMonth: string }) {
  const [edit, setEdit] = useState(false);
  const [month, setMonth] = useState(initialMonth);
  const [size, setSize] = useState('');
  const [canSave, setCanSave] = useState(false);
  useEffect(() => {
    let active = true;
    void readBenefitsHousehold().then((profile) => {
      if (!active) return;
      setCanSave(profile.enabled);
      if (profile.household_size !== null) setSize((old) => old || String(profile.household_size));
    }).catch(() => { /* This comparison still works with a manually entered size. */ });
    return () => { active = false; };
  }, []);
  const [income, setIncome] = useState('');
  const [result, setResult] = useState<MedicaidComparison>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const compare = async () => {
    setBusy(true);
    setMessage('');
    setResult(undefined);
    try {
      setResult(await compareMedicaid(month.trim(), size.trim(), income.trim()));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not check the limit.');
    } finally { setBusy(false); }
  };
  return <Panel>
    <Heading>Idaho Medicaid income check</Heading>
    <Text style={styles.mute}>Adult Medicaid / expansion only. This is an income comparison, not an eligibility decision.</Text>
    {!result && !edit && <Text style={styles.text}>{size
      ? `Household size: ${size}. Enter your countable monthly income to compare.`
      : 'Enter your Medicaid household size and estimated countable monthly income.'}</Text>}
    {result && <View accessibilityLiveRegion="polite">
      <Text style={styles.text}>{result.status === 'not_enough_info' ? 'Not enough information' : status[result.status]}</Text>
      {result.status === 'not_enough_info'
        ? <Text style={styles.mute}>{result.reason === 'no_verified_limit' ? 'No verified limit for this month.' : 'Check the month, household size, and income you entered.'}</Text>
        : <><Text style={styles.mute}>{result.month} · Entered {dollars(result.monthly_income)} · Limit {dollars(result.monthly_limit)}</Text>
          {result.status === 'over_limit' && <Text style={styles.label}>{dollars(result.amount_over)} over per month</Text>}</>}
      {result.source_url && result.effective_month && <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(result.source_url!)}>
        Idaho Health and Welfare · Effective {result.effective_month}
      </Text>}
    </View>}
    {edit ? <>
      <Text style={styles.mute}>Your Medicaid household may differ from who’s in the ledger. This check doesn’t use your ledger’s gross or net totals.</Text>
      <View style={styles.row}>
        <Field label="Month (YYYY-MM)" value={month} change={(v) => {setMonth(v); setResult(undefined);}} maxLength={7} />
        <Field label="Medicaid household size" value={size} change={(v) => {setSize(v); setResult(undefined);}} keyboardType="number-pad" maxLength={3} />
        <Field label="Countable monthly income ($)" value={income} change={(v) => {setIncome(v); setResult(undefined);}} keyboardType="decimal-pad" maxLength={16} />
      </View>
      <View style={styles.row}>
        <Button text="Compare income" disabled={busy || !month.trim() || !size.trim() || !income.trim()} onPress={() => void compare()} />
        {canSave && <Button text="Save household size" variant="line" disabled={busy || !size.trim()} onPress={() => {
          setBusy(true); setMessage('');
          void storeBenefitsHousehold(size.trim()).then(() => setMessage('Household size saved. Your income estimate wasn’t stored.'))
            .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not save household size.'))
            .finally(() => setBusy(false));
        }} />}
      </View>
      {message && <Text accessibilityRole="alert" style={styles.text}>{message}</Text>}
    </> : <Button text="Check income limit" variant="line" onPress={() => setEdit(true)} />}
  </Panel>;
}
