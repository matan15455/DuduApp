-- Shared draft for managers (design doc §5). Both managers edit one draft;
-- publishing applies it atomically through the same code as publish_changes.

alter table public.sync_state add column draft_version bigint not null default 0;

create table public.draft_ops (
  id uuid primary key default gen_random_uuid(),
  -- One pending change per position/rotation; extras have no key.
  key text unique,
  op jsonb not null,
  author uuid not null references public.employees,
  -- Official version the author saw; later edits to the same key make it stale.
  base_version bigint not null,
  created_at timestamptz not null default now()
);
alter table public.draft_ops enable row level security;
revoke all on public.draft_ops from anon, authenticated;

-- Internal: validate one op and return its draft key (null for extras).
create function public._op_key(op jsonb) returns text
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
  else
    raise exception 'unknown_op' using errcode = '22023';
  end case;
end
$$;

-- Internal: apply one op to the official schedule and write history.
create function public._apply_op(op jsonb, v bigint, me uuid, summary text)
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

  else
    raise exception 'unknown_op' using errcode = '22023';
  end case;
end
$$;

-- Internal: lock, check the version, apply ops, bump the version.
create function public._publish(p_expected bigint, p_ops jsonb, p_summary text)
returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  v bigint;
  op jsonb;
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
    perform public._apply_op(op, v, me, p_summary);
  end loop;
  update public.sync_state set version = v, updated_at = now() where id = 1;
  return v;
end
$$;

create or replace function public.publish_changes(
  p_expected bigint,
  p_ops jsonb,
  p_summary text default ''
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
begin
  return public._publish(p_expected, p_ops, p_summary);
end
$$;

-- Draft --------------------------------------------------------------------

create function public.draft_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'version', (select x.draft_version from public.sync_state x),
    'ops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'op', d.op,
        'author', d.author,
        'createdAt', d.created_at,
        'baseVersion', d.base_version,
        -- The official schedule changed this item after it was drafted.
        'stale', exists (
          select 1 from public.audit_log a
          where a.version > d.base_version
            and a.key = case
              when d.op ->> 'kind' like 'assignment.%' then
                concat_ws('|', d.op ->> 'date', d.op ->> 'slot', d.op ->> 'owner')
              when d.op ->> 'kind' = 'rotation.set' then
                concat_ws('|', d.op ->> 'crewId', d.op ->> 'from')
              else d.op ->> 'id' end)
      ) order by d.created_at)
      from public.draft_ops d), '[]')
  );
end
$$;

-- Adds ops to the shared draft; a newer op for the same position replaces the
-- older one.
create function public.draft_add(p_ops jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  base bigint;
  op jsonb;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) is distinct from 'array'
    or jsonb_array_length(p_ops) = 0
    or jsonb_array_length(p_ops) > 500 then
    raise exception 'ops' using errcode = '22023';
  end if;
  select x.version into base from public.sync_state x where x.id = 1 for update;
  for op in select * from jsonb_array_elements(p_ops) loop
    insert into public.draft_ops (key, op, author, base_version)
    values (public._op_key(op), op, me, base)
    on conflict (key) do update set
      op = excluded.op,
      author = excluded.author,
      base_version = excluded.base_version,
      created_at = now();
  end loop;
  update public.sync_state set draft_version = draft_version + 1 where id = 1;
end
$$;

create function public.draft_remove(p_ids uuid[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform 1 from public.sync_state x where x.id = 1 for update;
  delete from public.draft_ops d where d.id = any (p_ids);
  update public.sync_state set draft_version = draft_version + 1 where id = 1;
end
$$;

-- Publishes the given draft items (all when p_ids is null) in creation order.
create function public.publish_draft(
  p_expected bigint,
  p_ids uuid[] default null,
  p_summary text default ''
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  ops jsonb;
  v bigint;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select jsonb_agg(d.op order by d.created_at) into ops
  from public.draft_ops d where p_ids is null or d.id = any (p_ids);
  if ops is null then
    raise exception 'empty_draft' using errcode = '22023';
  end if;
  v := public._publish(p_expected, ops, p_summary);
  delete from public.draft_ops d where p_ids is null or d.id = any (p_ids);
  update public.sync_state set draft_version = draft_version + 1 where id = 1;
  return v;
end
$$;

-- Only the public RPCs are callable; the _internal functions are not.
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.current_employee(),
  public.is_manager(),
  public.dev_roster(),
  public.dev_claim_employee(uuid),
  public.team_snapshot(date, date),
  public.publish_changes(bigint, jsonb, text),
  public.draft_snapshot(),
  public.draft_add(jsonb),
  public.draft_remove(uuid[]),
  public.publish_draft(bigint, uuid[], text)
to authenticated;
