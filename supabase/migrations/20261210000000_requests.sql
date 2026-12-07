-- Requests and backups (design doc §4). One model for all kinds:
--   absence  planned vacation / reserve duty; approved by a manager once every
--            shift that needs cover has a backup who agreed
--   swap     two employees exchange shifts; the partner's consent covers both
--   giveaway an employee hands a shift to a colleague (no shift back)
--   report   sudden sickness / call-up: published immediately as a gap
--   cancel   undo an approved request; approved by a manager
-- Items are the concrete shifts, computed by the app's schedule engine; the
-- server checks who may ask for what. Backups are offers on items.

alter table public.sync_state add column requests_version bigint not null default 0;

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null
    check (kind in ('absence', 'swap', 'giveaway', 'report', 'cancel')),
  reason text not null default ''
    check (reason in ('', 'vacation', 'reserve', 'sick', 'other')),
  requester uuid not null references public.employees,
  partner uuid references public.employees,
  partner_status text check (partner_status in ('pending', 'accepted', 'declined')),
  target uuid references public.requests,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note text not null default '' check (length(note) <= 300),
  from_date date not null,
  to_date date not null check (to_date >= from_date),
  created_at timestamptz not null default now(),
  decided_by uuid references public.employees,
  decided_at timestamptz,
  decision_note text not null default '' check (length(decision_note) <= 300),
  self_approved boolean not null default false
);
create index requests_status on public.requests (status, created_at desc);

create table public.request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests on delete cascade,
  date date not null,
  slot public.slot not null,
  owner uuid not null references public.employees,
  needs_cover boolean not null default true,
  unique (request_id, date, slot, owner)
);

create table public.backup_offers (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.request_items on delete cascade,
  candidate uuid not null references public.employees,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  offered_by uuid not null references public.employees,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null,
  unique (item_id, candidate)
);
create index backup_offers_candidate on public.backup_offers (candidate, status);

alter table public.requests enable row level security;
alter table public.request_items enable row level security;
alter table public.backup_offers enable row level security;
revoke all on public.requests, public.request_items, public.backup_offers
  from anon, authenticated;

-- Helpers -------------------------------------------------------------------

create function public._emp_name(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select e.name from public.employees e where e.id = p_id), '')
$$;

create function public._shift_start(p_date date, p_slot text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select (p_date + ((select s.hours -> p_slot ->> 0 from public.settings s))::time)
    at time zone 'Asia/Jerusalem'
$$;

-- Offers last 24h, or until 4h before the shift; close to (or after) the
-- start, until the start, and never less than two hours (sickness mid-shift).
create function public._offer_expiry(p_date date, p_slot text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select least(now() + interval '24 hours',
    case
      when public._shift_start(p_date, p_slot) - interval '4 hours' > now()
        then public._shift_start(p_date, p_slot) - interval '4 hours'
      when public._shift_start(p_date, p_slot) > now() + interval '2 hours'
        then public._shift_start(p_date, p_slot)
      else now() + interval '2 hours' end)
$$;

-- Reason already on a position the employee is covering (kept when the
-- cover changes), or the given default.
create function public._position_reason(p_item public.request_items,
  p_requester uuid, p_default text) returns text
language sql stable security definer set search_path = '' as $$
  select case when p_item.owner = p_requester then p_default
    else coalesce((select nullif(a.reason, '') from public.assignments a
      where a.date = p_item.date and a.slot = p_item.slot
        and a.owner = p_item.owner), p_default) end
$$;

create function public._item_line(p_date date, p_slot text) returns text
language sql immutable set search_path = '' as $$
  select to_char(p_date, 'DD.MM') || ' ' || public._slot_he(p_slot)
$$;

create function public._bump_requests() returns void
language sql volatile security definer set search_path = '' as $$
  update public.sync_state set requests_version = requests_version + 1 where id = 1
$$;

create function public._request_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'kind', r.kind, 'reason', r.reason,
    'requester', r.requester, 'partner', r.partner,
    'partnerStatus', r.partner_status, 'target', r.target,
    'status', r.status, 'note', r.note, 'from', r.from_date, 'to', r.to_date,
    'createdAt', r.created_at, 'decidedBy', r.decided_by,
    'decidedAt', r.decided_at, 'decisionNote', r.decision_note,
    'selfApproved', r.self_approved,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'date', i.date, 'slot', i.slot, 'owner', i.owner,
        'needsCover', i.needs_cover,
        'offers', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.id, 'candidate', o.candidate,
            'status', case when o.status = 'pending' and o.expires_at < now()
              then 'expired' else o.status end,
            'expiresAt', o.expires_at, 'offeredBy', o.offered_by)
            order by o.created_at)
          from public.backup_offers o where o.item_id = i.id), '[]'))
        order by i.date, i.slot)
      from public.request_items i where i.request_id = r.id), '[]'))
  from public.requests r where r.id = p_id
$$;

-- Publish without the manager check (sickness reports, accepted urgent
-- backups, approvals). p_expected null = apply on whatever is current.
create function public._publish_core(p_expected bigint, p_ops jsonb,
  p_summary text, p_actor uuid) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  v bigint;
  op jsonb;
begin
  if jsonb_typeof(p_ops) is distinct from 'array'
    or jsonb_array_length(p_ops) = 0
    or jsonb_array_length(p_ops) > 500 then
    raise exception 'ops' using errcode = '22023';
  end if;
  select x.version into v from public.sync_state x where x.id = 1 for update;
  if p_expected is not null and v <> p_expected then
    raise exception 'version_conflict' using errcode = '40001', detail = v::text;
  end if;
  v := v + 1;
  for op in select * from jsonb_array_elements(p_ops) loop
    perform public._apply_op(op, v, p_actor, p_summary);
  end loop;
  update public.sync_state set version = v, updated_at = now() where id = 1;
  perform public._notify_publish(v, p_actor, p_summary);
  return v;
end
$$;

create or replace function public._publish(p_expected bigint, p_ops jsonb, p_summary text)
returns bigint
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public._publish_core(p_expected, p_ops, p_summary,
    public.current_employee());
end
$$;

create function public._assignment_op(p_item public.request_items,
  p_filled uuid, p_reason text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('kind', 'assignment.set', 'date', p_item.date,
    'slot', p_item.slot, 'owner', p_item.owner, 'filledBy', p_filled,
    'reason', p_reason)
$$;

-- Offers ---------------------------------------------------------------------

create function public._make_offer(p_item uuid, p_candidate uuid, p_by uuid,
  p_accepted boolean default false) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  it public.request_items;
  req public.requests;
begin
  select * into it from public.request_items i where i.id = p_item;
  select * into req from public.requests r where r.id = it.request_id;
  if p_candidate = it.owner then
    raise exception 'self_backup' using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees e
                 where e.id = p_candidate and e.active) then
    raise exception 'unknown_employee' using errcode = '22023';
  end if;
  insert into public.backup_offers as o
    (item_id, candidate, offered_by, status, expires_at, responded_at)
  values (p_item, p_candidate, p_by,
    case when p_accepted then 'accepted' else 'pending' end,
    public._offer_expiry(it.date, it.slot),
    case when p_accepted then now() end)
  on conflict (item_id, candidate) do update set
    status = excluded.status, offered_by = p_by,
    expires_at = excluded.expires_at, created_at = now(),
    responded_at = excluded.responded_at
  where o.status <> 'accepted';
  if not p_accepted then
    perform public._notify(p_candidate, 'offer',
      case req.kind when 'swap' then 'בקשת החלפה' when 'giveaway' then 'בקשה לקחת משמרת'
        else 'בקשת גיבוי' end,
      public._item_line(it.date, it.slot) || ' במקום ' || public._emp_name(it.owner),
      jsonb_build_object('day', it.date::text, 'request', req.id),
      req.kind = 'report');
  end if;
end
$$;

-- Managers (or the requester, for their own pending absence) ask people to
-- back up a shift. Several candidates = a call to all; first to accept wins.
create function public.offer_backup(p_item uuid, p_candidates uuid[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  it public.request_items;
  req public.requests;
  c uuid;
begin
  select * into it from public.request_items i where i.id = p_item;
  select * into req from public.requests r where r.id = it.request_id;
  if req.id is null then
    raise exception 'unknown_request' using errcode = '22023';
  end if;
  if not (public.is_manager() or (req.requester = me and req.kind = 'absence')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if req.status <> 'pending' and req.kind <> 'report' then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.backup_offers o
             where o.item_id = p_item and o.status = 'accepted') then
    raise exception 'already_covered' using errcode = '22023';
  end if;
  if coalesce(array_length(p_candidates, 1), 0) = 0 then
    raise exception 'no_candidates' using errcode = '22023';
  end if;
  foreach c in array p_candidates loop
    perform public._make_offer(p_item, c, me);
  end loop;
  perform public._bump_requests();
end
$$;

create function public.respond_offer(p_offer uuid, p_accept boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  o public.backup_offers;
  it public.request_items;
  req public.requests;
  m uuid;
  line text;
begin
  select * into o from public.backup_offers x where x.id = p_offer for update;
  if o.id is null or o.candidate is distinct from me then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into it from public.request_items i where i.id = o.item_id;
  select * into req from public.requests r where r.id = it.request_id for update;
  if o.status <> 'pending' then
    raise exception 'offer_closed' using errcode = '22023';
  end if;
  if o.expires_at < now() then
    raise exception 'offer_expired' using errcode = '22023';
  end if;
  if req.status <> 'pending' and not (req.kind = 'report' and req.status = 'approved') then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  line := public._item_line(it.date, it.slot);

  -- A swap/giveaway partner answers for all their offers on the request.
  if req.kind in ('swap', 'giveaway') and me = req.partner then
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
    return;
  end if;

  if not p_accept then
    update public.backup_offers x set status = 'declined', responded_at = now()
    where x.id = o.id;
    for m in select e.id from public.employees e
             where e.role = 'manager' and e.active and e.id <> me loop
      perform public._notify(m, 'offer_declined', public._emp_name(me) || ' לא יכול לגבות',
        line || ' במקום ' || public._emp_name(it.owner),
        jsonb_build_object('request', req.id, 'day', it.date::text));
    end loop;
    perform public._bump_requests();
    return;
  end if;

  if exists (select 1 from public.backup_offers x
             where x.item_id = it.id and x.status = 'accepted') then
    raise exception 'already_covered' using errcode = '22023';
  end if;
  update public.backup_offers x set status = 'accepted', responded_at = now()
  where x.id = o.id;
  -- First to accept wins; the others are released.
  update public.backup_offers x set status = 'cancelled', responded_at = now()
  where x.item_id = it.id and x.id <> o.id and x.status = 'pending';

  -- Sudden absence: the backup goes straight into the official schedule.
  if req.kind = 'report' then
    perform public._publish_core(null,
      jsonb_build_array(public._assignment_op(it, me,
        public._position_reason(it, req.requester, req.reason))),
      'גיבוי: ' || public._emp_name(me) || ' במקום ' || public._emp_name(it.owner), me);
  end if;

  for m in select e.id from public.employees e
           where e.role = 'manager' and e.active and e.id <> me loop
    perform public._notify(m, 'offer_accepted', public._emp_name(me) || ' יגבה',
      line || ' במקום ' || public._emp_name(it.owner),
      jsonb_build_object('request', req.id, 'day', it.date::text));
  end loop;
  if req.requester <> me then
    perform public._notify(req.requester, 'offer_accepted',
      public._emp_name(me) || ' יגבה אותך', line,
      jsonb_build_object('request', req.id, 'day', it.date::text));
  end if;
  perform public._bump_requests();
end
$$;

-- Submit -------------------------------------------------------------------

-- p_items: [{date, slot, owner, needsCover, backup?}] from the app's engine.
create function public.submit_request(p_kind text, p_from date, p_to date,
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
        case p_reason when 'vacation' then 'חופשה' when 'reserve' then 'מילואים' else 'היעדרות' end
          || ' ' || to_char(p_from, 'DD.MM')
          || case when p_to > p_from then '–' || to_char(p_to, 'DD.MM') else '' end,
        jsonb_build_object('request', rid));
    end loop;
  end if;
  perform public._bump_requests();
  return rid;
end
$$;

-- Decide -------------------------------------------------------------------

create function public.approve_request(p_id uuid, p_self boolean default false,
  p_note text default '') returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  req public.requests;
  target public.requests;
  it public.request_items;
  filler uuid;
  ops jsonb := '[]';
  v bigint;
  e uuid;
  summary text;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into req from public.requests r where r.id = p_id for update;
  if req.id is null or req.status <> 'pending' then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  if req.requester = me and not p_self then
    raise exception 'own_request' using errcode = '42501';
  end if;
  if req.kind in ('swap', 'giveaway') and req.partner_status <> 'accepted' then
    raise exception 'partner_pending' using errcode = '22023';
  end if;

  if req.kind = 'cancel' then
    select * into target from public.requests r where r.id = req.target for update;
    -- Undo only what is still as the request left it.
    for it in select * from public.request_items i where i.request_id = target.id loop
      select o.candidate into filler from public.backup_offers o
      where o.item_id = it.id and o.status = 'accepted';
      if exists (select 1 from public.assignments a
                 where a.date = it.date and a.slot = it.slot and a.owner = it.owner
                   and a.filled_by is not distinct from filler) then
        ops := ops || jsonb_build_object('kind', 'assignment.clear',
          'date', it.date, 'slot', it.slot, 'owner', it.owner);
      end if;
    end loop;
    summary := 'ביטול בקשה של ' || public._emp_name(target.requester);
  else
    for it in select * from public.request_items i where i.request_id = req.id loop
      select o.candidate into filler from public.backup_offers o
      where o.item_id = it.id and o.status = 'accepted';
      if filler is null and it.needs_cover then
        raise exception 'missing_backup' using errcode = '22023',
          detail = public._item_line(it.date, it.slot);
      end if;
      ops := ops || public._assignment_op(it, filler,
        public._position_reason(it, req.requester,
          case when req.kind = 'absence' then req.reason else 'swap' end));
    end loop;
    summary := case req.kind when 'absence' then 'אישור היעדרות של '
      when 'swap' then 'אישור החלפה של ' else 'אישור מסירת משמרת של ' end
      || public._emp_name(req.requester);
  end if;

  if jsonb_array_length(ops) > 0 then
    v := public._publish_core(null, ops, summary, me);
  end if;
  update public.requests r set status = 'approved', decided_by = me,
    decided_at = now(), decision_note = coalesce(p_note, ''),
    self_approved = (req.requester = me)
  where r.id = req.id;
  if req.kind = 'cancel' then
    update public.requests r set status = 'cancelled' where r.id = target.id;
  end if;

  perform public._notify(req.requester, 'request',
    case when req.kind = 'cancel' then 'הביטול אושר' else 'הבקשה אושרה' end,
    summary, jsonb_build_object('request', req.id, 'day', req.from_date::text));
  -- Backups learn their extra shift is confirmed, or removed.
  for e in select distinct o.candidate from public.backup_offers o
           join public.request_items i on i.id = o.item_id
           where i.request_id = coalesce(target.id, req.id)
             and o.status = 'accepted' and o.candidate <> req.requester loop
    perform public._notify(e, 'request',
      case when req.kind = 'cancel' then 'הגיבוי בוטל' else 'הגיבוי אושר' end,
      summary, jsonb_build_object('request', req.id, 'day', req.from_date::text));
  end loop;
  if req.requester = me then
    for e in select x.id from public.employees x
             where x.role = 'manager' and x.active and x.id <> me loop
      perform public._notify(e, 'request', public._emp_name(me) || ' אישר בקשה של עצמו',
        summary, jsonb_build_object('request', req.id));
    end loop;
  end if;
  perform public._bump_requests();
  return v;
end
$$;

create function public.reject_request(p_id uuid, p_note text default '') returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  req public.requests;
  e uuid;
begin
  if not public.is_manager() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into req from public.requests r where r.id = p_id for update;
  if req.id is null or req.status <> 'pending' then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  update public.requests r set status = 'rejected', decided_by = me,
    decided_at = now(), decision_note = coalesce(p_note, '')
  where r.id = p_id;
  for e in select distinct o.candidate from public.backup_offers o
           join public.request_items i on i.id = o.item_id
           where i.request_id = p_id and o.status in ('pending', 'accepted') loop
    perform public._notify(e, 'request', 'הגיבוי לא נדרש',
      'הבקשה של ' || public._emp_name(req.requester) || ' נדחתה',
      jsonb_build_object('request', p_id));
  end loop;
  update public.backup_offers o set status = 'cancelled', responded_at = now()
  where o.status = 'pending'
    and o.item_id in (select i.id from public.request_items i where i.request_id = p_id);
  perform public._notify(req.requester, 'request', 'הבקשה נדחתה',
    coalesce(nullif(p_note, ''), 'פנה לאחראי לפרטים'),
    jsonb_build_object('request', p_id));
  perform public._bump_requests();
end
$$;

-- Pending: withdraw. Approved: asks the managers to undo (a cancel request).
create function public.cancel_request(p_id uuid, p_note text default '') returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  req public.requests;
  cid uuid;
  e uuid;
begin
  select * into req from public.requests r where r.id = p_id for update;
  if req.id is null or req.requester is distinct from me then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if req.status = 'pending' then
    for e in select distinct o.candidate from public.backup_offers o
             join public.request_items i on i.id = o.item_id
             where i.request_id = p_id and o.status in ('pending', 'accepted')
               and o.candidate <> me loop
      perform public._notify(e, 'request', 'הבקשה בוטלה',
        public._emp_name(me) || ' ביטל את הבקשה. הגיבוי לא נדרש.',
        jsonb_build_object('request', p_id));
    end loop;
    update public.backup_offers o set status = 'cancelled', responded_at = now()
    where o.status = 'pending'
      and o.item_id in (select i.id from public.request_items i where i.request_id = p_id);
    update public.requests r set status = 'cancelled' where r.id = p_id;
    perform public._bump_requests();
    return p_id;
  end if;
  if req.status <> 'approved' or req.kind in ('report', 'cancel') then
    raise exception 'request_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.requests r where r.target = p_id and r.status = 'pending') then
    raise exception 'cancel_pending' using errcode = '22023';
  end if;
  insert into public.requests (kind, requester, target, note, from_date, to_date)
  values ('cancel', me, p_id, coalesce(p_note, ''), req.from_date, req.to_date)
  returning id into cid;
  for e in select x.id from public.employees x
           where x.role = 'manager' and x.active and x.id <> me loop
    perform public._notify(e, 'request', 'בקשת ביטול: ' || public._emp_name(me),
      to_char(req.from_date, 'DD.MM')
        || case when req.to_date > req.from_date then '–' || to_char(req.to_date, 'DD.MM') else '' end,
      jsonb_build_object('request', cid));
  end loop;
  perform public._bump_requests();
  return cid;
end
$$;

-- Read ------------------------------------------------------------------------

create function public.requests_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  manager boolean := public.is_manager();
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'version', (select x.requests_version from public.sync_state x),
    -- Mine, plus any request I am asked to take part in.
    'mine', coalesce((
      select jsonb_agg(public._request_json(r.id) order by r.created_at desc)
      from public.requests r
      where (r.requester = me or r.partner = me or exists (
        select 1 from public.request_items i join public.backup_offers o on o.item_id = i.id
        where i.request_id = r.id and o.candidate = me))
        and (r.status = 'pending' or r.created_at > now() - interval '60 days')), '[]'),
    'open', case when manager then coalesce((
      select jsonb_agg(public._request_json(r.id) order by r.created_at)
      from public.requests r
      where r.status = 'pending'
        or (r.kind = 'report' and r.created_at > now() - interval '3 days')), '[]')
      else '[]'::jsonb end);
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
  public.employees_admin(),
  public.submit_request(text, date, date, jsonb, uuid, text, text),
  public.offer_backup(uuid, uuid[]),
  public.respond_offer(uuid, boolean),
  public.approve_request(uuid, boolean, text),
  public.reject_request(uuid, text),
  public.cancel_request(uuid, text),
  public.requests_snapshot()
to authenticated;
