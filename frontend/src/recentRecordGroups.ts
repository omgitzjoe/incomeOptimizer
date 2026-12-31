// Records arrive newest-first from the household dashboard. Keep that order
// within each group and present the groups in order of their latest record.
type GroupedRow = { groupCategory: string; groupName: string; groupId?: string };
export const sourceIdentity = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();

export function recentRecordGroup(kind: 'income' | 'expense', entry: { kind: string; note?: string | null; tag?: string | null }) {
  const note = entry.note?.trim() || '';
  const groupName = (kind === 'expense' ? entry.tag?.trim() || note : note)
    || (kind === 'expense' ? 'Untagged expense' : 'Unspecified source');
  return { groupCategory: entry.kind, groupName };
}

export function groupRecentRecords<T extends GroupedRow>(rows: T[]) {
  const groups = new Map<string, { key: string; category: string; name: string; rows: T[] }>();
  for (const row of rows) {
    const key = JSON.stringify([row.groupCategory, row.groupId ?? sourceIdentity(row.groupName)]);
    let group = groups.get(key);
    if (!group) {
      group = { key, category: row.groupCategory, name: row.groupName, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return Array.from(groups.values());
}
