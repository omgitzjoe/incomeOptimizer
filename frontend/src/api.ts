import { Platform } from 'react-native';
import { auth } from './auth';

export type Household = { id: number; name: string };
export type Totals = { gross: string; business_expenses: string | null; net: string | null };
export type VehicleTotal = Totals & { vehicle_expenses: string | null };
export type Person = Totals & {
  person_id: number; person_name: string;
  paycheck_income: string; gig_income: string; other_income: string;
  work_miles: string | null; total_miles: string | null;
  business_use_pct: string | null; vehicle_expenses: string | null; self_employment_net: string | null;
};
export type Entry = { id: number; entry_date: string; note: string; kind: string; amount: string; person: string };
export type Mileage = { person_id: number; week_ending: string; person: string; work_miles: string; total_miles: string; business_use_pct: string | null };
export type Dashboard = Partial<Totals> & {
  households: Household[]; selected?: Household; rows?: Person[];
  income?: Entry[]; expenses?: Entry[]; mileage?: Mileage[];
  as_of?: string; monthly?: (Totals & { month: string })[];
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

async function request<T>(path: string, data?: Record<string, string>, options?: { method?: 'DELETE'; download?: boolean; timeout?: number }): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeout ?? 8000);
  try {
    let response: Response;
    try {
      const session = auth ? (await auth.getSession()).data.session : null;
      if (auth && !session) throw new Error('Sign in to continue.');
      response = await fetch(base + '/api/v1' + path, {
        headers: { Accept: 'application/json', ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
        method: options?.method ?? (data ? 'POST' : 'GET'), body: data ? JSON.stringify(data) : undefined,
        signal: controller.signal,
      });
    } catch {
      throw new Error(auth ? 'Could not connect. Sign in again if your session has ended.' : 'Could not reach the demo server. Make sure expo_api.py is running.');
    }
    if (options?.download && response.ok) return (await response.blob()) as T;
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('The server returned an unexpected response.');
    }
    const json = await response.json();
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
export const newHousehold = (name: string) => request<{ id: number }>('/households', { name });
export const newPerson = (id: number, name: string) => request<{ id: number }>(`/households/${id}/people`, { name });
export const add = (id: number, kind: Kind, data: Record<string, string>) =>
  request<{ saved: boolean }>(`/households/${id}/records/${kind}`, data);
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
export function monthRecords(household: number, month: string, period: Period, kind: Kind, offset = 0) {
  const query = new URLSearchParams({ ...period, kind, offset: String(offset) });
  return request<{ records: MonthlyRecord[]; next_offset: number | null }>(
    `/households/${household}/history/${month}?${query}`);
}

export type MedicaidComparison = {
  status: 'under_limit' | 'at_limit' | 'over_limit' | 'not_enough_info';
  reason: string; monthly_income: string | null; monthly_limit: string | null; amount_over: string | null;
  source_url: string | null; effective_month: string | null; month: string;
};
export const compareMedicaid = (state: string, month: string, household_size: string, monthly_income: string) =>
  request<MedicaidComparison>('/benefits/medicaid', {
    state, program: 'adult_expansion', month, household_size, monthly_income,
  });

type PreviewNotice = { enabled: boolean; accepted: boolean; version: string | null; documents_enabled?: boolean };
export const getPreviewNotice = () => request<PreviewNotice>('/preview-notice');
export const acceptPreviewNotice = (version: string) => request<PreviewNotice>('/preview-notice', { version });


export type VerificationDocument = {
  id: string; filename: string; content_type: string; size: number; created_at: string;
};
export type VaultUsage = { files: number; bytes: number; max_files: number; max_bytes: number };
export const listDocuments = (offset = 0) => request<{
  documents: VerificationDocument[]; max_bytes: number; next_offset?: number | null; usage?: VaultUsage | null;
}>(`/documents?offset=${offset}`);
export const addSampleDocument = () =>
  request<unknown>('/documents', { sample: 'yes' }, { timeout: 25000 });
export const fetchDocument = (id: string) =>
  request<Blob>('/documents/' + encodeURIComponent(id), undefined, { download: true, timeout: 25000 });
export const deleteDocument = (id: string) =>
  request<{ deleted: boolean }>('/documents/' + encodeURIComponent(id), undefined, { method: 'DELETE' });

type BenefitsHousehold = { enabled: boolean; household_size: number | null; state: string | null; verified_states: string[] };
export const readBenefitsHousehold = () => request<BenefitsHousehold>('/benefits/household');
export const storeBenefitsHousehold = (household_size: string, state: string) =>
  request<BenefitsHousehold>('/benefits/household', { household_size, state });

export type BenefitsPeriod = MedicaidComparison & { as_of: string; ongoing: boolean; amount_below: string | null };
export const getAutomaticBenefits = (household: number, asOf: string) =>
  request<{ configured: boolean; periods: BenefitsPeriod[] }>(
    `/households/${household}/benefits/summary?as_of=${encodeURIComponent(asOf)}`);
