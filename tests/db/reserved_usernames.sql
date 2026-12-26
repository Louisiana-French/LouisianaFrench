begin;

select plan(75);

select ok(
  not has_function_privilege(r.role, 'public.' || f.name || '(text)', 'execute'),
  r.role || ' cannot execute ' || f.name
)
from (values ('public'), ('anon'), ('authenticated')) as r(role)
cross join (values ('username_key'), ('username_is_valid'), ('username_is_blocked')) as f(name);

select ok(
  has_function_privilege('service_role', 'public.' || f.name || '(text)', 'execute'),
  'service_role can execute ' || f.name
)
from (values ('username_key'), ('username_is_valid'), ('username_is_blocked')) as f(name);

insert into auth.users (id, created_at) values
  ('80000000-0000-0000-0000-000000000001', now()),
  ('80000000-0000-0000-0000-000000000002', now()),
  ('80000000-0000-0000-0000-000000000003', now());

set local role authenticated;
select throws_ok(
  $$ select public.username_is_blocked('admin') $$,
  '42501',
  'permission denied for function username_is_blocked',
  'a signed-in learner cannot call the rule directly'
);

select set_config('request.jwt.claim.sub', '80000000-0000-0000-0000-000000000001', true);

select is(public.check_username(name) ->> 'status', 'reserved', name || ' is reserved')
from (values
  ('admin'), ('Admin_'), ('admin1'), ('a_dmin'), ('Àdmin'), ('Admin_Logan'), ('Administrateur'),
  ('support_'), ('Support_Team'), ('staff1'), ('Staff_Logan'), ('official_'), ('OfficialLogan'),
  ('moderator2'), ('Modérateur'), ('Mod_Logan'), ('mod7'), ('m_o_d'), ('T_Boy_'), ('tboy2'),
  ('LouisianaFrench_'), ('Louisiana_French_App'), ('HelpDesk'), ('Root_1'), ('system_2'), ('Owner_1'),
  ('S_e_x'), ('sex_69'), ('Putain_1'), ('the_admin'), ('Logan_official'), ('Fuck_You'), ('oh2shit')
) as refused(name);

select is(public.check_username(name) ->> 'status', 'available', name || ' is available')
from (values
  ('Modeste'), ('Modesta_2'), ('Stafford'), ('Hélène'), ('Owen_1'), ('Adeline'), ('Pedersen'),
  ('Pédro'), ('Sexton'), ('Essex_1'), ('Scunthorpe'), ('Nudelman'), ('Négrier'), ('Boudreaux'),
  ('T_Boyer'), ('T_Boy_Landry'), ('TBoyd'), ('Roots_Music'), ('Systeme_D'), ('Moderne_1'), ('Logan_1'), ('Le_Pedestre'), ('Big_Mod')
) as allowed(name);

select is(public.set_username('Admin_1') ->> 'reason', 'reserved', 'set_username refuses Admin_1');
select is(public.set_username('Modeste') ->> 'username', 'Modeste', 'set_username saves Modeste');
reset role;

select throws_ok(
  $$ update public.profiles set username = 'Admin_1' where id = '80000000-0000-0000-0000-000000000002' $$,
  '23514',
  'new row for relation "profiles" violates check constraint "profiles_username_not_blocked"',
  'the table refuses Admin_1 too'
);

-- A username saved under the old rule.
alter table public.profiles disable trigger user;
alter table public.profiles drop constraint profiles_username_not_blocked;
update public.profiles
set username = 'Helpful', username_key = 'helpful', username_set_at = now()
where id = '80000000-0000-0000-0000-000000000003';
alter table public.profiles add constraint profiles_username_not_blocked
  check (username_key is null or not public.username_is_blocked(username_key)) not valid;
alter table public.profiles enable trigger user;

select ok(
  (select not convalidated from pg_constraint
   where conrelid = 'public.profiles'::regclass and conname = 'profiles_username_not_blocked'),
  'the check leaves saved usernames alone'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '80000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"80000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select results_eq(
  $$ select username from public.profiles $$,
  $$ values ('Helpful'::text) $$,
  'its owner still has the name'
);
select is(public.set_username('Bea_1') ->> 'username', 'Bea_1', 'its owner can change it');
reset role;

select * from finish(true);
rollback;
