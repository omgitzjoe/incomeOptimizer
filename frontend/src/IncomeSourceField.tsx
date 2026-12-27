import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { addExpenseTag, addIncomeSource, getExpenseTags, getIncomeSources } from './api';
import { Button, Field, useTheme } from './ui';

type LabelProps = { household: number; category: string; value: string; change: (value: string) => void; disabled: boolean };
// An income record can only receive a selected, persisted source. The new
// source draft is separate from the record so Enter cannot save an arbitrary label.
export function IncomeSourceField({ household, category, value, change, disabled }: LabelProps) {
  const { styles } = useTheme();
  const [sources, setSources] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const active = useRef(false);
  const lock = useRef(false);
  const latest = useRef({ value, change });
  latest.current = { value, change };

  useEffect(() => {
    let current = true;
    active.current = true;
    setLoading(true);
    setError('');
    getIncomeSources(household, category).then(({ sources: names }) => {
      if (!current) return;
      setSources(names);
      const selected = latest.current.value;
      if (selected) {
        const canonical = names.find(name => name.toLowerCase() === selected.trim().toLowerCase());
        if (canonical !== selected) latest.current.change(canonical ?? '');
      }
    }, () => {
      if (current) setError('Saved income sources could not load. Retry before selecting a source.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; active.current = false; };
  }, [household, category, retry]);

  const choose = (name: string) => {
    change(name);
    setExpanded(false);
    setCreating(false);
    setDraft('');
    setError('');
  };
  const saveDisabled = disabled || loading || saving || !draft.trim();
  const save = async () => {
    if (saveDisabled || lock.current) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await addIncomeSource(household, category, draft.trim());
      if (!active.current) return;
      setSources(items => items.includes(saved.name) ? items : [...items, saved.name].sort((a,b) => a.localeCompare(b)));
      choose(saved.name);
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : 'Could not add income source.');
    } finally {
      lock.current = false;
      if (active.current) setSaving(false);
    }
  };
  return <>
    <Text style={styles.label}>Income source</Text>
    <View style={styles.row}>
      <Button text={(value || 'Choose income source') + (expanded ? ' ▴' : ' ▾')}
        variant="line" expanded={expanded} disabled={disabled || saving || loading}
        onPress={() => { setExpanded(!expanded); setCreating(false); setDraft(''); }} />
    </View>
    {expanded && <View style={styles.panel}>
      {!sources.length && <Text style={styles.mute}>No saved income sources yet.</Text>}
      {sources.map(name => <Button key={name} text={name} variant="line" selected={value === name}
        disabled={disabled || saving} onPress={() => choose(name)} />)}
      <Button text="Add a new source" variant="line" selected={creating} disabled={disabled || saving}
        onPress={() => { change(''); setCreating(true); }} />
      {creating && <>
        <Field label="New income source" value={draft} maxLength={120} change={setDraft}
          placeholder="Employer, client, gift, reward…" onSubmit={() => void save()} submitDisabled={saveDisabled} />
        <View style={styles.row}>
          <Button text={saving ? 'Saving source…' : 'Add income source'} disabled={saveDisabled} onPress={() => void save()} />
          <Button text="Cancel" variant="line" disabled={saving} onPress={() => {setCreating(false);setDraft('');}} />
        </View>
      </>}
    </View>}
    {loading && <Text style={styles.mute}>Loading income sources…</Text>}
    {!!error && <>
      <Text style={styles.mute} accessibilityRole="alert">{error}</Text>
      {!expanded && <Button text="Retry income sources" variant="line" disabled={disabled || loading} onPress={() => setRetry(n => n+1)} />}
    </>}
  </>;
}
export function ExpenseTagField({ household, category, value, change, disabled }: LabelProps) {
  const manualOption = 'No saved tag (enter manually)';
  const { styles } = useTheme();
  const [sources, setSources] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(!value);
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
    getExpenseTags(household, category).then(({ sources }) => {
      if (active) setSources(sources);
    }, () => {
      if (active) setError(`Saved tags could not load. You can still enter a tag.`);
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
      const saved = await addExpenseTag(household, category, name);
      if (!mounted.current) return;
      setSources((items) => items.includes(saved.name) ? items : [...items, saved.name].sort((a, b) => a.localeCompare(b)));
      if (latestValue.current === value) choose(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not save the tag.`);
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Text style={styles.label}>Expense tag (optional)</Text>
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
      <Field label="Tag" value={value} maxLength={120} change={change}
        placeholder="Enter a tag" submitDisabled={disabled || saving} />
      <View style={styles.row}>
        <Button text={saving ? 'Saving tag…' : 'Save to tag list'} variant="line"
          disabled={disabled || saving || loading || !value.trim()} onPress={() => void save()} />
      </View>
    </>}
    {error ? <Text style={styles.mute} accessibilityRole="alert">{error}</Text> : null}
  </>;
}
