import { StyleSheet, View } from 'react-native';
import { palettes, useTheme } from './ui';
import type { Palette } from './ui';

// Three ascending ledger bars, with the current period highlighted.
export function BrandMark() {
  const { mode } = useTheme();
  const screen = screens[mode];
  return <View style={screen.mark} accessible={false}>
    <View style={[screen.markBar, { height: 8 }]} />
    <View style={[screen.markBar, { height: 13 }]} />
    <View style={[screen.markBar, screen.markBarLast, { height: 19 }]} />
  </View>;
}

const makeScreen = (color: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: color.background },
  scroll: { alignItems: 'center' },
  content: { width: '100%', maxWidth: 1060, paddingHorizontal: 16, paddingVertical: 20, gap: 14 },
  header: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  mark: { backgroundColor: color.accent, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center',
    width: 38, height: 38, borderRadius: 12, gap: 2.5, paddingBottom: 10 },
  markBar: { width: 4.5, borderRadius: 2, backgroundColor: color.onAccent },
  markBarLast: { backgroundColor: color.pale },
  authScroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
  authContent: { width: '100%', maxWidth: 420, paddingHorizontal: 16, gap: 16 },
  authField: { flexDirection: 'row' },
  authActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, justifyContent: 'center' },
  authAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  authActionDim: { opacity: 0.55 },
  authActionText: { color: color.dark, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  authSocial: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8,
    borderTopColor: color.border, borderTopWidth: 1, paddingTop: 12 },
  brand: { color: color.dark, fontWeight: '900', letterSpacing: -0.25, fontSize: 21, flexShrink: 1 },
  profileMember: { gap: 6, borderBottomWidth: 1, borderColor: color.border, paddingBottom: 10 },
  badge: { color: color.dark, backgroundColor: color.tint, paddingHorizontal: 9, paddingVertical: 5,
    borderRadius: 14, fontWeight: '800', fontSize: 11, letterSpacing: 0.8 },
  stats: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  stat: { flexBasis: 160, flexGrow: 1, backgroundColor: color.tint, borderRadius: 13, padding: 14, gap: 4 },
  statValue: { color: color.dark, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  person: { flexBasis: 260, flexGrow: 1, borderRadius: 12, borderColor: color.border, borderWidth: 1, padding: 12, gap: 5 },
  personName: { color: color.ink, fontSize: 17, fontWeight: '800', marginBottom: 4 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  lineLabel: { flexShrink: 1 },
  lineValue: { flexShrink: 1, textAlign: 'right' },
  subtotal: { borderTopColor: color.border, borderTopWidth: 1, marginTop: 4, paddingTop: 6 },
  message: { backgroundColor: color.tint, borderRadius: 10, padding: 12 },
  error: { backgroundColor: color.errorBg },
  errorText: { color: color.error, fontSize: 15 },
  recordGroup: { borderWidth: 1, borderColor: color.border, borderRadius: 12, padding: 10, gap: 8 },
  groupHeader: { backgroundColor: color.tint, borderRadius: 8, padding: 10, gap: 3 },
  groupName: { color: color.dark, fontSize: 16, fontWeight: '800' },
  record: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
    borderTopWidth: 1, borderTopColor: color.border, paddingTop: 8 },
  recordText: { flexBasis: 200, flexGrow: 1, gap: 2 },
  footer: { color: color.mute, fontSize: 13, marginBottom: 16 },
});

export const screens = { light: makeScreen(palettes.light), dark: makeScreen(palettes.dark) };
