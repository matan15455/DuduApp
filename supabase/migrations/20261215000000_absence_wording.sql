-- "Absence" replaces "vacation" in the wording (a day off is the rotation's
-- rest; an absence is a work day not worked). A manual day can record whom it
-- covers, so a backup's day is marked as such.

alter table public.day_overrides
  add column covers uuid references public.employees on delete set null;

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
    perform (op ->> 'date')::date, (op ->> 'employeeId')::uuid,
            (op ->> 'covers')::uuid;
    if op ->> 'kind' = 'day.set' then
      if coalesce(op ->> 'type', '') not in ('morning', 'afternoon', 'night', 'off', 'morningAfternoon', 'afternoonNight', 'special', 'absent') then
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
        (date, employee_id, type, start_time, end_time, covers, updated_by, updated_at)
      values (d, o, op ->> 'type',
        case when op ->> 'type' = 'special' then op ->> 'start' end,
        case when op ->> 'type' = 'special' then op ->> 'end' end,
        (op ->> 'covers')::uuid,
        me, now())
      on conflict (date, employee_id) do update set
        type = excluded.type,
        covers = excluded.covers,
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
        'start', x.start_time, 'end', x.end_time, 'covers', x.covers))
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

create or replace function public.submit_request(p_kind text, p_from date, p_to date,
  p_items jsonb, p_partner uuid default null, p_reason text default '',
  p_note text default '') returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  rid uuid;
  item jsonb;
  iid uuid;
  item_owner uuid;
  ops jsonb := '[]';
  gaps text[] := '{}';
  m uuid;
  it public.request_items;
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  if p_kind not in ('absence', 'swap', 'giveaway', 'report') then
    raise exception 'unknown_kind' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) = 0 then
    raise exception 'nothing_to_request' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;
  if p_from < public.israel_today() then
    raise exception 'past_date' using errcode = '22023';
  end if;
  if p_kind in ('swap', 'giveaway') and (p_partner is null or p_partner = me) then
    raise exception 'partner_required' using errcode = '22023';
  end if;
  if p_kind = 'absence' and p_reason not in ('vacation', 'reserve', 'other') then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_kind = 'report' and p_reason not in ('sick', 'reserve') then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  insert into public.requests (kind, reason, requester, partner, partner_status,
    status, note, from_date, to_date)
  values (p_kind, coalesce(p_reason, ''), me,
    case when p_kind in ('swap', 'giveaway') then p_partner end,
    case when p_kind in ('swap', 'giveaway') then 'pending' end,
    case when p_kind = 'report' then 'approved' else 'pending' end,
    coalesce(p_note, ''), p_from, p_to)
  returning id into rid;

  for item in select * from jsonb_array_elements(p_items) loop
    item_owner := (item ->> 'owner')::uuid;
    -- Your own shifts, shifts you are currently covering, or (in a swap) the
    -- partner's shift you take.
    if not (item_owner = me
      or (p_kind = 'swap' and item_owner = p_partner)
      or exists (select 1 from public.assignments a
                 where a.date = (item ->> 'date')::date and a.slot = item ->> 'slot'
                   and a.owner = item_owner and a.filled_by = me)) then
      raise exception 'forbidden_item' using errcode = '42501';
    end if;
    if (item ->> 'date')::date not between p_from and p_to then
      raise exception 'item_out_of_range' using errcode = '22023';
    end if;
    insert into public.request_items (request_id, date, slot, owner, needs_cover)
    values (rid, (item ->> 'date')::date, item ->> 'slot', item_owner,
            coalesce((item ->> 'needsCover')::boolean, true))
    returning * into it;
    iid := it.id;
    if p_kind = 'swap' then
      -- Asking is consent for the requester's side.
      perform public._make_offer(iid, case when item_owner = me then p_partner else me end,
        me, item_owner = p_partner);
    elsif p_kind = 'giveaway' then
      perform public._make_offer(iid, p_partner, me);
    elsif p_kind = 'absence' and item ->> 'backup' is not null then
      perform public._make_offer(iid, (item ->> 'backup')::uuid, me);
    elsif p_kind = 'report' then
      ops := ops || public._assignment_op(it, null,
        public._position_reason(it, me, p_reason));
      if it.needs_cover then
        gaps := gaps || public._item_line(it.date, it.slot);
      end if;
    end if;
  end loop;
  if p_kind = 'swap' and not exists (
    select 1 from public.request_items i where i.request_id = rid and i.owner = me) then
    raise exception 'swap_needs_own_shift' using errcode = '22023';
  end if;

  if p_kind = 'report' then
    perform public._publish_core(null, ops,
      case p_reason when 'sick' then 'דיווח מחלה' else 'קריאה למילואים' end
        || ': ' || public._emp_name(me), me);
    for m in select e.id from public.employees e
             where e.role = 'manager' and e.active and e.id <> me loop
      perform public._notify(m, 'report',
        public._emp_name(me) || case p_reason when 'sick' then ' חולה' else ' נקרא למילואים' end,
        case when array_length(gaps, 1) > 0
          then 'חסר מגבה: ' || array_to_string(gaps, ' · ')
          else 'לא נדרש מגבה' end,
        jsonb_build_object('request', rid, 'day', p_from::text), true);
    end loop;
  elsif p_kind = 'absence' then
    for m in select e.id from public.employees e
             where e.role = 'manager' and e.active and e.id <> me loop
      perform public._notify(m, 'request', 'בקשה חדשה: ' || public._emp_name(me),
        'היעדרות'
          || ' ' || to_char(p_from, 'DD.MM')
          || case when p_to > p_from then '–' || to_char(p_to, 'DD.MM') else '' end,
        jsonb_build_object('request', rid));
    end loop;
  end if;
  perform public._bump_requests();
  return rid;
end
$$;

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
