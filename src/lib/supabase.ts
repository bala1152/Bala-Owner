import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function cleanUrl(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/\/+$/, '');
}

function cleanKey(raw: string | undefined): string {
  return String(raw || '').trim();
}

function buildClient(url: string, anonKey: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

// Direct static property accesses so Vite replaces them cleanly during production builds
const buildTimeUrl = cleanUrl(import.meta.env.VITE_SUPABASE_URL);
const buildTimeAnonKey = cleanKey(
  import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
);

export let isSupabaseConfigured = Boolean(buildTimeUrl && buildTimeAnonKey);
export let supabase: SupabaseClient | null = isSupabaseConfigured
  ? buildClient(buildTimeUrl, buildTimeAnonKey)
  : null;

let initPromise: Promise<boolean> | null = null;

/**
 * Ensures the browser Supabase client is initialized.
 * Instant no-op when VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are available at build/dev time;
 * otherwise fetches strictly public { url, anonKey } from /api/config/supabase for runtime-env deployments.
 */
export async function ensureSupabaseReady(): Promise<boolean> {
  if (isSupabaseConfigured && supabase) {
    return true;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetch('/api/config/supabase', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!resp.ok) return false;
      const data = (await resp.json().catch(() => ({}))) as {
        configured?: boolean;
        url?: string;
        anonKey?: string;
      };
      const url = cleanUrl(data.url);
      const anonKey = cleanKey(data.anonKey);
      if (data.configured && url && anonKey) {
        supabase = buildClient(url, anonKey);
        isSupabaseConfigured = true;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  })();

  return initPromise;
}
