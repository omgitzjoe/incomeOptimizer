import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { dollars, getSheetEntries, getSheetWeeks } from './api';
import type { Person, SheetBreakdown, SheetColumn, SheetEntry, SheetWeek } from './api';
import { Button, Heading, useTheme } from './ui';

const columns = [
  ['Paychecks', 'paycheck'], ['Self-employed', 'gig'], ['Other income', 'other'],
  ['Gross income', 'gross'], ['Recorded costs', 'expenses'],
] as const;

const names: Record<string, string> = {
  paycheck: 'Paycheck', gig: 'Self-employment', other: 'Other income', vehicle: 'Vehicle expense', work: 'Business expense',
};
const categoryNames: Record<string, string> = {
  paycheck: 'Paychecks', gig: 'Self-employed', other: 'Other income', vehicle: 'Vehicle expenses', work: 'Business expenses',
};
const columnLabel = (column: SheetColumn) => column.subtotal
  ? categoryNames[column.category] + ' total'
  : (column.label ?? '') + '\n' + categoryNames[column.category];
const columnKey = (column: SheetColumn) => JSON.stringify([column.category, column.subtotal, column.source]);
type SheetMode = 'summary' | 'income' | 'expense';
const modes: { value: SheetMode; label: string }[] = [
  { value: 'summary', label: 'Summary' }, { value: 'income', label: 'Income sources' },
  { value: 'expense', label: 'Expense categories' },
];
const weekLabel = (value: string) => new Date(value + 'T12:00:00Z')
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const digits = (value: string | null) => value == null ? '—' : Number(value)
  .toLocaleString('en-US', { maximumFractionDigits: 2 });
const money = (value: string | null) => value == null ? '—' : dollars(value);

type DetailsState = { records: SheetEntry[]; next: number | null; busy: boolean; error?: string };

function Entries({ household, year, person, week }: {
  household: number; year: number; person?: number; week: string;
}) {
  const { styles, color } = useTheme();
  const [state, setState] = useState<DetailsState>({ records: [], next: null, busy: false });
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setState((old) => ({ ...old, busy: true, error: undefined }));
    getSheetEntries(household, year, person, week, page).then(
      ({ records, next_offset }) => {
        if (current) setState((old) => ({
          records: page ? [...old.records, ...records] : records, next: next_offset, busy: false,
        }));
      },
      () => { if (current) setState((old) => ({ ...old, busy: false, error: 'Could not load entries for this week.' })); },
    );
    return () => { current = false; };
  }, [household, year, person, week, page, retry]);

  return <View style={[table.detail, { borderColor: color.border }]}>
    <Text accessibilityRole="header" style={styles.label}>Entries for the week of {weekLabel(week)}</Text>
    {state.records.map((entry, index) => <View key={index} style={[table.entry, { borderColor: color.border }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.text}>{entry.label || names[entry.kind] || 'Mileage'}</Text>
        <Text style={styles.mute}>{entry.person} · {weekLabel(entry.day)} · {entry.type === 'mileage' ? 'Week ending' : names[entry.kind]}</Text>
      </View>
      <Text style={styles.label}>{entry.type === 'mileage'
        ? digits(entry.work_miles) + ' / ' + digits(entry.total_miles) + ' mi'
        : money(entry.amount)}</Text>
    </View>)}
    {state.busy && <ActivityIndicator accessibilityLabel="Loading entries" color={color.accent} />}
    {state.error ? <>
      <Text accessibilityRole="alert" style={styles.mute}>{state.error}</Text>
      <Button text="Retry entries" variant="line" onPress={() => setRetry(retry + 1)} />
    </> : state.next != null && !state.busy && <Button text="Load more entries" variant="line" onPress={() => setPage(state.next!)} />}
  </View>;
}

export function WeeklySheet({ household, people, initialYear, revision }: {
  household: number; people: Person[]; initialYear: number; revision: unknown;
}) {
  const { color, styles } = useTheme();
  const [year, setYear] = useState(initialYear);
  const [pickedPerson, setPerson] = useState<number>();
  const [selectedWeek, setWeek] = useState<string>();
  const [mode, setMode] = useState<SheetMode>('summary');
  const [state, setState] = useState<{ key: string; weeks?: SheetWeek[]; breakdown?: SheetBreakdown; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  const person = people.some((p) => p.person_id === pickedPerson) ? pickedPerson : undefined;
  const key = [household, year, person ?? 'all', retry].join(':');

  useEffect(() => {
    let current = true;
    setState(undefined);
    setWeek(undefined);
    getSheetWeeks(household, year, person).then(
      ({ weeks, breakdown }) => { if (current) setState({ key, weeks, breakdown }); },
      () => { if (current) setState({ key, error: true }); },
    );
    return () => { current = false; };
  }, [household, year, person, key, revision]);

  const visible = state?.key === key ? state : undefined;
  const selected = visible?.weeks?.some((row) => row.week === selectedWeek) ? selectedWeek : undefined;
  const breakdown = visible?.breakdown;
  const detail = breakdown && mode !== 'summary'
    ? { mode, columns: breakdown[mode], total: breakdown.totals[mode] } : undefined;
  const detailMode = detail?.mode;
  const detailColumns = detail?.columns ?? [];
  const detailTotal = detailMode === 'income' ? 'Gross income' : 'Recorded costs';
  return <View style={table.frame}>
    <Heading>Weekly spreadsheet</Heading>
    <Text style={styles.mute}>Weeks start Monday. Tap a week to see its entries. A dash means nothing was recorded.</Text>
    {people.length > 1 && <View style={styles.row}>
      <Button text="All people" variant="line" selected={person == null} onPress={() => setPerson(undefined)} />
      {people.map((p) => <Button key={p.person_id} text={p.person_name} variant="line"
        selected={person === p.person_id} onPress={() => setPerson(p.person_id)} />)}
    </View>}
    <View style={styles.row}>
      <Button text="Previous year" variant="line" disabled={year <= 2} onPress={() => setYear(year - 1)} />
      <Text accessibilityLiveRegion="polite" style={styles.label}>{year}</Text>
      <Button text="Next year" variant="line" disabled={year >= initialYear} onPress={() => setYear(year + 1)} />
    </View>
    {!visible && <ActivityIndicator accessibilityLabel="Loading weekly spreadsheet" color={color.accent} />}
    {visible?.error && <>
      <Text accessibilityRole="alert" style={styles.mute}>Could not load the weekly spreadsheet.</Text>
      <Button text="Retry spreadsheet" variant="line" onPress={() => setRetry(retry + 1)} />
    </>}
    {!!visible?.weeks?.length && <>
      {breakdown && <View style={styles.row}>
        {modes.map(({ value, label }) => <Button key={value} text={label} variant="line"
          selected={mode === value} onPress={() => { setMode(value); setWeek(undefined); }} />)}
      </View>}
      <Text style={styles.mute}>Swipe sideways for all columns. Costs are recorded spending, not deductions.</Text>
      {detailMode && <Text style={styles.mute}>
        Category totals include the source columns that follow them. Year totals cover the selected people and ISO year.
      </Text>}
      {detailMode && !detailColumns.length && <Text style={styles.mute}>
        {detailMode === 'income' ? 'No income recorded in this selection.' : 'No expenses recorded in this selection.'}
      </Text>}
      {(!detailMode || !!detailColumns.length) && <ScrollView key={detailMode ?? 'summary'} horizontal style={[table.scroller, { borderColor: color.border }]} accessibilityLabel="Weekly ledger columns">
        <View>
          <View style={[table.row, { backgroundColor: color.tint, borderColor: color.border }]}>
            <Text style={[table.cell, table.date, styles.label]}>Week of</Text>
            {detailMode ? <>
              <Text style={[table.cell, styles.label]}>{detailTotal}</Text>
              {detailColumns.map((column) => <Text key={columnKey(column)}
                style={[table.cell, table.source, styles.label, column.subtotal && { color: color.accent }]}>
                {columnLabel(column)}
              </Text>)}
            </> : <>
              {columns.map(([label, k]) => <Text key={k} style={[table.cell, styles.label]}>{label}</Text>)}
              <Text style={[table.cell, table.miles, styles.label]}>Work / total mi</Text>
            </>}
          </View>
          {detailMode && <View style={[table.row, { backgroundColor: color.tint, borderColor: color.border }]}>
            <Text style={[table.cell, table.date, styles.label]}>Year total</Text>
            <Text style={[table.cell, styles.label]}>{money(detail?.total ?? null)}</Text>
            {detailColumns.map((column) => <Text key={columnKey(column)}
              style={[table.cell, table.source, styles.label]}>{money(column.total)}</Text>)}
          </View>}
          {visible.weeks.map((row, index) => <Pressable key={row.week} accessibilityRole="button"
            accessibilityState={{ expanded: selected === row.week }} aria-expanded={selected === row.week}
            accessibilityLabel={`Week of ${weekLabel(row.week)}, recorded income ${money(row.gross)}, recorded costs ${money(row.expenses)}`
              + (detailMode ? detailColumns.map((column) =>
                ', ' + columnLabel(column).replace('\n', ', ') + ': ' + money(column.amounts[row.week] ?? null)).join('') : '')}
            onPress={() => setWeek(selected === row.week ? undefined : row.week)}
            style={({ pressed }) => [table.row, { borderColor: color.border,
              backgroundColor: pressed || selected === row.week ? color.pale : index % 2 ? color.background : color.surface }]}>
            <Text style={[table.cell, table.date, styles.label, { color: color.accent }]}>{weekLabel(row.week)}</Text>
            {detailMode ? <>
              <Text style={[table.cell, styles.label]}>{money(detailMode === 'income' ? row.gross : row.expenses)}</Text>
              {detailColumns.map((column) => <Text key={columnKey(column)}
                style={[table.cell, table.source, column.subtotal ? styles.label : styles.text]}>
                {money(column.amounts[row.week] ?? null)}
              </Text>)}
            </> : <>
              {columns.map(([, k]) => <Text key={k} style={[table.cell, k === 'gross' ? styles.label : styles.text]}>{money(row[k])}</Text>)}
              <Text style={[table.cell, table.miles, styles.text]}>{row.total_miles == null ? '—' : digits(row.work_miles) + ' / ' + digits(row.total_miles)}</Text>
            </>}
          </Pressable>)}
        </View>
      </ScrollView>}
      {selected && <Modal transparent visible onRequestClose={() => setWeek(undefined)} animationType="fade">
        <View style={table.overlay} accessibilityViewIsModal>
          <View style={[styles.panel, table.dialog]}>
            <View style={table.controls}><Button text="Close week" variant="line" onPress={() => setWeek(undefined)} /></View>
            <ScrollView style={{ flexShrink: 1 }}>
              <Entries key={key + ':' + selected} {...{ household, year, person }} week={selected} />
            </ScrollView>
          </View>
        </View>
      </Modal>}
    </>}
    {visible?.weeks?.length === 0 && <Text style={styles.mute}>No entries for this year and person.</Text>}
  </View>;
}

const table = StyleSheet.create({
  frame: { gap: 12, minWidth: 0 },
  scroller: { borderWidth: 1, borderRadius: 12 },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { width: 116, textAlign: 'right', paddingHorizontal: 10, paddingVertical: 12, fontVariant: ['tabular-nums'] },
  date: { width: 86, textAlign: 'left' },
  miles: { width: 145 },
  source: { width: 148 },
  overlay: { flex: 1, backgroundColor: '#0009', padding: 14, alignItems: 'center', justifyContent: 'center' },
  dialog: { width: '100%', maxWidth: 580, maxHeight: '84%' },
  controls: { flexDirection: 'row', justifyContent: 'flex-end' },
  detail: { borderTopWidth: 1, paddingTop: 12, gap: 6 },
  entry: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth },
});
