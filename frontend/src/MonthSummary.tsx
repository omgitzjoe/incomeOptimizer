import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { dollars, entryLabel, kinds, monthRecords } from './api';
import type { BenefitsPeriod, Kind, MonthlyRecord, Period, Totals } from './api';
import { RecordEditor, recordKey } from './RecordEditor';
import type { RecordEditorMode, RecordChangeHandler } from './RecordEditor';
import { Button, MileageEstimateNotice, palettes, useTheme } from './ui';
import type { Palette } from './ui';

const names: Record<Kind, string> = { income: 'Income', expense: 'Expenses', mileage: 'Mileage' };
const category: Record<string, string> = {
  paycheck: 'Paycheck (W-2)', gig: 'Self-employment', other: 'Other income', vehicle: 'Vehicle', work: 'Other business expense',
};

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

export function MonthSummary({ title, month, totals, household, period, revision, locked, onChangeRecord, initialKind, openPrint, reviewPerson, benefits, onReview }: {
  title: string; month: string; totals?: Totals; household: number; period: Period; revision?: object; locked: boolean; initialKind?: Kind; openPrint?: () => void;
  reviewPerson?: number; benefits?: BenefitsPeriod; onReview?: () => void; onChangeRecord: RecordChangeHandler;
}) {
  const { styles, mode, color } = useTheme();
  const card = cards[mode];
  const review = reviewPerson !== undefined;
  const comparison = benefits?.review_estimate ?? benefits;
  const tone = review || comparison?.status === "not_enough_info" || comparison?.status === "at_limit" ? "amber"
    : comparison?.status === "under_limit" ? "green" : comparison?.status === "over_limit" ? "red" : undefined;
  const badge = tone === "green" ? "✓ Under benchmark" : tone === "red" ? "× Over benchmark"
    : review ? "Business records to review" : benefits?.reason === "review_business_loss" ? "Review business loss"
    : benefits?.mileage_missing ? "Mileage missing · estimate only" : benefits?.status === "at_limit" ? "At benchmark" : "Review / no verified estimate";
  const accent = tone === "green" ? color.success : tone === "red" ? color.error : color.neutral;
  const background = tone === "green" ? color.successBg : tone === "red" ? color.errorBg : color.neutralBg;
  const [open, setOpen] = useState(!!initialKind);
  const [kind, setKind] = useState<Kind>(initialKind ?? 'income');
  const [records, setRecords] = useState<MonthlyRecord[]>([]);
  const [offset, setOffset] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ start: number; through: number }>();
  const [selection, setSelection] = useState<{ key: string; mode: RecordEditorMode }>();
  const [notice, setNotice] = useState<string>();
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
        const response = await monthRecords(household, month, period, type, cursor, reviewPerson);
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
  }, [open, kind, revision, household, month, period, reviewPerson]);
  const resetEditor = () => { setSelection(undefined); setNotice(undefined); };
  const resetPage = () => {
    resetEditor();
    lastLoadedPage.current = 0;
    setRecords([]);
    setOffset(null);
  };
  const toggle = () => { resetPage(); setOpen((old) => !old); };
  const saved = (message: string) => {
    setNotice(message);
    if (message.includes('Use Refresh')) void load(kind, 0, lastLoadedPage.current);
  };
  return <View style={[card.root, tone && {borderColor: accent, borderLeftWidth: 5, backgroundColor: background}]}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} disabled={locked} onPress={toggle} style={card.head}>
      <Text style={styles.label}>{title}</Text><Text style={styles.label}>{open ? 'Hide details' : 'Show details'}</Text>
    </Pressable>
    {totals && <View style={{gap: 3}}>
      <Text style={styles.mute}>Net income</Text>
      <Text style={{color: color.ink, fontSize: 28, fontWeight: "900", fontVariant: ["tabular-nums"]}}>{dollars(totals.net)}</Text>
      <Text style={styles.mute}>Gross {dollars(totals.gross)} · Business expenses {dollars(totals.business_expenses)}</Text>
    </View>}
    {tone && <Text style={[styles.label, {color: accent}]}>{badge}{benefits?.ongoing ? " · So far" : ""}</Text>}
    {benefits?.review_estimate && <Text style={styles.mute}>Benchmark estimate excludes unresolved business-loss offsets.</Text>}
    {benefits?.reason === "review_business_loss" && onReview && <View style={{padding:8, borderRadius:8, backgroundColor:color.neutralBg}}><Text style={[styles.mute,{color:color.neutral}]}>Business-loss review · {benefits.loss_members?.map(member => member.person_name).join(", ")}</Text><Button text="Review affected records" variant="line" onPress={onReview} disabled={locked} /></View>}
    {totals?.mileage_missing && <MileageEstimateNotice period={title} />}
    {openPrint && <View style={styles.row}>
      <Button text="Printable summary" accessibilityLabel={`Printable summary for ${title}`} variant="line" disabled={locked} onPress={openPrint} />
    </View>}
    {open && <>
      {totals && <AmountBars amounts={totals} />}
      <View style={styles.row}>{kinds.filter(type => !review || type !== "mileage").map((type) => <Button key={type} text={review && type === "income" ? "Self-employment income" : names[type]} variant="line"
        selected={type === kind} disabled={locked} onPress={() => { if (type !== kind) { resetPage(); setKind(type); } }} />)}</View>
      {notice && <Text style={styles.text} accessibilityRole="alert">{notice}</Text>}
      {records.map((row) => {
        const key = recordKey(row);
        const editorMode = selection?.key === key ? selection.mode : undefined;
        return <View style={card.record} key={key}>
          {'week_ending' in row ? <>
            <Text style={styles.label}>{row.work_miles} / {row.total_miles} mi{row.business_use_pct == null ? '' : ' · ' + Number(row.business_use_pct) + '% business'}</Text>
            <Text style={styles.mute}>Week ending {row.week_ending} · {row.person}</Text>
          </> : <>
            <Text style={styles.label}>{entryLabel(row)} · {dollars(row.amount)}</Text>
            <Text style={styles.mute}>{row.entry_date} · {row.person} · {category[row.kind] || row.kind}</Text>
          </>}
          <RecordEditor household={household} kind={kind} row={row} locked={locked || busy}
            mode={editorMode} onModeChange={next => { setNotice(undefined); setSelection(next ? {key, mode: next} : undefined); }}
            onChangeRecord={onChangeRecord} onSaved={saved} />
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
