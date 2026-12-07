-- Initial team. Run once after the migration (Supabase SQL editor or CLI).
-- TODO(team): rotation anchors and Zvika's hours are placeholders until
-- confirmed — see docs/team-v2-design.md §13. Managers can correct anchors
-- from the app while settings.dev_mode is on.
do $$
declare
  dudu uuid; beni uuid; elad uuid; omri uuid; negev uuid; zvika uuid;
  c1 uuid; c2 uuid; c3 uuid; c4 uuid;
  -- Crew 1 starts "morning" on this date; the others follow 4 days apart, so
  -- on any day one crew is in each slot and one rests.
  base date := '2026-12-06';
begin
  insert into public.employees (name, role, aliases, sort) values ('דודו', 'worker', '{דודו}', 1) returning id into dudu;
  insert into public.employees (name, role, aliases, sort) values ('בני', 'worker', '{בני}', 2) returning id into beni;
  insert into public.employees (name, role, aliases, sort) values ('אלעד', 'worker', '{אלעד}', 3) returning id into elad;
  insert into public.employees (name, role, aliases, sort) values ('עומרי', 'manager', '{עומרי}', 4) returning id into omri;
  insert into public.employees (name, role, aliases, sort) values ('נגב', 'worker', '{נגב}', 5) returning id into negev;
  insert into public.employees (name, role, aliases, sort) values ('צביקה', 'manager', '{צביקה}', 6) returning id into zvika;

  insert into public.crews (name, sort) values ('משמרת 1', 1) returning id into c1;
  insert into public.crews (name, sort) values ('משמרת 2', 2) returning id into c2;
  insert into public.crews (name, sort) values ('משמרת 3', 3) returning id into c3;
  insert into public.crews (name, sort) values ('משמרת 4', 4) returning id into c4;

  insert into public.crew_members (crew_id, employee_id) values
    (c1, dudu), (c2, beni), (c3, elad), (c4, omri), (c4, negev);

  insert into public.crew_rotations (crew_id, from_date, anchor) values
    (c1, '2020-01-01', base),
    (c2, '2020-01-01', base - 4),
    (c3, '2020-01-01', base - 8),
    (c4, '2020-01-01', base - 12);

  insert into public.fixed_patterns (employee_id, weekdays, slot, start_time, end_time)
  values (zvika, '{0,1,2,3,4}', 'morning', '06:00', '14:00');
end
$$;
