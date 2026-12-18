-- Private bucket: not public, so nobody can open it without a signed link from the server.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('scan-originals', 'scan-originals', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- One row per saved page image, linked to its evaluation.
create table if not exists public.scan_images (
  id uuid primary key default gen_random_uuid(),
  "evaluationId" text not null references public.evaluations(id) on delete cascade,
  page integer not null check (page between 1 and 20),
  path text not null,
  sha256 text not null,
  "createdAt" timestamptz not null default now(),
  unique ("evaluationId", page)
);
alter table public.scan_images enable row level security;
-- No policies on purpose: only the server (secret key) can read or write.
