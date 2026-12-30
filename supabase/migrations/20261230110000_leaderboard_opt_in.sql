-- Who chose to be on the public board. set_leaderboard_opt_in is the only write path.
--
-- Not columns on profiles: every update of a profiles row checks its username again, so a learner
-- whose saved username is reserved by now could neither join nor, worse, leave.

create table public.leaderboard_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  opted_in boolean not null,
  joined_at timestamptz not null default now()
);

comment on column public.leaderboard_members.joined_at is 'First join. Leaving and joining again keep it.';

alter table public.leaderboard_members enable row level security;

-- No policy and no grant: a learner reads their own choice through leaderboard() only.
revoke all on table public.leaderboard_members from public, anon, authenticated, service_role;

create function public.set_leaderboard_opt_in("join" boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  wants_in boolean := "join";
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if wants_in is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if not wants_in then
    update public.leaderboard_members as m set opted_in = false where m.user_id = uid and m.opted_in;
    return jsonb_build_object('ok', true, 'optedIn', false);
  end if;

  if not exists (select 1 from public.profiles as p where p.id = uid and p.username is not null) then
    return jsonb_build_object('ok', false, 'reason', 'no_username');
  end if;

  insert into public.leaderboard_members as m (user_id, opted_in) values (uid, true)
  on conflict (user_id) do update set opted_in = true where not m.opted_in;
  return jsonb_build_object('ok', true, 'optedIn', true);
end;
$$;

revoke all on function public.set_leaderboard_opt_in(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_leaderboard_opt_in(boolean) to authenticated;
