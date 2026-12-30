begin;

select plan(104);

-- now() is the start of this transaction, for the tests and for record_xp alike,
-- so the edges of the time window are exact.
create function pg_temp.iso(moment timestamptz) returns text language sql as $$
  select to_char(moment at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;
create function pg_temp.id(n integer) returns text language sql as $$
  select 'eeeeeeee-0000-4000-8000-' || lpad(n::text, 12, '0')
$$;
create function pg_temp.event(n integer, amount integer, language text, earned_at timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object(
    'client_event_id', pg_temp.id(n), 'amount', amount, 'language', language, 'earned_at', pg_temp.iso(earned_at)
  )
$$;
create function pg_temp.sign_in(id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', id, true)
$$;
-- A wall-clock time in Central, a number of days ago.
create function pg_temp.central(days_ago integer, clock time) returns timestamptz language sql as $$
  select ((now() at time zone 'America/Chicago')::date - days_ago + clock) at time zone 'America/Chicago'
$$;

insert into auth.users (id, created_at) values
  ('90000000-0000-0000-0000-000000000001', now()),
  ('90000000-0000-0000-0000-000000000002', now()),
  ('90000000-0000-0000-0000-000000000003', now()),
  ('90000000-0000-0000-0000-000000000004', now()),
  ('90000000-0000-0000-0000-000000000005', now());

-- Table, keys and rights.
select columns_are('public', 'xp_events',
  array['user_id', 'client_event_id', 'amount', 'language', 'earned_at', 'created_at']);
select col_is_pk('public', 'xp_events', array['user_id', 'client_event_id'], 'one row per user and event id');
select has_index('public', 'xp_events', 'xp_events_language_earned_at', 'the weekly read has its index');
select has_index('public', 'xp_events', 'xp_events_user_language_earned_at', 'the daily cap has its index');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.xp_events'::regclass),
  'row level security is on'
);
select is(
  has_table_privilege(r.role, 'public.xp_events', p.privilege),
  r.role = 'authenticated' and p.privilege = 'SELECT',
  r.role || ' ' || p.privilege || ' on xp_events'
)
from (values ('anon'), ('authenticated'), ('service_role')) as r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as p(privilege);
select is(
  has_function_privilege(r.role, 'public.' || f.name, 'execute'),
  r.role = 'authenticated' and f.name = 'record_xp(jsonb)',
  r.role || ' execute ' || f.name
)
from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role)
cross join (values ('record_xp(jsonb)'), ('xp_caps()'), ('leaderboard_zone()'), ('xp_day_bounds(timestamptz)')) as f(name);
select ok(
  (select prosecdef and proconfig = array['search_path=""']
   from pg_proc where oid = 'public.record_xp(jsonb)'::regprocedure),
  'record_xp is security definer with an empty search_path'
);

select is(public.leaderboard_zone(), 'America/Chicago', 'the board runs on Central Time');
select results_eq(
  $$ select day::text, starts_at, ends_at
     from (values
       (1, timestamptz '2027-03-14T06:00:00Z'), (2, '2027-03-15T04:59:59Z'), (3, '2027-03-14T05:59:59Z'),
       (4, '2027-11-07T05:00:00Z'), (5, '2027-11-08T05:59:59Z'), (6, '2027-11-07T04:59:59Z')
     ) as t(day, moment)
     cross join lateral public.xp_day_bounds(t.moment) order by day $$,
  $$ values
    ('1', timestamptz '2027-03-14T06:00:00Z', timestamptz '2027-03-15T05:00:00Z'),
    ('2', '2027-03-14T06:00:00Z', '2027-03-15T05:00:00Z'),
    ('3', '2027-03-13T06:00:00Z', '2027-03-14T06:00:00Z'),
    ('4', '2027-11-07T05:00:00Z', '2027-11-08T06:00:00Z'),
    ('5', '2027-11-07T05:00:00Z', '2027-11-08T06:00:00Z'),
    ('6', '2027-11-06T05:00:00Z', '2027-11-07T05:00:00Z') $$,
  'the cap day starts at Central midnight, also on the 23- and 25-hour Sundays'
);

-- No user.
select is(
  public.record_xp(jsonb_build_array(pg_temp.event(1, 10, 'cajun', now()))),
  '{"error": "not_signed_in"}',
  'a call with no user is refused'
);
select is_empty($$ select 1 from public.xp_events $$, 'and stores nothing');
set local role anon;
select throws_ok(
  $$ select public.record_xp('[]') $$, '42501', 'permission denied for function record_xp', 'anon cannot call it'
);
reset role;
set local role authenticated;
select pg_temp.sign_in('99999999-9999-4999-8999-999999999999');
select is(
  public.record_xp(jsonb_build_array(pg_temp.event(1, 10, 'cajun', now()))),
  '{"error": "not_signed_in"}',
  'a token that outlives its deleted account is refused'
);

-- Storing and repeating.
select pg_temp.sign_in('90000000-0000-0000-0000-000000000001');
select is(public.record_xp('[]'), '{"accepted": [], "duplicate": [], "rejected": []}', 'an empty batch is fine');
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(1, 10, 'cajun', now()),
    pg_temp.event(2, 20, 'kreole', now()) || '{"user_id": "90000000-0000-0000-0000-000000000002"}'
  )),
  jsonb_build_object('accepted', jsonb_build_array(pg_temp.id(1), pg_temp.id(2)), 'duplicate', '[]'::jsonb, 'rejected', '[]'::jsonb),
  'two valid events are accepted'
);
select results_eq(
  $$ select user_id::text, client_event_id::text, amount, language, earned_at from public.xp_events order by 2 $$,
  $$ values
    ('90000000-0000-0000-0000-000000000001', pg_temp.id(1), 10, 'cajun', now()),
    ('90000000-0000-0000-0000-000000000001', pg_temp.id(2), 20, 'kreole', now()) $$,
  'they are stored for the caller, whatever user_id the input names'
);
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(1, 99, 'kreole', now() - interval '30 days'),
    pg_temp.event(2, 20, 'kreole', now()) - 'amount'
  )),
  jsonb_build_object('accepted', '[]'::jsonb, 'duplicate', jsonb_build_array(pg_temp.id(1), pg_temp.id(2)), 'rejected', '[]'::jsonb),
  'stored ids come back as duplicate, even with other fields that are now stale or missing'
);
select is(
  public.record_xp(jsonb_build_array(pg_temp.event(3, 10, 'cajun', now()), pg_temp.event(3, 10, 'cajun', now()))),
  jsonb_build_object('accepted', jsonb_build_array(pg_temp.id(3)), 'duplicate', jsonb_build_array(pg_temp.id(3)), 'rejected', '[]'::jsonb),
  'the same id twice in one batch is stored once'
);
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(1, 10, 'cajun', now()) || jsonb_build_object('client_event_id', upper(pg_temp.id(1)))
  )) -> 'duplicate',
  jsonb_build_array(upper(pg_temp.id(1))),
  'an id in capitals is the same event, and comes back as it was sent'
);
select is((select sum(amount) from public.xp_events), 40::bigint, 'repeats changed nothing');

-- Row level security.
select pg_temp.sign_in('90000000-0000-0000-0000-000000000002');
select is_empty($$ select 1 from public.xp_events $$, 'another user sees none of these rows');
select is(
  public.record_xp(jsonb_build_array(pg_temp.event(1, 5, 'cajun', now()))) -> 'accepted',
  jsonb_build_array(pg_temp.id(1)),
  'another user can store the same event id'
);
select is((select count(*) from public.xp_events), 1::bigint, 'and sees only that row');
select throws_ok(
  $$ insert into public.xp_events (user_id, client_event_id, amount, language, earned_at)
     values ('90000000-0000-0000-0000-000000000002', gen_random_uuid(), 1, 'cajun', now()) $$,
  '42501', 'permission denied for table xp_events', 'a direct insert is denied'
);
select throws_ok(
  $$ update public.xp_events set amount = 9 $$,
  '42501', 'permission denied for table xp_events', 'a direct update is denied'
);
select throws_ok(
  $$ delete from public.xp_events $$,
  '42501', 'permission denied for table xp_events', 'a direct delete is denied'
);

-- Time window.
select pg_temp.sign_in('90000000-0000-0000-0000-000000000003');
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(1, 1, 'cajun', now() - interval '168 hours'),
    pg_temp.event(2, 1, 'cajun', now() - interval '168 hours 1 second'),
    pg_temp.event(3, 1, 'cajun', now() + interval '5 minutes'),
    pg_temp.event(4, 1, 'cajun', now() + interval '5 minutes 1 second')
  )),
  jsonb_build_object(
    'accepted', jsonb_build_array(pg_temp.id(1), pg_temp.id(3)),
    'duplicate', '[]'::jsonb,
    'rejected', jsonb_build_array(
      jsonb_build_object('client_event_id', pg_temp.id(2), 'reason', 'stale'),
      jsonb_build_object('client_event_id', pg_temp.id(4), 'reason', 'future')
    )
  ),
  'exactly 7 days late and 5 minutes early are accepted, one second more is not'
);

-- Hostile input. Each bad item sits beside a good one, which must still be stored.
select is(
  public.record_xp(jsonb_build_array(bad.item, pg_temp.event(100 + bad.n, 1, 'kreole', now()))),
  jsonb_build_object(
    'accepted', jsonb_build_array(pg_temp.id(100 + bad.n)),
    'duplicate', '[]'::jsonb,
    'rejected', jsonb_build_array(jsonb_build_object(
      'client_event_id', case when jsonb_typeof(bad.item -> 'client_event_id') = 'string' then bad.item -> 'client_event_id' end,
      'reason', 'invalid'
    ))
  ),
  'invalid: ' || bad.why
)
from (
  select row_number() over ()::integer as n, why, item
  from (values
    ('null', 'null'::jsonb),
    ('a number', '7'),
    ('a string', '"client_event_id"'),
    ('an array', '["client_event_id"]'),
    ('an empty object', '{}'),
    ('amount 0', pg_temp.event(50, 0, 'cajun', now())),
    ('a negative amount', pg_temp.event(50, -10, 'cajun', now())),
    ('a fractional amount', pg_temp.event(50, 1, 'cajun', now()) || '{"amount": 1.5}'),
    ('an amount in quotes', pg_temp.event(50, 1, 'cajun', now()) || '{"amount": "10"}'),
    ('a null amount', pg_temp.event(50, 1, 'cajun', now()) || '{"amount": null}'),
    ('no amount', pg_temp.event(50, 1, 'cajun', now()) - 'amount'),
    ('a null Language', pg_temp.event(50, 1, null, now())),
    ('an unknown Language', pg_temp.event(50, 1, 'Cajun', now())),
    ('no Language', pg_temp.event(50, 1, 'cajun', now()) - 'language'),
    ('a bad uuid', pg_temp.event(50, 1, 'cajun', now()) || '{"client_event_id": "not-a-uuid"}'),
    ('a uuid in braces', pg_temp.event(50, 1, 'cajun', now()) || '{"client_event_id": "{eeeeeeee-0000-4000-8000-000000000050}"}'),
    ('a number as id', pg_temp.event(50, 1, 'cajun', now()) || '{"client_event_id": 50}'),
    ('no id', pg_temp.event(50, 1, 'cajun', now()) - 'client_event_id'),
    ('no time', pg_temp.event(50, 1, 'cajun', now()) - 'earned_at'),
    ('time infinity', pg_temp.event(50, 1, 'cajun', 'infinity') || '{"earned_at": "infinity"}'),
    ('time -infinity', pg_temp.event(50, 1, 'cajun', now()) || '{"earned_at": "-infinity"}'),
    ('time now', pg_temp.event(50, 1, 'cajun', now()) || '{"earned_at": "now"}'),
    ('an impossible date', pg_temp.event(50, 1, 'cajun', now()) || '{"earned_at": "2026-02-30T10:00:00Z"}'),
    ('an impossible offset', pg_temp.event(50, 1, 'cajun', now()) || '{"earned_at": "2026-12-30T10:00:00+99:99"}'),
    ('a time with no offset', pg_temp.event(50, 1, 'cajun', now()) || jsonb_build_object('earned_at', rtrim(pg_temp.iso(now()), 'Z'))),
    ('a time as a number', pg_temp.event(50, 1, 'cajun', now()) || '{"earned_at": 1798600000000}')
  ) as t(why, item)
) as bad;

select is(
  public.record_xp(batch.events),
  '{"error": "invalid_batch"}',
  'refused whole: ' || batch.why
)
from (values
  ('null', null::jsonb),
  ('a JSON null', 'null'),
  ('an object', pg_temp.event(60, 1, 'cajun', now())),
  ('a string', '"[]"'),
  ('101 events', (select jsonb_agg(pg_temp.event(1000 + n, 1, 'cajun', now())) from generate_series(1, 101) as n))
) as batch(why, events);
select is_empty(
  $$ select 1 from public.xp_events where client_event_id::text in (pg_temp.id(50), pg_temp.id(60), pg_temp.id(1001)) $$,
  'nothing from a bad item or a refused batch is stored'
);
select is(
  jsonb_array_length(public.record_xp(
    (select jsonb_agg(pg_temp.event(1000 + n, 1, 'cajun', now())) from generate_series(1, 100) as n)
  ) -> 'accepted'),
  100,
  '100 events are taken'
);

-- Caps.
select pg_temp.sign_in('90000000-0000-0000-0000-000000000004');
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(1, 160, 'kreole', now()),
    pg_temp.event(2, 250, 'kreole', now()),
    pg_temp.event(3, 251, 'kreole', now()),
    pg_temp.event(4, 1, 'kreole', now()) || '{"amount": 1e400}'
  )),
  jsonb_build_object(
    'accepted', jsonb_build_array(pg_temp.id(1), pg_temp.id(2)),
    'duplicate', '[]'::jsonb,
    'rejected', jsonb_build_array(
      jsonb_build_object('client_event_id', pg_temp.id(3), 'reason', 'over_event_cap'),
      jsonb_build_object('client_event_id', pg_temp.id(4), 'reason', 'over_event_cap')
    )
  ),
  'the longest Lesson (160) fits under the event cap of 250, and 251 does not'
);

-- 39 x 250 = 9,750 of the 10,000 for that day.
select is(
  jsonb_array_length(public.record_xp(
    (select jsonb_agg(pg_temp.event(100 + n, 250, 'cajun', pg_temp.central(2, '12:00'))) from generate_series(1, 39) as n)
  ) -> 'accepted'),
  39,
  'a day close to the cap is accepted'
);
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(201, 200, 'cajun', pg_temp.central(2, '12:00')),
    pg_temp.event(202, 51, 'cajun', pg_temp.central(2, '12:00')),
    pg_temp.event(203, 50, 'cajun', pg_temp.central(2, '23:59:59')),
    pg_temp.event(204, 1, 'cajun', pg_temp.central(2, '00:00')),
    pg_temp.event(205, 1, 'cajun', pg_temp.central(1, '00:00')),
    pg_temp.event(206, 1, 'cajun', pg_temp.central(3, '23:59:59')),
    pg_temp.event(207, 250, 'kreole', pg_temp.central(2, '12:00'))
  )),
  jsonb_build_object(
    'accepted', jsonb_build_array(pg_temp.id(201), pg_temp.id(203), pg_temp.id(205), pg_temp.id(206), pg_temp.id(207)),
    'duplicate', '[]'::jsonb,
    'rejected', jsonb_build_array(
      jsonb_build_object('client_event_id', pg_temp.id(202), 'reason', 'over_daily_cap'),
      jsonb_build_object('client_event_id', pg_temp.id(204), 'reason', 'over_daily_cap')
    )
  ),
  'the daily cap refuses whole events, resets at Central midnight, and counts each Language alone'
);
select is(
  (select sum(amount) from public.xp_events
   where language = 'cajun' and earned_at >= pg_temp.central(2, '00:00') and earned_at < pg_temp.central(1, '00:00')),
  10000::bigint,
  'the day holds exactly the cap'
);
select pg_temp.sign_in('90000000-0000-0000-0000-000000000005');
select is(
  jsonb_array_length(public.record_xp(jsonb_build_array(
    pg_temp.event(300, 250, 'cajun', pg_temp.central(2, '12:00'))
  )) -> 'accepted'),
  1,
  'one learner at the cap does not use up another learner''s day'
);
reset role;
insert into public.xp_events (user_id, client_event_id, amount, language, earned_at)
select '90000000-0000-0000-0000-000000000005', gen_random_uuid(), 1, 'kreole', pg_temp.central(2, '12:00')
from generate_series(1, 1999);
set local role authenticated;
select pg_temp.sign_in('90000000-0000-0000-0000-000000000005');
select is(
  public.record_xp(jsonb_build_array(
    pg_temp.event(301, 1, 'kreole', pg_temp.central(2, '13:00')),
    pg_temp.event(302, 1, 'kreole', pg_temp.central(2, '13:00')),
    pg_temp.event(303, 1, 'kreole', pg_temp.central(1, '00:00'))
  )),
  jsonb_build_object(
    'accepted', jsonb_build_array(pg_temp.id(301), pg_temp.id(303)),
    'duplicate', '[]'::jsonb,
    'rejected', jsonb_build_array(jsonb_build_object('client_event_id', pg_temp.id(302), 'reason', 'over_daily_cap'))
  ),
  'a day holds 2,000 events per Language, whatever their XP'
);
select is(
  (select count(*) from public.xp_events
   where language = 'kreole' and earned_at >= pg_temp.central(2, '00:00') and earned_at < pg_temp.central(1, '00:00')),
  2000::bigint,
  'the day holds exactly 2,000 events'
);
reset role;

-- The harness switches loopback to scram-sha-256, which non-superuser dblink needs.
create extension if not exists dblink;
select dblink_connect('a', 'host=127.0.0.1 dbname=postgres user=postgres password=postgres');
select dblink_connect('b', 'host=127.0.0.1 dbname=postgres user=postgres password=postgres');
select dblink_exec('a', $$
  insert into auth.users (id, created_at) values ('61000000-0000-0000-0000-00000000000a', now())
$$);
-- 9,750 today, committed. Then two calls at once, 200 XP each: only one fits.
select dblink_exec('a', $$
  insert into public.xp_events (user_id, client_event_id, amount, language, earned_at)
  select '61000000-0000-0000-0000-00000000000a', gen_random_uuid(), 250, 'cajun', now()
  from generate_series(1, 39)
$$);
create function pg_temp.race(events jsonb) returns text language sql as $$
  select format(
    'select public.record_xp(%L) from (select set_config(''request.jwt.claim.sub'', ''61000000-0000-0000-0000-00000000000a'', false)) as cfg',
    events
  )
$$;
select dblink_exec('a', 'begin');
select is(
  (select result -> 'accepted' from dblink('a', pg_temp.race(jsonb_build_array(
    pg_temp.event(1, 1, 'kreole', now()), pg_temp.event(2, 200, 'cajun', now())
  ))) as t(result jsonb)),
  jsonb_build_array(pg_temp.id(1), pg_temp.id(2)),
  'the first of two concurrent calls is accepted'
);
select dblink_send_query('b', pg_temp.race(jsonb_build_array(
  pg_temp.event(3, 200, 'cajun', now()), pg_temp.event(1, 1, 'kreole', now())
)));
select pg_sleep(0.4);
select is(dblink_is_busy('b'), 1, 'the second call waits for the first');
select is(
  (select a.wait_event from pg_stat_activity as a
   where a.pid <> pg_backend_pid() and a.state = 'active' and a.query like '%record_xp%' limit 1),
  'advisory',
  'on the learner''s lock, before it reads the day''s total'
);
select dblink_exec('a', 'commit');
select is(
  (select result from dblink_get_result('b') as t(result jsonb)),
  jsonb_build_object(
    'accepted', '[]'::jsonb,
    'duplicate', jsonb_build_array(pg_temp.id(1)),
    'rejected', jsonb_build_array(jsonb_build_object('client_event_id', pg_temp.id(3), 'reason', 'over_daily_cap'))
  ),
  'then it sees what the first stored: no pass over the cap and no second copy'
);
select dblink_exec('a', $$ delete from auth.users where id = '61000000-0000-0000-0000-00000000000a' $$);
select dblink_disconnect('a');
select dblink_disconnect('b');

-- Deleting the account.
select fk_ok('public', 'xp_events', 'user_id', 'auth', 'users', 'id', 'xp_events.user_id references auth.users.id');
delete from auth.users where id = '90000000-0000-0000-0000-000000000001';
select is_empty(
  $$ select 1 from public.xp_events where user_id = '90000000-0000-0000-0000-000000000001' $$,
  'deleting an auth user removes their XP'
);
select is(
  (select count(*) from public.xp_events where user_id = '90000000-0000-0000-0000-000000000002'),
  1::bigint,
  'another user keeps theirs'
);

select * from finish(true);
rollback;
