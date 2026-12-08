-- Supabase → SQL Editor-də bir dəfə işlədin
create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  title text not null, kind text not null, section text, region text not null,
  salary text, price text, description text not null, phone text, email text,
  first_name text, last_name text, name text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  images int not null default 0,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists ads_status_created on public.ads (status, created_at desc);

-- Brauzerdən birbaşa giriş bağlıdır: RLS açıq, heç bir açıq policy yoxdur.
-- Yalnız Worker (service_role açarı ilə) oxuyub yaza bilir.
alter table public.ads enable row level security;

-- Şəkillər üçün şəxsi bucket (Worker üzərindən verilir)
insert into storage.buckets (id, name, public) values ('ad-images', 'ad-images', false) on conflict (id) do nothing;

-- Tərəfdaş işləri, anket sifarişləri və sayt məlumatı üçün ümumi cədvəl
create table if not exists public.kv (
  c text not null, id text not null, data jsonb,
  updated_at timestamptz not null default now(),
  primary key (c, id)
);
alter table public.kv enable row level security;
