import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  add, dollars, getDashboard, initializeAccount, kinds, newHousehold, newPerson, remove,
} from './api';
import type { Dashboard, Kind, Period, Person, Totals, VehicleTotal } from './api';
import { auth, emailCodeLength, existingAccountsOnly } from './auth';
import { Button, Field, Heading, Panel, color, styles } from './ui';

const demoPeriod: Period = { start: '2026-01-01', end: '2026-12-31', vehicle_method: 'actual', rate: '' };
const title: Record<Kind, string> = { income: 'Income', expense: 'Business expense', mileage: 'Mileage' };
const labels: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income', work: 'Other business expense', vehicle: 'Vehicle',
};
const categories = { income: ['paycheck', 'gig', 'other'], expense: ['vehicle', 'work'] };
const tabs = ['Overview', 'Log a record', 'Recent records'] as const;
type Tab = typeof tabs[number];
type Message = { text: string; error: boolean };
type LedgerRow = { id: string; main: string; sub: string; remove: Record<string, string> };

function currentDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((p) => String(p).padStart(2, '0')).join('-');
}

function Line({ label, value }: { label: string; value: string }) {
  return <View style={screen.line}><Text style={[styles.mute, screen.lineLabel]}>{label}</Text>
    <Text style={[styles.label, screen.lineValue]}>{value}</Text></View>;
}

function milesText(work: string | null, total: string | null, percent: string | null) {
  if (total == null) return 'No records';
  return work + ' / ' + total + (percent == null ? ' (use unknown)' : ' (' + Number(percent) + '% business)');
}

function PersonCard({ person }: { person: Person }) {
  return <View style={screen.person}>
    <Text style={screen.personName}>{person.person_name}</Text>
    <Line label="Paychecks (W-2)" value={dollars(person.paycheck_income)} />
    <Line label="Self-employment" value={dollars(person.gig_income)} />
    <Line label="Other income" value={dollars(person.other_income)} />
    <Line label="Work / total miles" value={milesText(person.work_miles, person.total_miles, person.business_use_pct)} />
    <Line label="Vehicle Expenses" value={dollars(person.vehicle_expenses)} />
    <Line label="Business Expenses" value={dollars(person.business_expenses)} />
    <Line label="Net Income" value={dollars(person.net)} />
    <Line label="Net self-employment" value={dollars(person.self_employment_net)} />
    {person.vehicle_expenses == null && <Text style={styles.mute}>Add mileage for this period to calculate vehicle expenses.</Text>}
  </View>;
}

function PeriodAmounts({ label, amounts }: { label: string; amounts: Totals }) {
  return <View style={screen.person}>
    <Text style={screen.personName}>{label}</Text>
    <Line label="Gross Income" value={dollars(amounts.gross)} />
    <Line label="Business Expenses" value={dollars(amounts.business_expenses)} />
    <Line label="Net Income" value={dollars(amounts.net)} />
  </View>;
}

function VehicleAmounts({ label, amounts }: { label: string; amounts: VehicleTotal | null }) {
  return <View style={screen.person}>
    <Text style={screen.personName}>{label}</Text>
    {amounts ? <>
      <Line label="Vehicle Expenses" value={dollars(amounts.vehicle_expenses)} />
      <Line label="Business Expenses" value={dollars(amounts.business_expenses)} />
      <Line label="Net Income" value={dollars(amounts.net)} />
    </> : <Text style={styles.mute}>Enter a mileage rate and run the report to compare.</Text>}
  </View>;
}

export default function App() {
  return <SafeAreaProvider>{auth ? <AccountGate /> : <AppShell />}</SafeAreaProvider>;
}

function AccountGate() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [userId, setUserId] = useState<string>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const lock = useRef(false);

  useEffect(() => {
    const subscription = auth!.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id);
      if (!session) setReady(false);
    });
    return () => subscription.data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (now >= resendAt) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [now, resendAt]);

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

  const send = () => void run(async () => {
    const address = email.trim().toLowerCase();
    const result = await auth!.signInWithOtp({ email: address, options: { shouldCreateUser: !existingAccountsOnly } });
    if (result.error) throw new Error('Could not send a code. Check the address or try again shortly.');
    const time = Date.now();
    setNow(time);
    setResendAt(time + 60_000);
    setSentTo(address);
    setCode('');
  });
  const finish = async () => {
    await initializeAccount();
    setReady(true);
  };
  const verify = () => void run(async () => {
    const result = await auth!.verifyOtp({ email: sentTo, token: code, type: 'email' });
    if (result.error?.code === 'otp_expired') {
      throw new Error('That code is invalid or expired. Use the newest email or request a fresh code.');
    }
    if (result.error || !result.data.session) throw new Error('Could not verify the code. Try again in a moment.');
    setCode('');
    await finish();
  });
  const signOut = () => void run(async () => {
    const result = await auth!.signOut({ scope: 'local' });
    if (result.error) throw new Error('Could not sign out. Close the app or tab to clear this session.');
    setSentTo('');
    setCode('');
    setResendAt(0);
  });

  if (ready && userId) return <AppShell key={userId} signOut={signOut} accountError={error} />;
  const seconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  return <SafeAreaView style={screen.root}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={screen.scroll}>
      <View style={screen.content}>
        <Panel>
          <Heading>{userId ? 'Set up your household' : 'Sign in to Income Optimizer'}</Heading>
          {userId ? <>
            <Button text="Open my household" disabled={busy} onPress={() => void run(finish)} />
            <Button text="Sign out" variant="line" disabled={busy} onPress={signOut} />
          </> : sentTo ? <>
            <Text style={styles.text}>Enter the code sent to {sentTo}.</Text>
            <Field label={`Sign-in code (${emailCodeLength} digits)`} value={code} change={(value) => setCode(value.replace(/\D/g, '').slice(0, emailCodeLength))}
              maxLength={emailCodeLength} keyboardType="number-pad" autoComplete="one-time-code" />
            <Button text="Verify code" disabled={busy || code.length !== emailCodeLength} onPress={verify} />
            <Button text={seconds ? `Resend in ${seconds}s` : 'Resend code'} variant="line" disabled={busy || seconds > 0} onPress={send} />
            <Button text="Change email" variant="line" disabled={busy} onPress={() => { setSentTo(''); setCode(''); setError(''); }} />
          </> : <>
            <Field label="Email address" value={email} change={setEmail} keyboardType="email-address"
              maxLength={254} autoComplete="email" />
            <Button text="Send code" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())} onPress={send} />
          </>}
          {busy && <ActivityIndicator accessibilityLabel="Working" color={color.green} />}
          {error && <Text accessibilityRole="alert" style={screen.errorText}>{error}</Text>}
        </Panel>
      </View>
    </ScrollView>
  </SafeAreaView>;
}

function AppShell({ signOut, accountError }: { signOut?: () => void; accountError?: string }) {
  const year = currentDate().slice(0, 4);
  const initialPeriod: Period = signOut ? { start: year + "-01-01", end: currentDate(), vehicle_method: "actual", rate: "" } : demoPeriod;
  const [data, setData] = useState<Dashboard>();
  const [draft, setDraft] = useState<Period>(initialPeriod);
  const [applied, setApplied] = useState<Period>(initialPeriod);
  const [tab, setTab] = useState<Tab>('Overview');
  const [kind, setKind] = useState<Kind>('income');
  const [personId, setPersonId] = useState<number>();
  const [category, setCategory] = useState('paycheck');
  const [date, setDate] = useState(currentDate);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [work, setWork] = useState('');
  const [total, setTotal] = useState('');
  const [householdName, setHouseholdName] = useState('');
  const [personName, setPersonName] = useState('');
  const [manage, setManage] = useState(false);
  const [filterKind, setFilterKind] = useState<Kind>('income');
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const lock = useRef(false);

  const household = data?.selected;
  const people = data?.rows || [];
  const person = people.find((row) => row.person_id === personId) || people[0];
  const clear = () => { setAmount(''); setNote(''); setWork(''); setTotal(''); };
  const tell = (text: string, error = false, toTop = true) => {
    setMessage({ text, error });
    if (toTop) scroll.current?.scrollTo({ y: 0, animated: true });
  };

  const load = async (period: Period, id?: number) => {
    const result = await getDashboard(period, id);
    setData(result);
    setApplied(period);
  };

  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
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
  const selectTab = (next: Tab) => {
    setTab(next); setConfirm(undefined); setMessage(undefined);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const saveRecord = () => run(async () => {
    if (!household || !person) return;
    const basic = { person: String(person.person_id), date };
    await add(household.id, kind, kind === 'mileage'
      ? { ...basic, work_miles: work, total_miles: total }
      : { ...basic, category, note, amount });
    clear();
    await committed(date < applied.start || date > applied.end
      ? 'Record saved. Its date is outside the current report period.' : 'Record saved.');
  });

  const deleteRecord = (record: Record<string, string>) => run(async () => {
    if (!household) return;
    await remove(household.id, filterKind, record);
    setConfirm(undefined);
    await committed('Record removed.');
  });

  const saveHousehold = () => run(async () => {
    const result = await newHousehold(householdName);
    setHouseholdName('');
    setPersonId(undefined);
    setManage(true);
    await committed('Household created. Add a person to get started.', result.id);
  });

  const savePerson = () => run(async () => {
    if (!household) return;
    const result = await newPerson(household.id, personName);
    setPersonId(result.id);
    setPersonName('');
    await committed('Person added.');
  });

  const ledger: LedgerRow[] = filterKind === 'mileage'
    ? (data?.mileage || []).map((row) => ({
      id: row.person_id + '/' + row.week_ending,
      main: milesText(row.work_miles, row.total_miles, row.business_use_pct) + ' · Work / total miles',
      sub: row.person + ' · Week ending ' + row.week_ending,
      remove: { person: String(row.person_id), date: row.week_ending },
    }))
    : ((filterKind === 'income' ? data?.income : data?.expenses) || []).map((row) => ({
      id: String(row.id), main: row.note + ' · ' + dollars(row.amount),
      sub: row.person + ' · ' + (labels[row.kind] || row.kind) + ' · ' + row.entry_date,
      remove: { entry: String(row.id) },
    }));

  return <SafeAreaView style={screen.root}>
    <StatusBar barStyle="dark-content" />
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={screen.scroll}>
      <View style={screen.content}>
        <View style={screen.header}>
          <Text style={screen.brand}>INCOME OPTIMIZER</Text>
          {signOut ? <Button text="Sign out" variant="line" onPress={signOut} /> : <Text style={screen.badge}>LOCAL DEMO</Text>}
        </View>
        <View style={screen.hero}>
          <Text style={screen.kicker}>HOUSEHOLD LEDGER</Text>
          <Text accessibilityRole="header" style={screen.heroTitle}>{household?.name || 'Your finances, in one place'}</Text>
          <Text style={screen.heroText}>Track income, work expenses, and mileage in one ledger.</Text>
        </View>
        <View style={styles.row}>
          {tabs.map((item) => <Button key={item} text={item} variant="line" selected={tab === item}
            disabled={busy} onPress={() => selectTab(item)} />)}
        </View>
        {busy && <ActivityIndicator accessibilityLabel="Working" color={color.green} />}
        {message && <View style={[screen.message, message.error && screen.error]}><Text accessibilityRole="alert"
          style={message.error ? screen.errorText : styles.text}>{message.text}</Text></View>}
        {accountError && <Text accessibilityRole="alert" style={screen.errorText}>{accountError}</Text>}
        {!data && !busy && <Panel><Heading>Load your ledger</Heading>
          {!signOut && <Text style={styles.mute}>Start the local Flask API, then retry.</Text>}
          <Button text="Retry" onPress={() => void run(() => load(applied))} /></Panel>}

        {data && <Panel>
          <Heading>Household</Heading>
          {data.households.length > 0 && <View style={styles.row}>
            {data.households.map((entry) => <Button key={entry.id} text={entry.name} variant="line"
              selected={household?.id === entry.id} disabled={busy}
              onPress={() => void run(async () => { await load(applied, entry.id); setPersonId(undefined); clear(); setConfirm(undefined); })} />)}
          </View>}
          <View style={styles.row}>
            <Button text={manage ? 'Close setup' : 'Manage households and people'} variant="line"
              onPress={() => setManage(!manage)} disabled={busy} />
            <Button text="Refresh" variant="line" disabled={busy}
              onPress={() => void run(() => load(applied, household?.id))} />
          </View>
          {(manage || !household) && <>
            {!signOut && <>
              <Field label="New household name" value={householdName} change={setHouseholdName} />
              <Button text="Create household" disabled={busy || !householdName.trim()} onPress={() => void saveHousehold()} />
            </>}
            {household && <>
              <Field label="New person name" value={personName} change={setPersonName} />
              <Button text="Add person" disabled={busy || !personName.trim()} onPress={() => void savePerson()} />
            </>}
          </>}
        </Panel>}

        {household && tab === 'Overview' && <>
          <Panel>
            <Heading>Report period</Heading>
            <View style={styles.row}>
              <Field label="Start date" placeholder="YYYY-MM-DD" value={draft.start} maxLength={10}
                change={(value) => setDraft({ ...draft, start: value })} />
              <Field label="End date (inclusive)" placeholder="YYYY-MM-DD" value={draft.end} maxLength={10}
                change={(value) => setDraft({ ...draft, end: value })} />
            </View>
            <Text style={styles.label}>Vehicle method used for totals</Text>
            <View style={styles.row}>
              <Button text="Actual expenses" variant="line" selected={draft.vehicle_method === 'actual'}
                onPress={() => setDraft({ ...draft, vehicle_method: 'actual' })} />
              <Button text="Business mileage" variant="line" selected={draft.vehicle_method === 'mileage'}
                onPress={() => setDraft({ ...draft, vehicle_method: 'mileage' })} />
            </View>
            <Field label="Mileage rate for comparison" placeholder="0.725" value={draft.rate} maxLength={8}
              keyboardType="decimal-pad" change={(value) => setDraft({ ...draft, rate: value })} />
            <Text style={styles.mute}>Use the rate that applies to this period, with up to four decimal places. Only the selected method counts in net income.</Text>
            <Button text="Run report" disabled={busy} onPress={() => void run(() => load(draft, household.id))} />
          </Panel>
          <View style={screen.stats}>
            {[
              ['Gross Income', dollars(data?.gross)],
              ['Business Expenses', dollars(data?.business_expenses)],
              ['Net Income', dollars(data?.net)],
            ].map(([label, value]) => <View key={label} style={screen.stat}>
              <Text style={styles.mute}>{label}</Text><Text style={screen.statValue}>{value}</Text>
            </View>)}
          </View>
          {data?.vehicle_comparison && <Panel>
            <Heading>Compare vehicle expenses</Heading>
            <Text style={styles.mute}>Using {applied.vehicle_method === 'actual' ? 'actual expenses' : 'business mileage'} in the report. Never combine the two methods for the same vehicle.</Text>
            <View style={screen.cards}>
              <VehicleAmounts label="Actual expenses" amounts={data.vehicle_comparison.actual} />
              <VehicleAmounts label="Business mileage" amounts={data.vehicle_comparison.mileage} />
            </View>
          </Panel>}
          <Panel>
            <Heading>By person</Heading>
            <Text style={styles.mute}>{applied.start} through {applied.end}</Text>

            {!people.length && <Text style={styles.mute}>Add a person to start tracking this household.</Text>}
            <View style={screen.cards}>{people.map((row) => <PersonCard key={row.person_id}
              person={row} />)}</View>
          </Panel>
          {data?.as_of && <Panel>
            <Heading>Monthly income</Heading>
            <Text style={styles.mute}>Through {data.as_of}. Averages include months without records and the month in progress.</Text>
            <View style={screen.cards}>
              {data.trailing_average && <PeriodAmounts label="3-month average" amounts={data.trailing_average} />}
              {data.year_to_date_average && <PeriodAmounts label="Year-to-date monthly average" amounts={data.year_to_date_average} />}
              {[...(data.monthly || [])].reverse().map((row) => <PeriodAmounts key={row.month} label={row.month} amounts={row} />)}
            </View>
          </Panel>}
        </>}

        {household && tab === 'Log a record' && <Panel>
          <Heading>Log a record</Heading>
          {!person ? <Text style={styles.mute}>Add a person under household setup first.</Text> : <>
            <View style={styles.row}>{kinds.map((option) => <Button key={option} text={title[option]}
              variant="line" selected={kind === option} disabled={busy}
              onPress={() => { setKind(option); if (option !== 'mileage') setCategory(categories[option][0]); clear(); }} />)}</View>
            <Text style={styles.label}>Person</Text>
            <View style={styles.row}>{people.map((row) => <Button key={row.person_id} text={row.person_name}
              selected={person.person_id === row.person_id} variant="line" disabled={busy}
              onPress={() => setPersonId(row.person_id)} />)}</View>
            <Field label={kind === 'mileage' ? 'Week ending' : 'Date'} value={date} change={setDate}
              placeholder="YYYY-MM-DD" maxLength={10} />
            {kind === 'mileage' ? <>
              <View style={styles.row}>
              <Field label="Work miles" value={work} change={setWork} keyboardType="decimal-pad" maxLength={15} />
              <Field label="Total miles" value={total} change={setTotal} keyboardType="decimal-pad" maxLength={15} />
              </View>
              {Number(total) > 0 && Number(work) >= 0 && Number(work) <= Number(total) &&
                <Text style={styles.mute}>{Number((Number(work) / Number(total) * 100).toFixed(2))}% business use</Text>}
            </> : <>
              <Text style={styles.label}>Category</Text>
              <View style={styles.row}>{categories[kind].map((option) => <Button key={option} text={labels[option]}
                variant="line" selected={category === option} disabled={busy} onPress={() => setCategory(option)} />)}</View>
              <Field label={kind === 'income' ? 'Income amount ($)' : 'Expense amount ($)'}
                value={amount} change={setAmount} keyboardType="numbers-and-punctuation" maxLength={16} />
              <Field label={kind === 'income' ? 'Source' : 'Description'} value={note} change={setNote} />
              {kind === 'income' && category === 'gig' && <Text style={styles.mute}>
                Enter the amount you want counted. The app does not subtract platform fees.
              </Text>}
            </>}
            <Button text={'Save ' + title[kind].toLowerCase()} onPress={() => void saveRecord()} disabled={busy} />
          </>}
        </Panel>}

        {household && tab === 'Recent records' && <Panel>
          <Heading>Recent records</Heading>
          <Text style={styles.mute}>Latest 25 of each type, regardless of report dates.</Text>
          <View style={styles.row}>{kinds.map((option) => <Button key={option} text={title[option]} variant="line"
            selected={filterKind === option} disabled={busy} onPress={() => { setFilterKind(option); setConfirm(undefined); }} />)}</View>
          {!ledger.length && <Text style={styles.mute}>Nothing recorded yet.</Text>}
          {ledger.map((row) => <View key={row.id} style={screen.record}>
            <View style={screen.recordText}><Text style={styles.label}>{row.main}</Text><Text style={styles.mute}>{row.sub}</Text></View>
            {confirm === row.id ? <View style={styles.row}>
              <Button text="Cancel" variant="line" disabled={busy} onPress={() => setConfirm(undefined)} />
              <Button text="Confirm removal" variant="danger" disabled={busy}
                onPress={() => void deleteRecord(row.remove)} />
            </View> : <Button text="Remove" variant="line" disabled={busy} onPress={() => setConfirm(row.id)} />}
          </View>)}
        </Panel>}
        <Text style={screen.footer}>Fictional data only · For recordkeeping, not tax or benefits advice.</Text>
      </View>
    </ScrollView>
  </SafeAreaView>;
}

const screen = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.background },
  scroll: { alignItems: 'center' },
  content: { width: '100%', maxWidth: 1060, paddingHorizontal: 16, paddingVertical: 20, gap: 14 },
  header: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  brand: { color: color.dark, fontWeight: '800', letterSpacing: 1.4, fontSize: 15 },
  badge: { color: color.dark, backgroundColor: color.tint, paddingHorizontal: 9, paddingVertical: 5,
    borderRadius: 14, fontWeight: '800', fontSize: 11, letterSpacing: 0.8 },
  hero: { backgroundColor: color.dark, padding: 22, borderRadius: 20, gap: 8 },
  kicker: { color: color.gold, fontSize: 11, fontWeight: '800', letterSpacing: 1.65 },
  heroTitle: { fontSize: 34, lineHeight: 40, color: 'white', fontWeight: '800' },
  heroText: { color: color.pale, fontSize: 15 },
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
  record: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
    borderTopWidth: 1, borderTopColor: color.border, paddingTop: 8 },
  recordText: { flexBasis: 200, flexGrow: 1, gap: 2 },
  footer: { color: color.mute, fontSize: 13, marginBottom: 16 },
});
