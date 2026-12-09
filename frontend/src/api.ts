import { Platform } from 'react-native';
import { auth } from './auth';

export type Household = { id: number; name: string };
export type Person = {
  person_id: number; person_name: string;
  paycheck_income: string; gig_income: string; other_income: string;
  vehicle_spending: string; other_work_spending: string; net_gig_estimate: string | null;
  work_miles: string | null; total_miles: string | null;
  actual_vehicle_estimate: string | null; mileage_estimate: string | null;
  gig_gross?: string | null; gig_fees?: string | null; gig_deposits?: string | null;
  unclassified_gig_count?: number;
  gig_cash_after_work_costs?: string | null; gig_profit_estimate?: string | null;
};
export type Entry = { id: number; entry_date: string; note: string; kind: string; amount: string; person: string; gig_gross?: string | null; platform_fee?: string | null };
export type Mileage = { person_id: number; week_ending: string; person: string; work_miles: string; total_miles: string };
export type Dashboard = {
  households: Household[]; selected?: Household; rows?: Person[];
  income?: Entry[]; expenses?: Entry[]; mileage?: Mileage[];
  gross?: string; spending?: string; net?: string | null;
};
export const kinds = ['income', 'expense', 'mileage'] as const;
export type Kind = typeof kinds[number];
export type Period = { start: string; end: string; rate: string };

const base = Platform.OS === 'web' ? '' : (
  process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'android' ? 'http://10.0.2.2:5051' : 'http://127.0.0.1:5051')
).replace(/\/$/, '');

if (auth && Platform.OS !== 'web' && !base.startsWith('https://')) {
  throw new Error('Configure the HTTPS API URL for the cloud mobile app.');
}

async function request<T>(path: string, data?: Record<string, string>): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    let response: Response;
    try {
      const session = auth ? (await auth.getSession()).data.session : null;
      if (auth && !session) throw new Error('Sign in to continue.');
      response = await fetch(base + '/api/v1' + path, {
        headers: { Accept: 'application/json', ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
        method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
        signal: controller.signal,
      });
    } catch {
      throw new Error(auth ? 'Could not connect. Sign in again if your session has ended.' : 'Could not reach the demo server. Make sure expo_api.py is running.');
    }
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
