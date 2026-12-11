import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { actOnReminder, createReminder, listReminders } from './api';
import type { EntryReminder, Kind, Person } from './api';
import { Button, Field, Heading, Panel, useTheme } from './ui';

const types = { income: 'Income', expense: 'Expense', mileage: 'Mileage' } as const;
const cadences = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly' } as const;

export function RemindersPanel({ household, people, asOf, revision }: {
  household: number; people: Person[]; asOf: string; revision?: object;
}) {
  const { styles } = useTheme();
  const [enabled, setEnabled] = useState(false);
  const [items, setItems] = useState<EntryReminder[]>([]);
  const [sundayCheck, setSundayCheck] = useState<{ checked_for: string; missing_count: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('income');
  const [person, setPerson] = useState<number>();
  const [name, setName] = useState('');
  const [match, setMatch] = useState('');
  const [firstDue, setFirstDue] = useState(asOf);
  const [cadence, setCadence] = useState<keyof typeof cadences>('weekly');
  const [confirm, setConfirm] = useState<number>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  const selected = people.find((row) => row.person_id === person) || people[0];
  const refresh = async () => {
    const request = ++generation.current;
    const result = await listReminders(household, asOf);
    if (request !== generation.current) return;
    setEnabled(result.enabled);
    setItems(result.reminders);
    setSundayCheck(result.sunday_check ?? null);
  };
  useEffect(() => {
    void refresh().catch(() => {});
    return () => { generation.current++; };
  }, [household, revision, asOf]);
  const run = async (action: () => Promise<unknown>, success: string) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setNotice('');
    try {
      await action();
      try { await refresh(); setNotice(success); }
      catch { setNotice(success + ' Use Refresh to reload your reminders.'); }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update the reminder.');
    } finally { active.current = false; setBusy(false); }
  };
  if (!enabled) return null;

  const shown = open ? items : items.filter((item) => item.status !== 'upcoming');
  return <Panel>
    <Heading>Entry reminders</Heading>
    {sundayCheck && items.some((item) => item.status === 'overdue') && <Text style={styles.text} accessibilityLiveRegion="polite">
      Sunday check: {sundayCheck.missing_count} expected {sundayCheck.missing_count === 1 ? 'entry was' : 'entries were'} missing on {sundayCheck.checked_for}.
    </Text>}
    {!shown.length && <Text style={styles.mute}>{!items.length ? 'Set up a reminder for an entry you expect.' : 'No overdue entries based on your reminders.'}</Text>}
    {shown.map((item) => <View key={item.id} style={{ gap: 4 }}>
      <Text style={styles.label}>{item.label}</Text>
      <Text style={styles.mute}>{item.person} · {types[item.kind]} · {cadences[item.cadence]}</Text>
      <Text style={styles.text}>{item.status === 'overdue' ? 'Overdue since' : item.status === 'due_today' ? 'Due today ·' : 'Next due'} {item.due}</Text>
      <View style={styles.row}>
        {item.open_due && <Button text="Skip this deadline" variant="line" disabled={busy}
          onPress={() => void run(() => actOnReminder(household, item.id, 'skip', asOf, item.open_due!), 'Deadline skipped.')} />}
        {open && (confirm === item.id ? <>
          <Button text="Confirm reminder removal" variant="danger" disabled={busy} onPress={() => void run(async () => {
            await actOnReminder(household, item.id, 'remove', asOf);
            setConfirm(undefined);
          }, 'Reminder removed.')} />
          <Button text="Cancel" variant="line" disabled={busy} onPress={() => setConfirm(undefined)} />
        </> : <Button text="Remove reminder" variant="line" disabled={busy} onPress={() => setConfirm(item.id)} />)}
      </View>
    </View>)}
    {!!notice && <Text accessibilityRole="alert" style={styles.text}>{notice}</Text>}
    <Button text={open ? 'Hide reminder settings' : 'Manage reminders'} variant="line" expanded={open}
      disabled={busy} onPress={() => { setConfirm(undefined); setOpen((old) => !old); }} />
    {open && selected && <>
      <Text style={styles.mute}>A matching dated entry after the previous deadline and through this one satisfies the reminder. Check only what you expect regularly.</Text>
      <Field label="Reminder name" value={name} change={setName} maxLength={80} />
      {people.length > 1 && <View style={styles.row}>{people.map((row) => <Button key={row.person_id} text={row.person_name}
        selected={selected.person_id === row.person_id} variant="line" onPress={() => setPerson(row.person_id)} />)}</View>}
      <View style={styles.row}>{(Object.keys(types) as Kind[]).map((type) => <Button key={type} text={types[type]}
        selected={kind === type} variant="line" onPress={() => { setKind(type); setMatch(''); }} />)}</View>
      {kind !== 'mileage' && <Field label={kind === 'income' ? 'Exact source (optional)' : 'Exact description (optional)'}
        value={match} change={setMatch} />}
      <Field label="First deadline" value={firstDue} change={setFirstDue} placeholder="YYYY-MM-DD" maxLength={10} />
      <View style={styles.row}>{(Object.keys(cadences) as (keyof typeof cadences)[]).map((name) => <Button key={name} text={cadences[name]}
        selected={cadence === name} variant="line" onPress={() => setCadence(name)} />)}</View>
      <Button text="Add reminder" disabled={busy || !name.trim() || !firstDue.trim()} onPress={() => void run(async () => {
        await createReminder(household, { person: String(selected.person_id), label: name, matching_note: match,
          first_due: firstDue, kind, cadence });
        setName('');
        setMatch('');
      }, 'Reminder added.')} />
    </>}
  </Panel>;
}
