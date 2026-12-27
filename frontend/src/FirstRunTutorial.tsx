import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Heading, Panel, useTheme } from './ui';

export type PracticeIncome = 'paycheck' | 'gig';

export function FirstRunTutorial({ onSkip, onStart }: {
  onSkip: () => void;
  onStart: (type: PracticeIncome) => void;
}) {
  const { color, styles } = useTheme();
  const [step, setStep] = useState(1);
  const [incomeType, setIncomeType] = useState<PracticeIncome>();
  const [sourceAdded, setSourceAdded] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [weekOpen, setWeekOpen] = useState(false);
  const label = incomeType === 'gig' ? 'Gig payment' : 'Paycheck (W-2)';
  const source = incomeType === 'gig' ? 'Sample delivery app' : 'Sample employer';
  const amount = '$120.00';
  const heading = ['Try a practice payment', 'Log your sample payment', 'Check recent records', 'See where your payment goes'][step - 1];
  const sampleStyle = { backgroundColor: color.tint, borderRadius: 12, padding: 14, gap: 8 };

  return <Panel>
    <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
      <Text style={styles.label}>Quick tutorial · About 2 minutes</Text>
      <Button text="Skip tutorial" variant="line" onPress={onSkip} />
    </View>
    <Text accessibilityLiveRegion="polite" style={styles.mute}>Step {step} of 4</Text>
    <Heading>{heading}</Heading>
    <Text style={styles.mute}>Practice only. Nothing here is saved to your ledger.</Text>
    {step === 1 && <>
      <Text style={styles.text}>Choose an example that looks like the income you want to track.</Text>
      <View style={styles.row}>
        <Button text="Paycheck (W-2)" variant="line" selected={incomeType === 'paycheck'} onPress={() => { setIncomeType('paycheck'); setSourceAdded(false); }} />
        <Button text="Gig work" variant="line" selected={incomeType === 'gig'} onPress={() => { setIncomeType('gig'); setSourceAdded(false); }} />
      </View>
      <Button text="Continue" disabled={!incomeType} onPress={() => setStep(2)} />
    </>}
    {step === 2 && <>
      <Text style={styles.text}>Add a source once, then select it for each new payment. Pick the actual payment date from the calendar or enter it manually.</Text>
      <View style={sampleStyle}>
        <Text style={styles.label}>Sample record</Text>
        <Text style={styles.text}>{label} · {amount}</Text>
        <Text style={styles.mute}>Example date: This week</Text>
        {!sourceAdded ? <Button text={'Add ' + source} variant="line" onPress={() => setSourceAdded(true)} /> :
          <Text accessibilityLiveRegion="polite" style={styles.label}>Selected source: {source}</Text>}
      </View>
      <View style={styles.row}>
        <Button text="Back" variant="line" onPress={() => setStep(1)} />
        <Button text="Log sample payment" disabled={!sourceAdded}
          onPress={() => { setSourceOpen(false); setWeekOpen(false); setStep(3); }} />
      </View>
    </>}
    {step === 3 && <>
      <Text style={styles.text}>Recent records is directly below the Log a record form, so you can check your entries before saving another. Tap a source to see its weekly totals and any empty weeks.</Text>
      <View style={sampleStyle}>
        <Text style={styles.label}>Sample recent records</Text>
        <Button text={source + ' · ' + amount} variant="line" expanded={sourceOpen} onPress={() => { setSourceOpen(!sourceOpen); setWeekOpen(false); }} />
        {sourceOpen && <>
          <Button text={'This week · ' + amount + ' · 1 entry'} variant="line" expanded={weekOpen} onPress={() => setWeekOpen(!weekOpen)} />
          {weekOpen && <Text style={styles.text}>{source} · {amount} · Sample payment</Text>}
          <Text style={styles.mute}>Previous week · No entries</Text>
        </>}
      </View>
      <Text style={styles.mute}>In your real ledger, tap a populated week to see individual entries. You can edit or remove them right there.</Text>
      <View style={styles.row}>
        <Button text="Back" variant="line" onPress={() => setStep(2)} />
        <Button text="Continue" disabled={!weekOpen} onPress={() => setStep(4)} />
      </View>
    </>}
    {step === 4 && <>
      <View style={sampleStyle}>
        <Text style={styles.label}>Sample monthly summary</Text>
        <Text style={styles.label}>Total income for this month: {amount}</Text>
      </View>
      <Text style={styles.text}>Business expenses use saved sources too, such as Gas. Choose the expense category, add a source once, and reuse it. Log work and total miles separately if applicable.</Text>
      <Text style={styles.text}>View History lets you open a month and see the individual payments behind the total, or print a summary. Profile holds recurring entry checks, household preferences, and document guidance.</Text>
      <View style={styles.row}>
        <Button text="Back" variant="line" onPress={() => setStep(3)} />
        <Button text="Log my first record" onPress={() => { if (incomeType) onStart(incomeType); }} />
      </View>
    </>}
  </Panel>;
}
