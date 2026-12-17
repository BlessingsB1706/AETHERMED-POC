import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { APP_MODE, SUPABASE_ANON_KEY, SUPABASE_URL } from './config';

/** Exists only in live mode. Demo mode never creates a client or makes a network call. */
export const supabase: SupabaseClient | null =
  APP_MODE === 'live' ? createClient(SUPABASE_URL as string, SUPABASE_ANON_KEY as string, { auth: { persistSession: true, detectSessionInUrl: true } }) : null;

export function requireSupabase(): SupabaseClient {
  if (!supabase) throw new Error('Supabase is not configured (live mode only).');
  return supabase;
}
