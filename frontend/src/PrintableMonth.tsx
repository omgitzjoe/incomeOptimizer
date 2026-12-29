import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { printAsync } from 'expo-print';
import { dollars, getMonthStatement } from './api';
import type { MonthStatement, StatementLine } from './api';
import { monthStatementHtml } from './printableHtml';
import { Button, Heading, Panel, useTheme } from './ui';

export type PrintableMonthProps = {
  household: number; month: string; reportEnd: string; onClose: () => void;
};
export function PrintableMonth({ household, month, reportEnd, onClose }: PrintableMonthProps) {
  const { styles, color } = useTheme();
  const [report, setReport] = useState<MonthStatement>();
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [printing, setPrinting] = useState(false);
  const printLock = useRef(false);
  const hasEntries = !!report && (report.income.length > 0 || report.expenses.length > 0 || report.total_miles !== null);
  useEffect(() => {
    let active = true;
    setFailed(''); setReport(undefined);
    void getMonthStatement(household, month, reportEnd).then(data => {
      if (active) setReport(data);
    }).catch(error => {
      if (active) setFailed(error instanceof Error ? error.message : 'Could not load the monthly summary.');
    });
    return () => { active = false; };
  }, [household, month, reportEnd, attempt]);
  async function print() {
    if (!report || !hasEntries || printLock.current) return;
    printLock.current = true;
    setPrinting(true); setFailed('');
    try {
      // No stored file or share target is chosen automatically. The system
      // print UI lets the person choose a printer or a local PDF destination.
      await printAsync({html:monthStatementHtml(report)});
    } catch { setFailed('Could not open the print dialog. Please try again.'); }
    finally { setPrinting(false); printLock.current = false; }
  }
  const lines = (title: string, rows: StatementLine[]) => <View>
    <Heading>{title}</Heading>
    {rows.length ? rows.map(row => <Text style={styles.text} key={JSON.stringify([row.kind,row.label])}>{row.label || 'Unspecified'} · {row.kind}: {dollars(row.amount)}</Text>) : <Text style={styles.mute}>None recorded in this period.</Text>}
  </View>;
  return <SafeAreaView style={{flex:1,backgroundColor:color.background}}>
    <ScrollView contentContainerStyle={{padding:16,gap:12}}>
      <View style={styles.row}>
        <Button text="Back to history" variant="line" onPress={onClose} disabled={printing} />
        <Button text="Print / Save as PDF" onPress={() => void print()} disabled={!hasEntries || printing} />
      </View>
      <Panel>
        <Heading>Monthly income summary</Heading>
        <Text style={styles.label}>{month}{report?.partial ? ' · Partial month' : ''}</Text>
        {failed && <Text accessibilityRole="alert" style={{color:color.error}}>{failed}</Text>}
        {!report && (failed ? <Button text="Retry" onPress={() => setAttempt(attempt+1)}/> : <Text style={styles.mute}>Loading the monthly summary…</Text>)}
        {report && !hasEntries && <Text style={styles.mute}>No records to print for this month.</Text>}
        {report && hasEntries && <>
          <Text style={styles.text}>Records dated {report.start} through {report.end}.</Text>
          <Text style={styles.label}>Gross income: {dollars(report.gross)}</Text>
          <Text style={styles.label}>Business expenses applied: {dollars(report.business_expenses)}</Text>
          <Text style={styles.label}>Net income: {dollars(report.net)}</Text>
          {report.mileage_missing && <Text style={styles.mute}>Missing or zero mileage: $0 vehicle deduction assumed for affected members. Recorded nonvehicle business expenses still count.</Text>}
          {lines('Income by source',report.income)}
          {lines('Recorded business expenses',report.expenses)}
          {!!report.expenses.length && <Text style={styles.label}>Recorded expenses total: {dollars(report.recorded_expenses)}</Text>}
          {report.total_miles !== null && <Text style={styles.text}>Recorded mileage: {report.work_miles} work miles / {report.total_miles} total miles.</Text>}
          <Text style={styles.mute}>This is a personal record summary using actual vehicle expense allocation, not an official form or an eligibility determination.</Text>
        </>}
      </Panel>
    </ScrollView>
  </SafeAreaView>;
}
