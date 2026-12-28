import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calendarWeeks, daysInMonth, formatCalendarDay, formatCalendarMonth, moveCalendarMonth,
  parseCalendarDay, parseCalendarMonth,
} from '../frontend/src/calendarDates.ts';

test('ISO date and month parsing is strict, including leap days', () => {
  for (const date of ['2025-02-29', '2024-02-30', '2026-13-01', '2026-1-01', '0000-01-01', '2026-12-00']) {
    assert.equal(parseCalendarDay(date), undefined);
  }
  assert.deepEqual(parseCalendarDay('2024-02-29'), {year:2024, month:2, day:29});
  assert.equal(formatCalendarDay(parseCalendarDay('2024-02-29')), '2024-02-29');
  assert.equal(formatCalendarMonth(parseCalendarMonth('2026-01')), '2026-01');
  assert.equal(daysInMonth(1900, 2), 28);
  assert.equal(daysInMonth(2000, 2), 29);
});

test('calendar aligns Monday–Sunday and exposes each day once', () => {
  const february = calendarWeeks({year:2026, month:2});
  assert.deepEqual(february[0], [null, null, null, null, null, null, 1]);
  assert.deepEqual(february[4], [23, 24, 25, 26, 27, 28, null]);
  for (const [year, month] of [[2024,2],[2026,2],[2026,12],[2027,1],[2020,8],[1,1]]) {
    const weeks = calendarWeeks({year,month});
    assert.ok(weeks.length >= 4 && weeks.length <= 6);
    assert.ok(weeks.every(week => week.length === 7));
    assert.deepEqual(weeks.flat().filter(day => day !== null), Array.from({length:daysInMonth(year,month)},(_,i)=>i+1));
  }
});

test('months and years wrap at December and January without changing selected days', () => {
  assert.deepEqual(moveCalendarMonth({year:2026,month:12},1),{year:2027,month:1});
  assert.deepEqual(moveCalendarMonth({year:2026,month:1},-1),{year:2025,month:12});
  assert.deepEqual(moveCalendarMonth({year:2026,month:6},-12),{year:2025,month:6});
  assert.deepEqual(moveCalendarMonth({year:1,month:1},-1),{year:1,month:1});
  assert.deepEqual(moveCalendarMonth({year:9999,month:12},1),{year:9999,month:12});
  assert.equal(formatCalendarDay({year:2026,month:12,day:27}), '2026-12-27');
});

test('the complete Gregorian 400-year cycle has correct month layouts, boundaries and round trips', () => {
  let days = 0;
  for (let year=2000; year<2400; year++) {
    for (let month=1; month<=12; month++) {
      const actual = calendarWeeks({year,month});
      // Independent native Date oracle for month length and weekday alignment.
      const length = new Date(Date.UTC(year,month,0)).getUTCDate();
      const leading = (new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7;
      assert.equal(actual.flat().indexOf(1),leading);
      assert.equal(daysInMonth(year,month),length);
      assert.equal(actual.flat().filter(x=>x!==null).length,length);
      for(let day=1;day<=length;day++) {
        const iso = new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10);
        assert.equal(actual.flat()[leading+day-1],day);
        assert.deepEqual(parseCalendarDay(iso),{year,month,day});
        assert.equal(formatCalendarDay({year,month,day}),iso);
        days++;
      }
      assert.equal(parseCalendarDay(formatCalendarDay({year,month,day:length+1})),undefined);
    }
  }
  assert.equal(days,146097);
});
