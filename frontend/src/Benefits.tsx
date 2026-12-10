import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { compareMedicaid, dollars, readBenefitsHousehold, storeBenefitsHousehold } from './api';
import type { MedicaidComparison } from './api';
import { Button, Field, Heading, Panel, styles } from './ui';

export const stateAgencyDirectory = 'https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip';

const states = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'],
  ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'],
  ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'],
  ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'],
  ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'],
  ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'],
  ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'],
  ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'],
  ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'],
  ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'],
  ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'],
  ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
] as const;

export function PreviewNoticeText() {
  return <>
    <Text style={styles.text}>Income Optimizer helps you keep records. It is not affiliated with a benefits agency. It does not determine eligibility or submit documents.</Text>
    <Text style={styles.text}>Use estimates at your own risk. Income limits, eligibility rules, and documentation requirements can change. Verify them with your state agency before relying on an estimate or submitting information.</Text>
    <Text style={styles.text}>Keep your own copies. No online storage is risk-free. Do not upload real documents to this preview. This notice does not waive any rights or duties that the law does not allow us to waive.</Text>
  </>;
}

const status = { under_limit: 'Under the published limit', at_limit: 'At the published limit', over_limit: 'Over the published limit' };
export function MedicaidCard({ initialMonth }: { initialMonth: string }) {
  const [edit, setEdit] = useState(false);
  const [month, setMonth] = useState(initialMonth);
  const [size, setSize] = useState('');
  const [state, setState] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState('');
  const [verifiedStates, setVerifiedStates] = useState<string[]>();
  const stateName = states.find(([code]) => code === state)?.[1];
  const queryText = query.trim().toLowerCase();
  const matches = queryText ? states.filter(([code, name]) =>
    code.toLowerCase() === queryText || name.toLowerCase().startsWith(queryText)).slice(0, 8) : [];
  const unsupported = !!state && !!verifiedStates && !verifiedStates.includes(state);

  const [canSave, setCanSave] = useState(false);
  useEffect(() => {
    let active = true;
    void readBenefitsHousehold().then((profile) => {
      if (!active) return;
      setCanSave(profile.enabled);
      setVerifiedStates(profile.verified_states);
      if (profile.state) setState((old) => old || profile.state!);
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
      setResult(await compareMedicaid(state, month.trim(), size.trim(), income.trim()));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not check the limit.');
    } finally { setBusy(false); }
  };
  return <Panel>
    <Heading>Medicaid income check</Heading>
    <Text style={styles.mute}>Adult Medicaid / expansion only. This compares income with a published limit. It does not determine eligibility.</Text>
    {stateName && <Text style={styles.label}>{stateName}{size ? ' · Household size ' + size : ''}</Text>}
    {!result && !edit && !unsupported && <Text style={styles.text}>Choose where your household lives and enter estimated countable monthly income.</Text>}
    {unsupported && <>
      <Text style={styles.text}>No verified limit for {stateName} yet. We won’t use another state’s limit.</Text>
      <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>Find your state Medicaid agency</Text>
    </>}
    {result && <View accessibilityLiveRegion="polite">
      <Text style={styles.text}>{result.status === 'not_enough_info' ? 'Not enough information' : status[result.status]}</Text>
      {result.status === 'not_enough_info'
        ? <Text style={styles.mute}>{result.reason === 'unsupported_program' ? 'No verified limit for this state yet.' : result.reason === 'no_verified_limit' ? 'No verified limit for this month.' : 'Check the month, household size, and income you entered.'}</Text>
        : <><Text style={styles.mute}>{result.month} · Entered {dollars(result.monthly_income)} · Limit {dollars(result.monthly_limit)}</Text>
          {result.status === 'over_limit' && <Text style={styles.label}>{dollars(result.amount_over)} over per month</Text>}</>}
      {result.source_url && result.effective_month && <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(result.source_url!)}>
        Official source · Effective {result.effective_month}
      </Text>}
    </View>}
    {edit ? <>
      <Button text={stateName ? 'Change state' : 'Choose your state'} variant="line" disabled={busy} onPress={() => {
        setChoosing((old) => !old); setQuery('');
      }} />
      {choosing && <>
        <Field label="Search for a state" value={query} change={setQuery} placeholder="State name or postal code" maxLength={24} />
        {queryText && !matches.length && <Text style={styles.mute}>No matching state.</Text>}
        <View style={styles.row}>{matches.map(([code, name]) => <Button key={code} text={name} variant="line"
          onPress={() => {setState(code); setChoosing(false); setResult(undefined); setMessage('');}} />)}</View>
      </>}
      <Text style={styles.mute}>Your Medicaid household may differ from who’s in the ledger. This check doesn’t use your ledger’s gross or net totals.</Text>
      <View style={styles.row}>
        {state && !unsupported && <Field label="Month (YYYY-MM)" value={month} change={(v) => {setMonth(v); setResult(undefined);}} maxLength={7} />}
        <Field label="Medicaid household size" value={size} change={(v) => {setSize(v); setResult(undefined);}} keyboardType="number-pad" maxLength={3} />
        {state && !unsupported && <Field label="Countable monthly income ($)" value={income} change={(v) => {setIncome(v); setResult(undefined);}} keyboardType="decimal-pad" maxLength={16} />}
      </View>
      <View style={styles.row}>
        <Button text="Compare income" disabled={busy || choosing || !state || unsupported || !month.trim() || !size.trim() || !income.trim()} onPress={() => void compare()} />
        {canSave && <Button text="Save state and household size" variant="line" disabled={busy || choosing || !state || !size.trim()} onPress={() => {
          setBusy(true); setMessage('');
          void storeBenefitsHousehold(size.trim(), state).then(() => setMessage('State and household size saved. Your income estimate wasn’t stored.'))
            .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not save household settings.'))
            .finally(() => setBusy(false));
        }} />}
      </View>
      {message && <Text accessibilityRole="alert" style={styles.text}>{message}</Text>}
    </> : <Button text="Check income limit" variant="line" onPress={() => setEdit(true)} />}
  </Panel>;
}
