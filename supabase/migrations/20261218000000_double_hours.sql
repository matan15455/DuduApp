-- Default hours of the double shifts: morning+afternoon 07:00–19:00,
-- afternoon+night 19:00–07:00.
update public.settings
set hours = hours || '{"morningAfternoon":["07:00","19:00"],"afternoonNight":["19:00","07:00"]}'::jsonb
where id = 1;
