-- Private bucket for scan evidence (screenshots and JSON details).
-- Objects live at <user_id>/<website_id>/<scan_id>/<file>. Only the worker
-- (service role, which bypasses RLS) writes; users can read their own folder,
-- which is what signed URLs from the dashboard rely on.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg', 'image/png', 'application/json'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy evidence_read_own_folder on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
