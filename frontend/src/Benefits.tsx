import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { compareMedicaid, dollars, getAutomaticBenefits, readBenefitsHousehold, storeBenefitsHousehold } from './api';
import type { BenefitsPeriod, MedicaidComparison } from './api';
import { Button, Field, Heading, Panel, useTheme } from './ui';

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
  const { styles } = useTheme();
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

function displayMonth(item: BenefitsPeriod) {
  return item.ongoing ? 'This month' : 'Last month';
}

function PeriodTile({ item, expanded, onPress }: { item: BenefitsPeriod; expanded: boolean; onPress: () => void }) {
  const { color } = useTheme();
  const under = item.status === 'under_limit';
  const over = item.status === 'over_limit';
  const mark = under ? '✓' : over ? '×' : item.status === 'at_limit' ? '=' : '…';
  const accent = under ? color.success : over ? color.error : color.neutral;
  const background = under ? color.successBg : over ? color.errorBg : color.neutralBg;
  const amount = under ? dollars(item.amount_below) + ' under' : over ? dollars(item.amount_over) + ' over'
    : item.status === 'at_limit' ? 'At limit' : 'No estimate';
  return <Pressable onPress={onPress} accessibilityRole="button"
    accessibilityLabel={displayMonth(item) + ', ' + amount + (item.ongoing ? ' so far' : '')}
    accessibilityState={{ expanded }} aria-expanded={expanded}
    style={({ pressed }) => [tile.card, { backgroundColor: background, borderColor: expanded ? accent : color.border,
      opacity: pressed ? 0.8 : 1 }]}>
    <View style={tile.top}>
      <Text style={[tile.period, { color: color.ink }]}>{displayMonth(item)}</Text>
      <Text accessible={false} style={[tile.toggle, { color: accent }]}>{expanded ? '−' : '+'}</Text>
    </View>
    <View style={tile.reading}>
      <Text accessible={false} style={[tile.mark, { color: accent, backgroundColor: color.surface }]}>{mark}</Text>
      <Text style={[tile.amount, { color: accent }]}>{amount}</Text>
    </View>
    <Text style={{ fontSize: 12, color: color.mute }}>{item.ongoing ? 'So far' : 'Full month'}</Text>
  </Pressable>;
}

function PeriodDetail({ item }: { item: BenefitsPeriod }) {
  const { styles, color } = useTheme();
  return <View style={[tile.detail, { borderColor: color.border, backgroundColor: color.tint }]}>
    <Text style={styles.label}>{displayMonth(item)} · {item.month}</Text>
    <View style={tile.metrics}>
      {item.monthly_income !== null && <View style={tile.metric}><Text style={styles.mute}>Recorded estimate</Text>
        <Text style={styles.label}>{dollars(item.monthly_income)}</Text></View>}
      {item.monthly_limit !== null && <View style={tile.metric}><Text style={styles.mute}>Monthly limit</Text>
        <Text style={styles.label}>{dollars(item.monthly_limit)}</Text></View>}
      {item.ongoing && <View style={tile.metric}><Text style={styles.mute}>Through</Text><Text style={styles.label}>{item.as_of}</Text></View>}
    </View>
    {item.status === 'not_enough_info' && <Text style={styles.text}>
      {pendingReasons[item.reason] || 'Not enough information to compare.'}
    </Text>}
    <Text style={styles.mute}>Based on your ledger after recorded work costs and the business share of vehicle costs. {item.ongoing ? 'Not a forecast. ' : ''}Medicaid may count income differently.</Text>
    {item.source_url && item.effective_month && <Text accessibilityRole="link" style={styles.label}
      onPress={() => void Linking.openURL(item.source_url!)}>Official limit · Effective {item.effective_month}</Text>}
  </View>;
}

const tile = StyleSheet.create({
  row: { flexDirection: 'row', gap: 9, alignItems: 'stretch' },
  card: { flex: 1, flexBasis: 0, minWidth: 0, borderRadius: 17, borderWidth: 1, padding: 12, gap: 7 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 4 },
  period: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  toggle: { fontSize: 17, fontWeight: '700', lineHeight: 18 },
  reading: { alignItems: 'flex-start', gap: 6 },
  mark: { textAlign: 'center', width: 27, height: 27, lineHeight: 27, borderRadius: 14, overflow: 'hidden', fontSize: 19, fontWeight: '900' },
  amount: { flexShrink: 1, fontSize: 18, lineHeight: 24, fontWeight: '900', fontVariant: ['tabular-nums'] },
  detail: { gap: 9, borderWidth: 1, borderRadius: 13, padding: 12 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexGrow: 1, minWidth: 92 },
});

export function MedicaidCard({ asOf, householdId, refreshToken }: {
  asOf: string; householdId?: number; refreshToken?: object;
}) {
  const { styles } = useTheme();
  const [expanded, setExpanded] = useState<string>();
  const [edit, setEdit] = useState(false);
  const [month, setMonth] = useState(asOf.slice(0, 7));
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
    void getAutomaticBenefits(householdId, asOf).then((response) => {
      if (active) setAutomatic(response.periods);
    }).catch(() => { if (active) setAutomaticFailed(true); })
      .finally(() => { if (active) setLoadingEstimate(false); });
    return () => { active = false; };
  }, [householdId, saved, refreshToken, asOf]);
  const [income, setIncome] = useState('');
  const [manual, setManual] = useState<{ key: string; comparison: MedicaidComparison }>();
  const estimateKey = JSON.stringify([state, month.trim(), size.trim(), income.trim()]);
  const result = manual?.key === estimateKey ? manual.comparison : undefined;
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const compare = async () => {
    setBusy(true);
    setMessage('');
    setManual(undefined);
    try {
      const comparison = await compareMedicaid(state, month.trim(), size.trim(), income.trim());
      setManual({ key: estimateKey, comparison });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not check the limit.');
    } finally { setBusy(false); }
  };
  const detail = automatic.find((item) => item.month === expanded);
  return <Panel>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
      <Heading>Medicaid income check</Heading>
      {saved && <Text style={styles.mute}>{states.find(([code]) => code === saved.state)?.[1]} · {saved.size} in household</Text>}
    </View>
    {loadingEstimate && <Text style={styles.mute} accessibilityLiveRegion="polite">Checking recorded income…</Text>}
    {automaticFailed && <Text accessibilityRole="alert" style={styles.mute}>Could not load the automatic comparison. Refresh the ledger or use a manual estimate.</Text>}
    {!!automatic.length && <>
      <View style={tile.row}>{automatic.map((item) => <PeriodTile key={item.month} item={item}
        expanded={expanded === item.month}
        onPress={() => setExpanded((old) => old === item.month ? undefined : item.month)} />)}</View>
      {detail && <PeriodDetail item={detail} />}
    </>}
    <Text style={styles.mute}>Income estimate only. Not an eligibility decision.</Text>
    {!saved && !edit && <Text style={styles.text}>Set your state and household size to see estimates.</Text>}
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
          onPress={() => {setState(code); setChoosing(false); setManual(undefined); setMessage('');}} />)}</View>
      </>}
      <Text style={styles.mute}>Use gross pay before withholding. Manual estimates are optional.</Text>
      <View style={styles.row}>
        {state && !unsupported && <Field label="Month (YYYY-MM)" value={month} change={(v) => {setMonth(v); setManual(undefined);}} maxLength={7} />}
        <Field label="Medicaid household size" value={size} change={(v) => {setSize(v); setManual(undefined);}} keyboardType="number-pad" maxLength={3} />
        {state && !unsupported && <Field label="Countable monthly income ($)" value={income} change={(v) => {setIncome(v); setManual(undefined);}} keyboardType="decimal-pad" maxLength={16} />}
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
    </> : <Button text={saved ? 'Settings & manual estimate' : 'Set up income check'}
      variant="line" onPress={() => setEdit(true)} />}
  </Panel>;
}
