import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupRecentRecords, recentRecordGroup, sourceIdentity } from '../frontend/src/recentRecordGroups.ts';

test('income sources group case and whitespace variants without merging categories or losing entries', () => {
  const rows = [
    { id: 6, kind: 'gig', note: 'DoorDash' },
    { id: 5, kind: 'other', note: 'Plasma' },
    { id: 4, kind: 'gig', note: ' doordash ' },
    { id: 3, kind: 'other', note: 'DoorDash' },
    { id: 2, kind: 'other', note: 'PLASMA' },
  ].map(row => ({ ...row, ...recentRecordGroup('income', row) }));
  const groups = groupRecentRecords(rows);
  assert.deepEqual(groups.map(group => group.name), ['DoorDash', 'Plasma', 'DoorDash']);
  assert.deepEqual(groups.map(group => group.rows.map(row => row.id)), [[6, 4], [5, 2], [3]]);
});

test('expenses group by supplied tag, falling back to description for older untagged records', () => {
  const rows = [
    { id: 4, kind: 'vehicle', note: 'Receipt #4', tag: 'Gas' },
    { id: 3, kind: 'vehicle', note: 'Car insurance' },
    { id: 2, kind: 'vehicle', note: 'Gas', tag: null },
    { id: 1, kind: 'vehicle', note: 'Different receipt', tag: ' gas ' },
  ].map(row => ({ ...row, ...recentRecordGroup('expense', row) }));
  assert.deepEqual(groupRecentRecords(rows).map(group => group.rows.map(row => row.id)), [[4, 2, 1], [3]]);
  assert.deepEqual(groupRecentRecords([]), []);
  assert.equal(recentRecordGroup('expense', { kind:'vehicle', note:null }).groupName, 'Untagged expense');
  assert.equal(recentRecordGroup('income', { kind:'other' }).groupName, 'Unspecified source');
});

test('mileage records group by person and preserve each week', () => {
  const rows = [
    { groupCategory: 'mileage', groupName: 'A', groupId: '1', date: '2026-12-20' },
    { groupCategory: 'mileage', groupName: 'A', groupId: '2', date: '2026-12-20' },
    { groupCategory: 'mileage', groupName: 'A', groupId: '1', date: '2026-12-13' },
  ];
  assert.deepEqual(groupRecentRecords(rows).map(group => group.rows.length), [2, 1]);
});

test("source identity normalizes case and whitespace for both picker and grouping", () => {
  assert.equal(sourceIdentity("  Spark  Driver "), sourceIdentity("spark driver"));
  assert.notEqual(sourceIdentity("Spark Driver"), sourceIdentity("Spark"));
});
