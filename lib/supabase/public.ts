/**
 * Anonymous Supabase client: only what Row Level Security allows the public to
 * do (submit leads). Holds no session, so one module-level instance is shared.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { supabaseEnv } from "./env";

let client: SupabaseClient | undefined;

export function publicClient(): SupabaseClient {
  if (!client) {
    const { url, publishableKey } = supabaseEnv();
    client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}
