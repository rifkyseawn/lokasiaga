-- Jalankan di SQL Editor proyek demo setelah bootstrap schema.
-- Sebelum itu buat dua entri Supabase Vault melalui Dashboard:
--   lokasiaga_vercel_origin: origin HTTPS produksi (tanpa slash penutup)
--   lokasiaga_cron_secret: nilai yang sama dengan CRON_SECRET produksi
-- Jangan memasukkan nilai secret ke file ini atau ke teks cron.job.

begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault cascade;

-- Aplikasi membaca tabel via server, bukan Supabase Data API publik.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'api_tokens', 'magma_releases', 'release_deltas', 'assets', 'asset_hazard_profiles',
    'weather_context_cache', 'users', 'inspection_logs', 'road_signals', 'rate_limits'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated, public', table_name);
  end loop;
  if not exists (select 1 from vault.decrypted_secrets where name = 'lokasiaga_vercel_origin' and decrypted_secret ~ '^https://[A-Za-z0-9.-]+$')
    or not exists (select 1 from vault.decrypted_secrets where name = 'lokasiaga_cron_secret' and length(decrypted_secret) >= 32) then
    raise exception 'Siapkan origin HTTPS dan secret cron di Supabase Vault sebelum membuat jadwal.';
  end if;
end $$;

select cron.schedule('lokasiaga-sync-magma-5m', '*/5 * * * *', $cron$
  select net.http_post(
    url := origin.decrypted_secret || '/api/cron/sync-magma',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || auth.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 295000
  )
  from vault.decrypted_secrets origin cross join vault.decrypted_secrets auth
  where origin.name = 'lokasiaga_vercel_origin' and auth.name = 'lokasiaga_cron_secret';
$cron$);

commit;

-- Jangan menampilkan command, secret, atau body saat membagikan diagnosis.
select jobid, jobname, schedule, active from cron.job where jobname = 'lokasiaga-sync-magma-5m';
select id, status_code, timed_out, created from net._http_response order by created desc limit 5;
