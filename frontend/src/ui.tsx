import { createContext, useContext, useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import type { KeyboardTypeOptions } from 'react-native';

export const palettes = {
  light: {
    background: '#f2eef9', ink: '#251b39', mute: '#5d506f', surface: '#fffdfd',
    border: '#dcd1ec', tint: '#ede3fa', accent: '#6635a1', dark: '#492174',
    pale: '#dfccf7', gold: '#9a5417', onAccent: '#ffffff', inputBorder: '#9987ae',
    error: '#9e283f', errorBg: '#fde8ed', success: '#146448', successBg: '#dbf5e9',
    neutral: '#795017', neutralBg: '#fff0d5',
  },
  dark: {
    background: '#171223', ink: '#f4ecff', mute: '#c3b3d2', surface: '#231a33',
    border: '#463657', tint: '#342445', accent: '#cba6fa', dark: '#e3ccff',
    pale: '#4e396b', gold: '#ffcc91', onAccent: '#261339', inputBorder: '#826c9a',
    error: '#ff9db2', errorBg: '#482235', success: '#87e3b9', successBg: '#18382f',
    neutral: '#f4cf88', neutralBg: '#463520',
  },
};
export type Palette = typeof palettes.light;
type ThemeMode = 'light' | 'dark';
const preferenceKey = 'income-optimizer-appearance';
const ThemeContext = createContext<{ mode: ThemeMode; setMode: (mode: ThemeMode) => void }>({
  mode: 'light', setMode: () => {},
});

export function ThemeProvider({ children }: PropsWithChildren) {
  const scheme = useColorScheme();
  const [preferred, setPreferred] = useState<ThemeMode | null>(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    try {
      const stored = window.localStorage.getItem(preferenceKey);
      return stored === 'light' || stored === 'dark' ? stored : null;
    } catch { return null; }
  });
  const mode = preferred ?? (scheme === 'dark' ? 'dark' : 'light');
  const setMode = (next: ThemeMode) => {
    setPreferred(next);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try { window.localStorage.setItem(preferenceKey, next); } catch { /* Still applies for this session. */ }
    }
  };
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.style.colorScheme = mode;
      document.body.style.backgroundColor = palettes[mode].background;
    }
  }, [mode]);
  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  return { ...context, color: palettes[context.mode], styles: appearance[context.mode] };
}

export function AppearanceSwitch() {
  const { mode, setMode, styles } = useTheme();
  return <View style={styles.appearance}>
    <Text style={styles.label}>Appearance</Text>
    <View style={styles.row}>
      <Button text="Light" variant="line" selected={mode === 'light'} onPress={() => setMode('light')} />
      <Button text="Dark" variant="line" selected={mode === 'dark'} onPress={() => setMode('dark')} />
    </View>
  </View>;
}

export function ExpenseDuplicatePrompt({ message, busy, cancel, confirm }: {
  message?: string; busy: boolean; cancel: () => void; confirm: () => void;
}) {
  const { styles } = useTheme();
  return <Modal transparent visible={Boolean(message)} animationType="fade" onRequestClose={cancel}>
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0009' }]} />
      <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}>
        <View style={[styles.panel, { width: '100%', maxWidth: 420, alignSelf: 'center' }]}>
          <Heading>Possible duplicate expense</Heading>
          <Text accessibilityRole="alert" style={styles.text}>{message} Save anyway only if this is a separate expense.</Text>
          <View style={styles.row}>
            <Button text="Review expense" variant="line" disabled={busy} onPress={cancel} />
            <Button text="Save anyway" disabled={busy} onPress={confirm} />
          </View>
        </View>
      </View>
    </View>
  </Modal>;
}

export function Panel({ children }: PropsWithChildren) {
  const { styles } = useTheme();
  return <View style={styles.panel}>{children}</View>;
}

export function MileageEstimateNotice({ period }: { period?: string } = {}) {
  const { styles, color } = useTheme();
  return <Text style={[styles.mute, { color: color.neutral }]}>Missing or zero household mileage{period ? ' for ' + period : ''}: $0 vehicle deduction assumed.</Text>;
}

export function Heading({ children }: PropsWithChildren) {
  const { styles } = useTheme();
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
}

export function Button({ text, onPress, disabled, variant = 'solid', selected, expanded, accessibilityLabel }: {
  text: string; onPress: () => void; disabled?: boolean; variant?: 'solid' | 'line' | 'danger'; selected?: boolean; expanded?: boolean; accessibilityLabel?: string;
}) {
  const { color, styles } = useTheme();
  const filled = variant === 'solid' || selected;
  return <Pressable
    accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled, ...(selected == null ? {} : { selected }) }}
    aria-pressed={selected} aria-expanded={expanded} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, filled && styles.filled, variant === 'danger' && styles.danger,
      (disabled || pressed) && styles.dim]}
  >
    <Text style={[styles.buttonText, filled && styles.white, variant === 'danger' && { color: color.error }]}>{text}</Text>
  </Pressable>;
}

// A keyboard submission invokes the same primary action as the visible button.
const SubmitContext = createContext<(() => void) | undefined>(undefined);
export function SubmitFields({ children, submit, disabled }: PropsWithChildren<{ submit: () => void; disabled?: boolean }>) {
  return <SubmitContext.Provider value={disabled ? undefined : submit}>{children}</SubmitContext.Provider>;
}

export function Field({ label, value, change, placeholder, keyboardType, autoComplete, secure = false, maxLength = 120, onSubmit, submitDisabled, disabled = false }: {
  label: string; value: string; change: (v: string) => void; placeholder?: string;
  keyboardType?: KeyboardTypeOptions; autoComplete?: 'email' | 'one-time-code' | 'current-password' | 'new-password'; secure?: boolean; maxLength?: number; onSubmit?: () => void; submitDisabled?: boolean; disabled?: boolean;
}) {
  const { color, styles } = useTheme();
  const primary = useContext(SubmitContext);
  const submit = submitDisabled || disabled ? undefined : onSubmit ?? primary;
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={change} placeholder={placeholder} editable={!disabled}
      onSubmitEditing={submit ? () => submit() : undefined} returnKeyType={submit ? 'done' : undefined}
      placeholderTextColor={color.mute} keyboardType={keyboardType} maxLength={maxLength}
      secureTextEntry={secure} autoCorrect={false} autoCapitalize={autoComplete || secure ? "none" : "sentences"} autoComplete={autoComplete} style={styles.input} />
  </View>;
}

const makeAppearance = (color: Palette) => StyleSheet.create({
  panel: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.border, borderRadius: 18, padding: 16, gap: 12 },
  heading: { color: color.ink, fontSize: 21, fontWeight: '800' },
  text: { color: color.ink, fontSize: 16, lineHeight: 23 },
  mute: { color: color.mute, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { flexGrow: 1, flexBasis: 150, gap: 4 },
  label: { color: color.ink, fontSize: 14, fontWeight: '700' },
  input: { color: color.ink, backgroundColor: color.surface, borderWidth: 1, borderColor: color.inputBorder,
    borderRadius: 9, minHeight: 46, paddingHorizontal: 12, fontSize: 16 },
  button: { borderRadius: 10, minHeight: 44, justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  buttonText: { color: color.dark, fontWeight: '700', fontSize: 14, textAlign: 'center' },
  filled: { backgroundColor: color.accent, borderColor: color.accent },
  danger: { borderColor: color.error, backgroundColor: color.errorBg },
  dim: { opacity: 0.55 },
  white: { color: color.onAccent },
  appearance: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap',
    gap: 8, borderRadius: 16, padding: 12, borderColor: color.border, borderWidth: 1, backgroundColor: color.surface },
});

const appearance = { light: makeAppearance(palettes.light), dark: makeAppearance(palettes.dark) };
