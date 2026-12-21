-- Migration: 20261004000000_shift_closings.sql
-- Description: End-of-day / close shift cash reconciliation records

create table if not exists public.shift_closings (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  closed_by_employee_id uuid,
  closed_by_name text,
  shift_start timestamp with time zone not null,
  shift_end timestamp with time zone not null,
  total_transactions integer not null default 0,
  total_revenue numeric(14,2) not null default 0,
  opening_cash numeric(14,2) not null default 0,
  cash_sales numeric(14,2) not null default 0,
  cash_refunds numeric(14,2) not null default 0,
  cash_expenses numeric(14,2) not null default 0,
  expected_cash numeric(14,2) not null,
  actual_cash numeric(14,2) not null,
  discrepancy numeric(14,2) not null,
  payment_breakdown jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamp with time zone not null default now(),
  constraint shift_closings_pkey primary key (id),
  constraint shift_closings_user_id_fkey foreign key (user_id) references public.users(id) on delete cascade,
  constraint shift_closings_employee_fkey foreign key (closed_by_employee_id) references public.employees(id) on delete set null,
  constraint shift_closings_range_check check (shift_end > shift_start)
);

create index if not exists idx_shift_closings_user_end
  on public.shift_closings using btree (user_id, shift_end desc);

-- Accessed only through server API routes (service role), so no anon/authenticated policies.
alter table public.shift_closings enable row level security;
