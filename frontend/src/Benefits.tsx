import { CalendarDateField } from './CalendarDateField';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { changeBenefitsReview, compareMedicaid, dollars, getAutomaticBenefits, getMedicaidReference, readBenefitsHousehold } from './api';
import type { BenefitsPeriod, MedicaidComparison, MedicaidReference, ReviewKind, ReviewAlert } from './api';
import { Button, Field, Heading, Panel, useTheme } from './ui';

export const stateAgencyDirectory = 'https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip';

export const states = [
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

export function StatePicker({ value, onChange, disabled, onOpen, label }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; onOpen?: (open: boolean) => void; label?: string;
}) {
  const { styles } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = states.find(([code]) => code === value)?.[1];
  const queryText = query.trim().toLowerCase();
  const matches = queryText ? states.filter(([code, name]) =>
    code.toLowerCase() === queryText || name.toLowerCase().startsWith(queryText)).slice(0, 8) : [];
  const choose = (code: string) => { onChange(code); setOpen(false); onOpen?.(false); };
  return <>
    <Button text={label ?? (current ? 'Change state' : 'Choose your state')} variant="line" disabled={disabled} expanded={open}
      onPress={() => { setOpen(!open); setQuery(''); onOpen?.(!open); }} />
    {open && <>
      <Field label="Search for a state" value={query} change={setQuery} placeholder="State name or postal code" maxLength={24}
        onSubmit={() => choose(matches[0][0])} submitDisabled={disabled || matches.length !== 1} />
      {queryText && !matches.length && <Text style={styles.mute}>No matching state.</Text>}
      <View style={styles.row}>{matches.map(([code, name]) => <Button key={code} text={name} variant="line" disabled={disabled}
        onPress={() => choose(code)} />)}</View>
    </>}
  </>;
}

const status = { under_limit: 'Under the benchmark', at_limit: 'At the benchmark', over_limit: 'Over the benchmark' };
const pendingReasons: Record<string, string> = {
  no_income_records: 'No income recorded. That is not a zero-income estimate.',
  missing_vehicle_mileage: 'Add household mileage for this month, or enter a manual estimate.',
  review_business_loss: 'Recorded business costs exceed self-employment income for a member. Review the entries; a genuine loss is not necessarily an error.',
  review_negative_income: 'Negative income needs review. Enter a manual estimate if you know the countable amount.',
  no_verified_limit: 'No verified limit for this month.',
  unsupported_program: 'No ACA adult expansion benchmark for this state.',
};

const pendingLabels: Record<string, string> = {
  no_income_records: 'No income logged',
  missing_vehicle_mileage: 'Mileage needed',
  review_business_loss: 'Review business loss',
  review_negative_income: 'Review recorded income',
  no_verified_limit: 'No verified limit',
  unsupported_program: 'No expansion benchmark',
};

function displayMonth(item: BenefitsPeriod) {
  return item.ongoing ? 'This month' : 'Last month';
}

function PeriodTile({ item, expanded, onPress }: { item: BenefitsPeriod; expanded: boolean; onPress: () => void }) {
  const { color } = useTheme();
  const comparison = item.review_estimate ?? item;
  const under = comparison.status === 'under_limit';
  const over = comparison.status === 'over_limit';
  const mark = under ? '✓' : over ? '×' : comparison.status === 'at_limit' ? '=' : '…';
  const accent = under ? color.success : over ? color.error : color.neutral;
  const background = under ? color.successBg : over ? color.errorBg : color.neutralBg;
  const amount = under ? dollars(comparison.amount_below) + ' under' : over ? dollars(comparison.amount_over) + ' over'
    : comparison.status === 'at_limit' ? 'At limit' : (pendingLabels[comparison.reason] ?? 'No estimate');
  return <Pressable onPress={onPress} accessibilityRole="button"
    accessibilityLabel={displayMonth(item) + ', ' + amount + (item.ongoing ? ' so far' : '') + (item.mileage_missing ? ', zero vehicle deduction assumed for missing household mileage' : '') + (item.review_estimate ? ', estimate excludes unresolved business losses' : '')}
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
    <Text style={{ fontSize: 12, color: color.mute }}>{item.ongoing ? 'So far' : 'Full month'}{item.review_estimate ? ' · Loss offset excluded' : ''}</Text>
  </Pressable>;
}

function ComparisonSource({ item }: { item: MedicaidComparison }) {
  const { styles } = useTheme();
  const source = item.source_url;
  const federal = item.poverty_guidelines_url;
  if (!source || (!item.effective_month && !federal)) return null;
  return <>
    {federal && <Text style={styles.mute}>Estimated from 138% of the 2026 federal poverty guideline. State dollar tables may differ.</Text>}
    <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(source)}>
      {federal ? 'Adult expansion thresholds · KFF' : `State income table · Compared from ${item.effective_month}`}
    </Text>
    {federal && <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(federal)}>
      2026 federal poverty guidelines · HHS
    </Text>}
  </>;
}

function StateIncomeReference({ state }: { state: string }) {
  const { styles } = useTheme();
  const [result, setResult] = useState<MedicaidReference>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void getMedicaidReference(state).then((data) => {
      if (active) setResult(data);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [state]);

  if (!result) return <Text style={styles.mute} accessibilityLiveRegion="polite">
    {failed ? 'Could not load the state reference. Close and reopen it to retry.' : 'Loading state income standards…'}
  </Text>;
  return <>
    <Text style={styles.label}>{states.find(([code]) => code === state)?.[1]} · January 2026 survey</Text>
    <Text style={styles.mute}>Percentages are of the federal poverty level and reflect the survey’s income-disregard conventions. Programs use their own household rules and other eligibility requirements.</Text>
    <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(result.expansion_source_url)}>
      ACA adult expansion · {result.adult_expansion ? 'Adopted' : 'Not adopted'}
    </Text>
    {result.adult_note && <Text style={styles.mute}>{result.adult_note}</Text>}
    {result.groups.map((group) => <View key={group.title} style={{ gap: 4 }}>
      <Text style={styles.label}>{group.title}</Text>
      {group.metrics.map((metric) => <Text key={metric.label} style={styles.text}>
        {metric.label} · {metric.value}
      </Text>)}
      <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(group.source_url)}>
        {group.title} source and notes · KFF
      </Text>
    </View>)}
    <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>
      Confirm current rules with your state Medicaid agency
    </Text>
  </>;
}

function PeriodDetail({ item }: { item: BenefitsPeriod }) {
  const { styles, color } = useTheme();
  const comparison = item.review_estimate ?? item;
  return <View style={[tile.detail, { borderColor: color.border, backgroundColor: color.tint }]}>
    <Text style={styles.label}>{displayMonth(item)} · {item.month}</Text>
    <View style={tile.metrics}>
      {comparison.monthly_income !== null && <View style={tile.metric}><Text style={styles.mute}>Recorded estimate</Text>
        <Text style={styles.label}>{dollars(comparison.monthly_income)}</Text></View>}
      {item.monthly_limit !== null && <View style={tile.metric}><Text style={styles.mute}>{item.limit_basis === 'fpl_benchmark' ? 'Monthly benchmark' : 'Monthly limit'}</Text>
        <Text style={styles.label}>{dollars(item.monthly_limit)}</Text></View>}
      {item.ongoing && <View style={tile.metric}><Text style={styles.mute}>Through</Text><Text style={styles.label}>{item.as_of}</Text></View>}
    </View>
    {item.review_estimate && <Text style={styles.mute}>Estimate excludes unresolved business-loss offsets. Review the affected records if needed.</Text>}
    {item.status === 'not_enough_info' && !item.review_estimate && <Text style={styles.text}>
      {pendingReasons[item.reason] || 'Not enough information to compare.'}
    </Text>}
    {item.mileage_missing && <Text style={styles.mute}>Missing or zero household mileage for {item.month}: $0 vehicle deduction assumed. Other business expenses still count.</Text>}
    <Text style={styles.mute}>Uses combined household mileage to estimate the business share of vehicle costs; not a per-vehicle calculation. {item.ongoing ? 'Not a forecast. ' : ''}Medicaid may count income differently.</Text>
    <ComparisonSource item={item} />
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

export function MedicaidCard({ asOf, householdId, refreshToken, openProfile, openRecord, openReview, onReviewChange }: {
  asOf: string; householdId?: number; refreshToken?: object; openProfile: () => void; openRecord?: (kind: "income" | "mileage", asOf: string) => void; openReview?: (period: BenefitsPeriod) => void; onReviewChange?: () => void;
}) {
  const { styles, color } = useTheme();
  const [expanded, setExpanded] = useState<string>();
  const [edit, setEdit] = useState(false);
  const [month, setMonth] = useState(asOf.slice(0, 7));
  const [size, setSize] = useState('');
  const [state, setState] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [showReference, setShowReference] = useState(false);
  const [verifiedStates, setVerifiedStates] = useState<string[]>();
  const stateName = states.find(([code]) => code === state)?.[1];
  const unsupported = !!state && !!verifiedStates && !verifiedStates.includes(state);

  const [saved, setSaved] = useState<{ state: string; size: number }>();
  const [automatic, setAutomatic] = useState<BenefitsPeriod[]>([]);
  const [automaticFailed, setAutomaticFailed] = useState(false);
  const [loadingEstimate, setLoadingEstimate] = useState(false);
  useEffect(() => {
    let active = true;
    void readBenefitsHousehold().then((profile) => {
      if (!active) return;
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
  const compareDisabled = busy || choosing || !state || unsupported || !month.trim() || !size.trim() || !income.trim();
  const compareLock = useRef(false);
  const compare = async () => {
    if (compareDisabled || compareLock.current) return;
    compareLock.current = true;
    setBusy(true);
    setMessage('');
    setManual(undefined);
    try {
      const comparison = await compareMedicaid(state, month.trim(), size.trim(), income.trim());
      setManual({ key: estimateKey, comparison });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not check the limit.');
    } finally { compareLock.current = false; setBusy(false); }
  };
  const [showDismissed, setShowDismissed] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMessage, setReviewMessage] = useState('');
  const reviewLock = useRef(false);
  const changeReview = async (item: BenefitsPeriod, alert: ReviewAlert, action: "dismiss" | "restore") => {
    if (!householdId || reviewLock.current) return;
    reviewLock.current = true;
    setReviewBusy(true);
    setReviewMessage('');
    try {
      const response = await changeBenefitsReview(householdId, asOf, item.month, alert, action);
      setAutomatic(response.periods);
      onReviewChange?.();
    } catch (error) {
      setReviewMessage(error instanceof Error ? error.message : 'Could not save review preference. Try again.');
    } finally {
      reviewLock.current = false;
      setReviewBusy(false);
    }
  };
  const reviewItems = automatic.flatMap(item => {
    const fallback: ReviewKind[] = [];
    if (item.reason === 'review_business_loss') fallback.push('business_loss');
    if (item.mileage_missing || item.reason === 'missing_vehicle_mileage') fallback.push('mileage');
    if (item.reason === 'no_income_records') fallback.push('income');
    if (item.reason === 'review_negative_income') fallback.push('negative_income');
    const alerts = item.review_alerts ?? fallback.map(kind => ({kind, token: '', dismissed: false}));
    return alerts.map(alert => ({item, alert}));
  });
  const activeReviews = reviewItems.filter(({alert}) => !alert.dismissed);
  const dismissedReviews = reviewItems.filter(({alert}) => alert.dismissed);
  const reviewLabels: Record<ReviewKind, string> = {
    business_loss: 'Business loss', mileage: 'Household mileage missing',
    income: 'No income logged', negative_income: 'Negative income'
  };
  const referenceState = edit ? state : saved?.state;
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
      {(activeReviews.length > 0 || dismissedReviews.length > 0 || !!reviewMessage) && <View style={{gap: 8, padding: 10, borderRadius: 12, backgroundColor: color.neutralBg}}>
        {activeReviews.length > 0 && <Text style={styles.label}>Items to review</Text>}
        {activeReviews.some(({alert}) => !!alert.token) && <Text style={styles.mute}>Dismiss items you’ve checked. This does not change records or estimates.</Text>}
        {activeReviews.map(({item, alert}) => <View key={item.month + ':' + alert.kind} style={{gap: 4}}>
          <Text style={styles.mute}>{item.month} · {reviewLabels[alert.kind]}{alert.kind === 'business_loss' ? ' · ' + (item.loss_members ?? []).map(member => member.person_name).join(', ') : alert.kind === 'mileage' ? ' · $0 vehicle deduction' : ''}</Text>
          <View style={styles.row}>
            {alert.kind === 'business_loss' && openReview && !!item.loss_members?.length && <Button text={'Review business loss · ' + item.month} variant="line" onPress={() => openReview(item)} />}
            {alert.kind === 'mileage' && openRecord && <Button text={'Log mileage · ' + item.month} variant="line" onPress={() => openRecord('mileage', item.as_of)} />}
            {(alert.kind === 'income' || alert.kind === 'negative_income') && openRecord && <Button text={'Log income · ' + item.month} variant="line" onPress={() => openRecord('income', item.as_of)} />}
            {!!alert.token && <Button text="Dismiss" accessibilityLabel={'Dismiss ' + reviewLabels[alert.kind] + ' · ' + item.month} variant="line" disabled={reviewBusy || loadingEstimate} onPress={() => void changeReview(item, alert, "dismiss")} />}
          </View>
        </View>)}
        {dismissedReviews.length > 0 && <Button text={(showDismissed ? 'Hide' : 'Show') + ' dismissed (' + dismissedReviews.length + ')'} variant="line" expanded={showDismissed} onPress={() => setShowDismissed(!showDismissed)} />}
        {showDismissed && dismissedReviews.map(({item, alert}) => <View key={item.month + ':' + alert.kind} style={styles.row}>
          <Text style={styles.mute}>{item.month} · {reviewLabels[alert.kind]}</Text>
          <Button text="Restore" accessibilityLabel={'Restore ' + reviewLabels[alert.kind] + ' · ' + item.month} variant="line" disabled={reviewBusy || loadingEstimate} onPress={() => void changeReview(item, alert, "restore")} />
        </View>)}
        {!!reviewMessage && <Text accessibilityRole="alert" style={styles.text}>{reviewMessage}</Text>}
      </View>}
    </>}
    <Text style={styles.mute}>Income estimate only. Not an eligibility decision.</Text>
    {referenceState === 'ID' && <Text accessibilityRole="link" style={styles.label}
      onPress={() => void Linking.openURL('https://healthandwelfare.idaho.gov/services-programs/medicaid-health/medicaid-expansion')}>
      Idaho Medicaid Expansion: work-activity reviews begin for affected members whose coverage periods end January 1, 2027 or later. Check DHW requirements and exemptions.
    </Text>}
    {!saved && !edit && <>
      <Text style={styles.text}>Set your state and household size in Profile for automatic estimates.</Text>
      <Button text="Open Profile" variant="line" onPress={openProfile} />
    </>}
    {!edit && saved && verifiedStates && !verifiedStates.includes(saved.state) && <Text accessibilityRole="link"
      style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>Find your state Medicaid agency</Text>}
    {edit && unsupported && <>
      <Text style={styles.text}>{stateName} has no ACA adult expansion benchmark. See its other coverage pathways in the state reference.</Text>
      <Text accessibilityRole="link" style={styles.label} onPress={() => void Linking.openURL(stateAgencyDirectory)}>Find your state Medicaid agency</Text>
    </>}
    {edit && result && <View accessibilityLiveRegion="polite">
      <Text style={styles.label}>Manual estimate · {stateName}</Text>
      <Text style={styles.text}>{result.status === 'not_enough_info' ? 'Not enough information' : status[result.status]}</Text>
      {result.status === 'not_enough_info'
        ? <Text style={styles.mute}>{result.reason === 'unsupported_program' ? 'No verified limit for this state yet.' : result.reason === 'no_verified_limit' ? 'No verified limit for this month.' : 'Check the month, household size, and income you entered.'}</Text>
        : <><Text style={styles.mute}>{result.month} · Entered {dollars(result.monthly_income)} · Limit {dollars(result.monthly_limit)}</Text>
          {result.status === 'over_limit' && <Text style={styles.label}>{dollars(result.amount_over)} over per month</Text>}</>}
      <ComparisonSource item={result} />
    </View>}
    {referenceState && <Button text={showReference ? 'Hide state income standards' : 'View state income standards'}
      variant="line" expanded={showReference} onPress={() => setShowReference(!showReference)} />}
    {showReference && referenceState && <StateIncomeReference key={referenceState} state={referenceState} />}
    {edit ? <>
      <StatePicker value={state} disabled={busy} onOpen={setChoosing}
        onChange={(code) => { setState(code); setManual(undefined); setMessage(''); }} />
      <Text style={styles.mute}>These inputs are only for this estimate. To update your saved household, go to Profile.</Text>
      <Text style={styles.mute}>Use gross pay before withholding. Manual estimates are optional.</Text>
      <View style={styles.row}>
        {state && !unsupported && <CalendarDateField monthOnly rowLayout label="Month (YYYY-MM)" value={month} disabled={busy} change={(v) => {setMonth(v); setManual(undefined);}} onSubmit={() => void compare()} submitDisabled={compareDisabled} />}
        <Field label="Medicaid household size" value={size} change={(v) => {setSize(v); setManual(undefined);}} keyboardType="number-pad" maxLength={3} onSubmit={() => void compare()} submitDisabled={compareDisabled} />
        {state && !unsupported && <Field label="Countable monthly income ($)" value={income} change={(v) => {setIncome(v); setManual(undefined);}} keyboardType="decimal-pad" maxLength={16} onSubmit={() => void compare()} submitDisabled={compareDisabled} />}
      </View>
      <View style={styles.row}>
        <Button text="Compare manual estimate" disabled={compareDisabled} onPress={() => void compare()} />
      </View>
      {message && <Text accessibilityRole="alert" style={styles.text}>{message}</Text>}
      <Button text="Hide manual estimate" variant="line" disabled={busy} onPress={() => {setEdit(false); setChoosing(false);}} />
    </> : <Button text="Manual estimate"
      variant="line" onPress={() => setEdit(true)} />}
  </Panel>;
}
