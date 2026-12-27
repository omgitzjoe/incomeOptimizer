import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { dollars, entryLabel, PossibleDuplicateExpense, kinds, monthRecords } from './api';
import type { Kind, MonthlyRecord, Period, Totals } from './api';
import { ExpenseTagField } from './IncomeSourceField';
import { Button, ExpenseDuplicatePrompt, Field, SubmitFields, palettes, useTheme } from './ui';
import type { Palette } from './ui';

const names: Record<Kind, string> = { income: 'Income', expense: 'Expenses', mileage: 'Mileage' };
const category: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income', vehicle: 'Vehicle', work: 'Other business expense',
};

const choices = { income: ['paycheck', 'gig', 'other'], expense: ['vehicle', 'work'] };
type Draft = { date: string; amount: string; category: string; note: string; tag: string; work: string; total: string };
const rowKey = (row: MonthlyRecord) => 'week_ending' in row ? JSON.stringify([row.person_id, row.week_ending]) : String(row.id);

function initialDraft(row: MonthlyRecord): Draft {
  return 'week_ending' in row
    ? { date: row.week_ending, amount: '', category: '', note: '', tag: '', work: row.work_miles, total: row.total_miles }
    : { date: row.entry_date, amount: row.amount, category: row.kind, note: row.note, tag: row.tag ?? '', work: '', total: '' };
}

function AmountBars({ amounts }: { amounts: Totals }) {
  const { styles, mode } = useTheme();
  const card = cards[mode];
  const values = [['Gross income', amounts.gross], ['Business expenses', amounts.business_expenses], ['Net income', amounts.net]] as const;
  const max = Math.max(1, ...values.map(([, value]) => Math.abs(Number(value))));
  return <View style={card.chart}>{values.map(([label, value]) => <View key={label}>
    <Text style={styles.text}>{label}: {dollars(value)}</Text>
    {value !== null && <View accessible={false} style={card.track}><View style={[
      card.bar, { width: `${Math.abs(Number(value)) / max * 100}%` }, Number(value) < 0 && card.negative,
    ]} /></View>}
  </View>)}</View>;
}

export function MonthSummary({ title, month, totals, household, period, revision, locked, onChangeRecord, initialKind, openPrint }: {
  title: string; month: string; totals: Totals; household: number; period: Period; revision?: object; locked: boolean; initialKind?: Kind; openPrint?: () => void;
  onChangeRecord: (kind: Kind, action: 'update' | 'remove', fields: Record<string, string>) => Promise<string>;
}) {
  const { styles, mode } = useTheme();
  const card = cards[mode];
  const [open, setOpen] = useState(!!initialKind);
  const [kind, setKind] = useState<Kind>(initialKind ?? 'income');
  const [records, setRecords] = useState<MonthlyRecord[]>([]);
  const [offset, setOffset] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ start: number; through: number }>();
  const [duplicateExpense, setDuplicateExpense] = useState<{ row: MonthlyRecord; draft: Draft; message: string }>();
  const [editor, setEditor] = useState<{ row: MonthlyRecord; draft: Draft }>();
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [mutating, setMutating] = useState(false);
  const generation = useRef(0);
  const lastLoadedPage = useRef(0);
  const load = async (type: Kind, start: number, through = start) => {
    const id = ++generation.current;
    setBusy(true);
    setError(undefined);
    try {
      const batch: MonthlyRecord[] = [];
      let cursor = start;
      let next: number | null;
      do {
        const response = await monthRecords(household, month, period, type, cursor);
        if (id !== generation.current) return;
        batch.push(...response.records);
        next = response.next_offset;
        if (next == null || next > through) break;
        cursor = next;
      } while (true);
      lastLoadedPage.current = cursor;
      setRecords((old) => start === 0 ? batch : [...old, ...batch]);
      setOffset(next);
    } catch {
      if (id === generation.current) setError({ start, through });
    } finally {
      if (id === generation.current) setBusy(false);
    }
  };
  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (!open) return;
    void load(kind, 0, lastLoadedPage.current);
    return () => { generation.current++; };
  }, [open, kind, revision, household, month, period]);
  const resetEditor = () => { setDuplicateExpense(undefined); setEditor(undefined); setConfirm(undefined); setNotice(undefined); };
  const resetPage = () => {
    resetEditor();
    lastLoadedPage.current = 0;
    setRecords([]);
    setOffset(null);
  };
  const toggle = () => { resetPage(); setOpen((old) => !old); };
  const mutate = async (action: 'update' | 'remove', row: MonthlyRecord, draft?: Draft, confirmDuplicate = false) => {
    if (locked || mutating) return;
    const identity: Record<string, string> = 'week_ending' in row ? { person: String(row.person_id) } : { entry: String(row.id) };
    const fields: Record<string, string> = action === 'remove'
      ? { ...identity, ...('week_ending' in row ? { date: row.week_ending } : {}) }
      : 'week_ending' in row && draft
        ? { ...identity, original_date: row.week_ending, date: draft.date, work_miles: draft.work, total_miles: draft.total }
        : draft ? { ...identity, date: draft.date, category: draft.category, amount: draft.amount, note: draft.note, ...(kind === 'expense' ? { tag: draft.tag } : {}) } : identity;
    setMutating(true);
    setNotice(undefined);
    try {
      const response = await onChangeRecord(kind, action, confirmDuplicate ? { ...fields, confirm_duplicate: 'yes' } : fields);
      setDuplicateExpense(undefined);
      setEditor(undefined);
      setConfirm(undefined);
      setNotice(response);
      if (response.includes('Use Refresh')) void load(kind, 0, lastLoadedPage.current);
    } catch (error) {
      if (error instanceof PossibleDuplicateExpense && draft) {
        setDuplicateExpense({ row, draft, message: error.message });
      } else {
        setDuplicateExpense(undefined);
        setNotice(error instanceof Error ? error.message : 'Could not change this record.');
      }
    } finally { setMutating(false); }
  };
  return <View style={card.root}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={toggle} style={card.head}>
      <Text style={styles.label}>{title}</Text><Text style={styles.label}>{open ? 'Hide details' : 'Show details'}</Text>
    </Pressable>
    <Text style={styles.mute}>Gross {dollars(totals.gross)} · Expenses {dollars(totals.business_expenses)} · Net {dollars(totals.net)}</Text>
    {openPrint && <View style={styles.row}>
      <Button text="Printable summary" accessibilityLabel={`Printable summary for ${title}`} variant="line" disabled={locked || mutating} onPress={openPrint} />
    </View>}
    {open && <>
      <AmountBars amounts={totals} />
      <View style={styles.row}>{kinds.map((type) => <Button key={type} text={names[type]} variant="line"
        selected={type === kind} disabled={locked || mutating} onPress={() => { if (type !== kind) { resetPage(); setKind(type); } }} />)}</View>
      <ExpenseDuplicatePrompt message={duplicateExpense?.message} busy={mutating || locked}
        cancel={() => { if (!mutating && !locked) setDuplicateExpense(undefined); }}
        confirm={() => { if (duplicateExpense) void mutate('update', duplicateExpense.row, duplicateExpense.draft, true); }} />
      {notice && <Text style={styles.text} accessibilityRole="alert">{notice}</Text>}
      {records.map((row) => {
        const key = rowKey(row);
        const draft = editor && rowKey(editor.row) === key ? editor.draft : undefined;
        const change = (field: keyof Draft, value: string) => setEditor((old) => old
          ? { ...old, draft: { ...old.draft, [field]: value } } : old);
        return <View style={card.record} key={key}>
          {'week_ending' in row ? <>
            <Text style={styles.label}>{row.work_miles} / {row.total_miles} mi{row.business_use_pct == null ? '' : ' · ' + Number(row.business_use_pct) + '% business'}</Text>
            <Text style={styles.mute}>Week ending {row.week_ending} · {row.person}</Text>
          </> : <>
            <Text style={styles.label}>{entryLabel(row)} · {dollars(row.amount)}</Text>
            <Text style={styles.mute}>{row.entry_date} · {row.person} · {category[row.kind] || row.kind}</Text>
          </>}
          {draft ? <SubmitFields submit={() => void mutate('update', row, draft)} disabled={locked || mutating || !!duplicateExpense}>
            <Field label={kind === 'mileage' ? 'Edit week ending' : 'Edit date'} value={draft.date}
              change={(value) => change('date', value)} placeholder="YYYY-MM-DD" maxLength={10} />
            {kind === 'mileage' ? <View style={styles.row}>
              <Field label="Edit work miles" value={draft.work} change={(value) => change('work', value)} keyboardType="decimal-pad" />
              <Field label="Edit total miles" value={draft.total} change={(value) => change('total', value)} keyboardType="decimal-pad" />
            </View> : <>
              <View style={styles.row}>{choices[kind].map((choice) => <Button key={choice}
                text={category[choice]} variant="line" selected={choice === draft.category}
                disabled={locked || mutating} onPress={() => {
                  if (kind === 'expense' && choice !== draft.category) change('tag', '');
                  change('category', choice);
                }} />)}</View>
              <Field label="Edit amount ($)" value={draft.amount} change={(value) => change('amount', value)} keyboardType="numbers-and-punctuation" />
              {kind === 'expense' && <ExpenseTagField key={draft.category} household={household} category={draft.category}
                value={draft.tag} change={(value) => change('tag', value)} disabled={locked || mutating} />}
              <Field label={kind === 'income' ? 'Edit source' : 'Edit description'} value={draft.note} change={(value) => change('note', value)} />
            </>}
            <View style={styles.row}>
              <Button text="Save changes" disabled={locked || mutating || !!duplicateExpense} onPress={() => void mutate('update', row, draft)} />
              <Button text="Cancel" variant="line" disabled={locked || mutating} onPress={resetEditor} />
            </View>
          </SubmitFields> : <View style={styles.row}>
            {confirm === key ? <>
              <Button text="Confirm removal" variant="danger" disabled={locked || mutating} onPress={() => void mutate('remove', row)} />
              <Button text="Cancel" variant="line" disabled={locked || mutating} onPress={resetEditor} />
            </> : <>
              <Button text="Edit" variant="line" disabled={locked || mutating}
                onPress={() => { resetEditor(); setEditor({ row, draft: initialDraft(row) }); }} />
              <Button text="Remove" variant="line" disabled={locked || mutating}
                onPress={() => { resetEditor(); setConfirm(key); }} />
            </>}
          </View>}
        </View>;
      })}
      {busy && <Text style={styles.mute} accessibilityLiveRegion="polite">Loading records…</Text>}
      {error && <Button text="Retry loading records" variant="line" onPress={() => void load(kind, error.start, error.through)} />}
      {!busy && !error && !records.length && <Text style={styles.mute}>No {names[kind].toLowerCase()} records for this month.</Text>}
      {!busy && !error && offset !== null && <Button text="Show more records" variant="line" onPress={() => void load(kind, offset)} />}
    </>}
  </View>;
}

const makeCard = (color: Palette) => StyleSheet.create({
  root: { padding: 12, gap: 8, borderRadius: 12, borderColor: color.border, borderWidth: 1 },
  head: { minHeight: 44, justifyContent: 'space-between', alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chart: { gap: 8, marginVertical: 6 },
  track: { backgroundColor: color.tint, borderRadius: 6, height: 9, overflow: 'hidden' },
  bar: { backgroundColor: color.accent, height: 9 },
  negative: { backgroundColor: color.error },
  record: { paddingTop: 7, borderColor: color.border, borderTopWidth: 1, gap: 2 },
});

const cards = { light: makeCard(palettes.light), dark: makeCard(palettes.dark) };
