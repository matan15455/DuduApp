-- DuduApp 2.0 — team schedule. See docs/team-v2-design.md.
-- Clients never read or write tables directly: reads go through team_snapshot()
-- and writes through RPCs. The only directly readable row is sync_state, which
-- Realtime watches so devices know when to refetch.

create domain public.hhmm as text
  check (value ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
create domain public.slot as text
  check (value in ('morning', 'afternoon', 'night'));

create table public.settings (
  id smallint primary key default 1 check (id = 1),
  -- While true, any signed-in device may pick who it is (dev_claim_employee).
  dev_mode boolean not null default true,
  hours jsonb not null default
    '{"morning":["06:00","14:00"],"afternoon":["14:00","22:00"],"night":["22:00","06:00"]}'
);
insert into public.settings default values;

create table public.sync_state (
  id smallint primary key default 1 check (id = 1),
  version bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.sync_state default values;

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 40),
  role text not null default 'worker' check (role in ('worker', 'manager')),
  active boolean not null default true,
  -- Names as they appear in the Excel schedule, for import.
  aliases text[] not null default '{}',
  sort smallint not null default 0
);

create table public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 40),
  sort smallint not null default 0
);

create table public.crew_members (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid not null references public.crews on delete cascade,
  employee_id uuid not null references public.employees on delete cascade,
  from_date date,
  to_date date,
  check (from_date is null or to_date is null or to_date >= from_date)
);

create table public.crew_rotations (
  crew_id uuid not null references public.crews on delete cascade,
  from_date date not null,
  -- First "morning" day of the 16-day cycle.
  anchor date not null,
  primary key (crew_id, from_date)
);

create table public.fixed_patterns (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees on delete cascade,
  weekdays smallint[] not null
    check (weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  slot public.slot not null,
  start_time public.hhmm not null,
  end_time public.hhmm not null,
  work_holidays boolean not null default false,
  from_date date,
  to_date date
);

-- Published exception for one position: (date, slot, rostered owner).
create table public.assignments (
  date date not null,
  slot public.slot not null,
  owner uuid not null references public.employees,
  filled_by uuid references public.employees,
  reason text not null default ''
    check (reason in ('', 'vacation', 'sick', 'reserve', 'swap', 'other')),
  start_time public.hhmm,
  end_time public.hhmm,
  updated_by uuid references public.employees,
  updated_at timestamptz not null default now(),
  primary key (date, slot, owner),
  check ((start_time is null) = (end_time is null))
);
create index assignments_date on public.assignments (date);

create table public.extras (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  employee_id uuid not null references public.employees,
  slot public.slot,
  start_time public.hhmm not null,
  end_time public.hhmm not null,
  note text not null default '' check (length(note) <= 200)
);
create index extras_date on public.extras (date);

-- Which employee a signed-in session acts as.
create table public.app_users (
  user_id uuid primary key references auth.users on delete cascade,
  employee_id uuid not null references public.employees on delete cascade,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  version bigint not null,
  at timestamptz not null default now(),
  actor uuid references public.employees,
  entity text not null,
  key text not null,
  before jsonb,
  after jsonb,
  summary text not null default ''
);
create index audit_log_key on public.audit_log (key);

-- Row level security: deny everything by default.
alter table public.settings enable row level security;
alter table public.sync_state enable row level security;
alter table public.employees enable row level security;
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.crew_rotations enable row level security;
alter table public.fixed_patterns enable row level security;
alter table public.assignments enable row level security;
alter table public.extras enable row level security;
alter table public.app_users enable row level security;
alter table public.audit_log enable row level security;
revoke all on all tables in schema public from anon, authenticated;

-- Helpers ---------------------------------------------------------------

create function public.current_employee() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.employee_id
  from public.app_users u
  join public.employees e on e.id = u.employee_id
  where u.user_id = auth.uid() and e.active
$$;

create function public.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.app_users u
    join public.employees e on e.id = u.employee_id
    where u.user_id = auth.uid() and e.active and e.role = 'manager'
  )
$$;

create function public.israel_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Jerusalem')::date
$$;

grant select on public.sync_state to authenticated;
create policy "linked users read version" on public.sync_state
  for select to authenticated using (public.current_employee() is not null);

-- Development identity (replaced by real sign-in before production) -----

create function public.dev_roster()
returns table (id uuid, name text, role text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if not (select s.dev_mode from public.settings s) then
    raise exception 'dev_mode_off' using errcode = '42501';
  end if;
  return query
    select e.id, e.name, e.role from public.employees e
    where e.active order by e.sort, e.name;
end
$$;

create function public.dev_claim_employee(p_employee uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if not (select s.dev_mode from public.settings s) then
    raise exception 'dev_mode_off' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.employees e where e.id = p_employee and e.active
  ) then
    raise exception 'unknown_employee' using errcode = '22023';
  end if;
  insert into public.app_users (user_id, employee_id)
  values (auth.uid(), p_employee)
  on conflict (user_id) do update set employee_id = excluded.employee_id;
end
$$;

-- Read ------------------------------------------------------------------

create function public.team_snapshot(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  manager boolean := public.is_manager();
  f date := coalesce(p_from, public.israel_today() - 60);
  t date := coalesce(p_to, public.israel_today() + 180);
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  if t < f or t - f > 400 then
    raise exception 'range' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'version', (select v.version from public.sync_state v),
    'from', f,
    'to', t,
    'me', me,
    'manager', manager,
    'hours', (select s.hours from public.settings s),
    'employees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'role', e.role, 'active', e.active
      ) order by e.sort, e.name)
      from public.employees e), '[]'),
    'crews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'employeeId', m.employee_id, 'from', m.from_date, 'to', m.to_date))
          from public.crew_members m where m.crew_id = c.id), '[]'),
        'rotations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'from', r.from_date, 'anchor', r.anchor) order by r.from_date)
          from public.crew_rotations r where r.crew_id = c.id), '[]')
      ) order by c.sort, c.name)
      from public.crews c), '[]'),
    'fixed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employeeId', p.employee_id, 'weekdays', to_jsonb(p.weekdays),
        'slot', p.slot, 'start', p.start_time, 'end', p.end_time,
        'workHolidays', p.work_holidays, 'from', p.from_date, 'to', p.to_date))
      from public.fixed_patterns p), '[]'),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', a.date, 'slot', a.slot, 'owner', a.owner,
        'filledBy', a.filled_by,
        -- Why someone is away is visible only to managers and those involved.
        'reason', case
          when manager or me = a.owner or me = a.filled_by
            or a.reason in ('', 'swap') then a.reason
          else 'away' end,
        'start', a.start_time, 'end', a.end_time))
      from public.assignments a where a.date between f and t), '[]'),
    'extras', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'date', x.date, 'employeeId', x.employee_id,
        'slot', x.slot, 'start', x.start_time, 'end', x.end_time,
        'note', x.note))
      from public.extras x where x.date between f and t), '[]')
  );
end
$$;

-- Write -----------------------------------------------------------------

-- Applies a batch of schedule changes atomically. Fails with
-- version_conflict when someone published since p_expected was read.
create function public.publish_changes(
  p_expected bigint,
  p_ops jsonb,
  p_summary text default ''
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  v bigint;
  op jsonb;
  k text;
  before_row jsonb;
  after_row jsonb;
  d date;
  s text;
  o uuid;
  filler uuid;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) is distinct from 'array'
    or jsonb_array_length(p_ops) = 0
    or jsonb_array_length(p_ops) > 500 then
    raise exception 'ops' using errcode = '22023';
  end if;
  select x.version into v from public.sync_state x where x.id = 1 for update;
  if v <> p_expected then
    raise exception 'version_conflict' using errcode = '40001', detail = v::text;
  end if;
  v := v + 1;

  for op in select * from jsonb_array_elements(p_ops) loop
    case op ->> 'kind'
    when 'assignment.set', 'assignment.clear' then
      d := (op ->> 'date')::date;
      s := op ->> 'slot';
      o := (op ->> 'owner')::uuid;
      k := concat_ws('|', d, s, o);
      select to_jsonb(x) into before_row from public.assignments x
      where x.date = d and x.slot = s and x.owner = o;
      if op ->> 'kind' = 'assignment.clear' then
        delete from public.assignments x
        where x.date = d and x.slot = s and x.owner = o;
        after_row := null;
      else
        filler := (op ->> 'filledBy')::uuid;
        if filler is not null and not exists (
          select 1 from public.employees e where e.id = filler and e.active
        ) then
          raise exception 'unknown_employee' using errcode = '22023';
        end if;
        insert into public.assignments as x
          (date, slot, owner, filled_by, reason, start_time, end_time,
           updated_by, updated_at)
        values
          (d, s, o, filler, coalesce(op ->> 'reason', ''), op ->> 'start',
           op ->> 'end', me, now())
        on conflict (date, slot, owner) do update set
          filled_by = excluded.filled_by,
          reason = excluded.reason,
          start_time = excluded.start_time,
          end_time = excluded.end_time,
          updated_by = me,
          updated_at = now();
        select to_jsonb(x) into after_row from public.assignments x
        where x.date = d and x.slot = s and x.owner = o;
      end if;
      insert into public.audit_log (version, actor, entity, key, before, after, summary)
      values (v, me, 'assignment', k, before_row, after_row, coalesce(p_summary, ''));

    when 'extra.add' then
      insert into public.extras (date, employee_id, slot, start_time, end_time, note)
      values ((op ->> 'date')::date, (op ->> 'employeeId')::uuid, op ->> 'slot',
              op ->> 'start', op ->> 'end', coalesce(op ->> 'note', ''))
      returning to_jsonb(extras) into after_row;
      insert into public.audit_log (version, actor, entity, key, before, after, summary)
      values (v, me, 'extra', after_row ->> 'id', null, after_row, coalesce(p_summary, ''));

    when 'extra.remove' then
      delete from public.extras x where x.id = (op ->> 'id')::uuid
      returning to_jsonb(x) into before_row;
      if before_row is null then
        raise exception 'unknown_extra' using errcode = '22023';
      end if;
      insert into public.audit_log (version, actor, entity, key, before, after, summary)
      values (v, me, 'extra', op ->> 'id', before_row, null, coalesce(p_summary, ''));

    when 'rotation.set' then
      d := (op ->> 'from')::date;
      -- Rotations only change going forward, except while setting up.
      if d < public.israel_today()
        and not (select x.dev_mode from public.settings x) then
        raise exception 'past_rotation' using errcode = '22023';
      end if;
      select to_jsonb(r) into before_row from public.crew_rotations r
      where r.crew_id = (op ->> 'crewId')::uuid and r.from_date = d;
      insert into public.crew_rotations (crew_id, from_date, anchor)
      values ((op ->> 'crewId')::uuid, d, (op ->> 'anchor')::date)
      on conflict (crew_id, from_date) do update set anchor = excluded.anchor
      returning to_jsonb(crew_rotations) into after_row;
      insert into public.audit_log (version, actor, entity, key, before, after, summary)
      values (v, me, 'rotation', concat_ws('|', op ->> 'crewId', d), before_row,
              after_row, coalesce(p_summary, ''));

    else
      raise exception 'unknown_op' using errcode = '22023';
    end case;
  end loop;

  update public.sync_state set version = v, updated_at = now() where id = 1;
  return v;
end
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.current_employee(),
  public.is_manager(),
  public.dev_roster(),
  public.dev_claim_employee(uuid),
  public.team_snapshot(date, date),
  public.publish_changes(bigint, jsonb, text)
to authenticated;

alter publication supabase_realtime add table public.sync_state;
