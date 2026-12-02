import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** null when the build has no Supabase config (offline development). */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } })
    : null;

export const oauthProviders = (import.meta.env.VITE_AUTH_PROVIDERS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s): s is 'google' | 'discord' => s === 'google' || s === 'discord');

export interface Profile {
  id: string;
  username: string;
  money: number;
  xp: number;
  level: number;
}

export async function fetchProfile(userId: string): Promise<Profile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('profiles').select('id, username, money, xp, level').eq('id', userId).maybeSingle();
  if (error) { console.warn('profile fetch failed', error.message); return null; }
  return data as Profile | null;
}

/** true / false, or null if the check itself failed (e.g. migration not applied yet). */
export async function usernameAvailable(name: string): Promise<boolean | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('username_available', { name });
  if (error) { console.warn('username check failed', error.message); return null; }
  return data as boolean;
}

/** Usernames: 3–20 letters (Bangla or English), digits or underscore. */
export const USERNAME_RE = /^[\p{L}\p{M}\p{N}_]{3,20}$/u;

/** Translate Supabase auth errors into Bangla for players. */
export function authErrorBn(err: { message?: string; code?: string; status?: number } | null | undefined): string {
  const m = (err?.message ?? '').toLowerCase();
  const code = err?.code ?? '';
  if (code === 'invalid_credentials' || m.includes('invalid login')) return 'ইমেইল বা পাসওয়ার্ড ভুল।';
  if (code === 'email_not_confirmed' || m.includes('not confirmed')) return 'ইমেইল এখনো যাচাই হয়নি।';
  if (code === 'user_already_exists' || m.includes('already registered')) return 'এই ইমেইলে আগেই অ্যাকাউন্ট আছে — লগইন করুন।';
  if (code === 'weak_password' || m.includes('password should')) return 'পাসওয়ার্ড অন্তত ৮ অক্ষরের হতে হবে।';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || m.includes('rate limit')) return 'অনেকবার চেষ্টা হয়েছে — কিছুক্ষণ পরে আবার চেষ্টা করুন।';
  if (code === 'otp_expired' || m.includes('expired') || m.includes('invalid otp') || m.includes('token has expired')) return 'কোডটি ভুল বা মেয়াদ শেষ — নতুন কোড চান।';
  if (code === 'validation_failed' || m.includes('invalid email') || m.includes('unable to validate email')) return 'ইমেইল ঠিকানাটি সঠিক নয়।';
  if (m.includes('failed to fetch') || m.includes('network')) return 'ইন্টারনেট সংযোগ নেই বা সার্ভারে পৌঁছানো যাচ্ছে না।';
  if (m.includes('database error')) return 'সার্ভারে সমস্যা (ডাটাবেস) — একটু পরে চেষ্টা করুন।';
  return 'কিছু একটা সমস্যা হয়েছে: ' + (err?.message ?? 'অজানা');
}
