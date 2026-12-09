import { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { KeyboardTypeOptions } from 'react-native';

export const color = {
  background: '#edf3ee', ink: '#173128', mute: '#4b655b', surface: '#ffffff',
  border: '#d0ded6', tint: '#e0efe6', green: '#166448', dark: '#12392e',
  pale: '#c9eddb', gold: '#f4d082', error: '#842f1c', errorBg: '#fff0e9',
};

export function Panel({ children }: PropsWithChildren) {
  return <View style={styles.panel}>{children}</View>;
}

export function Heading({ children }: PropsWithChildren) {
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
}

export function Button({ text, onPress, disabled, variant = 'solid', selected }: {
  text: string; onPress: () => void; disabled?: boolean; variant?: 'solid' | 'line' | 'danger'; selected?: boolean;
}) {
  const filled = variant === 'solid' || selected;
  return <Pressable
    accessibilityRole="button" accessibilityState={{ disabled, ...(selected == null ? {} : { selected }) }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, filled && styles.filled, variant === 'danger' && styles.danger,
      (disabled || pressed) && styles.dim]}
  >
    <Text style={[styles.buttonText, filled && styles.white, variant === 'danger' && { color: color.error }]}>{text}</Text>
  </Pressable>;
}

export function Field({ label, value, change, placeholder, keyboardType, autoComplete, secure = false, maxLength = 120 }: {
  label: string; value: string; change: (v: string) => void; placeholder?: string;
  keyboardType?: KeyboardTypeOptions; autoComplete?: 'email' | 'one-time-code' | 'current-password' | 'new-password'; secure?: boolean; maxLength?: number;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={change} placeholder={placeholder}
      placeholderTextColor={color.mute} keyboardType={keyboardType} maxLength={maxLength}
      secureTextEntry={secure} autoCorrect={false} autoCapitalize={autoComplete || secure ? "none" : "sentences"} autoComplete={autoComplete} style={styles.input} />
  </View>;
}

export const styles = StyleSheet.create({
  panel: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.border, borderRadius: 18, padding: 16, gap: 12 },
  heading: { color: color.ink, fontSize: 21, fontWeight: '800' },
  text: { color: color.ink, fontSize: 16, lineHeight: 23 },
  mute: { color: color.mute, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { flexGrow: 1, flexBasis: 150, gap: 4 },
  label: { color: color.ink, fontSize: 14, fontWeight: '700' },
  input: { color: color.ink, backgroundColor: color.surface, borderWidth: 1, borderColor: '#829d8f',
    borderRadius: 9, minHeight: 46, paddingHorizontal: 12, fontSize: 16 },
  button: { borderRadius: 10, minHeight: 44, justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: '#88aa98', backgroundColor: color.surface },
  buttonText: { color: color.dark, fontWeight: '700', fontSize: 14, textAlign: 'center' },
  filled: { backgroundColor: color.green, borderColor: color.green },
  danger: { borderColor: '#cda799' },
  dim: { opacity: 0.55 },
  white: { color: '#ffffff' },
});
