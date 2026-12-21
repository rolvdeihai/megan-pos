-- Lock down direct database access.
--
-- Before: RLS was off on most tables and anon (the public key shipped to
-- every browser) could read and write everything, including users.password_hash,
-- employees.pin_code, payrolls and every customer's order.
--
-- After:
--   * anon (logged-out visitors) gets no table access at all. Public pages
--     load through server routes (/api/public/...), which use the service role.
--   * The browser of a logged-in owner/staff member uses a short-lived token
--     from /api/auth/supabase-token (role "authenticated", signed with the
--     project's JWT secret). Its claims carry owner_id / employee_id /
--     user_type / permissions, and every policy below limits rows to that
--     owner's restaurant.
--   * A plain Supabase Auth token (no owner_id claim) sees nothing.
--   * The service role (server code) bypasses RLS as before.

begin;

-- ---------------------------------------------------------------------------
-- Claim helpers
-- ---------------------------------------------------------------------------
create schema if not exists app_auth;
grant usage on schema app_auth to anon, authenticated;

create or replace function app_auth.owner_id() returns uuid
language sql stable
as $$
  select case
    when coalesce(auth.jwt() ->> 'owner_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (auth.jwt() ->> 'owner_id')::uuid
    else null
  end
$$;

create or replace function app_auth.is_owner() returns boolean
language sql stable
as $$
  select app_auth.owner_id() is not null and coalesce(auth.jwt() ->> 'user_type', '') = 'owner'
$$;

create or replace function app_auth.has_perm(code text) returns boolean
language sql stable
as $$
  select app_auth.owner_id() is not null
     and jsonb_typeof(auth.jwt() -> 'permissions') = 'array'
     and ((auth.jwt() -> 'permissions') ? '*' or (auth.jwt() -> 'permissions') ? code)
$$;

grant execute on function app_auth.owner_id(), app_auth.is_owner(), app_auth.has_perm(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Start clean: RLS on everywhere, every old policy dropped (several were
-- "using (true)" for anon or for any authenticated user).
-- ---------------------------------------------------------------------------
do $$
declare
  t record;
  p record;
begin
  for t in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;

  for p in select tablename, policyname from pg_policies where schemaname = 'public'
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- No direct table access for logged-out visitors, and nobody gets TRUNCATE
-- (RLS does not apply to it).
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;

-- Server-only functions: the service role calls them; browsers must not
-- (get_payrolls / create_payroll are SECURITY DEFINER and take any user id).
revoke execute on function public.get_payrolls(uuid) from public, anon, authenticated;
revoke execute on function public.create_payroll(uuid, uuid, date, date, numeric, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.complete_order_transaction(uuid, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Restaurant-scoped tables: rows of the caller's own restaurant only.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'attendance_logs', 'inventory', 'menu_categories', 'menu_items', 'orders',
    'restaurant_tables', 'transactions'
  ]
  loop
    execute format('create policy tenant_select on public.%I for select to authenticated using (user_id = app_auth.owner_id())', t);
    execute format('create policy tenant_insert on public.%I for insert to authenticated with check (user_id = app_auth.owner_id())', t);
    execute format('create policy tenant_update on public.%I for update to authenticated using (user_id = app_auth.owner_id()) with check (user_id = app_auth.owner_id())', t);
    execute format('create policy tenant_delete on public.%I for delete to authenticated using (user_id = app_auth.owner_id())', t);
  end loop;
end $$;

-- Employees: everyone in the restaurant can see the list (names are shown
-- on orders, attendance, payroll); only staff managers change it.
create policy tenant_select on public.employees for select to authenticated
  using (user_id = app_auth.owner_id());
create policy manage_insert on public.employees for insert to authenticated
  with check (user_id = app_auth.owner_id() and app_auth.has_perm('manage_staff'));
create policy manage_update on public.employees for update to authenticated
  using (user_id = app_auth.owner_id() and app_auth.has_perm('manage_staff'))
  with check (user_id = app_auth.owner_id() and app_auth.has_perm('manage_staff'));
create policy manage_delete on public.employees for delete to authenticated
  using (user_id = app_auth.owner_id() and app_auth.has_perm('manage_staff'));

-- Payroll: payroll managers only.
create policy manage_all on public.payrolls for all to authenticated
  using (user_id = app_auth.owner_id() and app_auth.has_perm('manage_payroll'))
  with check (user_id = app_auth.owner_id() and app_auth.has_perm('manage_payroll'));

-- Restaurant settings: everyone reads (tax, service charge, theme); only
-- settings managers change them.
create policy tenant_select on public.restaurant_settings for select to authenticated
  using (user_id = app_auth.owner_id());
create policy manage_insert on public.restaurant_settings for insert to authenticated
  with check (user_id = app_auth.owner_id() and app_auth.has_perm('manage_settings'));
create policy manage_update on public.restaurant_settings for update to authenticated
  using (user_id = app_auth.owner_id() and app_auth.has_perm('manage_settings'))
  with check (user_id = app_auth.owner_id() and app_auth.has_perm('manage_settings'));

-- Shift closings are written by /api/shifts (service role); staff may read.
create policy tenant_select on public.shift_closings for select to authenticated
  using (user_id = app_auth.owner_id());

-- Child tables follow their parent's restaurant.
create policy tenant_all on public.order_items for all to authenticated
  using (exists (select 1 from public.orders o where o.id = order_items.order_id and o.user_id = app_auth.owner_id()))
  with check (exists (select 1 from public.orders o where o.id = order_items.order_id and o.user_id = app_auth.owner_id()));

create policy tenant_all on public.menu_item_ingredients for all to authenticated
  using (exists (select 1 from public.menu_items m where m.id = menu_item_ingredients.menu_item_id and m.user_id = app_auth.owner_id()))
  with check (exists (select 1 from public.menu_items m where m.id = menu_item_ingredients.menu_item_id and m.user_id = app_auth.owner_id()));

-- ---------------------------------------------------------------------------
-- users: own restaurant's row only, never password_hash, and only the owner
-- edits a few profile fields. Subscription fields change on the server only.
-- ---------------------------------------------------------------------------
revoke all on public.users from authenticated;
grant select (
  id, email, full_name, phone, restaurant_name, restaurant_slug,
  subscription_tier, subscription_end_date, created_at, updated_at,
  is_verified, pricing_tier
) on public.users to authenticated;
grant update (full_name, phone, restaurant_name, restaurant_slug, updated_at)
  on public.users to authenticated;

create policy own_select on public.users for select to authenticated
  using (id = app_auth.owner_id());
create policy owner_update on public.users for update to authenticated
  using (id = app_auth.owner_id() and app_auth.is_owner())
  with check (id = app_auth.owner_id() and app_auth.is_owner());

-- Server-only tables (no policy = no browser access; service role still works):
--   otps, packages, permissions, recipe_items, restaurant_login_settings,
--   restaurants, role_permissions, roles, user_subscriptions
revoke all on public.otps, public.restaurant_login_settings, public.user_subscriptions,
  public.role_permissions, public.roles, public.permissions, public.packages
  from authenticated;

commit;
