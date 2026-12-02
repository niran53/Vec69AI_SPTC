-- =========================================================================
-- schema.sql  ฐานข้อมูลระบบจัดตารางสอนอัตโนมัติ (Supabase / PostgreSQL)
-- วิธีใช้: Supabase > SQL Editor > New query > วางทั้งไฟล์ > Run
-- =========================================================================

create extension if not exists "pgcrypto";

-- ชุดข้อมูลนำเข้า (ครู กลุ่มเรียน ห้อง รายวิชา และค่าตั้งเวลา)
create table if not exists public.datasets (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  size_label  text check (size_label in ('เล็ก', 'กลาง', 'ใหญ่')),
  summary     jsonb,                 -- {teachers, groups, rooms, subjects}
  data        jsonb not null,        -- {settings, teachers[], groups[], rooms[], subjects[]}
  created_at  timestamptz not null default now()
);

-- ผลการจัดตาราง
create table if not exists public.schedules (
  id               uuid primary key default gen_random_uuid(),
  dataset_id       uuid references public.datasets(id) on delete set null,
  dataset_name     text,
  result           jsonb not null,   -- {model, entries, stats, createdAt}
  report           jsonb,            -- ผลตรวจเงื่อนไขทั้ง 21 ข้อ
  hard_violations  integer not null default 0,
  soft_violations  integer not null default 0,
  duration_ms      integer,
  seed             bigint,
  created_at       timestamptz not null default now()
);

create index if not exists datasets_created_idx  on public.datasets  (created_at desc);
create index if not exists schedules_created_idx on public.schedules (created_at desc);
create index if not exists schedules_dataset_idx on public.schedules (dataset_id);

-- -------------------------------------------------------------------------
-- Row Level Security
-- ระบบนี้ไม่มีการเข้าสู่ระบบ จึงอนุญาตให้ anon อ่าน/เพิ่ม/ลบได้
-- หมายเหตุ: ใครที่มี URL และ anon key จะเข้าถึงข้อมูลได้ทั้งหมด
-- ถ้าต้องการจำกัดสิทธิ์ ให้เพิ่มระบบเข้าสู่ระบบแล้วเปลี่ยน policy เป็น to authenticated
-- -------------------------------------------------------------------------
alter table public.datasets  enable row level security;
alter table public.schedules enable row level security;

drop policy if exists "datasets_select" on public.datasets;
drop policy if exists "datasets_insert" on public.datasets;
drop policy if exists "datasets_delete" on public.datasets;
create policy "datasets_select" on public.datasets for select to anon, authenticated using (true);
create policy "datasets_insert" on public.datasets for insert to anon, authenticated with check (true);
create policy "datasets_delete" on public.datasets for delete to anon, authenticated using (true);

drop policy if exists "schedules_select" on public.schedules;
drop policy if exists "schedules_insert" on public.schedules;
drop policy if exists "schedules_delete" on public.schedules;
create policy "schedules_select" on public.schedules for select to anon, authenticated using (true);
create policy "schedules_insert" on public.schedules for insert to anon, authenticated with check (true);
create policy "schedules_delete" on public.schedules for delete to anon, authenticated using (true);

-- -------------------------------------------------------------------------
-- สิทธิ์ใช้งานตาราง (โปรเจกต์ Supabase รุ่นใหม่ไม่ให้สิทธิ์ anon อัตโนมัติ
-- ถ้าไม่มีส่วนนี้ เว็บจะเจอ 401 / permission denied)
-- -------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, delete on public.datasets  to anon, authenticated;
grant select, insert, delete on public.schedules to anon, authenticated;
