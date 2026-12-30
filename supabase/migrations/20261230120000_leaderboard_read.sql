-- The weekly board, computed on every read. A new week needs no job: the week functions roll over.

create function public.leaderboard_week_start(ts timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select date_trunc('week', ts at time zone public.leaderboard_zone())::date
$$;

create function public.leaderboard_week_bounds(week_start date, out starts_at timestamptz, out ends_at timestamptz)
language sql
immutable
set search_path = ''
as $$
  select
    week_start::timestamp at time zone public.leaderboard_zone(),
    (week_start + 7)::timestamp at time zone public.leaderboard_zone()
$$;

-- Guests can call this, so it never returns an id or an email, and it does not tell a caller that
-- someone else has XP but is not listed. One call reads one Language and one week.
create function public.leaderboard(language text, week_start date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Ties can put any number of learners in the top 10. No answer carries more rows than this.
  max_top constant integer := 50;
  uid uuid := auth.uid();
  board_language text := leaderboard.language;
  this_week date := public.leaderboard_week_start(now());
  monday date := coalesce(leaderboard.week_start, this_week);
  week record;
  board jsonb;
  ranked_me jsonb;
  my_xp bigint;
  me jsonb;
begin
  if board_language is null or board_language not in ('cajun', 'kreole') then
    return jsonb_build_object('error', 'invalid_language');
  end if;
  if not isfinite(monday) or monday > this_week or extract(isodow from monday) <> 1 then
    return jsonb_build_object('error', 'invalid_week');
  end if;
  select * into week from public.leaderboard_week_bounds(monday);

  with totals as materialized (
    select e.user_id, sum(e.amount) as xp
    from public.xp_events as e
    where e.language = board_language
      and e.earned_at >= week.starts_at
      and e.earned_at < week.ends_at
    group by e.user_id
  ),
  ranked as materialized (
    select
      t.user_id,
      p.username,
      t.xp,
      rank() over (order by t.xp desc) as rank,
      row_number() over (order by t.xp desc, p.username_key) as position,
      count(*) over (partition by t.xp) > 1 as tied
    from totals as t
    -- Nobody appears in a week that ended before they first joined.
    join public.leaderboard_members as m on m.user_id = t.user_id and m.opted_in and m.joined_at < week.ends_at
    join public.profiles as p on p.id = t.user_id and p.username is not null
  ),
  size as (
    select
      count(*) as ranked_count,
      least(count(*) filter (where r.rank <= 10), max_top) as top_count
    from ranked as r
  ),
  mine as (
    select * from ranked as r where r.user_id = uid
  ),
  shown as (
    select
      r.position,
      r.position <= size.top_count as in_top,
      jsonb_build_object(
        'rank', r.rank,
        'username', r.username,
        'xp', r.xp,
        'tied', r.tied,
        'podium', case when r.rank <= 3 then r.rank end,
        'activeWeek', r.xp >= 500,
        'isMe', r.user_id is not distinct from uid
      ) as line
    from ranked as r
    cross join size
    left join mine on true
    where r.position <= size.top_count
      or (mine.position > size.top_count and r.position between mine.position - 2 and mine.position + 2)
  )
  select
    jsonb_build_object(
      'weekStart', monday,
      'startsAt', week.starts_at,
      'endsAt', week.ends_at,
      'language', board_language,
      'rankedCount', size.ranked_count,
      'top', coalesce((select jsonb_agg(s.line order by s.position) from shown as s where s.in_top), '[]'),
      'around', coalesce((select jsonb_agg(s.line order by s.position) from shown as s where not s.in_top), '[]')
    ),
    (
      select jsonb_build_object(
        'state', 'ranked',
        'rank', mine.rank,
        'xp', mine.xp,
        'tied', mine.tied,
        -- XP needed to pass the next learner up, not to draw level.
        'gapToNext', above.xp - mine.xp + 1,
        'nextRank', above.rank
      )
      from mine
      left join lateral (
        select r.xp, r.rank from ranked as r where r.xp > mine.xp order by r.xp limit 1
      ) as above on true
    ),
    coalesce((select t.xp from totals as t where t.user_id = uid), 0)
  into board, ranked_me, my_xp
  from size;

  if uid is null then
    me := jsonb_build_object('state', 'guest');
  elsif ranked_me is not null then
    me := ranked_me;
  elsif not exists (select 1 from public.profiles as p where p.id = uid and p.username is not null) then
    me := jsonb_build_object('state', 'no_username', 'xp', my_xp);
  elsif not exists (select 1 from public.leaderboard_members as m where m.user_id = uid and m.opted_in and m.joined_at < week.ends_at) then
    me := jsonb_build_object('state', 'not_joined', 'xp', my_xp);
  else
    me := jsonb_build_object('state', 'no_xp');
  end if;

  return board || jsonb_build_object('me', me);
end;
$$;

revoke all on function public.leaderboard_week_start(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.leaderboard_week_bounds(date) from public, anon, authenticated, service_role;
revoke all on function public.leaderboard(text, date) from public, anon, authenticated, service_role;
grant execute on function public.leaderboard(text, date) to anon, authenticated;
