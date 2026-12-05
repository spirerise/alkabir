/**
 * Supabase configuration.
 *
 * NEXT_PUBLIC_* values are public by design. Access control comes from Row
 * Level Security (supabase/migrations), not from keeping these values secret:
 * the publishable key may only INSERT new leads, never read them back.
 */

function required(name: string, value: string | undefined): string {
  if (!value || value.trim() === "") {
    throw new Error(`[supabase] Missing environment variable ${name}. Copy .env.example to .env.local and fill it in.`);
  }
  return value.trim().replace(/\/+$/, "");
}

/** Resolved lazily so pages that never submit a form still build without Supabase configured. */
export function supabaseEnv() {
  return {
    url: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    publishableKey: required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  } as const;
}
