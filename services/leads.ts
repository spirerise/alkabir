"use server";

/**
 * Lead submissions (quotes, contacts, subscribers, bookings) → Supabase.
 *
 * Server actions, so the forms keep calling a plain async function while the
 * insert and validation run on the server. Rows are inserted with the
 * publishable (anon) key: RLS lets anyone insert a NEW lead and nobody read
 * one back, so ids are generated here instead of returned by the database.
 * Submitted values are never logged.
 */
import { z } from "zod";

import { publicClient } from "@/lib/supabase/public";

import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_TYPES,
  INQUIRY_TYPES,
  type CreateBookingDTO,
  type CreateContactDTO,
  type CreateQuoteDTO,
  type CreateSubscriberDTO,
  type LeadResult,
} from "./types";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optText = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s\-().]/g, ""))
  .refine((v) => /^(\+?971|0)?5[0-9]{8}$/.test(v), "Invalid UAE mobile number");
const email = z.string().trim().max(254).pipe(z.email());
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}/).transform((v) => v.slice(0, 10));

const quoteSchema = z.object({
  fullName: text(2, 120),
  phone,
  equipmentCategory: z.enum(EQUIPMENT_CATEGORIES),
  message: optText(4000),
});

const contactSchema = z.object({
  name: text(2, 120),
  email,
  phone,
  company: optText(160),
  inquiryType: z.enum(INQUIRY_TYPES),
  equipmentType: z.preprocess(blank, z.enum(EQUIPMENT_TYPES).optional()),
  message: text(10, 4000),
});

const subscriberSchema = z.object({
  email,
  source: optText(200),
});

const bookingSchema = z.object({
  customerName: text(2, 120),
  customerEmail: email,
  customerPhone: phone,
  companyName: optText(160),
  equipmentId: text(1, 120),
  equipmentName: text(1, 200),
  startDate: date,
  endDate: date,
  deliveryLocation: text(2, 300),
  specialRequirements: optText(4000),
});

const INVALID: LeadResult = { ok: false, error: "Please check the form and try again." };
const FAILED: LeadResult = { ok: false, error: "We could not send your request. Please try again or call us directly." };

async function insert(table: string, row: Record<string, unknown>): Promise<LeadResult & { duplicate?: boolean }> {
  const id = crypto.randomUUID();
  const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== ""));
  try {
    const { error } = await publicClient().from(table).insert({ id, ...clean });
    if (!error) return { ok: true, id };
    if (error.code === "23505") return { ok: false, duplicate: true, error: "Already exists." };
    console.error(`[leads] insert into ${table} failed: ${error.code}`);
  } catch (err) {
    console.error(`[leads] insert into ${table} failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
  return FAILED;
}

/** Get Quote form. */
export async function submitQuote(input: CreateQuoteDTO): Promise<LeadResult> {
  const p = quoteSchema.safeParse(input);
  if (!p.success) return INVALID;
  const d = p.data;
  return insert("quotes", {
    full_name: d.fullName,
    phone: d.phone,
    equipment_category: d.equipmentCategory,
    message: d.message,
  });
}

/** Contact form. */
export async function submitContact(input: CreateContactDTO): Promise<LeadResult> {
  const p = contactSchema.safeParse(input);
  if (!p.success) return INVALID;
  const d = p.data;
  return insert("contacts", {
    name: d.name,
    email: d.email,
    phone: d.phone,
    company: d.company,
    inquiry_type: d.inquiryType,
    equipment_type: d.equipmentType,
    message: d.message,
  });
}

/**
 * Newsletter signup. A repeat signup reports success without revealing whether
 * the address was already on the list (the anon key cannot read subscribers).
 */
export async function subscribe(input: CreateSubscriberDTO): Promise<LeadResult> {
  const p = subscriberSchema.safeParse(input);
  if (!p.success) return INVALID;
  const res = await insert("subscribers", { email: p.data.email.toLowerCase(), source: p.data.source });
  return res.duplicate ? { ok: true } : res;
}

/** Equipment booking request. */
export async function submitBooking(input: CreateBookingDTO): Promise<LeadResult> {
  const p = bookingSchema.safeParse(input);
  if (!p.success || p.data.endDate < p.data.startDate) return INVALID;
  const d = p.data;
  return insert("bookings", {
    customer_name: d.customerName,
    customer_email: d.customerEmail,
    customer_phone: d.customerPhone,
    company_name: d.companyName,
    equipment_id: d.equipmentId,
    equipment_name: d.equipmentName,
    start_date: d.startDate,
    end_date: d.endDate,
    delivery_location: d.deliveryLocation,
    special_requirements: d.specialRequirements,
  });
}
