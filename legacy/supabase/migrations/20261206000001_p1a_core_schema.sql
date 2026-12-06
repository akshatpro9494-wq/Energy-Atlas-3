-- WattWise P1A — Core Relational Schema (M04)
-- Software-only electricity awareness and optimization platform.
-- Designed for Supabase PostgreSQL with Row-Level Security enabled in migration 000002.
-- Extensible anchor: future appliance_inventory, scenarios, recommendations, and goals
-- will reference public.sites(id).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Shared timestamp trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. profiles (minimal user account metadata; no unnecessary student PII)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(trim(display_name)) <= 120),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Automatically provision a minimal profile row when a new auth user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), '');
  if v_name is not null and char_length(v_name) > 120 then
    v_name := left(v_name, 120);
  end if;

  insert into public.profiles (id, display_name)
  values (new.id, v_name)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 2. sites (households or schools — primary workspace boundary)
-- ---------------------------------------------------------------------------
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete restrict,
  name text not null check (char_length(trim(name)) between 1 and 120),
  site_type text not null check (site_type in ('household', 'school')),
  currency_code text not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  default_rate_per_kwh numeric(12, 4) not null default 7.0000
    check (default_rate_per_kwh >= 0 and default_rate_per_kwh <= 10000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_sites_owner_id on public.sites (owner_id);

create trigger trg_sites_updated_at
  before update on public.sites
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. site_members (explicit workspace membership & RBAC roles)
-- ---------------------------------------------------------------------------
create table if not exists public.site_members (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (site_id, user_id)
);

create index if not exists idx_site_members_user_id on public.site_members (user_id);
create index if not exists idx_site_members_site_id_role on public.site_members (site_id, role);

create trigger trg_site_members_updated_at
  before update on public.site_members
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. site_profiles (minimal operational schedule context)
-- ---------------------------------------------------------------------------
create table if not exists public.site_profiles (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null unique references public.sites (id) on delete cascade,
  operating_days_per_week smallint check (operating_days_per_week is null or (operating_days_per_week between 1 and 7)),
  schedule_notes text check (schedule_notes is null or char_length(schedule_notes) <= 500),
  holiday_notes text check (holiday_notes is null or char_length(holiday_notes) <= 500),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_site_profiles_updated_at
  before update on public.site_profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. usage_records (manual or CSV-imported billing periods; inclusive dates)
-- ---------------------------------------------------------------------------
create table if not exists public.usage_records (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  consumption_kwh numeric(14, 4) not null
    check (consumption_kwh >= 0 and consumption_kwh <= 100000000),
  actual_cost_inr numeric(14, 2)
    check (actual_cost_inr is null or (actual_cost_inr >= 0 and actual_cost_inr <= 1000000000)),
  source text not null default 'manual'
    check (source in ('manual', 'csv_import', 'onboarding')),
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint chk_usage_records_valid_period check (period_end >= period_start),
  constraint uq_usage_records_site_period unique (site_id, period_start, period_end)
);

create index if not exists idx_usage_records_site_dates
  on public.usage_records (site_id, period_start desc, period_end desc);

create trigger trg_usage_records_updated_at
  before update on public.usage_records
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. tariffs (flat rate or incremental progressive slab configurations)
-- ---------------------------------------------------------------------------
create table if not exists public.tariffs (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  tariff_type text not null check (tariff_type in ('flat', 'progressive_slab')),
  flat_rate_per_kwh numeric(12, 4) not null default 7.0000
    check (flat_rate_per_kwh >= 0 and flat_rate_per_kwh <= 10000),
  fixed_charge_inr numeric(12, 2) not null default 0.00
    check (fixed_charge_inr >= 0 and fixed_charge_inr <= 1000000),
  is_active boolean not null default true,
  is_illustrative boolean not null default true,
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_tariffs_site_id on public.tariffs (site_id);
create unique index if not exists uq_tariffs_one_active_per_site
  on public.tariffs (site_id)
  where is_active = true;

create trigger trg_tariffs_updated_at
  before update on public.tariffs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 7. tariff_slabs (incremental consumption tiers belonging to a tariff)
-- ---------------------------------------------------------------------------
create table if not exists public.tariff_slabs (
  id uuid primary key default gen_random_uuid(),
  tariff_id uuid not null references public.tariffs (id) on delete cascade,
  slab_order integer not null check (slab_order >= 0),
  min_kwh numeric(14, 4) not null check (min_kwh >= 0),
  max_kwh numeric(14, 4),
  rate_per_kwh numeric(12, 4) not null check (rate_per_kwh >= 0 and rate_per_kwh <= 10000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint chk_tariff_slab_bounds check (max_kwh is null or max_kwh > min_kwh),
  constraint uq_tariff_slabs_order unique (tariff_id, slab_order)
);

create index if not exists idx_tariff_slabs_tariff_id
  on public.tariff_slabs (tariff_id, slab_order);

create trigger trg_tariff_slabs_updated_at
  before update on public.tariff_slabs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 8. emission_factors (provenance-tracked kg CO2e/kWh per workspace)
-- ---------------------------------------------------------------------------
create table if not exists public.emission_factors (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  value_kg_co2e_per_kwh numeric(10, 6) not null
    check (value_kg_co2e_per_kwh >= 0 and value_kg_co2e_per_kwh <= 10),
  unit text not null default 'kg CO2e/kWh' check (char_length(trim(unit)) between 1 and 40),
  region text not null default 'Illustrative baseline' check (char_length(trim(region)) between 1 and 120),
  reference_year smallint not null default 2024 check (reference_year between 1990 and 2100),
  source_name text not null default 'Illustrative example factor (verify official grid data)'
    check (char_length(trim(source_name)) between 1 and 200),
  source_url text check (
    source_url is null
    or source_url = ''
    or source_url ~* '^https?://'
  ),
  provenance_status text not null default 'illustrative'
    check (provenance_status in ('illustrative', 'sourced')),
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_emission_factors_site_id on public.emission_factors (site_id);
create unique index if not exists uq_emission_factors_one_active_per_site
  on public.emission_factors (site_id)
  where is_active = true;

create trigger trg_emission_factors_updated_at
  before update on public.emission_factors
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 9. calendar_events (holidays, exams, occupancy shifts for context)
-- ---------------------------------------------------------------------------
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  event_type text not null default 'other'
    check (event_type in ('holiday', 'exam', 'vacation', 'weather', 'schedule_change', 'other')),
  start_date date not null,
  end_date date not null,
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint chk_calendar_events_valid_dates check (end_date >= start_date)
);

create index if not exists idx_calendar_events_site_dates
  on public.calendar_events (site_id, start_date desc, end_date desc);

create trigger trg_calendar_events_updated_at
  before update on public.calendar_events
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 10. anomalies (persisted statistical investigation statuses & notes)
-- ---------------------------------------------------------------------------
create table if not exists public.anomalies (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  usage_record_id uuid not null unique references public.usage_records (id) on delete cascade,
  classification text not null check (
    classification in (
      'higher_than_expected',
      'lower_than_expected',
      'ordinary_variation',
      'insufficient_data'
    )
  ),
  baseline_median_daily_kwh numeric(14, 4) check (baseline_median_daily_kwh is null or baseline_median_daily_kwh >= 0),
  baseline_mad_daily_kwh numeric(14, 4) check (baseline_mad_daily_kwh is null or baseline_mad_daily_kwh >= 0),
  deviation_percent numeric(10, 4),
  modified_z_score numeric(10, 4),
  comparable_count integer not null default 0 check (comparable_count >= 0),
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  user_note text check (user_note is null or char_length(user_note) <= 500),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_anomalies_site_status
  on public.anomalies (site_id, status);

create trigger trg_anomalies_updated_at
  before update on public.anomalies
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Atomic workspace creation RPC (creates site + owner membership + defaults)
-- Real workspaces ALWAYS start empty unless the user passes an initial record.
-- ---------------------------------------------------------------------------
create or replace function public.create_site_with_owner(
  p_name text,
  p_site_type text,
  p_default_rate_per_kwh numeric default 7.0,
  p_operating_days_per_week smallint default null,
  p_schedule_notes text default null,
  p_holiday_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_site_id uuid;
  v_clean_name text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  v_clean_name := trim(coalesce(p_name, ''));
  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 120 then
    raise exception 'Workspace name must be between 1 and 120 characters';
  end if;

  if p_site_type not in ('household', 'school') then
    raise exception 'Invalid workspace type';
  end if;

  if p_default_rate_per_kwh is null or p_default_rate_per_kwh < 0 or p_default_rate_per_kwh > 10000 then
    raise exception 'Default electricity rate must be between 0 and 10000';
  end if;

  insert into public.profiles (id)
  values (v_uid)
  on conflict (id) do nothing;

  insert into public.sites (owner_id, name, site_type, currency_code, default_rate_per_kwh)
  values (v_uid, v_clean_name, p_site_type, 'INR', p_default_rate_per_kwh)
  returning id into v_site_id;

  insert into public.site_members (site_id, user_id, role)
  values (v_site_id, v_uid, 'owner');

  insert into public.site_profiles (site_id, operating_days_per_week, schedule_notes, holiday_notes)
  values (
    v_site_id,
    p_operating_days_per_week,
    nullif(trim(coalesce(p_schedule_notes, '')), ''),
    nullif(trim(coalesce(p_holiday_notes, '')), '')
  );

  insert into public.tariffs (
    site_id,
    name,
    tariff_type,
    flat_rate_per_kwh,
    fixed_charge_inr,
    is_active,
    is_illustrative,
    notes
  )
  values (
    v_site_id,
    'Default flat rate (illustrative)',
    'flat',
    p_default_rate_per_kwh,
    0,
    true,
    true,
    'Illustrative flat rate default. Replace with your electricity provider tariff schedule.'
  );

  insert into public.emission_factors (
    site_id,
    value_kg_co2e_per_kwh,
    unit,
    region,
    reference_year,
    source_name,
    source_url,
    provenance_status,
    is_active
  )
  values (
    v_site_id,
    0.727000,
    'kg CO2e/kWh',
    'India grid (illustrative example)',
    2024,
    'Illustrative example factor — verify provenance before official reporting',
    null,
    'illustrative',
    true
  );

  return v_site_id;
end;
$$;

revoke all on function public.create_site_with_owner(text, text, numeric, smallint, text, text) from public;
grant execute on function public.create_site_with_owner(text, text, numeric, smallint, text, text) to authenticated;
