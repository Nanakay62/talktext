import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseEnv() !== null;
}

/**
 * Lazily creates the Supabase client only when extra-phone mode is used.
 * Never throws when env vars are missing so one-phone mode stays offline-safe.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const env = getSupabaseEnv();
  if (!env) return null;

  cachedClient = createClient(env.url, env.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
  return cachedClient;
}

export async function ensureAnonymousAuth(): Promise<{
  client: SupabaseClient;
  userId: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      'Extra phones are not configured yet (Supabase environment variables missing). One-phone captions still work normally.'
    );
  }

  const { data: sessionData, error: sessionError } =
    await client.auth.getSession();
  if (sessionError) {
    throw new Error(
      `Could not reach the room service (${sessionError.message}). One-phone captions still work normally.`
    );
  }

  let session = sessionData.session;
  if (!session) {
    const { data: signInData, error: signInError } =
      await client.auth.signInAnonymously();
    if (signInError || !signInData.session) {
      throw new Error(
        signInError?.message ||
          'Anonymous sign-in failed. Make sure Anonymous Sign-Ins are enabled in Supabase.'
      );
    }
    session = signInData.session;
  }

  await client.realtime.setAuth(session.access_token);
  return { client, userId: session.user.id };
}
