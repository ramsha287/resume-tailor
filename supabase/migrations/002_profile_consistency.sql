-- Existing databases: keep profiles synchronized with the authenticated user.
-- The API also performs an upsert before inserting a resume, so this migration
-- fixes the immediate resumes_profile_id_fkey failure without relying on a trigger.

create or replace function public.set_profiles_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_profiles_updated_at();
