-- Managers set an employee's day by hand (design change, Dec 2026): the day is
-- exactly the chosen type. Nobody is assumed to cover, nothing is inferred.

create table public.day_overrides (
  date date not null,
  employee_id uuid not null references public.employees on delete cascade,
  type text not null check (type in ('morning', 'afternoon', 'night', 'off', 'morningAfternoon', 'afternoonNight', 'special')),
  start_time public.hhmm,
  end_time public.hhmm,
  updated_by uuid references public.employees,
  updated_at timestamptz not null default now(),
  primary key (date, employee_id),
  check (type <> 'special' or (start_time is not null and end_time is not null))
);
alter table public.day_overrides enable row level security;
revoke all on public.day_overrides from anon, authenticated;

create or replace function public._op_key(op jsonb) returns text
language plpgsql immutable set search_path = '' as $$
begin
  case op ->> 'kind'
  when 'assignment.set', 'assignment.clear' then
    perform (op ->> 'date')::date, (op ->> 'slot')::public.slot,
            (op ->> 'owner')::uuid;
    if op ->> 'kind' = 'assignment.set' then
      perform (op ->> 'filledBy')::uuid, (op ->> 'start')::public.hhmm,
              (op ->> 'end')::public.hhmm;
    end if;
    return concat_ws('|', 'a', op ->> 'date', op ->> 'slot', op ->> 'owner');
  when 'rotation.set' then
    perform (op ->> 'crewId')::uuid, (op ->> 'from')::date, (op ->> 'anchor')::date;
    return concat_ws('|', 'r', op ->> 'crewId', op ->> 'from');
  when 'extra.add' then
    perform (op ->> 'date')::date, (op ->> 'employeeId')::uuid,
            (op ->> 'start')::public.hhmm, (op ->> 'end')::public.hhmm;
    return null;
  when 'extra.remove' then
    perform (op ->> 'id')::uuid;
    return concat_ws('|', 'x', op ->> 'id');
  when 'day.set', 'day.clear' then
    perform (op ->> 'date')::date, (op ->> 'employeeId')::uuid;
    if op ->> 'kind' = 'day.set' then
      if coalesce(op ->> 'type', '') not in ('morning', 'afternoon', 'night', 'off', 'morningAfternoon', 'afternoonNight', 'special') then
        raise exception 'bad_type' using errcode = '22023';
      end if;
      if op ->> 'type' = 'special' and (
        (op ->> 'start')::public.hhmm is null
        or (op ->> 'end')::public.hhmm is null
        or op ->> 'start' = op ->> 'end') then
        raise exception 'bad_hours' using errcode = '22023';
      end if;
    end if;
    return concat_ws('|', 'd', op ->> 'date', op ->> 'employeeId');
  else
    raise exception 'unknown_op' using errcode = '22023';
  end case;
end
$$;

create or replace function public._apply_op(op jsonb, v bigint, me uuid, summary text)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  k text;
  before_row jsonb;
  after_row jsonb;
  d date;
  s text;
  o uuid;
  filler uuid;
begin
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
    values (v, me, 'assignment', k, before_row, after_row, coalesce(summary, ''));

  when 'extra.add' then
    insert into public.extras (date, employee_id, slot, start_time, end_time, note)
    values ((op ->> 'date')::date, (op ->> 'employeeId')::uuid, op ->> 'slot',
            op ->> 'start', op ->> 'end', coalesce(op ->> 'note', ''))
    returning to_jsonb(extras) into after_row;
    insert into public.audit_log (version, actor, entity, key, before, after, summary)
    values (v, me, 'extra', after_row ->> 'id', null, after_row, coalesce(summary, ''));

  when 'extra.remove' then
    delete from public.extras x where x.id = (op ->> 'id')::uuid
    returning to_jsonb(x) into before_row;
    if before_row is null then
      raise exception 'unknown_extra' using errcode = '22023';
    end if;
    insert into public.audit_log (version, actor, entity, key, before, after, summary)
    values (v, me, 'extra', op ->> 'id', before_row, null, coalesce(summary, ''));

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
            after_row, coalesce(summary, ''));

  when 'day.set', 'day.clear' then
    -- A manager set this employee's day by hand: exactly that, nothing else.
    perform public._op_key(op);
    d := (op ->> 'date')::date;
    o := (op ->> 'employeeId')::uuid;
    k := concat_ws('|', d, o);
    select to_jsonb(x) into before_row from public.day_overrides x
    where x.date = d and x.employee_id = o;
    if op ->> 'kind' = 'day.clear' then
      delete from public.day_overrides x where x.date = d and x.employee_id = o;
      after_row := null;
    else
      if not exists (select 1 from public.employees e where e.id = o) then
        raise exception 'unknown_employee' using errcode = '22023';
      end if;
      insert into public.day_overrides as x
        (date, employee_id, type, start_time, end_time, updated_by, updated_at)
      values (d, o, op ->> 'type',
        case when op ->> 'type' = 'special' then op ->> 'start' end,
        case when op ->> 'type' = 'special' then op ->> 'end' end,
        me, now())
      on conflict (date, employee_id) do update set
        type = excluded.type,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        updated_by = me,
        updated_at = now();
      select to_jsonb(x) into after_row from public.day_overrides x
      where x.date = d and x.employee_id = o;
    end if;
    insert into public.audit_log (version, actor, entity, key, before, after, summary)
    values (v, me, 'day', k, before_row, after_row, coalesce(summary, ''));

  else
    raise exception 'unknown_op' using errcode = '22023';
  end case;
end
$$;

create or replace function public.team_snapshot(p_from date default null, p_to date default null)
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
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', x.date, 'employeeId', x.employee_id, 'type', x.type,
        'start', x.start_time, 'end', x.end_time))
      from public.day_overrides x where x.date between f and t), '[]'),
    'extras', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'date', x.date, 'employeeId', x.employee_id,
        'slot', x.slot, 'start', x.start_time, 'end', x.end_time,
        'note', x.note))
      from public.extras x where x.date between f and t), '[]')
  );
end
$$;

create or replace function public._notify_publish(v bigint, me uuid, summary text)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  row_data jsonb;
  d date;
  line text;
  e uuid;
  per jsonb := '{}';
  first_day jsonb := '{}';
  changes int := 0;
  actor text := (select x.name from public.employees x where x.id = me);
begin
  for r in select * from public.audit_log a where a.version = v order by a.id loop
    changes := changes + 1;
    row_data := coalesce(r.after, r.before);
    if r.entity = 'assignment' then
      d := (row_data ->> 'date')::date;
      line := to_char(d, 'DD.MM') || ' ' || public._slot_he(row_data ->> 'slot');
      for e in
        select distinct u from unnest(array[
          (row_data ->> 'owner')::uuid,
          (r.before ->> 'filled_by')::uuid,
          (r.after ->> 'filled_by')::uuid]) u
        where u is not null
      loop
        per := jsonb_set(per, array[e::text],
          coalesce(per -> e::text, '[]') || to_jsonb(line));
        if first_day ->> e::text is null or d::text < first_day ->> e::text then
          first_day := jsonb_set(first_day, array[e::text], to_jsonb(d::text));
        end if;
      end loop;
    elsif r.entity = 'extra' then
      e := (row_data ->> 'employee_id')::uuid;
      d := (row_data ->> 'date')::date;
      per := jsonb_set(per, array[e::text], coalesce(per -> e::text, '[]')
        || to_jsonb(to_char(d, 'DD.MM') || ' משמרת מיוחדת'));
      if first_day ->> e::text is null or d::text < first_day ->> e::text then
        first_day := jsonb_set(first_day, array[e::text], to_jsonb(d::text));
      end if;
    elsif r.entity = 'day' then
      e := (row_data ->> 'employee_id')::uuid;
      d := (row_data ->> 'date')::date;
      per := jsonb_set(per, array[e::text], coalesce(per -> e::text, '[]')
        || to_jsonb(to_char(d, 'DD.MM')));
      if first_day ->> e::text is null or d::text < first_day ->> e::text then
        first_day := jsonb_set(first_day, array[e::text], to_jsonb(d::text));
      end if;
    elsif r.entity = 'rotation' then
      d := (row_data ->> 'from_date')::date;
      for e in select m.employee_id from public.crew_members m
               where m.crew_id = (row_data ->> 'crew_id')::uuid loop
        per := jsonb_set(per, array[e::text], coalesce(per -> e::text, '[]')
          || to_jsonb('סבב חדש מ־' || to_char(d, 'DD.MM')));
        if first_day ->> e::text is null or d::text < first_day ->> e::text then
          first_day := jsonb_set(first_day, array[e::text], to_jsonb(d::text));
        end if;
      end loop;
    end if;
  end loop;

  for r in select key, value from jsonb_each(per) loop
    if r.key::uuid is distinct from me then
      perform public._notify(r.key::uuid, 'schedule', 'הסידור שלך עודכן',
        (select string_agg(distinct x, ' · ') from jsonb_array_elements_text(r.value) x),
        jsonb_build_object('day', first_day ->> r.key));
    end if;
  end loop;

  for e in select x.id from public.employees x
           where x.role = 'manager' and x.active and x.id is distinct from me loop
    perform public._notify(e, 'published', coalesce(actor, 'אחראי') || ' פרסם שינויים',
      coalesce(nullif(summary, ''), changes || ' שינויים'), '{}');
  end loop;
end
$$;

-- Supabase grants EXECUTE on new functions to API roles by default. Internal
-- (_-prefixed) functions must never be callable from the app: they skip the
-- permission checks the public RPCs make.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and left(p.proname, 1) = '_'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end
$$;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant execute on function public.team_snapshot(date, date) to authenticated;
