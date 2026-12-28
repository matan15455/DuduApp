-- The system stays out of the managers' way: publishing no longer sends an
-- urgent "missing backup" alert. Everything else is unchanged.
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
