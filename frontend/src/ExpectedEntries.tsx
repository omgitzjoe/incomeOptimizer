import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { addReminder, getReminders, removeReminder, skipReminder } from './api';
import type { Kind, Reminder, ReminderList } from './api';
import { Button, Field, Heading, Panel, useTheme } from './ui';

const recordKinds: [Kind, string][] = [['income', 'Income'], ['expense', 'Business expense'], ['mileage', 'Mileage']];
const incomeCategories = [['paycheck', 'Paycheck (W-2)'], ['gig', 'Self-employment'], ['other', 'Other income']];
const expenseCategories = [['vehicle', 'Vehicle'], ['work', 'Other business expense']];
const cadenceLabels = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly', quarterly: 'Every 3 months', semiannual: 'Every 6 months', yearly: 'Yearly' } as const;

function ruleTypeLabel(row: Reminder) {
  const type = recordKinds.find(([value]) => value === row.kind)?.[1] ?? row.kind;
  const categories = row.kind === 'income' ? incomeCategories : expenseCategories;
  const category = categories.find(([value]) => value === row.record_category)?.[1];
  return category ? type + ' · ' + category : type;
}

type Member = { person_id: number; person_name: string };
type Props = {
  household: number; people: Member[]; asOf: string; revision: unknown;
  mode: 'profile' | 'overview'; onLog?: (reminder: Reminder) => void;
};

export function ExpectedEntries({ household, people, asOf, revision, mode, onLog }: Props) {
  const { styles, color } = useTheme();
  const [data, setData] = useState<ReminderList>();
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<number>();
  const [personId, setPersonId] = useState<number>();
  const [kind, setKind] = useState<Kind>('expense');
  const [category, setCategory] = useState('vehicle');
  const [matching, setMatching] = useState('');
  const [cadence, setCadence] = useState<Reminder['cadence']>('monthly');
  const [date, setDate] = useState(asOf);
  const locked = useRef(false);
  const person = people.find((member) => member.person_id === personId) ?? people[0];
  // Independently use the actual local date, not the user's selected report range.
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void getReminders(household, asOf).then((result) => {
      if (active) setData(result);
    }).catch((failure: unknown) => {
      if (active) { setData(undefined); setError(failure instanceof Error ? failure.message : 'Check could not load.'); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [household, asOf, revision, refresh]);

  const run = async (action: () => Promise<unknown>, success: string, after?: () => void) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      after?.();
      setLoading(true);
      setRefresh((n) => n + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
      locked.current = false;
    }
  };
  const save = () => {
    if (!person) return;
    const name = matching.trim();
    return run(() => addReminder(household, asOf, {
      person: String(person.person_id), kind, record_category: kind === 'mileage' ? '' : category,
      matching_note: kind === 'mileage' ? '' : name,
      label: kind === 'mileage' ? 'Mileage' : Array.from(name).slice(0, 80).join(''),
      cadence, first_due: date.trim(),
    }), 'Expected entry saved.', () => { setOpen(false); setMatching(''); });
  };

  const missing = (data?.reminders ?? []).filter((row) => row.status !== 'upcoming');
  const disabled = busy || loading;
  // No permanent warning panel in Overview. Never imply that a failed check is all-clear.
  if (mode === 'overview') {
    if (loading && !data) return null;
    if (error && !data) return <Panel>
      <Text style={styles.mute} accessibilityRole="alert">Could not check expected entries.</Text>
      <Button text="Retry entry check" variant="line" disabled={disabled} onPress={() => setRefresh((n) => n + 1)} />
    </Panel>;
    if (!missing.length) return null;
    return <Panel>
      <Heading>Records to review</Heading>
      <Text style={styles.mute}>No matching record found for these periods. Log the actual record date if needed; a later date may not clear an earlier period. Dismiss this occurrence if it wasn't needed or is already accounted for.</Text>
      {missing.map((row) => <View key={row.id} style={{ gap: 8, borderTopWidth: 1, borderTopColor: color.border, paddingTop: 10 }}>
        <Text style={styles.label}>{row.label} · {row.person}</Text>
        <Text style={styles.mute}>{ruleTypeLabel(row)}</Text>
        <Text style={styles.mute}>No matching record for the period ending {row.due}{row.status === 'due_today' ? ' (today)' : ''}</Text>
        <View style={styles.row}>
          {onLog && <Button text="Log record" accessibilityLabel={'Log ' + row.label} variant="line" disabled={disabled} onPress={() => onLog(row)} />}
          <Button text="Not needed this time" accessibilityLabel={'Not needed this time: ' + row.label} variant="line" disabled={disabled}
            onPress={() => void run(() => skipReminder(household, asOf, row), 'Marked not needed for this occurrence.')} />
        </View>
      </View>)}
      {!!error && <Text style={styles.mute} accessibilityRole="alert">{error}</Text>}
      {!!notice && <Text style={styles.mute} accessibilityLiveRegion="polite">{notice}</Text>}
    </Panel>;
  }

  const categories = kind === 'income' ? incomeCategories : expenseCategories;
  const available = data?.enabled && data.structured;
  return <Panel>
    <Heading>Recurring entries</Heading>
    <Text style={styles.mute}>Opt in for a recurring income, expense or mileage check. Nothing is recorded automatically. A missing item appears on Overview; the Sunday check also counts overdue items.</Text>
    {loading && <Text style={styles.mute}>Checking expected entries…</Text>}
    {data && !data.enabled && <Text style={styles.mute}>Expected entries are unavailable in this session.</Text>}
    {data?.enabled && !available && <Text style={styles.mute}>Source and tag matching is not enabled yet.</Text>}
    {!!error && <Text style={styles.mute} accessibilityRole="alert">{error}</Text>}
    {error && !data && <Button text="Retry entry check" variant="line" disabled={disabled} onPress={() => setRefresh((n) => n + 1)} />}
    {!loading && available && !data?.reminders.length && <Text style={styles.mute}>No expected entries set.</Text>}
    {data?.reminders.map((row) => <View key={row.id} style={{ gap: 8, borderTopWidth: 1, borderTopColor: color.border, paddingTop: 10 }}>
      <Text style={styles.label}>{row.label} · {row.person}</Text>
      <Text style={styles.mute}>{ruleTypeLabel(row)} · {cadenceLabels[row.cadence]} · {row.status === 'upcoming' ? 'Next due' : 'No record by'} {row.due}</Text>
      {confirmRemove === row.id ? <View style={styles.row}>
        <Button text="Remove expected entry" variant="danger" disabled={disabled}
          onPress={() => void run(() => removeReminder(household, asOf, row.id), 'Expected entry removed.', () => setConfirmRemove(undefined))} />
        <Button text="Cancel" variant="line" disabled={disabled} onPress={() => setConfirmRemove(undefined)} />
      </View> : <Button text="Stop checking" accessibilityLabel={'Stop checking ' + row.label} variant="line" disabled={disabled}
        onPress={() => setConfirmRemove(row.id)} />}
    </View>)}
    {!open && available && <Button text="Add expected entry" variant="line" disabled={disabled || !people.length}
      onPress={() => { setDate(asOf); setOpen(true); setNotice(''); }} />}
    {open && available && <>
      {people.length > 1 && <>
        <Text style={styles.label}>Household member</Text>
        <View style={styles.row}>{people.map((member) => <Button key={member.person_id} text={member.person_name}
          variant="line" selected={person?.person_id === member.person_id} disabled={disabled} onPress={() => setPersonId(member.person_id)} />)}</View>
      </>}
      <Text style={styles.label}>Expected record type</Text>
      <View style={styles.row}>{recordKinds.map(([value, label]) => <Button key={value} text={label}
        variant="line" selected={kind === value} disabled={disabled} onPress={() => {
          setKind(value); setCategory(value === 'income' ? 'paycheck' : 'vehicle'); setMatching('');
        }} />)}</View>
      {kind !== 'mileage' && <>
        <Text style={styles.label}>Category</Text>
        <View style={styles.row}>{categories.map(([value, label]) => <Button key={value} text={label}
          variant="line" selected={category === value} disabled={disabled} onPress={() => { setCategory(value); setMatching(''); }} />)}</View>
        <View style={styles.row}>
          <Field label={kind === 'income' ? 'Expected income source' : 'Expected expense tag'} maxLength={120}
            value={matching} change={setMatching} placeholder={kind === 'income' ? 'e.g. DoorDash' : 'e.g. Car insurance'} />
        </View>
        <Text style={styles.mute}>Use the same name you log on your records.</Text>
      </>}
      <Text style={styles.label}>How often?</Text>
      <View style={styles.row}>{(Object.entries(cadenceLabels) as [Reminder['cadence'], string][]).map(([value, label]) =>
        <Button key={value} text={label} variant="line" selected={cadence === value} disabled={disabled} onPress={() => setCadence(value)} />)}</View>
      <View style={styles.row}><Field label="First expected date" value={date} change={setDate} placeholder="YYYY-MM-DD" maxLength={10} /></View>
      <View style={styles.row}>
        <Button text="Save expected entry" disabled={disabled || !person || (kind !== 'mileage' && !matching.trim()) || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())}
          onPress={() => void save()} />
        <Button text="Cancel" variant="line" disabled={disabled} onPress={() => setOpen(false)} />
      </View>
    </>}
    {!!notice && <Text style={styles.mute} accessibilityLiveRegion="polite">{notice}</Text>}
  </Panel>;
}
