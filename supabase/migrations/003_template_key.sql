-- The resume template is no longer named after one person.
alter table public.resumes alter column template_key set default 'classic-a4';
update public.resumes set template_key = 'classic-a4' where template_key = 'ramsha-a4';
