import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { PossibleDuplicateExpense } from './api';
import type { Kind, MonthlyRecord } from './api';
import { CalendarDateField } from './CalendarDateField';
import { ExpenseTagField, IncomeSourceField } from './IncomeSourceField';
import { Button, ExpenseDuplicatePrompt, Field, SubmitFields, useTheme } from './ui';

const categories: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income',
  vehicle: 'Vehicle', work: 'Other business expense',
};
const choices = { income: ['paycheck', 'gig', 'other'], expense: ['vehicle', 'work'] };
type Draft = { date: string; amount: string; category: string; note: string; tag: string; work: string; total: string };
export type RecordEditorMode = 'edit' | 'remove';
export type RecordChangeHandler = (kind: Kind, action: 'update' | 'remove', fields: Record<string, string>) => Promise<string>;
export const recordKey = (row: MonthlyRecord) => 'week_ending' in row ? JSON.stringify([row.person_id, row.week_ending]) : String(row.id);

function initialDraft(row: MonthlyRecord): Draft {
  return 'week_ending' in row
    ? { date: row.week_ending, amount: '', category: '', note: '', tag: '', work: row.work_miles, total: row.total_miles }
    : { date: row.entry_date, amount: row.amount, category: row.kind, note: row.note, tag: row.tag ?? '', work: '', total: '' };
}

// Both Recent Records and View History use the same guarded editor. The
// identity is always the original record ID or mileage person/week pair.
export function RecordEditor({ household, kind, row, locked, mode, onModeChange, onChangeRecord, onSaved }: {
  household: number; kind: Kind; row: MonthlyRecord; locked: boolean;
  mode?: RecordEditorMode; onModeChange: (mode?: RecordEditorMode) => void;
  onChangeRecord: RecordChangeHandler; onSaved?: (notice: string) => void;
}) {
  const { styles } = useTheme();
  const [draft, setDraft] = useState(() => initialDraft(row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [duplicate, setDuplicate] = useState<{ fields: Record<string, string>; message: string }>();
  const inFlight = useRef(false);
  const identity = recordKey(row);
  const snapshot = JSON.stringify(initialDraft(row));
  const previous = useRef({ identity, mode, snapshot });

  useEffect(() => {
    const old = previous.current;
    const sameEditor = old.identity === identity && old.mode === mode;
    const changed = sameEditor && old.snapshot !== snapshot;
    previous.current = { identity, mode, snapshot };
    if (mode === 'edit') setDraft(initialDraft(row));
    setError(mode === 'edit' && changed
      ? 'This record changed while you were editing. The latest saved values are shown; please review before saving.'
      : undefined);
    setDuplicate(undefined);
    // Unchanged row snapshots do not rerun this effect or erase open drafts.
  }, [identity, mode, snapshot]);

  const disabled = locked || busy;
  const missingSource = kind === 'income' ? !draft.note.trim() : kind === 'expense' && !draft.tag.trim();
  const change = (field: keyof Draft, value: string) => {
    if (!disabled && !duplicate) setDraft(old => ({ ...old, [field]: value }));
  };
  const chooseCategory = (category: string) => {
    if (disabled || duplicate) return;
    setDraft(old => old.category === category ? old : {
      ...old, category,
      ...(kind === 'income' ? { note: '' } : { tag: '' }),
    });
  };
  const fields = (action: 'update' | 'remove'): Record<string, string> => {
    if ('week_ending' in row) {
      return action === 'remove'
        ? { person: String(row.person_id), date: row.week_ending }
        : { person: String(row.person_id), original_date: row.week_ending,
          date: draft.date, work_miles: draft.work, total_miles: draft.total };
    }
    return action === 'remove' ? { entry: String(row.id) } : {
      entry: String(row.id), date: draft.date, category: draft.category, amount: draft.amount,
      note: draft.note, ...(kind === 'expense' ? { tag: draft.tag } : {}),
    };
  };
  const mutate = async (action: 'update' | 'remove', values: Record<string, string>, confirmed = false) => {
    if (disabled || inFlight.current || (duplicate && !confirmed)) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const notice = await onChangeRecord(kind, action, confirmed ? { ...values, confirm_duplicate: 'yes' } : values);
      setDuplicate(undefined);
      onModeChange(undefined);
      onSaved?.(notice);
    } catch (failure) {
      if (action === 'update' && failure instanceof PossibleDuplicateExpense) {
        setDuplicate({ fields: values, message: failure.message });
      } else {
        setDuplicate(undefined);
        setError(failure instanceof Error ? failure.message : 'Could not change this record.');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const save = () => {
    if (!missingSource) void mutate('update', fields('update'));
  };
  const cancel = () => {
    if (!disabled) onModeChange(undefined);
  };

  if (!mode) return <View style={styles.row}>
    <Button text="Edit" variant="line" disabled={disabled} onPress={() => onModeChange('edit')} />
    <Button text="Remove" variant="line" disabled={disabled} onPress={() => onModeChange('remove')} />
  </View>;

  if (mode === 'remove') return <View style={{ gap: 8 }}>
    {error && <Text style={styles.text} accessibilityRole="alert">{error}</Text>}
    <View style={styles.row}>
      <Button text="Confirm removal" variant="danger" disabled={disabled} onPress={() => void mutate('remove', fields('remove'))} />
      <Button text="Cancel" variant="line" disabled={disabled} onPress={cancel} />
    </View>
  </View>;

  return <View style={{ gap: 8, width: '100%', minWidth: 0 }}>
    <SubmitFields submit={save} disabled={disabled || !!duplicate || missingSource}>
      <CalendarDateField label={kind === 'mileage' ? 'Edit week ending' : 'Edit date'} value={draft.date}
        change={value => change('date', value)} disabled={disabled || !!duplicate} />
      {kind === 'mileage' ? <View style={styles.row}>
        <Field label="Edit work miles" value={draft.work} change={value => change('work', value)} keyboardType="decimal-pad" />
        <Field label="Edit total miles" value={draft.total} change={value => change('total', value)} keyboardType="decimal-pad" />
      </View> : <>
        <View style={styles.row}>{choices[kind].map(choice => <Button key={choice}
          text={categories[choice]} variant="line" selected={choice === draft.category}
          disabled={disabled || !!duplicate} onPress={() => chooseCategory(choice)} />)}</View>
        <Field label="Edit amount ($)" value={draft.amount} change={value => change('amount', value)}
          keyboardType="numbers-and-punctuation" />
        {kind === 'income' ? <IncomeSourceField key={draft.category} household={household} category={draft.category}
          value={draft.note} change={value => change('note', value)} disabled={disabled || !!duplicate} /> : <>
          <ExpenseTagField key={draft.category} household={household} category={draft.category}
            value={draft.tag} change={value => change('tag', value)} disabled={disabled || !!duplicate} />
          <Field label="Edit description" value={draft.note} change={value => change('note', value)} />
        </>}
      </>}
      {error && <Text style={styles.text} accessibilityRole="alert">{error}</Text>}
      <View style={styles.row}>
        <Button text="Save changes" disabled={disabled || !!duplicate || missingSource} onPress={save} />
        <Button text="Cancel" variant="line" disabled={disabled || !!duplicate} onPress={cancel} />
      </View>
    </SubmitFields>
    <ExpenseDuplicatePrompt message={duplicate?.message} busy={disabled}
      cancel={() => { if (!disabled) setDuplicate(undefined); }}
      confirm={() => { if (duplicate) void mutate('update', duplicate.fields, true); }} />
  </View>;
}
