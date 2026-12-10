import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { compareMedicaid, dollars, getAutomaticBenefits, readBenefitsHousehold, storeBenefitsHousehold } from './api';
import type { BenefitsPeriod, MedicaidComparison } from './api';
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
const pendingReasons: Record<string, string> = {
  no_income_records: 'No income recorded. That is not a zero-income estimate.',
  missing_vehicle_mileage: 'Add mileage for the vehicle expenses, or enter a manual estimate.',
  review_business_loss: 'A recorded business loss needs review. Enter a manual estimate if you know the countable amount.',
  review_negative_income: 'Negative income needs review. Enter a manual estimate if you know the countable amount.',
  no_verified_limit: 'No verified limit for this month.',
  unsupported_program: 'No verified limit for this state yet.',
};

function PeriodCheck({ item }: { item: BenefitsPeriod }) {
  return <View style={{ paddingVertical: 6, gap: 4 }}>
    <Text style={styles.label}>{item.ongoing ? 'This month so far' : 'Last month'} · {item.month}</Text>
    <Text style={styles.text}>{item.status === 'not_enough_info'
      ? (pendingReasons[item.reason] || 'Not enough information to compare.')
      : status[item.status] + (item.status === 'over_limit' ? ' · ' + dollars(item.amount_over) + ' over'
        : item.amount_below !== null ? ' · ' + dollars(item.amount_below) + ' below' : '')}</Text>
    {(item.monthly_income !== null || item.monthly_limit !== null) && <Text style={styles.mute}>
      {item.monthly_income !== null ? `Recorded estimate ${dollars(item.monthly_income)} · ` : ''}
      Monthly limit {dollars(item.monthly_limit)}{item.ongoing ? ` · Through ${item.as_of}` : ''}
    </Text>}
    {item.source_url && item.effective_month && <Text accessibilityRole="link" style={styles.label}
      onPress={() => void Linking.openURL(item.source_url!)}>Official source · Effective {item.effective_month}</Text>}
  </View>;
}

export function MedicaidCard({ initialMonth, householdId, refreshToken }: {
  initialMonth: string; householdId?: number; refreshToken?: object;
}) {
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
  const [saved, setSaved] = useState<{ state: string; size: number }>();
  const [automatic, setAutomatic] = useState<BenefitsPeriod[]>([]);
  const [automaticFailed, setAutomaticFailed] = useState(false);
  const [loadingEstimate, setLoadingEstimate] = useState(false);
  useEffect(() => {
    let active = true;
    void readBenefitsHousehold().then((profile) => {
      if (!active) return;
      setCanSave(profile.enabled);
      setVerifiedStates(profile.verified_states);
      if (profile.state) setState((old) => old || profile.state!);
      if (profile.state && profile.household_size !== null) {
        setSaved((old) => old || { state: profile.state!, size: profile.household_size! });
      }
      if (profile.household_size !== null) setSize((old) => old || String(profile.household_size));
    }).catch(() => { /* This comparison still works with a manually entered size. */ });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!householdId || !saved) return;
    let active = true;
    setAutomatic([]);
    setLoadingEstimate(true);
    setAutomaticFailed(false);
    void getAutomaticBenefits(householdId).then((response) => {
      if (active) setAutomatic(response.periods);
    }).catch(() => { if (active) setAutomaticFailed(true); })
      .finally(() => { if (active) setLoadingEstimate(false); });
    return () => { active = false; };
  }, [householdId, saved, refreshToken]);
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
    {saved && <Text style={styles.label}>{states.find(([code]) => code === saved.state)?.[1]} · Household size {saved.size}</Text>}
    {loadingEstimate && <Text style={styles.mute} accessibilityLiveRegion="polite">Checking recorded income…</Text>}
    {automaticFailed && <Text accessibilityRole="alert" style={styles.mute}>Could not load the automatic comparison. Refresh the ledger or use a manual estimate.</Text>}
    {!!automatic.length && <>
      {automatic.map((item) => <PeriodCheck key={item.month} item={item} />)}
      <Text style={styles.mute}>Estimates use income recorded in the ledger, less recorded work expenses and the calculated business share of vehicle costs. Use gross pay before withholding and record all applicable household income. Your agency may count income differently. This month is a running total, not a forecast.</Text>
    </>}
    {!saved && !edit && <Text style={styles.text}>Set your state and Medicaid household size once to see estimates when you sign in.</Text>}
    {!edit && saved && verifiedStates && !verifiedStates.includes(saved.state) && <Text accessibilityRole="link"
      style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>Find your state Medicaid agency</Text>}
    {edit && unsupported && <>
      <Text style={styles.text}>No verified limit for {stateName} yet. We won’t use another state’s limit.</Text>
      <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>Find your state Medicaid agency</Text>
    </>}
    {edit && result && <View accessibilityLiveRegion="polite">
      <Text style={styles.label}>Manual estimate · {stateName}</Text>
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
      <Text style={styles.mute}>Save your state and Medicaid household size for the automatic check. If the ledger is incomplete or your agency counts income differently, you can also enter a manual estimate below.</Text>
      <View style={styles.row}>
        {state && !unsupported && <Field label="Month (YYYY-MM)" value={month} change={(v) => {setMonth(v); setResult(undefined);}} maxLength={7} />}
        <Field label="Medicaid household size" value={size} change={(v) => {setSize(v); setResult(undefined);}} keyboardType="number-pad" maxLength={3} />
        {state && !unsupported && <Field label="Countable monthly income ($)" value={income} change={(v) => {setIncome(v); setResult(undefined);}} keyboardType="decimal-pad" maxLength={16} />}
      </View>
      <View style={styles.row}>
        <Button text="Compare manual estimate" disabled={busy || choosing || !state || unsupported || !month.trim() || !size.trim() || !income.trim()} onPress={() => void compare()} />
        {canSave && <Button text="Save state and household size" variant="line" disabled={busy || choosing || !state || !size.trim()} onPress={() => {
          setBusy(true); setMessage('');
          void storeBenefitsHousehold(size.trim(), state).then((profile) => {
            if (profile.state && profile.household_size !== null) setSaved({ state: profile.state, size: profile.household_size });
            setMessage('State and household size saved. Your manual income estimate wasn’t stored.');
          })
            .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not save household settings.'))
            .finally(() => setBusy(false));
        }} />}
      </View>
      {message && <Text accessibilityRole="alert" style={styles.text}>{message}</Text>}
      <Button text="Hide setup and manual estimate" variant="line" disabled={busy} onPress={() => {setEdit(false); setChoosing(false);}} />
    </> : <Button text={saved ? 'Settings or manual estimate' : 'Set up income check'}
      variant="line" onPress={() => setEdit(true)} />}
  </Panel>;
}
