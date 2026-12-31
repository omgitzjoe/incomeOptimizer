import { categoryLabels as labels, categoryChoices as categories } from './ledgerPresentation';
import { CalendarDateField } from './CalendarDateField';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, ScrollView, StatusBar, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  PossibleDuplicateExpense, add, dollars, getDashboard, kinds, newHousehold, newPerson, changePerson, renamePerson, remove, update,
} from './api';
import type { BenefitsPeriod, Dashboard, Kind, Mileage, Period, Person, Reminder, Totals, VehicleTotal } from './api';
import { auth } from './auth';
import { AccountGate } from './AccountGate';
import type { LedgerAccountProps } from './AccountGate';
import { BrandMark, screens } from './screenLayout';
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
import { MedicaidCard } from './Benefits';
import { ProfilePreferences } from './ProfilePreferences';
import { ExpectedEntries } from './ExpectedEntries';
import { ExpenseDuplicatePrompt, AppearanceSwitch, Button, Field, Heading, MileageEstimateNotice, Panel, SubmitFields, ThemeProvider, useTheme } from './ui';

const demoPeriod: Period = { start: '2026-01-01', end: '2026-12-31', vehicle_method: 'actual', rate: datedMileageRate('2026-01-01','2026-12-31') };
const title: Record<Kind, string> = { income: 'Income', expense: 'Business expense', mileage: 'Mileage' };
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
  const { mode } = useTheme();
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
  return <ThemeProvider><SafeAreaProvider>{auth ? <AccountGate Ledger={AppShell} /> : <AppShell />}</SafeAreaProvider></ThemeProvider>;
}

function AppShell({ signOut, accountError, accountId, deletionEnabled, onDeletionPending, onDeletionUncertain }: LedgerAccountProps) {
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
