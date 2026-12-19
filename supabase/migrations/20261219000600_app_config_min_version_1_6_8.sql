insert into public.app_config (
  id,
  min_app_version,
  update_message,
  download_url,
  updated_at
)
values (
  1,
  '1.6.8',
  'Keeper 1.6.8 adds household loans and improves the roommate picker. Update to continue using Keeper.',
  'https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk',
  now()
)
on conflict (id) do update
set min_app_version = excluded.min_app_version,
    update_message = excluded.update_message,
    download_url = excluded.download_url,
    updated_at = excluded.updated_at;
