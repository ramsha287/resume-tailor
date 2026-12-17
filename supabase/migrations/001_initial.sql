create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  content jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.job_captures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_url text,
  raw_description text not null,
  analysis jsonb,
  created_at timestamptz not null default now()
);

create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  job_id uuid not null references public.job_captures(id),
  template_key text not null default 'ramsha-a4',
  created_at timestamptz not null default now()
);

create table public.resume_versions (
  id uuid primary key default gen_random_uuid(),
  resume_id uuid not null references public.resumes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sections jsonb not null,
  latex text not null,
  provenance jsonb not null,
  created_at timestamptz not null default now()
);

create table public.rendered_pdfs (
  id uuid primary key default gen_random_uuid(),
  resume_version_id uuid not null references public.resume_versions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null,
  created_at timestamptz not null default now()
);

create or replace function public.set_profiles_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_profiles_updated_at();

alter table public.profiles enable row level security;
alter table public.job_captures enable row level security;
alter table public.resumes enable row level security;
alter table public.resume_versions enable row level security;
alter table public.rendered_pdfs enable row level security;

create policy "profile owner" on public.profiles
for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "job owner" on public.job_captures
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "resume owner" on public.resumes
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "version owner" on public.resume_versions
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "pdf owner" on public.rendered_pdfs
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
