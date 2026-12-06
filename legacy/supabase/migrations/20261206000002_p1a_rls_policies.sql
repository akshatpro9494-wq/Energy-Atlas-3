-- WattWise P1A — Row-Level Security Policies (M04)
-- Non-recursive membership helpers with pinned search_path and restricted execution grants.
-- Prevents cross-workspace access, unauthorized mutations, role self-escalation, and ownership hijacking.

-- ---------------------------------------------------------------------------
-- Non-recursive SECURITY DEFINER helper functions
-- ---------------------------------------------------------------------------
create or replace function public.get_site_role(p_site_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select sm.role
  from public.site_members sm
  where sm.site_id = p_site_id
    and sm.user_id = auth.uid()
  limit 1;
$$;

create or replace function public.is_site_member(p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.site_members sm
    where sm.site_id = p_site_id
      and sm.user_id = auth.uid()
  );
$$;

create or replace function public.can_write_site(p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.site_members sm
    where sm.site_id = p_site_id
      and sm.user_id = auth.uid()
      and sm.role in ('owner', 'admin', 'member')
  );
$$;

create or replace function public.is_site_admin_or_owner(p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.site_members sm
    where sm.site_id = p_site_id
      and sm.user_id = auth.uid()
      and sm.role in ('owner', 'admin')
  );
$$;

create or replace function public.is_site_owner(p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.sites s
    where s.id = p_site_id
      and s.owner_id = auth.uid()
  );
$$;

create or replace function public.can_access_tariff(p_tariff_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tariffs t
    join public.site_members sm on sm.site_id = t.site_id
    where t.id = p_tariff_id
      and sm.user_id = auth.uid()
  );
$$;

create or replace function public.can_manage_tariff(p_tariff_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tariffs t
    join public.site_members sm on sm.site_id = t.site_id
    where t.id = p_tariff_id
      and sm.user_id = auth.uid()
      and sm.role in ('owner', 'admin')
  );
$$;

revoke all on function public.get_site_role(uuid) from public;
revoke all on function public.is_site_member(uuid) from public;
revoke all on function public.can_write_site(uuid) from public;
revoke all on function public.is_site_admin_or_owner(uuid) from public;
revoke all on function public.is_site_owner(uuid) from public;
revoke all on function public.can_access_tariff(uuid) from public;
revoke all on function public.can_manage_tariff(uuid) from public;

grant execute on function public.get_site_role(uuid) to authenticated;
grant execute on function public.is_site_member(uuid) to authenticated;
grant execute on function public.can_write_site(uuid) to authenticated;
grant execute on function public.is_site_admin_or_owner(uuid) to authenticated;
grant execute on function public.is_site_owner(uuid) to authenticated;
grant execute on function public.can_access_tariff(uuid) to authenticated;
grant execute on function public.can_manage_tariff(uuid) to authenticated;

-- Prevent unauthorized owner_id reassignment on sites
create or replace function public.prevent_site_owner_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'Workspace ownership cannot be reassigned via direct update';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sites_immutable_owner on public.sites;
create trigger trg_sites_immutable_owner
  before update on public.sites
  for each row execute function public.prevent_site_owner_change();

-- Ensure site_members rows cannot elevate to owner or alter another owner
create or replace function public.guard_site_member_roles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if old.role = 'owner' and new.role <> 'owner' then
      raise exception 'Cannot demote the workspace owner role';
    end if;
    if new.role = 'owner' and old.role <> 'owner' then
      raise exception 'Cannot promote a member to owner via direct update';
    end if;
    if new.site_id is distinct from old.site_id or new.user_id is distinct from old.user_id then
      raise exception 'Cannot reassign membership site or user';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_site_members_role_guard on public.site_members;
create trigger trg_site_members_role_guard
  before update on public.site_members
  for each row execute function public.guard_site_member_roles();

-- ---------------------------------------------------------------------------
-- Enable Row-Level Security on ALL 10 tables
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.sites enable row level security;
alter table public.site_members enable row level security;
alter table public.site_profiles enable row level security;
alter table public.usage_records enable row level security;
alter table public.tariffs enable row level security;
alter table public.tariff_slabs enable row level security;
alter table public.emission_factors enable row level security;
alter table public.calendar_events enable row level security;
alter table public.anomalies enable row level security;

-- ---------------------------------------------------------------------------
-- 1. profiles
-- ---------------------------------------------------------------------------
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (id = auth.uid());

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. sites
-- ---------------------------------------------------------------------------
create policy "sites_select_member"
  on public.sites for select
  to authenticated
  using (public.is_site_member(id) or owner_id = auth.uid());

create policy "sites_insert_owner"
  on public.sites for insert
  to authenticated
  with check (owner_id = auth.uid());

create policy "sites_update_admin_or_owner"
  on public.sites for update
  to authenticated
  using (public.is_site_admin_or_owner(id))
  with check (public.is_site_admin_or_owner(id));

create policy "sites_delete_owner_only"
  on public.sites for delete
  to authenticated
  using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 3. site_members (non-recursive via SECURITY DEFINER helpers)
-- ---------------------------------------------------------------------------
create policy "site_members_select_same_site"
  on public.site_members for select
  to authenticated
  using (user_id = auth.uid() or public.is_site_member(site_id));

create policy "site_members_insert_owner_only"
  on public.site_members for insert
  to authenticated
  with check (
    public.is_site_owner(site_id)
    and (
      role in ('admin', 'member', 'viewer')
      or (role = 'owner' and user_id = auth.uid())
    )
  );

create policy "site_members_update_owner_only"
  on public.site_members for update
  to authenticated
  using (public.is_site_owner(site_id) and user_id <> auth.uid())
  with check (public.is_site_owner(site_id) and role in ('admin', 'member', 'viewer'));

create policy "site_members_delete_owner_or_self"
  on public.site_members for delete
  to authenticated
  using (
    (public.is_site_owner(site_id) and role <> 'owner')
    or (user_id = auth.uid() and role <> 'owner')
  );

-- ---------------------------------------------------------------------------
-- 4. site_profiles
-- ---------------------------------------------------------------------------
create policy "site_profiles_select_member"
  on public.site_profiles for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "site_profiles_insert_admin_or_owner"
  on public.site_profiles for insert
  to authenticated
  with check (public.is_site_admin_or_owner(site_id));

create policy "site_profiles_update_admin_or_owner"
  on public.site_profiles for update
  to authenticated
  using (public.is_site_admin_or_owner(site_id))
  with check (public.is_site_admin_or_owner(site_id));

create policy "site_profiles_delete_owner_only"
  on public.site_profiles for delete
  to authenticated
  using (public.is_site_owner(site_id));

-- ---------------------------------------------------------------------------
-- 5. usage_records
-- ---------------------------------------------------------------------------
create policy "usage_records_select_member"
  on public.usage_records for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "usage_records_insert_writer"
  on public.usage_records for insert
  to authenticated
  with check (
    public.can_write_site(site_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "usage_records_update_writer"
  on public.usage_records for update
  to authenticated
  using (public.can_write_site(site_id))
  with check (public.can_write_site(site_id));

create policy "usage_records_delete_writer"
  on public.usage_records for delete
  to authenticated
  using (public.can_write_site(site_id));

-- ---------------------------------------------------------------------------
-- 6. tariffs
-- ---------------------------------------------------------------------------
create policy "tariffs_select_member"
  on public.tariffs for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "tariffs_insert_admin_or_owner"
  on public.tariffs for insert
  to authenticated
  with check (public.is_site_admin_or_owner(site_id));

create policy "tariffs_update_admin_or_owner"
  on public.tariffs for update
  to authenticated
  using (public.is_site_admin_or_owner(site_id))
  with check (public.is_site_admin_or_owner(site_id));

create policy "tariffs_delete_admin_or_owner"
  on public.tariffs for delete
  to authenticated
  using (public.is_site_admin_or_owner(site_id));

-- ---------------------------------------------------------------------------
-- 7. tariff_slabs
-- ---------------------------------------------------------------------------
create policy "tariff_slabs_select_member"
  on public.tariff_slabs for select
  to authenticated
  using (public.can_access_tariff(tariff_id));

create policy "tariff_slabs_insert_admin_or_owner"
  on public.tariff_slabs for insert
  to authenticated
  with check (public.can_manage_tariff(tariff_id));

create policy "tariff_slabs_update_admin_or_owner"
  on public.tariff_slabs for update
  to authenticated
  using (public.can_manage_tariff(tariff_id))
  with check (public.can_manage_tariff(tariff_id));

create policy "tariff_slabs_delete_admin_or_owner"
  on public.tariff_slabs for delete
  to authenticated
  using (public.can_manage_tariff(tariff_id));

-- ---------------------------------------------------------------------------
-- 8. emission_factors
-- ---------------------------------------------------------------------------
create policy "emission_factors_select_member"
  on public.emission_factors for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "emission_factors_insert_admin_or_owner"
  on public.emission_factors for insert
  to authenticated
  with check (public.is_site_admin_or_owner(site_id));

create policy "emission_factors_update_admin_or_owner"
  on public.emission_factors for update
  to authenticated
  using (public.is_site_admin_or_owner(site_id))
  with check (public.is_site_admin_or_owner(site_id));

create policy "emission_factors_delete_admin_or_owner"
  on public.emission_factors for delete
  to authenticated
  using (public.is_site_admin_or_owner(site_id));

-- ---------------------------------------------------------------------------
-- 9. calendar_events
-- ---------------------------------------------------------------------------
create policy "calendar_events_select_member"
  on public.calendar_events for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "calendar_events_insert_writer"
  on public.calendar_events for insert
  to authenticated
  with check (
    public.can_write_site(site_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "calendar_events_update_writer"
  on public.calendar_events for update
  to authenticated
  using (public.can_write_site(site_id))
  with check (public.can_write_site(site_id));

create policy "calendar_events_delete_writer"
  on public.calendar_events for delete
  to authenticated
  using (public.can_write_site(site_id));

-- ---------------------------------------------------------------------------
-- 10. anomalies
-- ---------------------------------------------------------------------------
create policy "anomalies_select_member"
  on public.anomalies for select
  to authenticated
  using (public.is_site_member(site_id));

create policy "anomalies_insert_writer"
  on public.anomalies for insert
  to authenticated
  with check (public.can_write_site(site_id));

create policy "anomalies_update_writer"
  on public.anomalies for update
  to authenticated
  using (public.can_write_site(site_id))
  with check (public.can_write_site(site_id));

create policy "anomalies_delete_writer"
  on public.anomalies for delete
  to authenticated
  using (public.can_write_site(site_id));
