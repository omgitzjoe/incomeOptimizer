import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { readBenefitsHousehold, storeBenefitsHousehold } from './api';
import { StatePicker, states } from './Benefits';
import { Button, Field, Heading, Panel, useTheme } from './ui';

export function ProfilePreferences() {
  const { styles } = useTheme();
  const [state, setState] = useState('');
  const [size, setSize] = useState('');
  const [canSave, setCanSave] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statePickerOpen, setStatePickerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void readBenefitsHousehold().then((profile) => {
      if (!active) return;
      setState(profile.state ?? '');
      setSize(profile.household_size == null ? '' : String(profile.household_size));
      setCanSave(profile.enabled);
    }).catch((error: unknown) => {
      if (active) setNotice(error instanceof Error ? error.message : 'Could not load household settings.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const disabled = busy || statePickerOpen || !state || !/^[1-9][0-9]{0,2}$/.test(size.trim());
  const lock = useRef(false);
  const save = async () => {
    if (disabled || lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      await storeBenefitsHousehold(size.trim(), state);
      setNotice('Household settings saved.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save household settings.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const stateName = states.find(([code]) => code === state)?.[1];
  return <Panel>
    <Heading>Household settings</Heading>
    <Text style={styles.mute}>These settings are used for the Medicaid estimate. Your household size may not match the number of people whose records you track.</Text>
    {loading ? <Text style={styles.mute}>Loading settings…</Text> : canSave && <>
      <Text style={styles.label}>State: {stateName ?? 'Not set'}</Text>
      <StatePicker value={state} onChange={setState} disabled={busy} onOpen={setStatePickerOpen} />
      <View style={styles.row}>
        <Field label="Household size" value={size} change={setSize} keyboardType="number-pad" maxLength={3} onSubmit={() => void save()} submitDisabled={disabled} />
      </View>
      <Button text="Save household settings" onPress={() => void save()}
        disabled={disabled} />
    </>}
    {!loading && !canSave && !notice && <Text style={styles.mute}>Household settings are unavailable in this session.</Text>}
    {notice && <Text style={styles.text} accessibilityLiveRegion="polite">{notice}</Text>}
  </Panel>;
}
