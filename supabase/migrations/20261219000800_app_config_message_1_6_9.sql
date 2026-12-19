update public.app_config
set update_message = 'Choose the weekday your household week starts on. Update to continue using Keeper.',
    updated_at = now()
where id = 1;
