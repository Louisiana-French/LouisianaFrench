begin;

select plan(46);

create function pg_temp.sign_in(id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', id, true)
$$;

insert into auth.users (id, created_at) values
  ('91000000-0000-0000-0000-000000000001', now()),
  ('91000000-0000-0000-0000-000000000002', now()),
  ('91000000-0000-0000-0000-000000000003', now());
update public.profiles set username = 'Opt_Ada' where id = '91000000-0000-0000-0000-000000000001';

select columns_are('public', 'leaderboard_members', array['user_id', 'opted_in', 'joined_at']);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.leaderboard_members'::regclass),
  'row level security is on'
);
select ok(
  not has_table_privilege(r.role, 'public.leaderboard_members', p.privilege),
  r.role || ' has no ' || p.privilege || ' on leaderboard_members'
)
from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as p(privilege);
select is(
  has_function_privilege(r.role, 'public.set_leaderboard_opt_in(boolean)', 'execute'),
  r.role = 'authenticated',
  r.role || ' execute set_leaderboard_opt_in'
)
from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role);
select ok(
  (select prosecdef and proconfig = array['search_path=""']
   from pg_proc where oid = 'public.set_leaderboard_opt_in(boolean)'::regprocedure),
  'set_leaderboard_opt_in is security definer with an empty search_path'
);
select is_empty(
  $$ select 1 from public.leaderboard_members where user_id::text like '91000000%' $$,
  'a new user has not joined'
);

select is(
  public.set_leaderboard_opt_in(true), '{"ok": false, "reason": "not_signed_in"}', 'a call with no user is refused'
);
select is_empty($$ select 1 from public.leaderboard_members $$, 'and writes nothing');
set local role anon;
select throws_ok(
  $$ select public.set_leaderboard_opt_in(true) $$,
  '42501', 'permission denied for function set_leaderboard_opt_in', 'anon cannot call it'
);
reset role;

set local role authenticated;
select pg_temp.sign_in('91000000-0000-0000-0000-000000000002');
select is(
  public.set_leaderboard_opt_in(true), '{"ok": false, "reason": "no_username"}', 'joining needs a username'
);
select is(
  public.set_leaderboard_opt_in(false), '{"ok": true, "optedIn": false}', 'leaving without having joined is ok'
);
reset role;
select is_empty($$ select 1 from public.leaderboard_members $$, 'neither call wrote anything');

set local role authenticated;
select pg_temp.sign_in('91000000-0000-0000-0000-000000000001');
select is(public.set_leaderboard_opt_in(null), '{"ok": false, "reason": "invalid"}', 'null is not a choice');
select is(public.set_leaderboard_opt_in("join" => true), '{"ok": true, "optedIn": true}', 'with a username, join works');
reset role;
select results_eq(
  $$ select user_id::text, opted_in, joined_at from public.leaderboard_members $$,
  $$ values ('91000000-0000-0000-0000-000000000001', true, now()) $$,
  'only the caller joined, now'
);
-- An older first join, so a second one would show.
update public.leaderboard_members set joined_at = '2026-12-01T00:00:00Z';

set local role authenticated;
select is(public.set_leaderboard_opt_in(true), '{"ok": true, "optedIn": true}', 'joining twice is ok');
select is(public.set_leaderboard_opt_in(false), '{"ok": true, "optedIn": false}', 'leaving works');
reset role;
select results_eq(
  $$ select opted_in, joined_at from public.leaderboard_members $$,
  $$ values (false, timestamptz '2026-12-01T00:00:00Z') $$,
  'leaving keeps the first join date'
);
set local role authenticated;
select is(public.set_leaderboard_opt_in(false), '{"ok": true, "optedIn": false}', 'leaving twice is ok');
select is(public.set_leaderboard_opt_in(true), '{"ok": true, "optedIn": true}', 'joining again works');
reset role;
select results_eq(
  $$ select opted_in, joined_at from public.leaderboard_members $$,
  $$ values (true, timestamptz '2026-12-01T00:00:00Z') $$,
  'joining again keeps the first join date'
);

set local role authenticated;
select throws_ok(
  $$ update public.leaderboard_members set opted_in = false $$,
  '42501', 'permission denied for table leaderboard_members', 'a direct update is denied'
);
select throws_ok(
  $$ insert into public.leaderboard_members (user_id, opted_in) values ('91000000-0000-0000-0000-000000000001', true) $$,
  '42501', 'permission denied for table leaderboard_members', 'a direct insert is denied'
);
select pg_temp.sign_in('91000000-0000-0000-0000-000000000002');
select throws_ok(
  $$ select opted_in from public.leaderboard_members $$,
  '42501', 'permission denied for table leaderboard_members', 'another user cannot read who joined'
);
select is(public.set_leaderboard_opt_in(false) ->> 'ok', 'true', 'another user leaves');
reset role;
select ok(
  (select opted_in from public.leaderboard_members where user_id = '91000000-0000-0000-0000-000000000001'),
  'and the first learner stays joined'
);

-- A username saved before it was reserved. Any update of its profiles row fails.
alter table public.profiles disable trigger user;
alter table public.profiles drop constraint profiles_username_not_blocked;
update public.profiles set username = 'Helpful', username_key = 'helpful' where id = '91000000-0000-0000-0000-000000000003';
alter table public.profiles add constraint profiles_username_not_blocked
  check (username_key is null or not public.username_is_blocked(username_key)) not valid;
alter table public.profiles enable trigger user;
set local role authenticated;
select pg_temp.sign_in('91000000-0000-0000-0000-000000000003');
select is(public.set_leaderboard_opt_in(true) ->> 'optedIn', 'true', 'a learner whose username is reserved by now can join');
select is(public.set_leaderboard_opt_in(false) ->> 'optedIn', 'false', 'and can leave');
reset role;

delete from auth.users where id = '91000000-0000-0000-0000-000000000001';
select results_eq(
  $$ select user_id::text from public.leaderboard_members $$,
  $$ values ('91000000-0000-0000-0000-000000000003') $$,
  'deleting an auth user removes their choice, and only theirs'
);

select * from finish(true);
rollback;
