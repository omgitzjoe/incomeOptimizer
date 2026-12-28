import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { addExpenseTag, addIncomeSource, getExpenseTags, getIncomeSources } from './api';
import { Button, Field, useTheme } from './ui';

const sourceIdentity = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

type LabelProps = { household: number; category: string; value: string; change: (value: string) => void; disabled: boolean };
// A record can only receive a selected, persisted source. The new source
// draft is separate from the record so Enter cannot save an arbitrary label.
export function IncomeSourceField(props: LabelProps) {
  return <SavedSourceField {...props} kind="income" />;
}
export function ExpenseTagField(props: LabelProps) {
  return <SavedSourceField {...props} kind="expense" />;
}
function SavedSourceField({ household, category, value, change, disabled, kind }: LabelProps & { kind: 'income' | 'expense' }) {
  const getSources = kind === 'income' ? getIncomeSources : getExpenseTags;
  const addSource = kind === 'income' ? addIncomeSource : addExpenseTag;
  const heading = kind === 'income' ? 'Income source' : 'Expense source';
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
    getSources(household, category).then(({ sources: names }) => {
      if (!current) return;
      setSources(names);
      const selected = latest.current.value;
      if (selected) {
        const canonical = names.find(name => sourceIdentity(name) === sourceIdentity(selected));
        if (canonical !== selected) latest.current.change(canonical ?? '');
      }
    }, () => {
      if (current) setError('Saved ' + kind + ' sources could not load. Retry before selecting a source.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; active.current = false; };
  }, [household, category, kind, retry]);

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
      const saved = await addSource(household, category, draft.trim());
      if (!active.current) return;
      setSources(items => items.includes(saved.name) ? items : [...items, saved.name].sort((a,b) => a.localeCompare(b)));
      choose(saved.name);
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : 'Could not add ' + kind + ' source.');
    } finally {
      lock.current = false;
      if (active.current) setSaving(false);
    }
  };
  return <>
    <Text style={styles.label}>{heading}</Text>
    <View style={styles.row}>
      <Button text={(value || 'Choose ' + kind + ' source') + (expanded ? ' ▴' : ' ▾')}
        variant="line" expanded={expanded} disabled={disabled || saving || loading}
        onPress={() => {
          if (!expanded) { setLoading(true); setRetry(n => n + 1); }
          setExpanded(!expanded); setCreating(false); setDraft('');
        }} />
    </View>
    {expanded && <View style={styles.panel}>
      {!loading && !sources.length && <Text style={styles.mute}>No saved {kind} sources yet.</Text>}
      {sources.map(name => <Button key={name} text={name} variant="line" selected={sourceIdentity(value) === sourceIdentity(name)}
        disabled={disabled || saving || loading} onPress={() => choose(name)} />)}
      <Button text="Add a new source" variant="line" selected={creating} disabled={disabled || saving || loading}
        onPress={() => { change(''); setCreating(true); }} />
      {creating && <>
        <Field label={'New ' + kind + ' source'} value={draft} maxLength={120} change={setDraft}
          placeholder={kind === 'income' ? 'Employer, client, gift, reward…' : 'Gas, repairs, insurance…'} onSubmit={() => void save()} submitDisabled={saveDisabled} />
        <View style={styles.row}>
          <Button text={saving ? 'Saving source…' : 'Add ' + kind + ' source'} disabled={saveDisabled} onPress={() => void save()} />
          <Button text="Cancel" variant="line" disabled={saving} onPress={() => {setCreating(false);setDraft('');}} />
        </View>
      </>}
    </View>}
    {loading && <Text style={styles.mute}>Loading {kind} sources…</Text>}
    {!!error && <>
      <Text style={styles.mute} accessibilityRole="alert">{error}</Text>
      <Button text={'Retry ' + kind + ' sources'} variant="line" disabled={disabled || loading || saving} onPress={() => setRetry(n => n+1)} />
    </>}
  </>;
}
