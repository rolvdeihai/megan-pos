-- Migration: 20261221000000_online_booking_and_two_step_login.sql
-- 1) Website bookings that the cashier must accept or reject.
-- 2) Optional two-step staff login (restaurant PIN, then employee email + PIN).

-- ---------------------------------------------------------------------------
-- Online booking fields on orders
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists customer_email text,
  add column if not exists order_source text not null default 'pos',
  add column if not exists booking_status text,
  add column if not exists booking_token text,
  add column if not exists booking_responded_at timestamp with time zone,
  add column if not exists booking_responded_by uuid,
  add column if not exists booking_reject_reason text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_booking_status_check') then
    alter table public.orders
      add constraint orders_booking_status_check
      check (booking_status is null or booking_status in ('awaiting', 'accepted', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_order_source_check') then
    alter table public.orders
      add constraint orders_order_source_check
      check (order_source in ('pos', 'online'));
  end if;
end $$;

-- The cashier popup polls this: awaiting bookings per restaurant.
create index if not exists idx_orders_user_booking_status
  on public.orders using btree (user_id, booking_status)
  where booking_status is not null;

-- ---------------------------------------------------------------------------
-- Restaurant PIN (first layer of the two-step staff login), stored hashed.
-- Kept out of public.users on purpose: RLS is off on users, so the anon key
-- can read every column there. This table has RLS on and no policies, so only
-- the service role (server API routes) can read or write it.
-- ---------------------------------------------------------------------------
create table if not exists public.restaurant_login_settings (
  user_id uuid not null,
  restaurant_pin_hash text,
  updated_at timestamp with time zone not null default now(),
  constraint restaurant_login_settings_pkey primary key (user_id),
  constraint restaurant_login_settings_user_id_fkey foreign key (user_id) references public.users(id) on delete cascade
);

alter table public.restaurant_login_settings enable row level security;

-- ---------------------------------------------------------------------------
-- Permission that turns the two-step login on for a role
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description)
values (
  'require_two_step_login',
  'Wajib login 2 lapis: PIN restoran, lalu email dan PIN karyawan.'
)
on conflict (code) do nothing;
