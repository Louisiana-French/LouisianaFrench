begin;

select plan(77);

create function pg_temp.uid(n integer) returns uuid language sql as $$
  select ('92000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.give(n integer, amount integer, language text, earned_at timestamptz default now())
returns void language sql as $$
  insert into public.xp_events (user_id, client_event_id, amount, language, earned_at)
  values (pg_temp.uid(n), gen_random_uuid(), amount, language, earned_at)
$$;
create function pg_temp.sign_in(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(pg_temp.uid(n)::text, ''), true)
$$;
-- The rows of one list, in order: rank username xp, then tied, podium, active and me when they apply.
create function pg_temp.lines(list jsonb) returns text language sql as $$
  select string_agg(
    concat_ws(' ', r ->> 'rank', r ->> 'username', r ->> 'xp',
      case when (r ->> 'tied')::boolean then 'tied' end,
      'podium' || (r ->> 'podium'),
      case when (r ->> 'activeWeek')::boolean then 'active' end,
      case when (r ->> 'isMe')::boolean then 'me' end),
    ', ' order by n)
  from jsonb_array_elements(list) with ordinality as t(r, n)
$$;

-- W_01 to W_60 joined. The exceptions follow.
insert into auth.users (id, email, created_at)
select pg_temp.uid(n), 'board-' || n || '@example.com', now() from generate_series(1, 60) as n;
update public.profiles as p set username = 'W_' || lpad(n::text, 2, '0')
from generate_series(1, 60) as n where p.id = pg_temp.uid(n) and n <> 13;
insert into public.leaderboard_members (user_id, opted_in, joined_at)
select pg_temp.uid(n), n <> 15, '2026-01-01T00:00:00Z' from generate_series(1, 60) as n where n <> 14;

-- Rights.
select is(
  has_function_privilege(r.role, 'public.' || f.name, 'execute'),
  r.role in ('anon', 'authenticated') and f.name = 'leaderboard(text, date)',
  r.role || ' execute ' || f.name
)
from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as r(role)
cross join (values ('leaderboard(text, date)'), ('leaderboard_week_start(timestamptz)'), ('leaderboard_week_bounds(date)')) as f(name);
select ok(
  (select prosecdef and provolatile = 's' and proconfig = array['search_path=""']
   from pg_proc where oid = 'public.leaderboard(text, date)'::regprocedure),
  'leaderboard is stable and security definer, with an empty search_path'
);

-- Weeks.
select is(public.leaderboard_week_start(t.moment::timestamptz), t.monday::date, t.moment || ' is in the week of ' || t.monday)
from (values
  ('2026-12-28T05:59:59Z', '2026-12-21'),
  ('2026-12-28T06:00:00Z', '2026-12-28'),
  ('2027-01-04T05:59:59Z', '2026-12-28'),
  ('2027-03-15T04:59:59Z', '2027-03-08'),
  ('2027-03-15T05:00:00Z', '2027-03-15'),
  ('2027-11-08T05:59:59Z', '2027-11-01'),
  ('2027-11-08T06:00:00Z', '2027-11-08')
) as t(moment, monday);
select results_eq(
  $$ select starts_at, ends_at from unnest(array['2026-12-28', '2027-03-08', '2027-11-01']::date[]) as monday
     cross join lateral public.leaderboard_week_bounds(monday) order by starts_at $$,
  $$ values
    (timestamptz '2026-12-28T06:00:00Z', timestamptz '2027-01-04T06:00:00Z'),
    ('2027-03-08T06:00:00Z', '2027-03-15T05:00:00Z'),
    ('2027-11-01T05:00:00Z', '2027-11-08T06:00:00Z') $$,
  'a week runs from Central Monday midnight to the next, also when the clocks change'
);

-- Input.
set local role anon;
select is(public.leaderboard(t.language), '{"error": "invalid_language"}', 'refused Language: ' || coalesce(t.language, 'null'))
from (values (null), (''), ('Cajun'), ('french')) as t(language);
select is(public.leaderboard('cajun', t.week), '{"error": "invalid_week"}', 'refused week: ' || t.week)
from (values
  ('2026-12-22'::date), ('2026-12-27'), ('infinity'), ('-infinity'), ('5874897-12-31'),
  ((date_trunc('week', now() at time zone 'America/Chicago') + interval '7 days')::date)
) as t(week);
select is(
  public.leaderboard('cajun', '4714-11-24 BC') -> 'rankedCount', '0', 'the oldest Monday there is gives an empty board'
);
select is(
  public.leaderboard('cajun'),
  (select jsonb_build_object(
    'weekStart', monday, 'startsAt', monday::timestamp at time zone 'America/Chicago',
    'endsAt', (monday + 7)::timestamp at time zone 'America/Chicago',
    'language', 'cajun', 'rankedCount', 0, 'top', '[]'::jsonb, 'around', '[]'::jsonb, 'me', '{"state": "guest"}'::jsonb
  ) from (select date_trunc('week', now() at time zone 'America/Chicago')::date as monday) as w),
  'a guest sees this week''s empty board'
);
reset role;

-- This week, Louisiana French: 12 listed learners, and four with XP or a place who must not show.
select pg_temp.give(n, xp, 'cajun')
from (values
  (1, 650), (1, 250), (2, 500), (3, 499), (4, 499), (5, 300), (6, 200), (7, 190), (8, 180), (9, 170), (10, 160), (11, 150), (12, 140),
  (13, 999), (14, 888), (15, 777)
) as t(n, xp);
select pg_temp.give(17, 1000, 'kreole');

set local role anon;
select is(
  pg_temp.lines(public.leaderboard('cajun') -> 'top'),
  '1 W_01 900 podium1 active, 2 W_02 500 podium2 active, 3 W_03 499 tied podium3, 3 W_04 499 tied podium3, 5 W_05 300, '
  || '6 W_06 200, 7 W_07 190, 8 W_08 180, 9 W_09 170, 10 W_10 160',
  'a guest sees ranks 1 to 10, with ties, podium and Active week'
);
select is(public.leaderboard('cajun') -> 'around', '[]', 'a guest has nothing around them');
select set_config('test.guest', public.leaderboard('cajun')::text, true);
select is(public.leaderboard('cajun') -> 'me', '{"state": "guest"}', 'a guest is a guest');
select is(public.leaderboard('cajun') -> 'rankedCount', '12', 'only listed learners are counted');
select is(
  pg_temp.lines(public.leaderboard('kreole') -> 'top'), '1 W_17 1000 podium1 active', 'each Language has its own board'
);
select is(
  (select array_agg(distinct key order by key)
   from jsonb_array_elements(public.leaderboard('cajun') -> 'top') as r, jsonb_object_keys(r) as key),
  array['activeWeek', 'isMe', 'podium', 'rank', 'tied', 'username', 'xp'],
  'a row holds nothing else'
);
reset role;

set local role authenticated;
select pg_temp.sign_in(11);
select set_config('test.eleventh', public.leaderboard('cajun')::text, true);
select is(jsonb_array_length(current_setting('test.eleventh')::jsonb -> 'top'), 10, '11th: the top has 10 rows');
select is(pg_temp.lines(current_setting('test.eleventh')::jsonb -> 'around'), '11 W_11 150 me, 12 W_12 140', '11th: around continues the list, no row twice');
select is(
  current_setting('test.eleventh')::jsonb -> 'me',
  '{"state": "ranked", "rank": 11, "xp": 150, "tied": false, "gapToNext": 11, "nextRank": 10}',
  '11th: 11 XP more passes the 160 of the 10th'
);

select pg_temp.sign_in(10);
select is(public.leaderboard('cajun') #>> '{me,rank}', '10', '10th: the caller is 10th');
select is(public.leaderboard('cajun') -> 'around', '[]', '10th: no around, though ranks 11 and 12 follow');
select pg_temp.sign_in(5);
select is(public.leaderboard('cajun') -> 'around', '[]', 'in the top 10 there is no around');
select is(
  public.leaderboard('cajun') -> 'me',
  '{"state": "ranked", "rank": 5, "xp": 300, "tied": false, "gapToNext": 200, "nextRank": 3}',
  'below a tie, the next rank is the tied one'
);
select is(
  (select r ->> 'username' from jsonb_array_elements(public.leaderboard('cajun') -> 'top') as r where (r ->> 'isMe')::boolean),
  'W_05',
  'only the caller''s row is marked as theirs'
);
select pg_temp.sign_in(4);
select is(
  public.leaderboard('cajun') -> 'me',
  '{"state": "ranked", "rank": 3, "xp": 499, "tied": true, "gapToNext": 2, "nextRank": 2}',
  'a tied learner looks past the one they are tied with'
);
select pg_temp.sign_in(1);
select is(
  public.leaderboard('cajun') -> 'me',
  '{"state": "ranked", "rank": 1, "xp": 900, "tied": false, "gapToNext": null, "nextRank": null}',
  'first has no one to pass'
);
select pg_temp.sign_in(13);
select is(public.leaderboard('cajun') -> 'me', '{"state": "no_username", "xp": 999}', 'joined, but no username: not listed');
select pg_temp.sign_in(14);
select is(public.leaderboard('cajun') -> 'me', '{"state": "not_joined", "xp": 888}', 'never joined');
select is(public.leaderboard('kreole') -> 'me', '{"state": "not_joined", "xp": 0}', 'never joined, no XP in this Language');
select pg_temp.sign_in(15);
select is(public.leaderboard('cajun') -> 'me', '{"state": "not_joined", "xp": 777}', 'left');
select pg_temp.sign_in(17);
select is(public.leaderboard('cajun') -> 'me', '{"state": "no_xp"}', 'XP only in Kouri-Vini gives no place on the Louisiana French board');
select is(
  public.leaderboard('cajun') - 'me', current_setting('test.guest')::jsonb - 'me', 'and sees the same board as a guest'
);

-- Leaving takes effect on the next call, for everyone.
select pg_temp.sign_in(3);
select is(public.set_leaderboard_opt_in(false) ->> 'ok', 'true', 'a ranked learner leaves');
select pg_temp.sign_in(11);
select is(
  pg_temp.lines(public.leaderboard('cajun') -> 'top'),
  '1 W_01 900 podium1 active, 2 W_02 500 podium2 active, 3 W_04 499 podium3, 4 W_05 300, '
  || '5 W_06 200, 6 W_07 190, 7 W_08 180, 8 W_09 170, 9 W_10 160, 10 W_11 150 me',
  'they are gone, and the ranks close up'
);
select is(public.leaderboard('cajun') -> 'rankedCount', '11', 'they are no longer counted');
select pg_temp.sign_in(12);
select is(public.set_leaderboard_opt_in(false) ->> 'ok', 'true', 'the learner under 11th leaves');
select is(public.leaderboard('cajun') -> 'around', '[]', 'and has nothing around them');
reset role;

-- Ties across 10th, in the week of 2026-11-30: ranks 1 to 9, then three at 10th, then 13th to 17th.
select pg_temp.give(n, case when n <= 19 then 2000 - n * 10 when n <= 22 then 1000 else 900 - n end, 'cajun', '2026-12-02T12:00:00Z')
from generate_series(11, 27) as n where n not in (13, 14, 15);
select pg_temp.give(n, 3000 - n, 'cajun', '2026-12-02T12:00:00Z') from generate_series(1, 2) as n;
select pg_temp.give(n, 2900 - n, 'cajun', '2026-12-02T12:00:00Z') from generate_series(4, 5) as n;
set local role authenticated;
select pg_temp.sign_in(24);
select set_config('test.straddle', public.leaderboard('cajun', '2026-11-30')::text, true);
select matches(
  pg_temp.lines(current_setting('test.straddle')::jsonb -> 'top'),
  '9 W_19 1810 active, 10 W_20 1000 tied active, 10 W_21 1000 tied active, 10 W_22 1000 tied active$',
  'a tie at 10th is shown whole'
);
select is(
  pg_temp.lines(current_setting('test.straddle')::jsonb -> 'around'),
  '13 W_23 877 active, 14 W_24 876 active me, 15 W_25 875 active, 16 W_26 874 active',
  'around leaves out the row above that the top already shows'
);
reset role;

-- 60 learners tied for first, in the week of 2026-11-23.
delete from public.leaderboard_members;
insert into public.leaderboard_members (user_id, opted_in, joined_at)
select pg_temp.uid(n), true, '2026-01-01T00:00:00Z' from generate_series(1, 60) as n;
update public.profiles set username = 'W_13' where id = pg_temp.uid(13);
select pg_temp.give(n, 10, 'cajun', '2026-11-25T12:00:00Z') from generate_series(1, 60) as n;
set local role authenticated;
select pg_temp.sign_in(58);
select set_config('test.crowd', public.leaderboard('cajun', '2026-11-23')::text, true);
select is(jsonb_array_length(current_setting('test.crowd')::jsonb -> 'top'), 50, 'a crowd tied for first is cut at 50 rows');
select is(
  pg_temp.lines(current_setting('test.crowd')::jsonb -> 'around'),
  '1 W_56 10 tied podium1, 1 W_57 10 tied podium1, 1 W_58 10 tied podium1 me, 1 W_59 10 tied podium1, 1 W_60 10 tied podium1',
  'and a caller past the cut still sees their row'
);
select is(current_setting('test.crowd')::jsonb -> 'rankedCount', '60', 'all 60 are counted');
select ok(
  concat(
    current_setting('test.guest'), current_setting('test.eleventh'), current_setting('test.straddle'), current_setting('test.crowd')
  ) !~ '92000000-|@',
  'no answer holds an id or an email'
);
reset role;

-- The week's edges, on the 169-hour week the clocks went back (Nov 1, 2026) and the 167-hour one (Mar 8, 2026).
select pg_temp.give(n, 7, 'kreole', edge::timestamptz)
from (values
  (31, '2026-10-26T04:59:59Z'), (32, '2026-10-26T05:00:00Z'), (33, '2026-11-02T05:59:59Z'), (34, '2026-11-02T06:00:00Z'),
  (35, '2026-03-02T05:59:59Z'), (36, '2026-03-02T06:00:00Z'), (37, '2026-03-09T04:59:59Z'), (38, '2026-03-09T05:00:00Z')
) as t(n, edge);
set local role anon;
select is(
  (select string_agg(r ->> 'username', ' ') from jsonb_array_elements(public.leaderboard('kreole', t.monday) -> 'top') as r),
  t.listed, 'the week of ' || t.monday || ' holds its own XP only'
)
from (values
  ('2026-10-26'::date, 'W_32 W_33'), ('2026-11-02', 'W_34'), ('2026-03-02', 'W_36 W_37'), ('2026-03-09', 'W_38')
) as t(monday, listed);
reset role;

-- A learner who joined on 2026-10-26 at 00:00 Central is not in the week that ended then.
update public.leaderboard_members set joined_at = '2026-10-26T05:00:00Z' where user_id = pg_temp.uid(41);
select pg_temp.give(41, 9, 'cajun', '2026-10-20T12:00:00Z');
select pg_temp.give(41, 9, 'cajun', '2026-10-26T05:00:00Z');
set local role authenticated;
select pg_temp.sign_in(41);
select is(public.leaderboard('cajun', '2026-10-19') -> 'top', '[]', 'a week that ended before they joined does not list them');
select is(public.leaderboard('cajun', '2026-10-19') -> 'me', '{"state": "not_joined", "xp": 9}', 'and tells them they had not joined yet');
select is(public.leaderboard('cajun', '2026-10-26') #>> '{me,state}', 'ranked', 'the week they joined in does');
reset role;
update public.leaderboard_members set joined_at = '2026-10-28T18:00:00Z' where user_id = pg_temp.uid(41);
set local role authenticated;
select is(public.leaderboard('cajun', '2026-10-26') #>> '{me,state}', 'ranked', 'and so does a week they joined halfway through');
reset role;

-- Late XP. In the last second of a week (the last hour, when the clocks went back) the end of the
-- week before is over 7 days ago, so this one test would fail then.
set local role authenticated;
select pg_temp.sign_in(40);
select is(
  jsonb_array_length(public.record_xp(jsonb_build_array(jsonb_build_object(
    'client_event_id', gen_random_uuid(), 'amount', 25, 'language', 'kreole',
    'earned_at', to_char(
      ((date_trunc('week', now() at time zone 'America/Chicago') - interval '1 second') at time zone 'America/Chicago') at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  ))) -> 'accepted'),
  1, 'XP earned at Sunday 23:59:59 is accepted after the week ended'
);
select is(public.leaderboard('kreole') -> 'me', '{"state": "no_xp"}', 'it does not count this week');
select is(
  public.leaderboard('kreole', (date_trunc('week', now() at time zone 'America/Chicago') - interval '7 days')::date) #>> '{me,xp}',
  '25', 'it counts in the week it was earned'
);
reset role;

select * from finish(true);
rollback;
