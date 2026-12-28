-- A manager can mark an employee "absent" for a day (and pick who works
-- instead, as a separate manual day for that person).

alter table public.day_overrides drop constraint day_overrides_type_check;
alter table public.day_overrides add constraint day_overrides_type_check
  check (type in ('morning', 'afternoon', 'night', 'off', 'morningAfternoon', 'afternoonNight', 'special', 'absent'));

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

revoke execute on function public._op_key(jsonb) from public, anon, authenticated;
