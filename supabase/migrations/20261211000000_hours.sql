-- Managers set the hours of every shift type: the three rotation slots, the
-- two doubles, and the default for a shift with custom hours.

update public.settings set hours =
  '{"morningAfternoon":["06:00","22:00"],"afternoonNight":["14:00","06:00"],"special":["11:00","19:00"]}'::jsonb
  || hours;

create function public.settings_save_hours(p_hours jsonb) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  allowed text[] := array['morning', 'afternoon', 'night',
    'morningAfternoon', 'afternoonNight', 'special'];
  k text;
  pair jsonb;
  before_hours jsonb;
  v bigint;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_hours) is distinct from 'object' then
    raise exception 'bad_hours' using errcode = '22023';
  end if;
  foreach k in array allowed loop
    if not p_hours ? k then
      raise exception 'bad_hours' using errcode = '22023', detail = k;
    end if;
  end loop;
  for k, pair in select * from jsonb_each(p_hours) loop
    if not k = any (allowed) then
      raise exception 'bad_hours' using errcode = '22023', detail = k;
    end if;
    if jsonb_typeof(pair) is distinct from 'array'
      or jsonb_array_length(pair) <> 2
      or (pair ->> 0)::public.hhmm = (pair ->> 1)::public.hhmm then
      raise exception 'bad_hours' using errcode = '22023', detail = k;
    end if;
  end loop;
  select s.hours into before_hours from public.settings s where s.id = 1 for update;
  update public.settings s set hours = p_hours where s.id = 1;
  v := public._bump('');
  insert into public.audit_log (version, actor, entity, key, before, after)
  values (v, me, 'settings', 'hours', before_hours, p_hours);
  return v;
end
$$;

revoke execute on function public.settings_save_hours(jsonb) from public, anon;
grant execute on function public.settings_save_hours(jsonb) to authenticated;
