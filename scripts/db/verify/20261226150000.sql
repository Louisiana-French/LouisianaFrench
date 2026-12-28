-- Read-only checks for the username rules. Safe to run through psql or execute_sql.
set default_transaction_read_only = on;

do $verify$
declare
  fn text;
  who text;
  name text;
begin
  foreach fn in array array['username_key', 'username_is_valid', 'username_is_blocked']
  loop
    foreach who in array array['anon', 'authenticated']
    loop
      if has_function_privilege(who, 'public.' || fn || '(text)', 'execute') then
        raise exception '% must not execute %', who, fn;
      end if;
    end loop;
    if not has_function_privilege('service_role', 'public.' || fn || '(text)', 'execute') then
      raise exception 'service_role must execute %', fn;
    end if;
  end loop;

  foreach name in array array['admin', 'admin_1', 'support_team', 'staff_2', 't_boy']
  loop
    if not public.username_is_blocked(name) then
      raise exception '% must be reserved', name;
    end if;
  end loop;
  foreach name in array array['modeste', 'stafford', 't_boyer', 'celine_1']
  loop
    if public.username_is_blocked(name) then
      raise exception '% must be allowed', name;
    end if;
  end loop;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_username_not_blocked'
  ) then
    raise exception 'missing constraint profiles_username_not_blocked';
  end if;
end
$verify$;

-- Usernames saved under the old rule that the new rule would refuse. They keep working.
select count(*) as kept_usernames_now_reserved
from public.profiles
where public.username_is_blocked(username_key);
