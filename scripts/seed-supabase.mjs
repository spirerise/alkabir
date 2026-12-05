#!/usr/bin/env node
/**
 * Seed the JSON written by scripts/export-appwrite.mjs into Supabase.
 *
 *   node scripts/seed-supabase.mjs [--dry-run]
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (service role: writes
 * created_at / status / notes, which the public key's RLS policy forbids) in
 * .env.local, and the tables from supabase/migrations applied. Upserts on id,
 * so re-running never duplicates rows.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "supabase/seed-data/private");
const dryRun = process.argv.includes("--dry-run");
const TABLES = ["quotes", "contacts", "subscribers", "bookings"];

const envFile = join(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!dryRun && (!url || !key)) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY (set them in .env.local).");
  process.exit(1);
}

const supabase = dryRun ? null : createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
let failures = 0;

for (const table of TABLES) {
  const label = table.padEnd(12);
  const file = join(dataDir, `${table}.json`);
  if (!existsSync(file)) {
    console.log(`[${label}] no ${file.slice(root.length + 1)} — skipped`);
    continue;
  }
  const rows = JSON.parse(readFileSync(file, "utf8"));
  if (dryRun) {
    console.log(`[${label}] ${rows.length} rows would be upserted`);
    continue;
  }
  try {
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + 500), { onConflict: "id" });
      if (error) throw new Error(`${error.code} ${error.message}`);
    }
    const { count } = await supabase.from(table).select("id", { count: "exact", head: true });
    console.log(`[${label}] ${rows.length} rows upserted (table now has ${count})`);
  } catch (err) {
    failures++;
    console.error(`[${label}] FAILED: ${err.message}`);
  }
}

process.exit(failures ? 1 : 0);
