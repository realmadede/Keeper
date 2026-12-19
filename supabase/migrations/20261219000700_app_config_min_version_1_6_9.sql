insert into public.app_config (
  id,
  min_app_version,
  update_message,
  download_url,
  updated_at
)
values (
  1,
  '1.6.9',
  'Choose which day your household week starts, or let Keeper choose automatically. Update to continue using Keeper.',
  'https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk',
  now()
)
on conflict (id) do update
set min_app_version = excluded.min_app_version,
    update_message = excluded.update_message,
    download_url = excluded.download_url,
    updated_at = excluded.updated_at;
