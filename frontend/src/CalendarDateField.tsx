import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Field, useTheme } from './ui';
import {
  calendarWeeks, formatCalendarDay, formatCalendarMonth, monthNames, moveCalendarMonth,
  parseCalendarDay, parseCalendarMonth,
} from './calendarDates';
import type { CalendarMonth } from './calendarDates';

type DateFieldProps = {
  label: string;
  value: string;
  change: (value: string) => void;
  disabled?: boolean;
  // A month-only field uses YYYY-MM instead of YYYY-MM-DD.
  monthOnly?: boolean;
  // Use when sharing a horizontal, wrapping form row with other fields.
  rowLayout?: boolean;
  onSubmit?: () => void;
  submitDisabled?: boolean;
};

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function monthFor(value: string, monthOnly: boolean): CalendarMonth {
  const selected = monthOnly ? parseCalendarMonth(value) : parseCalendarDay(value);
  if (selected) return { year: selected.year, month: selected.month };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

// The selected date is a plain calendar string. Opening or navigating the
// calendar only changes the displayed month; selecting a day commits it.
export function CalendarDateField({ label, value, change, disabled = false, monthOnly = false, rowLayout = false, onSubmit, submitDisabled }: DateFieldProps) {
  const { styles, color } = useTheme();
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [visible, setVisible] = useState<CalendarMonth>(() => monthFor(value, monthOnly));
  const show = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
    } else {
      setVisible(monthFor(value, monthOnly));
      setOpen(true);
    }
  };
  const move = (offset: number) => setVisible((old) => moveCalendarMonth(old, offset));
  const choose = (date: string) => {
    if (disabled) return;
    change(date);
    setOpen(false);
  };
  const atStart = visible.year === 1 && visible.month === 1;
  const atEnd = visible.year === 9999 && visible.month === 12;
  const selected = monthOnly ? parseCalendarMonth(value) : parseCalendarDay(value);
  // Keep a manually typed partial/invalid value intact when toggling modes.
  // The existing form/API validation remains authoritative on submission.
  const display = value || (monthOnly ? 'Choose month' : 'Choose date');
  const toggleInput = () => {
    if (disabled) return;
    setOpen(false);
    setManual((current) => !current);
  };

  return <View style={[styles.field, rowLayout ? open && !disabled && calendar.expandedField : calendar.stackedField]}>
    {manual && !disabled ? <View style={calendar.manualInput}>
      <Field label={label} value={value} change={change}
        placeholder={monthOnly ? 'YYYY-MM' : 'YYYY-MM-DD'} maxLength={monthOnly ? 7 : 10}
        onSubmit={onSubmit} submitDisabled={submitDisabled} />
    </View> : <>
      <Text style={styles.label}>{label}</Text>
      <Button text={display + (open && !disabled ? ' ▴' : ' ▾')} variant="line" expanded={open && !disabled}
        accessibilityLabel={label + ': ' + display} disabled={disabled} onPress={show} />
    </>}
    <View style={styles.row}>
      <Button text={manual ? 'Use calendar' : 'Enter manually'} variant="line" disabled={disabled}
        accessibilityLabel={label + (manual ? ': use calendar' : ': enter manually')} onPress={toggleInput} />
    </View>
    {!manual && !selected && value !== '' && <Text style={styles.mute}>Choose a valid {monthOnly ? 'month' : 'date'} or correct the manual entry.</Text>}
    {open && !manual && !disabled && <View style={[calendar.panel, { borderColor: color.border, backgroundColor: color.surface }]}>
      <View style={calendar.navigation}>
        <Button text="«" accessibilityLabel={label + ': previous year'} variant="line"
          disabled={visible.year <= 1} onPress={() => move(-12)} />
        {!monthOnly && <Button text="‹" accessibilityLabel={label + ': previous month'} variant="line"
          disabled={atStart} onPress={() => move(-1)} />}
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.label, calendar.title]}>
          {monthOnly ? String(visible.year) : monthNames[visible.month - 1] + ' ' + visible.year}
        </Text>
        {!monthOnly && <Button text="›" accessibilityLabel={label + ': next month'} variant="line"
          disabled={atEnd} onPress={() => move(1)} />}
        <Button text="»" accessibilityLabel={label + ': next year'} variant="line"
          disabled={visible.year >= 9999} onPress={() => move(12)} />
      </View>
      {monthOnly ? <View style={calendar.monthGrid}>
        {monthNames.map((name, index) => {
          const date = formatCalendarMonth({ year: visible.year, month: index + 1 });
          return <Pressable key={date} accessibilityRole="button" accessibilityLabel={label + ': select ' + date}
            accessibilityState={{ selected: date === value }} aria-pressed={date === value}
            onPress={() => choose(date)} style={({ pressed }) => [
              calendar.monthCell, { borderColor: color.border, backgroundColor: date === value ? color.accent : color.surface },
              pressed && calendar.dim,
            ]}>
            <Text style={[styles.buttonText, date === value && { color: color.onAccent }]}>{name.slice(0, 3)}</Text>
          </Pressable>;
        })}
      </View> : <>
        <View style={calendar.row}>
          {weekdays.map((day) => <View key={day} style={calendar.cell}>
            <Text style={[styles.mute, calendar.weekday]}>{day}</Text>
          </View>)}
        </View>
        {calendarWeeks(visible).map((week, index) => <View key={index} style={calendar.row}>
          {week.map((day, column) => {
            if (day === null) return <View key={column} style={calendar.cell} />;
            const date = formatCalendarDay({ ...visible, day });
            return <Pressable key={column} accessibilityRole="button" accessibilityLabel={label + ': select ' + date}
              accessibilityState={{ selected: date === value }} aria-pressed={date === value}
              onPress={() => choose(date)} style={({ pressed }) => [
                calendar.cell, calendar.dayCell, { backgroundColor: date === value ? color.accent : color.surface },
                pressed && calendar.dim,
              ]}>
              <Text style={[styles.buttonText, date === value && { color: color.onAccent }]}>{day}</Text>
            </Pressable>;
          })}
        </View>)}
      </>}
      <Button text="Cancel" accessibilityLabel={label + ': cancel date selection'} variant="line" onPress={() => setOpen(false)} />
    </View>}
  </View>;
}

const calendar = StyleSheet.create({
  stackedField: { flexBasis: 'auto' },
  expandedField: { flexBasis: '100%' },
  manualInput: { flexDirection: 'row' },
  panel: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 4, width: '100%', maxWidth: 420 },
  navigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 4 },
  title: { textAlign: 'center', flexGrow: 1, minWidth: 100 },
  row: { flexDirection: 'row', width: '100%', alignItems: 'stretch' },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  weekday: { fontSize: 11, fontWeight: '600' },
  dayCell: { minHeight: 44, borderRadius: 6 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  monthCell: { flexBasis: '25%', flexGrow: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 6 },
  dim: { opacity: 0.55 },
});
