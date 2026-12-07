-- Notifications, push tokens, change history and employee management.

create table public.notifications (
  id bigint generated always as identity primary key,
  employee_id uuid not null references public.employees on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  data jsonb not null default '{}',
  urgent boolean not null default false,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_inbox on public.notifications (employee_id, id desc);

create table public.push_tokens (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[^\]]+\]$'),
  employee_id uuid not null references public.employees on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);

alter table public.notifications enable row level security;
alter table public.push_tokens enable row level security;
revoke all on public.notifications, public.push_tokens from anon, authenticated;

create function public._slot_he(s text) returns text
language sql immutable set search_path = '' as $$
  select case s when 'morning' then 'בוקר' when 'afternoon' then 'צהריים'
    when 'night' then 'לילה' else coalesce(s, '') end
$$;

-- Sends through the Expo push service when pg_net is enabled (Supabase:
-- Database → Extensions → pg_net). Without it notifications stay in-app only.
create function public._push(p_employee uuid, p_title text, p_body text,
  p_data jsonb, p_urgent boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  messages jsonb;
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return;
  end if;
  select jsonb_agg(jsonb_build_object(
    'to', t.token,
    'title', p_title,
    'body', p_body,
    'data', p_data,
    'sound', 'default',
    'priority', case when p_urgent then 'high' else 'default' end,
    'channelId', case when p_urgent then 'urgent' else 'team' end))
  into messages
  from public.push_tokens t where t.employee_id = p_employee;
  if messages is null then
    return;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
  using 'https://exp.host/--/api/v2/push/send', messages,
        '{"Content-Type": "application/json"}'::jsonb;
end
$$;

create function public._notify(p_employee uuid, p_kind text, p_title text,
  p_body text, p_data jsonb default '{}', p_urgent boolean default false)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into public.notifications (employee_id, kind, title, body, data, urgent)
  values (p_employee, p_kind, p_title, p_body, coalesce(p_data, '{}'), p_urgent);
  perform public._push(p_employee, p_title, p_body, coalesce(p_data, '{}'), p_urgent);
end
$$;

-- After a publish: one summary per affected employee, an update to the
-- other managers, and an urgent alert for positions left without cover.
create function public._notify_publish(v bigint, me uuid, summary text)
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
  gaps text[] := '{}';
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
      if r.after is not null and r.after ->> 'filled_by' is null
        and exists (select 1 from public.crew_members m
                    where m.employee_id = (r.after ->> 'owner')::uuid) then
        gaps := gaps || (line || ' · ' || coalesce((select x.name from public.employees x
          where x.id = (r.after ->> 'owner')::uuid), ''));
      end if;
    elsif r.entity = 'extra' then
      e := (row_data ->> 'employee_id')::uuid;
      d := (row_data ->> 'date')::date;
      per := jsonb_set(per, array[e::text], coalesce(per -> e::text, '[]')
        || to_jsonb(to_char(d, 'DD.MM') || ' משמרת מיוחדת'));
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
    if array_length(gaps, 1) > 0 then
      perform public._notify(e, 'vacancy', 'חסר מגבה',
        array_to_string(gaps, ' · '), '{}', true);
    end if;
  end loop;
end
$$;

-- Same as before, plus notifications in the same transaction.
create or replace function public._publish(p_expected bigint, p_ops jsonb, p_summary text)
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
  perform public._notify_publish(v, me, p_summary);
  return v;
end
$$;

-- Inbox ------------------------------------------------------------------

create function public.my_notifications(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.notifications n
               where n.employee_id = me and n.read_at is null),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body,
        'data', n.data, 'urgent', n.urgent, 'createdAt', n.created_at,
        'read', n.read_at is not null) order by n.id desc)
      from (select * from public.notifications n
            where n.employee_id = me order by n.id desc
            limit least(greatest(p_limit, 1), 200)) n), '[]'));
end
$$;

-- Marks the given notifications (or all) as read.
create function public.mark_notifications_read(p_ids bigint[] default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  update public.notifications n set read_at = now()
  where n.employee_id = me and n.read_at is null
    and (p_ids is null or n.id = any (p_ids));
end
$$;

-- A device's push token follows whoever is signed in on it.
create function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  insert into public.push_tokens (token, employee_id, platform)
  values (p_token, me, p_platform)
  on conflict (token) do update set employee_id = me,
    platform = excluded.platform, updated_at = now();
end
$$;

-- History (managers) -------------------------------------------------------

create function public.history(p_key text default null, p_limit int default 100)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'version', a.version, 'at', a.at, 'actor', a.actor,
      'entity', a.entity, 'key', a.key, 'before', a.before, 'after', a.after,
      'summary', a.summary) order by a.id desc)
    from (select * from public.audit_log a
          where p_key is null or a.key = p_key
          order by a.id desc limit least(greatest(p_limit, 1), 500)) a), '[]');
end
$$;

-- Employees (managers) -----------------------------------------------------

create function public._bump(p_summary text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  v bigint;
begin
  update public.sync_state set version = version + 1, updated_at = now()
  where id = 1 returning version into v;
  return v;
end
$$;

-- Creates (p_id null) or updates an employee. Keeps at least one manager.
create function public.employee_save(p_id uuid, p_name text, p_role text,
  p_active boolean, p_aliases text[] default '{}') returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  before_row jsonb;
  after_row jsonb;
  emp_id uuid := p_id;
  v bigint;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if emp_id is null then
    insert into public.employees (name, role, active, aliases, sort)
    values (trim(p_name), p_role, p_active, coalesce(p_aliases, '{}'),
            coalesce((select max(x.sort) + 1 from public.employees x), 1))
    returning employees.id into emp_id;
  else
    select to_jsonb(x) into before_row from public.employees x where x.id = p_id;
    if before_row is null then
      raise exception 'unknown_employee' using errcode = '22023';
    end if;
    update public.employees x set name = trim(p_name), role = p_role,
      active = p_active, aliases = coalesce(p_aliases, '{}')
    where x.id = p_id;
  end if;
  if not exists (select 1 from public.employees x
                 where x.role = 'manager' and x.active) then
    raise exception 'last_manager' using errcode = '22023';
  end if;
  select to_jsonb(x) into after_row from public.employees x where x.id = emp_id;
  v := public._bump('');
  insert into public.audit_log (version, actor, entity, key, before, after)
  values (v, me, 'employee', emp_id::text, before_row, after_row);
  return emp_id;
end
$$;

-- Moves an employee to a crew (or out of crews) from a date. History before
-- that date keeps the old membership.
create function public.crew_member_set(p_employee uuid, p_crew uuid, p_from date)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  before_row jsonb;
  v bigint;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select jsonb_agg(to_jsonb(m)) into before_row from public.crew_members m
  where m.employee_id = p_employee;
  -- Memberships starting on/after the date are replaced.
  delete from public.crew_members m
  where m.employee_id = p_employee and m.from_date >= p_from;
  update public.crew_members m set to_date = p_from - 1
  where m.employee_id = p_employee
    and (m.to_date is null or m.to_date >= p_from)
    and (m.from_date is null or m.from_date < p_from);
  if p_crew is not null then
    insert into public.crew_members (crew_id, employee_id, from_date)
    values (p_crew, p_employee, p_from);
  end if;
  v := public._bump('');
  insert into public.audit_log (version, actor, entity, key, before, after)
  values (v, me, 'membership', p_employee::text, before_row,
          (select jsonb_agg(to_jsonb(m)) from public.crew_members m
           where m.employee_id = p_employee));
end
$$;

-- Managers see aliases (used by the Excel import) and crews to edit people.
create function public.employees_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id', e.id, 'name', e.name, 'role', e.role, 'active', e.active,
    'aliases', to_jsonb(e.aliases)) order by e.sort, e.name)
    from public.employees e), '[]');
end
$$;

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
  public.publish_draft(bigint, uuid[], text),
  public.my_notifications(int),
  public.mark_notifications_read(bigint[]),
  public.register_push_token(text, text),
  public.history(text, int),
  public.employee_save(uuid, text, text, boolean, text[]),
  public.crew_member_set(uuid, uuid, date),
  public.employees_admin()
to authenticated;
