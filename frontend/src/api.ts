import { Platform } from 'react-native';
import { auth } from './auth';

export type Household = { id: number; name: string };
export type Totals = { gross: string; business_expenses: string | null; net: string | null; mileage_missing?: boolean; mileage_missing_months?: string[] };
export type VehicleTotal = Totals & { vehicle_expenses: string | null };
export type Person = Totals & {
  person_id: number; person_name: string;
  paycheck_income: string; gig_income: string; other_income: string;
  work_miles: string | null; total_miles: string | null;
  business_use_pct: string | null; vehicle_expenses: string | null; self_employment_net: string | null;
};
export type Entry = { id: number; entry_date: string; note: string; kind: string; amount: string; person: string; tag?: string | null };
export type Mileage = { person_id: number; week_ending: string; person: string; work_miles: string; total_miles: string; business_use_pct: string | null };
export type Dashboard = Partial<Totals> & {
  households: Household[]; selected?: Household; rows?: Person[]; archived_people?: { id: number; name: string }[]; self_person_id?: number | null;
  income?: Entry[]; expenses?: Entry[]; mileage?: Mileage[];
  household_work_miles?: string | null; household_total_miles?: string | null; household_business_use_pct?: string | null;
  as_of?: string; monthly?: (Totals & { month: string; benefits?: BenefitsPeriod })[]; history_months?: string[];
  previous_month?: Totals & { month: string }; ongoing_month?: string | null; partial_month?: string | null;
  trailing_average?: Totals; year_to_date_average?: Totals;
  vehicle_comparison?: { actual: VehicleTotal; mileage: VehicleTotal | null };
};
export const kinds = ['income', 'expense', 'mileage'] as const;
export type Kind = typeof kinds[number];
export type Period = { start: string; end: string; vehicle_method: "actual" | "mileage"; rate: string };

const base = Platform.OS === 'web' ? '' : (
  process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'android' ? 'http://10.0.2.2:5051' : 'http://127.0.0.1:5051')
).replace(/\/$/, '');

if (auth && Platform.OS !== 'web' && !base.startsWith('https://')) {
  throw new Error('Configure the HTTPS API URL for the cloud mobile app.');
}

export class PossibleDuplicateExpense extends Error {}

export type AccountDeletionStatus = {
  enabled: boolean; status: 'none' | 'pending' | 'completed'; requested_at: string | null;
};
export const deletionConfirmation = 'DELETE MY ACCOUNT';
const deletionListeners = new Set<(accountId: string) => void>();
// An old request may settle after switching accounts. Carry the original
// identity so the gate never locks the newly signed-in user's ledger.
export function onAccountDeletionPending(listener: (accountId: string) => void) {
  deletionListeners.add(listener);
  return () => { deletionListeners.delete(listener); };
}

// Only record mutations receive operation IDs. The pending identity stays in
// memory while the outcome is unknown; never persist financial form content.
const pendingRecords = new Map<string, string>();
let activeApiAccount: string | undefined;
let accountGeneration = 0;
export function setApiAccountIdentity(accountId?: string) {
  if (activeApiAccount !== accountId) {
    pendingRecords.clear();
    accountGeneration++;
  }
  activeApiAccount = accountId;
}
function recordKey(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Older native runtimes lack Web Crypto. IDs are collision safeguards, not
  // credentials; use time and four independent random 32-bit values.
  return Date.now().toString(36) + '-' + Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0')).join('');
}

async function request<T>(path: string, data?: Record<string, string>): Promise<T> {
  const intendedAccount = activeApiAccount;
  const intendedGeneration = accountGeneration;
  const currentAccount = () => intendedGeneration === accountGeneration;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    let response: Response;
    let pendingKey: string | undefined;
    let operationId: string | undefined;
    let accountId: string | undefined;
    try {
      const session = auth ? (await auth.getSession()).data.session : null;
      accountId = session?.user?.id;
      if (auth && (!session || !intendedAccount || session.user.id !== intendedAccount ||
          !currentAccount())) throw new Error('Sign in again before continuing.');
      if (data && /^\/households\/\d+\/records\/(income|expense|mileage)(\/(update|remove))?$/.test(path)) {
        const canonical = Object.keys(data).sort().map((key) => [key, data[key]]);
        pendingKey = JSON.stringify([session?.user?.id ?? 'demo', path, canonical]);
        operationId = pendingRecords.get(pendingKey) ?? recordKey();
        pendingRecords.set(pendingKey, operationId);
      }
      response = await fetch(base + '/api/v1' + path, {
        headers: { Accept: 'application/json', ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}), ...(operationId ? { 'Idempotency-Key': operationId } : {}) },
        method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
        signal: controller.signal,
      });
    } catch {
      if (operationId) throw new Error('The write outcome is uncertain. Retry the same record before changing its fields.');
      throw new Error(auth ? 'Could not connect. Sign in again if your session has ended.' : 'Could not reach the demo server. Make sure expo_api.py is running.');
    }
    if (auth && !currentAccount()) {
      throw new Error('The signed-in account changed. Open the ledger again.');
    }
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error(operationId ? 'The write outcome is uncertain. Retry the same record.' : 'The server returned an unexpected response.');
    }
    let json;
    try { json = await response.json(); }
    catch { throw new Error(operationId ? 'The write outcome is uncertain. Retry the same record.' : 'The server returned an unreadable response.'); }
    if (auth && !currentAccount()) throw new Error('The signed-in account changed. Open the ledger again.');
    if (pendingKey && response.ok) {
      const successField = path.endsWith('/remove') ? 'removed' : path.endsWith('/update') ? 'updated' : 'saved';
      if (json?.[successField] !== true) throw new Error('The write outcome is uncertain. Retry the same record.');
    }
    if (pendingKey && (response.ok || [400, 404, 409, 413, 415, 422].includes(response.status))) {
      // A definite success or rejection ends this action. Network/5xx and
      // authentication interruptions leave the key available for retry.
      pendingRecords.delete(pendingKey);
    }
    if (response.status === 423 && json?.code === 'ACCOUNT_DELETION_PENDING' && accountId) {
      deletionListeners.forEach(listener => listener(accountId!));
    }
    if (response.status === 409 && json.code === 'POSSIBLE_DUPLICATE_EXPENSE') {
      throw new PossibleDuplicateExpense(json.error);
    }
    if (operationId && response.status >= 500) throw new Error('The write outcome is uncertain. Retry the same record before changing its fields.');
    if (!response.ok) throw new Error(json.error || 'That request could not be completed.');
    return json as T;
  } finally {
    clearTimeout(timeout);
  }
}

export function getDashboard(period: Period, household?: number) {
  const query = new URLSearchParams(period);
  if (household) query.set('household', String(household));
  return request<Dashboard>('/dashboard?' + query.toString());
}
export const initializeAccount = () => request<{ ready: boolean }>('/account', {});
function checkedDeletionStatus(value: unknown): AccountDeletionStatus {
  const result = value as Partial<AccountDeletionStatus> | null;
  if (!result || typeof result.enabled !== 'boolean' ||
      (result.status !== 'none' && result.status !== 'pending' && result.status !== 'completed') ||
      ((result.status === 'none' || result.status === 'completed') && result.requested_at !== null) ||
      (result.status === 'pending' && (typeof result.requested_at !== 'string' ||
        !Number.isFinite(Date.parse(result.requested_at))))) {
    throw new Error('Could not verify account deletion status. Try again.');
  }
  return result as AccountDeletionStatus;
}
export const getAccountDeletionStatus = async () =>
  checkedDeletionStatus(await request<unknown>('/account/deletion'));
export const requestAccountDeletion = async (confirmation: string) => {
  const status = checkedDeletionStatus(await request<unknown>('/account/deletion', { confirmation }));
  if (status.status === 'none') throw new Error('Could not confirm that your request was saved. Check the status and retry if necessary.');
  return status;
};
export const newHousehold = (name: string) => request<{ id: number }>('/households', { name });
export const changePerson = (household: number, person: number, action: 'archive' | 'restore') =>
  request<{ saved: boolean }>(`/households/${household}/people/${person}/${action}`, { confirm: 'yes' });
export const renamePerson = (household: number, person: number, name: string) =>
  request<{ saved: boolean }>(`/households/${household}/people/${person}/rename`, { name });
export const newPerson = (id: number, name: string) => request<{ id: number }>(`/households/${id}/people`, { name });
export const getIncomeSources = (id: number, category: string) =>
  request<{ sources: string[] }>(`/households/${id}/income-sources?` + new URLSearchParams({ category }));
export const addIncomeSource = (id: number, category: string, name: string) =>
  request<{ name: string }>(`/households/${id}/income-sources`, { category, name });
export const getExpenseTags = (id: number, category: string) =>
  request<{ sources: string[] }>(`/households/${id}/expense-tags?` + new URLSearchParams({ category }));
export const addExpenseTag = (id: number, category: string, name: string) =>
  request<{ name: string }>(`/households/${id}/expense-tags`, { category, name });
export const entryLabel = (entry: Entry) => [entry.tag, entry.note].filter(Boolean).join(' · ');
export const add = (id: number, kind: Kind, data: Record<string, string>) =>
  request<{ saved: boolean }>(`/households/${id}/records/${kind}`, data);
export const update = (id: number, kind: Kind, data: Record<string, string>) =>
  request<{ updated: boolean }>(`/households/${id}/records/${kind}/update`, data);
export const remove = (id: number, kind: Kind, data: Record<string, string>) =>
  request<{ removed: boolean }>(`/households/${id}/records/${kind}/remove`, { ...data, confirm: 'yes' });

export function dollars(input?: string | null) {
  if (input == null) return 'Unavailable';
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(input));
  if (!match) return 'Unavailable';
  const [, sign, whole, cents] = match;
  return sign + '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (cents || '').padEnd(2, '0');
}

export type MonthlyRecord = Entry | Mileage;
export function monthRecords(household: number, month: string, period: Period, kind: Kind, offset = 0, reviewPerson?: number) {
  const query = new URLSearchParams({ ...period, kind, offset: String(offset) });
  if (reviewPerson !== undefined) {
    query.set("person", String(reviewPerson));
    if (kind === "income") query.set("business_only", "1");
  }
  return request<{ records: MonthlyRecord[]; next_offset: number | null }>(
    `/households/${household}/history/${month}?${query}`);
}

export type MedicaidComparison = {
  status: 'under_limit' | 'at_limit' | 'over_limit' | 'not_enough_info';
  reason: string; monthly_income: string | null; monthly_limit: string | null; amount_over: string | null;
  source_url: string | null; effective_month: string | null; month: string;
  limit_basis?: 'published_state_limit' | 'fpl_benchmark' | null;
  poverty_guidelines_url?: string | null;
};
export const compareMedicaid = (state: string, month: string, household_size: string, monthly_income: string) =>
  request<MedicaidComparison>('/benefits/medicaid', {
    state, program: 'adult_expansion', month, household_size, monthly_income,
  });

export type MedicaidReference = {
  as_of: string; adult_expansion: boolean; expansion_source_url: string; adult_note: string | null;
  groups: { title: string; source_url: string; metrics: { label: string; value: string }[] }[];
};
export const getMedicaidReference = (state: string) =>
  request<MedicaidReference>(`/benefits/medicaid/reference/${encodeURIComponent(state)}`);

type PreviewNotice = { enabled: boolean; accepted: boolean; version: string | null };
export const getPreviewNotice = () => request<PreviewNotice>('/preview-notice');
export const acceptPreviewNotice = (version: string) => request<PreviewNotice>('/preview-notice', { version });


export type BenefitsHousehold = { enabled: boolean; household_size: number | null; state: string | null; verified_states: string[] };
export const readBenefitsHousehold = () => request<BenefitsHousehold>('/benefits/household');
export const storeBenefitsHousehold = (household_size: string, state: string) =>
  request<BenefitsHousehold>('/benefits/household', { household_size, state });

export type ReviewKind = "business_loss" | "mileage" | "income" | "negative_income";
export type ReviewAlert = { kind: ReviewKind; token: string; dismissed: boolean };
export type BenefitsPeriod = MedicaidComparison & { as_of: string; ongoing: boolean; amount_below: string | null; mileage_missing?: boolean; review_alerts?: ReviewAlert[]; loss_members?: {person_id: number; person_name: string}[]; review_estimate?: (MedicaidComparison & {amount_below: string | null}) | null };
export const getAutomaticBenefits = (household: number, asOf: string) =>
  request<{ configured: boolean; periods: BenefitsPeriod[] }>(
    `/households/${household}/benefits/summary?as_of=${encodeURIComponent(asOf)}`);

export const changeBenefitsReview = (household: number, asOf: string, month: string, alert: ReviewAlert, action: "dismiss" | "restore") =>
  request<{ configured: boolean; periods: BenefitsPeriod[] }>(`/households/${household}/benefits/review`,
    { as_of: asOf, month, kind: alert.kind, token: alert.token, action });

export type SheetWeek = {
  week: string; paycheck: string | null; gig: string | null; other: string | null; gross: string | null;
  expenses: string | null; work_miles: string | null; total_miles: string | null;
};
export type SheetColumn = {
  category: string; subtotal: boolean; source: string | null; label: string | null;
  total: string; amounts: Record<string, string>;
};
export type SheetBreakdown = {
  income: SheetColumn[]; expense: SheetColumn[];
  totals: { income: string | null; expense: string | null };
};
export type SheetEntry = {
  day: string; person_id: number; person: string; type: Kind; kind: string; label: string;
  amount: string | null; work_miles: string | null; total_miles: string | null;
};
function sheetPath(household: number, year: number, person?: number) {
  const query = new URLSearchParams({ year: String(year) });
  if (person != null) query.set('person', String(person));
  return { path: `/households/${household}/weekly-sheet`, query };
}
export function getSheetWeeks(household: number, year: number, person?: number) {
  const { path, query } = sheetPath(household, year, person);
  return request<{ weeks: SheetWeek[]; breakdown?: SheetBreakdown }>(path + '?' + query);
}
export function getSheetEntries(household: number, year: number, person: number | undefined, week: string, offset: number) {
  const { path, query } = sheetPath(household, year, person);
  query.set('week', week);
  query.set('offset', String(offset));
  return request<{ records: SheetEntry[]; next_offset: number | null }>(path + '?' + query);
}

export type StatementLine = { kind: string; label: string | null; amount: string };
export type MonthStatement = Totals & {
  month: string; start: string; end: string; partial: boolean;
  income: StatementLine[]; expenses: StatementLine[]; recorded_expenses: string;
  work_miles: string | null; total_miles: string | null;
};
export function getMonthStatement(household: number, month: string, end: string) {
  return request<MonthStatement>(`/households/${household}/history/${month}/summary?` + new URLSearchParams({ end }));
}

export type Reminder = {
  id: number; person_id: number; person: string; label: string; kind: Kind;
  matching_note: string; record_category?: string | null; rolling?: boolean;
  cadence: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'yearly'; first_due: string;
  status: 'upcoming' | 'due_today' | 'overdue'; due: string; open_due: string | null;
};
export type ReminderList = { enabled: boolean; structured?: boolean; rolling?: boolean; reminders: Reminder[] };
const reminderPath = (household: number) => `/households/${household}/reminders`;
const reminderDate = (asOf: string) => '?' + new URLSearchParams({ as_of: asOf });
export const getReminders = (household: number, asOf: string) =>
  request<ReminderList>(reminderPath(household) + reminderDate(asOf));
export const addReminder = (household: number, asOf: string, fields: Record<string, string>) =>
  request<{ saved: boolean }>(reminderPath(household) + reminderDate(asOf), fields);
export const skipReminder = (household: number, asOf: string, reminder: Reminder) =>
  request<{ saved: boolean }>(`${reminderPath(household)}/${reminder.id}/skip` + reminderDate(asOf), { due: reminder.open_due ?? '' });
export const removeReminder = (household: number, asOf: string, id: number) =>
  request<{ saved: boolean }>(`${reminderPath(household)}/${id}/remove` + reminderDate(asOf), { confirm: 'yes' });

export type RecentSourceWeek = { week: string; total: string; count: number };
export type RecentSource = { category: string; source: string; label: string; total: string; count: number; weeks: RecentSourceWeek[] };
export type RecentSourceSummary = { start: string; end: string; groups: RecentSource[] };
function recentSourcePath(household: number, kind: 'income' | 'expense', asOf: string) {
  return { path: `/households/${household}/recent-source-weeks`, query: new URLSearchParams({ kind, as_of: asOf }) };
}
export function getRecentSourceWeeks(household: number, kind: 'income' | 'expense', asOf: string) {
  const { path, query } = recentSourcePath(household, kind, asOf);
  return request<RecentSourceSummary>(path + '?' + query);
}
export function getRecentWeekEntries(household: number, kind: 'income' | 'expense', asOf: string,
    group: RecentSource, week: string, offset = 0) {
  const { path, query } = recentSourcePath(household, kind, asOf);
  query.set('category', group.category); query.set('source', group.source);
  query.set('week', week); query.set('offset', String(offset));
  return request<{ records: Entry[]; next_offset: number | null }>(path + '?' + query);
}
