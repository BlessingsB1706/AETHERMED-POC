/**
 * App mode.
 *  - demo (default): the POC. Role-picker login, mock data, canned AI. Nothing leaves the browser.
 *  - live: VITE_DEMO_MODE=false plus VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. Real accounts and data.
 * The anon key is public by design (row-level security protects the data). Never put the service-role key here.
 */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE !== 'false';
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || undefined;
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || undefined;

export type AppMode = 'demo' | 'live' | 'misconfigured';
export const APP_MODE: AppMode = DEMO_MODE ? 'demo' : SUPABASE_URL && SUPABASE_ANON_KEY ? 'live' : 'misconfigured';
