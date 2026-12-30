-- XP on the server as an append-only ledger. record_xp is the only write path.

create table public.xp_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  client_event_id uuid not null,
  amount integer not null,
  language text not null,
  earned_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, client_event_id),
  constraint xp_events_amount_positive check (amount > 0),
  constraint xp_events_language_known check (language in ('cajun', 'kreole'))
);

-- Weekly board: one Language, one week, XP per learner. It reads the index alone.
create index xp_events_language_earned_at
  on public.xp_events (language, earned_at) include (user_id, amount);
-- Daily cap: one learner's day. record_xp sums it once per event.
create index xp_events_user_language_earned_at
  on public.xp_events (user_id, language, earned_at) include (amount);

alter table public.xp_events enable row level security;

revoke all on table public.xp_events from public, anon, authenticated, service_role;
grant select on table public.xp_events to authenticated;

create policy xp_events_select_own
  on public.xp_events
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- The one place that sets the board's time zone.
create function public.leaderboard_zone()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'America/Chicago'
$$;

create function public.xp_day_bounds(moment timestamptz, out starts_at timestamptz, out ends_at timestamptz)
language sql
immutable
set search_path = ''
as $$
  select
    day at time zone public.leaderboard_zone(),
    (day + interval '1 day') at time zone public.leaderboard_zone()
  from (select date_trunc('day', moment at time zone public.leaderboard_zone()) as day) as local
$$;

-- per_event: the largest award is a perfect Lesson. A right answer gives 10 XP (6 for a due Card),
-- introductions included (lessonXpDelta in src/utils/activityOutcome.js). The longest Lessons have
-- 16 Activities, for example cajun_u02_review and kreole_u07_review, so 160 XP. Daily Review gives
-- at most 15 x 8 = 120, Mistake Review 10 and Speech Practice 1. 250 leaves room for a Lesson of
-- 25 Activities. A longer one needs a higher cap first, or its XP is refused.
--
-- per_day, for one Language: 10,000 XP is 1,000 right answers. The whole Louisiana French course
-- is 800 Activities, so finishing all 54 Lessons in one day without a mistake gives 8,000.
--
-- events_per_day, for one Language: keeps one account from filling the table with 1 XP events.
-- Speech Practice gives one event per take, and nobody records 2,000 takes in a day.
create function public.xp_caps(out per_event integer, out per_day integer, out events_per_day integer)
language sql
immutable
set search_path = ''
as $$
  select 250, 10000, 2000
$$;

-- A bad event never fails the call: it comes back in rejected. Only a value that is not an array,
-- or an array of more than 100, is refused whole, with { error } and nothing stored.
create function public.record_xp(events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  caps record;
  item jsonb;
  id_text text;
  event_id uuid;
  event_amount numeric;
  event_language text;
  earned_text text;
  event_earned_at timestamptz;
  day record;
  stored record;
  refusal text;
  accepted text[] := '{}';
  duplicate text[] := '{}';
  rejected jsonb := '[]';
begin
  if uid is null then
    return jsonb_build_object('error', 'not_signed_in');
  end if;
  if jsonb_typeof(events) is distinct from 'array' then
    return jsonb_build_object('error', 'invalid_batch');
  end if;
  if jsonb_array_length(events) > 100 then
    return jsonb_build_object('error', 'invalid_batch');
  end if;

  -- Two calls from one learner run one after the other. Otherwise both could read the same day's
  -- total and pass the cap together. Each statement below sees what the earlier call committed.
  perform pg_advisory_xact_lock(hashtextextended('record_xp:' || uid::text, 0));

  select * into caps from public.xp_caps();

  for item in select value from jsonb_array_elements(events)
  loop
    refusal := null;
    event_amount := null;
    event_earned_at := null;
    id_text := case when jsonb_typeof(item -> 'client_event_id') = 'string' then item ->> 'client_event_id' end;

    if id_text is null
      or id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      rejected := rejected || jsonb_build_object('client_event_id', id_text, 'reason', 'invalid');
      continue;
    end if;
    event_id := id_text::uuid;

    -- Before every other check: a retry of a stored event is a duplicate even when it is now too old.
    if exists (
      select 1 from public.xp_events as e
      where e.user_id = uid and e.client_event_id = event_id
    ) then
      duplicate := duplicate || id_text;
      continue;
    end if;

    if jsonb_typeof(item -> 'amount') = 'number' then
      event_amount := (item ->> 'amount')::numeric;
    end if;
    event_language := item ->> 'language';
    earned_text := item ->> 'earned_at';
    -- Only a full timestamp with its offset. A plain cast would also take 'now', 'infinity',
    -- or a time in the session's zone.
    if earned_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      begin
        event_earned_at := earned_text::timestamptz;
      exception
        -- The 30th of February, or an offset of 99 hours.
        when data_exception then null;
      end;
    end if;

    -- 168 hours, not 7 days: a day's length depends on the session's zone, which a client can set.
    if event_amount is null or event_amount <= 0 or event_amount <> trunc(event_amount)
      or event_language is null or event_language not in ('cajun', 'kreole')
      or event_earned_at is null then
      refusal := 'invalid';
    elsif event_earned_at > now() + interval '5 minutes' then
      refusal := 'future';
    elsif event_earned_at < now() - interval '168 hours' then
      refusal := 'stale';
    elsif event_amount > caps.per_event then
      refusal := 'over_event_cap';
    else
      select * into day from public.xp_day_bounds(event_earned_at);
      select coalesce(sum(e.amount), 0) as xp, count(*) as events into stored
      from public.xp_events as e
      where e.user_id = uid
        and e.language = event_language
        and e.earned_at >= day.starts_at
        and e.earned_at < day.ends_at;
      if stored.xp + event_amount > caps.per_day or stored.events >= caps.events_per_day then
        refusal := 'over_daily_cap';
      end if;
    end if;

    if refusal is not null then
      rejected := rejected || jsonb_build_object('client_event_id', id_text, 'reason', refusal);
      continue;
    end if;

    insert into public.xp_events (user_id, client_event_id, amount, language, earned_at)
    values (uid, event_id, event_amount::integer, event_language, event_earned_at);
    accepted := accepted || id_text;
  end loop;

  return jsonb_build_object('accepted', accepted, 'duplicate', duplicate, 'rejected', rejected);
exception
  -- The account was deleted, but its access token has not expired yet.
  when foreign_key_violation then
    return jsonb_build_object('error', 'not_signed_in');
end;
$$;

revoke all on function public.leaderboard_zone() from public, anon, authenticated, service_role;
revoke all on function public.xp_day_bounds(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.xp_caps() from public, anon, authenticated, service_role;
revoke all on function public.record_xp(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_xp(jsonb) to authenticated;
