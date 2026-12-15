import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Heading, Panel, useTheme } from './ui';

export type PracticeIncome = 'paycheck' | 'gig';

export function FirstRunTutorial({ onSkip, onStart }: {
  onSkip: () => void;
  onStart: (type: PracticeIncome) => void;
}) {
  const { color, styles } = useTheme();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [incomeType, setIncomeType] = useState<PracticeIncome>();
  const label = incomeType === 'gig' ? 'Gig payment' : 'Paycheck (W-2)';
  const amount = '$120.00';
  const heading = step === 1 ? 'Try a practice payment' : step === 2 ? 'Log your sample payment' : 'See where your payment goes';

  return <Panel>
    <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
      <Text style={styles.label}>Quick tutorial · About 1 minute</Text>
      <Button text="Skip tutorial" variant="line" onPress={onSkip} />
    </View>
    <Text accessibilityLiveRegion="polite" style={styles.mute}>Step {step} of 3</Text>
    <Heading>{heading}</Heading>
    <Text style={styles.mute}>Practice only. Nothing here is saved to your ledger.</Text>
    {step === 1 ? <>
      <Text style={styles.text}>Choose an example that looks like the income you want to track.</Text>
      <View style={styles.row}>
        <Button text="Paycheck (W-2)" variant="line" selected={incomeType === 'paycheck'} onPress={() => setIncomeType('paycheck')} />
        <Button text="Gig work" variant="line" selected={incomeType === 'gig'} onPress={() => setIncomeType('gig')} />
      </View>
      <View style={styles.row}>
        <Button text="Continue" disabled={!incomeType} onPress={() => setStep(2)} />
      </View>
    </> : <>
      <View style={{ backgroundColor: color.tint, borderRadius: 12, padding: 14, gap: 4 }}>
        <Text style={styles.label}>{step === 2 ? 'Sample record' : 'Sample monthly summary'}</Text>
        <Text style={styles.text}>{label} · {amount}</Text>
        {step === 2 ? <Text style={styles.mute}>Example date: This month</Text> :
          <Text style={styles.label}>Total income for this month: {amount}</Text>}
      </View>
      {step === 3 && <Text style={styles.text}>{incomeType === 'gig'
        ? 'If you have business expenses or work miles, log them separately to help estimate what you earned after expenses.'
        : 'View History lets you open a month and see the individual payments behind the total.'}</Text>}
      <View style={styles.row}>
        <Button text="Back" variant="line" onPress={() => setStep(step === 2 ? 1 : 2)} />
        {step === 2 ? <Button text="Log sample payment" onPress={() => setStep(3)} /> :
          <Button text="Log my first record" onPress={() => { if (incomeType) onStart(incomeType); }} />}
      </View>
    </>}
  </Panel>;
}
