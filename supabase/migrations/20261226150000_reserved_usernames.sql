-- Names that only look like a reserved or rude word are refused too, such as admin_1.
-- check_username and set_username read this rule through username_is_blocked.

create or replace function public.username_is_blocked(key text)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select key is not null and (
    letters = any (array[
      'admin',
      'administrator',
      'support',
      'louisianafrench',
      'louisianalanguages',
      'moderator',
      'moderateur',
      'official',
      'staff',
      'help',
      'root',
      'system',
      'tboy',
      'mod',
      'owner',
      'nigger',
      'nigga',
      'negre',
      'faggot',
      'pede',
      'retard',
      'cunt',
      'slut',
      'whore',
      'bitch',
      'fuck',
      'shit',
      'porn',
      'nude',
      'sex',
      'putain',
      'salope',
      'connard'
    ]::text[])
    -- One part of the name, between digits or underscores, is such a word: Logan_official.
    or string_to_array(regexp_replace(key, '[0-9_]+', ' ', 'g'), ' ') && array[
      'admin',
      'administrator',
      'support',
      'moderator',
      'moderateur',
      'official',
      'staff',
      'nigger',
      'nigga',
      'negre',
      'faggot',
      'pede',
      'retard',
      'cunt',
      'slut',
      'whore',
      'bitch',
      'fuck',
      'shit',
      'porn',
      'nude',
      'sex',
      'putain',
      'salope',
      'connard'
    ]::text[]
    or letters ~ '^(admin|support|louisianafrench|louisianalanguages|moderator|moderateur|official|help|owner)'
    -- Ordinary names start with these: Modeste, Stafford. A digit or underscore must follow.
    or key ~ '^(mod|root|staff|system)[0-9_]'
  )
  from (select regexp_replace(key, '[0-9_]', '', 'g') as letters) as stripped
$$;

-- Rows saved under the old rule stay. Any later update of such a row is checked,
-- so a new column on profiles must not need one. NOT VALID checks only rows written from now on,
-- and a dump of the old rows can still be restored.
alter table public.profiles
  drop constraint profiles_username_not_blocked,
  add constraint profiles_username_not_blocked
    check (username_key is null or not public.username_is_blocked(username_key)) not valid;

-- Only the table's checks and the two username functions need these. service_role writes the table directly.
revoke all on function public.username_key(text) from public, anon, authenticated;
revoke all on function public.username_is_valid(text) from public, anon, authenticated;
revoke all on function public.username_is_blocked(text) from public, anon, authenticated;
grant execute on function public.username_key(text) to service_role;
grant execute on function public.username_is_valid(text) to service_role;
grant execute on function public.username_is_blocked(text) to service_role;
