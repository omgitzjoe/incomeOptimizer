import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { addIncomeSource, getIncomeSources } from './api';
import { Button, Field, useTheme } from './ui';

export function IncomeSourceField({ household, category, value, change, disabled }: {
  household: number; category: string; value: string; change: (value: string) => void; disabled: boolean;
}) {
  const { styles } = useTheme();
  const [sources, setSources] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(true);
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
    getIncomeSources(household, category).then(({ sources }) => {
      if (active) setSources(sources);
    }, () => {
      if (active) setError('Saved sources could not load. You can still enter a source.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; mounted.current = false; };
  }, [household, category]);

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
      const saved = await addIncomeSource(household, category, name);
      if (!mounted.current) return;
      setSources((items) => items.includes(saved.name) ? items : [...items, saved.name].sort((a, b) => a.localeCompare(b)));
      if (latestValue.current === value) choose(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the source.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Text style={styles.label}>Income source</Text>
    <View style={styles.row}>
      <Button text={(manual ? 'Other (enter manually)' : value) + (expanded ? ' ▴' : ' ▾')}
        variant="line" expanded={expanded} disabled={disabled || saving} onPress={() => setExpanded(!expanded)} />
    </View>
    {expanded && <View style={styles.panel}>
      {sources.map((name) => <Button key={name} text={name}
        variant="line" disabled={disabled || saving} selected={!manual && name === value}
        onPress={() => choose(name)} />)}
      <Button text="Other (enter manually)" variant="line" disabled={disabled || saving}
        selected={manual} onPress={() => choose('')} />
    </View>}
    {manual && <>
      <Field label="Source" value={value} maxLength={120} change={change}
        placeholder="Employer, client, gift, reward…" />
      <View style={styles.row}>
        <Button text={saving ? 'Saving source…' : 'Save to source list'} variant="line"
          disabled={disabled || saving || loading || !value.trim()} onPress={() => void save()} />
      </View>
    </>}
    {error ? <Text style={styles.mute} accessibilityRole="alert">{error}</Text> : null}
  </>;
}
