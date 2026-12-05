// ============================================
// Lead types (Supabase tables: quotes, contacts, subscribers, bookings)
// AL-KABIR Construction Machinery Rentals
//
// The value lists below mirror the CHECK constraints in
// supabase/migrations/*_lead_tables.sql — change both together.
// ============================================

export const QUOTE_STATUSES = ["pending", "contacted", "quoted", "closed"] as const;
export const CONTACT_STATUSES = ["new", "in-progress", "resolved", "spam"] as const;
export const BOOKING_STATUSES = ["pending", "confirmed", "active", "completed", "cancelled"] as const;
export const INQUIRY_TYPES = ["rental", "quote", "service", "parts", "careers", "other"] as const;
export const EQUIPMENT_TYPES = ["generator", "compactor", "compressor", "concrete", "power-tool", "scaffolding", "other"] as const;
export const EQUIPMENT_CATEGORIES = [
  "Generators",
  "Compactors",
  "Air Compressors",
  "Concrete Equipment",
  "Power Tools",
  "Scaffolding",
  "Cleaning Equipment",
  "Pumps",
  "Ladders",
  "Landscaping",
  "Lighting",
  "Other",
] as const;

export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export type ContactStatus = (typeof CONTACT_STATUSES)[number];
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type InquiryType = (typeof INQUIRY_TYPES)[number];
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];

/** Result of a lead submission. `id` is set on success. */
export interface LeadResult {
  ok: boolean;
  id?: string;
  error?: string;
}

// Row shapes (snake_case, as stored) — for admin tooling / reporting.
interface RowBase {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface Quote extends RowBase {
  full_name: string;
  phone: string;
  equipment_category: EquipmentCategory;
  message: string | null;
  status: QuoteStatus;
  notes: string | null;
}

export interface Contact extends RowBase {
  name: string;
  email: string;
  phone: string;
  company: string | null;
  inquiry_type: InquiryType;
  equipment_type: EquipmentType | null;
  message: string;
  status: ContactStatus;
  responded_at: string | null;
  notes: string | null;
}

export interface Subscriber extends RowBase {
  email: string;
  source: string | null;
  is_active: boolean;
  unsubscribed_at: string | null;
}

export interface Booking extends RowBase {
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  company_name: string | null;
  equipment_id: string;
  equipment_name: string;
  start_date: string;
  end_date: string;
  delivery_location: string;
  special_requirements: string | null;
  status: BookingStatus;
  total_amount: number | null;
}

// Form inputs (camelCase, as the site's forms build them).
export interface CreateQuoteDTO {
  fullName: string;
  phone: string;
  equipmentCategory: EquipmentCategory;
  message?: string;
}

export interface CreateContactDTO {
  name: string;
  email: string;
  phone: string;
  company?: string;
  inquiryType: InquiryType;
  equipmentType?: EquipmentType;
  message: string;
}

export interface CreateSubscriberDTO {
  email: string;
  source?: string;
}

export interface CreateBookingDTO {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  companyName?: string;
  equipmentId: string;
  equipmentName: string;
  startDate: string;
  endDate: string;
  deliveryLocation: string;
  specialRequirements?: string;
}
