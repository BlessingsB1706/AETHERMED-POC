/**
 * Front-end error monitoring. Production: errors go to public.client_errors via log_client_error()
 * (signed-in users only, 30/hour/user, URL query strings stripped server-side). Demo: console only.
 */
import { APP_MODE } from './config';
import { supabase } from './supabase';

export const RELEASE = `aethermed@${import.meta.env.MODE}`;
const recent = new Map<string, number>();

export function reportError(err: unknown, context = '') {
  const e = err instanceof Error ? err : new Error(String(err));
  const message = `${context ? `[${context}] ` : ''}${e.name}: ${e.message}`.slice(0, 1000);
  const now = Date.now();
  if ((recent.get(message) ?? 0) > now - 60_000) return; // same error within a minute: skip
  recent.set(message, now);
  console.error(message, e);
  if (APP_MODE !== 'live' || !supabase) return;
  void supabase.rpc('log_client_error', {
    p_message: message, p_stack: e.stack ?? null, p_url: window.location.href, p_release: RELEASE, p_user_agent: navigator.userAgent,
  }).then(() => undefined, () => undefined); // never let monitoring itself throw
}

let installed = false;
export function installErrorReporting() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message, 'window'));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason, 'promise'));
}
