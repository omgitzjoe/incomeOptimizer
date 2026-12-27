import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { addExpenseTag, addIncomeSource, getExpenseTags, getIncomeSources } from './api';
import { Button, Field, useTheme } from './ui';

type LabelProps = { household: number; category: string; value: string; change: (value: string) => void; disabled: boolean };
export function IncomeSourceField(props: LabelProps) {
  return <SavedLabelField {...props} expense={false} />;
}
export function ExpenseTagField(props: LabelProps) {
  return <SavedLabelField {...props} expense />;
}
function SavedLabelField({ household, category, value, change, disabled, expense }: LabelProps & { expense: boolean }) {
  const getLabels = expense ? getExpenseTags : getIncomeSources;
  const saveLabel = expense ? addExpenseTag : addIncomeSource;
  const term = expense ? 'tag' : 'source';
  const manualOption = expense ? 'No saved tag (enter manually)' : 'Other (enter manually)';
  const { styles } = useTheme();
  const [sources, setSources] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(!expense || !value);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The parent resets the entry after saving. Return to one-time entry then.
  const mounted = useRef(false);
  const latestValue = useRef(value);
  latestValue.current = value;
  const manual = editing || value === '';

  useEffect(() => {
    mounted.current = true;
    let active = true;
    getLabels(household, category).then(({ sources }) => {
      if (active) setSources(sources);
    }, () => {
      if (active) setError(`Saved ${term}s could not load. You can still enter a ${term}.`);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; mounted.current = false; };
  }, [household, category, getLabels, term]);

  const choose = (name: string) => {
    change(name);
    setEditing(!name);
    setExpanded(false);
    setError('');
  };
  const save = async () => {
    const name = value.trim();
    if (!name || saving) return;
    setSaving(true);
    setError('');
    try {
      const saved = await saveLabel(household, category, name);
      if (!mounted.current) return;
      setSources((items) => items.includes(saved.name) ? items : [...items, saved.name].sort((a, b) => a.localeCompare(b)));
      if (latestValue.current === value) choose(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not save the ${term}.`);
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Text style={styles.label}>{expense ? 'Expense tag (optional)' : 'Income source'}</Text>
    <View style={styles.row}>
      <Button text={(manual ? manualOption : value) + (expanded ? ' ▴' : ' ▾')}
        variant="line" expanded={expanded} disabled={disabled || saving} onPress={() => setExpanded(!expanded)} />
    </View>
    {expanded && <View style={styles.panel}>
      {sources.map((name) => <Button key={name} text={name}
        variant="line" disabled={disabled || saving} selected={!manual && name === value}
        onPress={() => choose(name)} />)}
      <Button text={manualOption} variant="line" disabled={disabled || saving}
        selected={manual} onPress={() => choose('')} />
    </View>}
    {manual && <>
      <Field label={expense ? 'Tag' : 'Source'} value={value} maxLength={120} change={change}
        placeholder={expense ? 'Enter a tag' : 'Employer, client, gift, reward…'} submitDisabled={disabled || saving} />
      <View style={styles.row}>
        <Button text={saving ? `Saving ${term}…` : `Save to ${term} list`} variant="line"
          disabled={disabled || saving || loading || !value.trim()} onPress={() => void save()} />
      </View>
    </>}
    {error ? <Text style={styles.mute} accessibilityRole="alert">{error}</Text> : null}
  </>;
}
