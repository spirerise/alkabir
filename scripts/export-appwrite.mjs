#!/usr/bin/env node
/**
 * One-off export of the legacy Appwrite form submissions (quotes, contacts,
 * subscribers, bookings) into local JSON files, ready to seed into Supabase
 * later with scripts/seed-supabase.mjs. Delete once Appwrite is retired.
 *
 *   node scripts/export-appwrite.mjs
 *
 * Reads from .env.local (or the environment):
 *   NEXT_PUBLIC_APPWRITE_ENDPOINT, NEXT_PUBLIC_APPWRITE_PROJECT_ID,
 *   NEXT_PUBLIC_APPWRITE_DATABASE_ID, APPWRITE_API_KEY (scope: documents.read / rows.read)
 *   NEXT_PUBLIC_APPWRITE_{QUOTES,CONTACTS,BOOKINGS,SUBSCRIBERS}_COLLECTION_ID (optional)
 *
 * Writes (personal data, gitignored):
 *   supabase/seed-data/private/<table>.json   rows in the Supabase table shape
 *   supabase/seed-data/private/raw/<table>.json  the untouched Appwrite documents
 *   supabase/seed-data/private/manifest.json  counts and every normalization made
 *
 * Rows use snake_case columns; each Appwrite $id maps to a fixed UUID, so
 * seeding is an idempotent upsert. Original timestamps, statuses and notes are
 * kept. Values the CHECK constraints in supabase/migrations would reject are
 * normalized and recorded in the manifest. Nothing personal is printed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "supabase/seed-data/private");

const envFile = join(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const env = process.env;
const endpoint = env.NEXT_PUBLIC_APPWRITE_ENDPOINT?.replace(/\/+$/, "");
const project = env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;
const database = env.NEXT_PUBLIC_APPWRITE_DATABASE_ID;
const appwriteKey = env.APPWRITE_API_KEY;

const missing = Object.entries({
  NEXT_PUBLIC_APPWRITE_ENDPOINT: endpoint,
  NEXT_PUBLIC_APPWRITE_PROJECT_ID: project,
  NEXT_PUBLIC_APPWRITE_DATABASE_ID: database,
  APPWRITE_API_KEY: appwriteKey,
}).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")} (set them in .env.local).`);
  process.exit(1);
}

/* ------------------------------------------------------------- appwrite */

const headers = { "X-Appwrite-Project": project, "X-Appwrite-Key": appwriteKey };
const q = (method, values, attribute) =>
  `queries[]=${encodeURIComponent(JSON.stringify(attribute ? { method, attribute, values } : { method, values }))}`;

async function get(path) {
  const res = await fetch(`${endpoint}${path}`, { headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(`GET ${path.split("?")[0]} → ${res.status} ${body.type ?? ""} ${body.message ?? ""}`.trim());
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** All documents of a collection (legacy Databases API, falling back to TablesDB). */
async function listAll(collectionId) {
  const db = encodeURIComponent(database);
  const id = encodeURIComponent(collectionId);
  const apis = [
    [`/databases/${db}/collections/${id}/documents`, "documents"],
    [`/tablesdb/${db}/tables/${id}/rows`, "rows"],
  ];
  let lastErr;
  for (const [path, field] of apis) {
    try {
      const out = [];
      let cursor;
      for (let page = 0; page < 1000; page++) {
        const qs = [q("limit", [100]), q("orderAsc", [], "$createdAt"), ...(cursor ? [q("cursorAfter", [cursor])] : [])].join("&");
        const res = await get(`${path}?${qs}`);
        out.push(...res[field]);
        if (res[field].length < 100) break;
        cursor = res[field][res[field].length - 1].$id;
      }
      return out;
    } catch (err) {
      lastErr = err;
      if (err.status !== 404) throw err;
    }
  }
  throw lastErr;
}

/* -------------------------------------------------------------- mapping */

/** Appwrite $id → stable UUID (name-based, v5 layout) so re-runs upsert the same row. */
function uuidFor(table, appwriteId) {
  const h = createHash("sha1").update(`alkabir:${table}:${appwriteId}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// Must match the CHECK constraints in supabase/migrations/20261204000000_lead_tables.sql.
const EQUIPMENT_CATEGORIES = ["Generators", "Compactors", "Air Compressors", "Concrete Equipment", "Power Tools", "Scaffolding", "Cleaning Equipment", "Pumps", "Ladders", "Landscaping", "Lighting", "Other"];
const INQUIRY_TYPES = ["rental", "quote", "service", "parts", "careers", "other"];
const EQUIPMENT_TYPES = ["generator", "compactor", "compressor", "concrete", "power-tool", "scaffolding", "other"];
const QUOTE_STATUSES = ["pending", "contacted", "quoted", "closed"];
const CONTACT_STATUSES = ["new", "in-progress", "resolved", "spam"];
const BOOKING_STATUSES = ["pending", "confirmed", "active", "completed", "cancelled"];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function makeCtx(table) {
  const issues = new Map();
  const note = (msg) => issues.set(msg, (issues.get(msg) ?? 0) + 1);
  const str = (v, max, field) => {
    if (v === null || v === undefined) return null;
    let s = String(v).trim();
    if (s === "") return null;
    if (s.length > max) {
      note(`${field}: truncated to ${max} chars`);
      s = s.slice(0, max);
    }
    return s;
  };
  const oneOf = (v, allowed, fallback, field) => {
    if (v === null || v === undefined || v === "") return fallback;
    const s = String(v).trim();
    const hit = allowed.find((a) => a.toLowerCase() === s.toLowerCase().replace(/_/g, "-"));
    if (hit) return hit;
    note(`${field}: unknown value → ${fallback ?? "null"}`);
    return fallback;
  };
  const phone = (v) => str(String(v ?? "").replace(/[\s\-().]/g, ""), 20, "phone");
  const ts = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const date = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString().slice(0, 10) : null);
  const base = (d) => ({ id: uuidFor(table, d.$id), created_at: ts(d.$createdAt), updated_at: ts(d.$updatedAt) });
  return { issues, note, str, oneOf, phone, ts, date, base };
}

const TABLES = [
  {
    table: "quotes",
    collection: env.NEXT_PUBLIC_APPWRITE_QUOTES_COLLECTION_ID || "quotes",
    map: (d, c) => {
      const row = {
        ...c.base(d),
        full_name: c.str(d.fullName, 120, "full_name"),
        phone: c.phone(d.phone),
        equipment_category: c.oneOf(d.equipmentCategory, EQUIPMENT_CATEGORIES, "Other", "equipment_category"),
        message: c.str(d.message, 4000, "message"),
        status: c.oneOf(d.status, QUOTE_STATUSES, "pending", "status"),
        notes: c.str(d.notes, 100000, "notes"),
      };
      return row.full_name && row.phone ? row : (c.note("skipped: missing name or phone"), null);
    },
  },
  {
    table: "contacts",
    collection: env.NEXT_PUBLIC_APPWRITE_CONTACTS_COLLECTION_ID || "contacts",
    map: (d, c) => {
      const email = c.str(d.email, 254, "email");
      const row = {
        ...c.base(d),
        name: c.str(d.name, 120, "name"),
        email,
        phone: c.phone(d.phone),
        company: c.str(d.company, 160, "company"),
        inquiry_type: c.oneOf(d.inquiryType, INQUIRY_TYPES, "other", "inquiry_type"),
        equipment_type: c.oneOf(d.equipmentType, EQUIPMENT_TYPES, null, "equipment_type"),
        message: c.str(d.message, 4000, "message"),
        status: c.oneOf(d.status, CONTACT_STATUSES, "new", "status"),
        responded_at: c.ts(d.respondedAt),
        notes: c.str(d.notes, 100000, "notes"),
      };
      if (!row.name || !row.phone || !row.message || !email || !EMAIL_RE.test(email)) {
        c.note("skipped: missing name/phone/message or invalid email");
        return null;
      }
      return row;
    },
  },
  {
    table: "subscribers",
    collection: env.NEXT_PUBLIC_APPWRITE_SUBSCRIBERS_COLLECTION_ID || "subscribers",
    map: (d, c) => {
      const email = c.str(d.email, 254, "email")?.toLowerCase();
      if (!email || !EMAIL_RE.test(email)) return (c.note("skipped: invalid email"), null);
      const active = d.isActive !== false;
      return {
        ...c.base(d),
        email,
        source: c.str(d.source, 200, "source"),
        is_active: active,
        unsubscribed_at: active ? null : c.ts(d.unsubscribedAt),
      };
    },
    // subscribers has a unique index on lower(email): keep the newest row per address.
    dedupe: (rows, c) => {
      const byEmail = new Map();
      for (const r of rows) {
        const prev = byEmail.get(r.email);
        if (prev) c.note("skipped: duplicate email (kept newest)");
        if (!prev || (r.updated_at ?? "") > (prev.updated_at ?? "")) byEmail.set(r.email, r);
      }
      return [...byEmail.values()];
    },
  },
  {
    table: "bookings",
    collection: env.NEXT_PUBLIC_APPWRITE_BOOKINGS_COLLECTION_ID || "bookings",
    map: (d, c) => {
      const email = c.str(d.customerEmail, 254, "customer_email");
      const row = {
        ...c.base(d),
        customer_name: c.str(d.customerName, 120, "customer_name"),
        customer_email: email,
        customer_phone: c.phone(d.customerPhone),
        company_name: c.str(d.companyName, 160, "company_name"),
        equipment_id: c.str(d.equipmentId, 120, "equipment_id"),
        equipment_name: c.str(d.equipmentName, 200, "equipment_name"),
        start_date: c.date(d.startDate),
        end_date: c.date(d.endDate),
        delivery_location: c.str(d.deliveryLocation, 300, "delivery_location"),
        special_requirements: c.str(d.specialRequirements, 4000, "special_requirements"),
        status: c.oneOf(d.status, BOOKING_STATUSES, "pending", "status"),
        total_amount: typeof d.totalAmount === "number" ? d.totalAmount : null,
      };
      const required = ["customer_name", "customer_phone", "equipment_id", "equipment_name", "start_date", "end_date", "delivery_location"];
      if (required.some((k) => !row[k]) || !email || !EMAIL_RE.test(email)) {
        c.note("skipped: missing required field or invalid email");
        return null;
      }
      if (row.end_date < row.start_date) {
        c.note("end_date before start_date → swapped");
        [row.start_date, row.end_date] = [row.end_date, row.start_date];
      }
      return row;
    },
  },
];

/* ------------------------------------------------------------------ run */

mkdirSync(join(outDir, "raw"), { recursive: true });
const manifest = { exportedAt: new Date().toISOString(), source: { endpoint, project, database }, tables: {} };
let failures = 0;
console.log(`Appwrite ${project}/${database} → ${outDir.slice(root.length + 1)}/\n`);

for (const spec of TABLES) {
  const label = spec.table.padEnd(12);
  const c = makeCtx(spec.table);
  try {
    let docs;
    try {
      docs = await listAll(spec.collection);
    } catch (err) {
      if (err.status === 404) {
        manifest.tables[spec.table] = { collection: spec.collection, missing: true };
        console.log(`[${label}] collection "${spec.collection}" not found — skipped`);
        continue;
      }
      throw err;
    }
    let rows = docs.map((d) => spec.map(d, c)).filter(Boolean);
    for (const r of rows) for (const k of ["created_at", "updated_at"]) if (!r[k]) delete r[k];
    if (spec.dedupe) rows = spec.dedupe(rows, c);

    writeFileSync(join(outDir, "raw", `${spec.table}.json`), JSON.stringify(docs, null, 2) + "\n");
    writeFileSync(join(outDir, `${spec.table}.json`), JSON.stringify(rows, null, 2) + "\n");
    manifest.tables[spec.table] = {
      collection: spec.collection,
      exported: docs.length,
      rows: rows.length,
      file: `supabase/seed-data/private/${spec.table}.json`,
      issues: Object.fromEntries(c.issues),
    };
    console.log(`[${label}] ${docs.length} documents → ${rows.length} rows`);
    for (const [msg, n] of c.issues) console.log(`               ${n}× ${msg}`);
  } catch (err) {
    failures++;
    manifest.tables[spec.table] = { collection: spec.collection, error: err.message };
    console.error(`[${label}] FAILED: ${err.message}`);
  }
}

writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(failures ? `\n${failures} table(s) failed.` : "\nDone. Seed later with: node scripts/seed-supabase.mjs");
process.exit(failures ? 1 : 0);
