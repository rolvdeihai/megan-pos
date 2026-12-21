import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

// In the browser, every request carries a short-lived token from
// /api/auth/supabase-token when someone is logged in, so RLS can limit it to
// their own restaurant. Logged-out visitors (public restaurant pages) and
// server code fall back to the anon key, which RLS only lets read public data.
let cachedToken: { token: string | null; expiresAt: number } | null = null;
let pendingToken: Promise<string | null> | null = null;

const ANON_RECHECK_SECONDS = 30;
const REFRESH_MARGIN_SECONDS = 60;

async function getAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.expiresAt - REFRESH_MARGIN_SECONDS > now) {
    return cachedToken.token;
  }

  if (!pendingToken) {
    pendingToken = fetch('/api/auth/supabase-token', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (res) => {
        const data = res.ok ? await res.json() : { token: null };
        cachedToken = data.token
          ? { token: data.token, expiresAt: Number(data.expiresAt) || now + 300 }
          : { token: null, expiresAt: now + ANON_RECHECK_SECONDS + REFRESH_MARGIN_SECONDS };
        return cachedToken.token;
      })
      .catch(() => null)
      .finally(() => {
        pendingToken = null;
      });
  }
  return pendingToken;
}

/** Forget the cached token, e.g. right after logging in or out. */
export function resetSupabaseToken() {
  cachedToken = null;
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  accessToken: getAccessToken,
});

export type Database = {
  // Types akan di-generate oleh Supabase CLI
};
