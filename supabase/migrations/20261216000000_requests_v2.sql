-- Absence requests ask several people per shift for backup; a swap can be
-- taking a colleague's shift on your day off; the swap partner answers the
-- request itself (respond_swap), even when nothing of theirs is offered.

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
  cand text;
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
    elsif p_kind = 'absence' then
      -- The employee asks whoever they want to back up this shift; several
      -- people may be asked, the first to agree covers it.
      for cand in
        select value from jsonb_array_elements_text(coalesce(
          item -> 'backups',
          case when item ? 'backup' then jsonb_build_array(item ->> 'backup')
               else '[]'::jsonb end))
      loop
        perform public._make_offer(iid, cand::uuid, me);
      end loop;
    elsif p_kind = 'report' then
      ops := ops || public._assignment_op(it, null,
        public._position_reason(it, me, p_reason));
      if it.needs_cover then
        gaps := gaps || public._item_line(it.date, it.slot);
      end if;
    end if;
  end loop;
  -- Taking a colleague's shift on your day off: nothing of yours is offered,
  -- so tell the colleague directly.
  if p_kind = 'swap' and not exists (
    select 1 from public.request_items i where i.request_id = rid and i.owner = me) then
    perform public._notify(p_partner, 'request', 'בקשת החלפה',
      public._emp_name(me) || ' רוצה לקחת את המשמרת שלך ('
        || (select string_agg(public._item_line(i.date, i.slot), ' · ')
            from public.request_items i where i.request_id = rid) || ')',
      jsonb_build_object('request', rid));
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

create function public.respond_swap(p_request uuid, p_accept boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  req public.requests;
  m uuid;
begin
  select * into req from public.requests r where r.id = p_request for update;
  if req.id is null or req.partner is distinct from me
    or req.kind not in ('swap', 'giveaway') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if req.status <> 'pending' or req.partner_status is distinct from 'pending' then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  -- The partner covers whatever of the requester's was offered to them.
  update public.backup_offers x set
    status = case when p_accept then 'accepted' else 'declined' end,
    responded_at = now()
  where x.candidate = me and x.status = 'pending'
    and x.item_id in (select i.id from public.request_items i
                      where i.request_id = req.id);
  update public.requests r set
    partner_status = case when p_accept then 'accepted' else 'declined' end,
    status = case when p_accept then r.status else 'cancelled' end
  where r.id = req.id;
  perform public._notify(req.requester, 'request',
    public._emp_name(me) || case when p_accept then ' הסכים' else ' סירב' end,
    case req.kind when 'swap' then 'להחלפה' else 'לקחת את המשמרת' end
      || case when p_accept then '. ממתין לאישור אחראי.' else '.' end,
    jsonb_build_object('request', req.id));
  if p_accept then
    for m in select e.id from public.employees e
             where e.role = 'manager' and e.active and e.id <> req.requester loop
      perform public._notify(m, 'request', 'החלפה ממתינה לאישור',
        public._emp_name(req.requester) || ' ו' || public._emp_name(me),
        jsonb_build_object('request', req.id));
    end loop;
  end if;
  perform public._bump_requests();
end
$$;

revoke execute on function public.respond_swap(uuid, boolean) from public, anon;
grant execute on function public.respond_swap(uuid, boolean) to authenticated;
