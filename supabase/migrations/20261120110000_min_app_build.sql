-- Minimum app build (2026-11-20). Builds older than this show « Mise à jour nécessaire » and a button to the store.
-- Needs 20261120100000_plans.sql first (it creates app_settings). Run once in the SQL Editor.
--
-- The build number is the Android versionCode (EAS raises it by itself on every production build: see the build page
-- on expo.dev, or the Play Console). Raise the minimum only when the server no longer works with older builds:
--   update public.app_settings set value = '{"android": 12, "ios": 0}' where key = 'min_app_build';

insert into public.app_settings (key, value) values ('min_app_build', '{"android": 0, "ios": 0}'::jsonb)
on conflict (key) do nothing;

-- Everyone (even before sign-in) reads this one setting; the other settings stay private.
drop policy if exists app_settings_read_min_build on public.app_settings;
create policy app_settings_read_min_build on public.app_settings
  for select to anon, authenticated using (key = 'min_app_build');
