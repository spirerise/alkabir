-- Lead tables for form submissions (replaces the Appwrite collections
-- quotes / contacts / subscribers / bookings).
--
-- Access model: the site inserts with the publishable (anon) key. RLS allows
-- anyone to INSERT a fresh lead (default status, no staff fields) and nobody to
-- SELECT/UPDATE/DELETE through the Data API. Staff read leads in the Supabase
-- dashboard (or with the service-role key, which bypasses RLS).

create schema if not exists private;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ------------------------------------------------------------------ quotes
create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  full_name varchar(120) not null,
  phone varchar(20) not null,
  equipment_category text not null check (equipment_category in (
    'Generators', 'Compactors', 'Air Compressors', 'Concrete Equipment', 'Power Tools', 'Scaffolding',
    'Cleaning Equipment', 'Pumps', 'Ladders', 'Landscaping', 'Lighting', 'Other')),
  message varchar(4000),
  status text not null default 'pending' check (status in ('pending', 'contacted', 'quoted', 'closed')),
  notes text
);

create index quotes_created_at_idx on public.quotes (created_at desc);
create index quotes_status_idx on public.quotes (status);

-- ---------------------------------------------------------------- contacts
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name varchar(120) not null,
  email varchar(254) not null check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  phone varchar(20) not null,
  company varchar(160),
  inquiry_type text not null check (inquiry_type in ('rental', 'quote', 'service', 'parts', 'careers', 'other')),
  equipment_type text check (equipment_type in ('generator', 'compactor', 'compressor', 'concrete', 'power-tool', 'scaffolding', 'other')),
  message varchar(4000) not null,
  status text not null default 'new' check (status in ('new', 'in-progress', 'resolved', 'spam')),
  responded_at timestamptz,
  notes text
);

create index contacts_created_at_idx on public.contacts (created_at desc);
create index contacts_status_idx on public.contacts (status);

-- ------------------------------------------------------------- subscribers
create table public.subscribers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email varchar(254) not null check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  source varchar(200),
  is_active boolean not null default true,
  unsubscribed_at timestamptz
);

create unique index subscribers_email_key on public.subscribers (lower(email));

-- ---------------------------------------------------------------- bookings
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  customer_name varchar(120) not null,
  customer_email varchar(254) not null check (customer_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  customer_phone varchar(20) not null,
  company_name varchar(160),
  equipment_id varchar(120) not null,
  equipment_name varchar(200) not null,
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  delivery_location varchar(300) not null,
  special_requirements varchar(4000),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'active', 'completed', 'cancelled')),
  total_amount numeric(12, 2)
);

create index bookings_created_at_idx on public.bookings (created_at desc);
create index bookings_status_idx on public.bookings (status);
create index bookings_customer_email_idx on public.bookings (customer_email);

-- ------------------------------------------------- updated_at + RLS (all)
create trigger quotes_set_updated_at before update on public.quotes
  for each row execute function private.set_updated_at();
create trigger contacts_set_updated_at before update on public.contacts
  for each row execute function private.set_updated_at();
create trigger subscribers_set_updated_at before update on public.subscribers
  for each row execute function private.set_updated_at();
create trigger bookings_set_updated_at before update on public.bookings
  for each row execute function private.set_updated_at();

alter table public.quotes enable row level security;
alter table public.contacts enable row level security;
alter table public.subscribers enable row level security;
alter table public.bookings enable row level security;

create policy "anyone submits a new quote" on public.quotes
  for insert to anon, authenticated
  with check (status = 'pending' and notes is null);

create policy "anyone submits a new contact" on public.contacts
  for insert to anon, authenticated
  with check (status = 'new' and notes is null and responded_at is null);

create policy "anyone subscribes" on public.subscribers
  for insert to anon, authenticated
  with check (is_active and unsubscribed_at is null);

create policy "anyone requests a booking" on public.bookings
  for insert to anon, authenticated
  with check (status = 'pending' and total_amount is null);

-- No select/update/delete policies: the Data API cannot read or change leads
-- with the publishable key. Column privileges keep anon to insert-only too.
revoke all on public.quotes, public.contacts, public.subscribers, public.bookings from anon, authenticated;
grant insert on public.quotes, public.contacts, public.subscribers, public.bookings to anon, authenticated;
