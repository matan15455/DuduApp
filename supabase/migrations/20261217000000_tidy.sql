-- Tidying up: each employee can clear finished requests from their own list,
-- and delete their notifications. Nothing is removed for anyone else.

create table public.request_dismissals (
  employee_id uuid not null references public.employees on delete cascade,
  request_id uuid not null references public.requests on delete cascade,
  primary key (employee_id, request_id)
);
alter table public.request_dismissals enable row level security;
revoke all on public.request_dismissals from anon, authenticated;

create or replace function public.requests_snapshot() returns jsonb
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
        and (r.status = 'pending' or r.created_at > now() - interval '60 days')
        -- Finished requests this employee cleared from their list.
        and not exists (select 1 from public.request_dismissals d
                        where d.request_id = r.id and d.employee_id = me)), '[]'),
    'open', case when manager then coalesce((
      select jsonb_agg(public._request_json(r.id) order by r.created_at)
      from public.requests r
      where r.status = 'pending'
        or (r.kind = 'report' and r.created_at > now() - interval '3 days')), '[]')
      else '[]'::jsonb end);
end
$$;

-- Hide finished requests (approved, rejected, cancelled) from my list; all of
-- them when p_ids is null. Pending ones are cancelled, not hidden.
create function public.dismiss_requests(p_ids uuid[] default null) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  n int;
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  insert into public.request_dismissals (employee_id, request_id)
  select me, r.id from public.requests r
  where r.status <> 'pending'
    and (p_ids is null or r.id = any (p_ids))
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Delete my notifications (all of them when p_ids is null).
create function public.delete_notifications(p_ids bigint[] default null) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.current_employee();
  n int;
begin
  if me is null then
    raise exception 'not_linked' using errcode = '42501';
  end if;
  delete from public.notifications x
  where x.employee_id = me and (p_ids is null or x.id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end
$$;

revoke execute on function public.dismiss_requests(uuid[]) from public, anon;
revoke execute on function public.delete_notifications(bigint[]) from public, anon;
grant execute on function
  public.dismiss_requests(uuid[]),
  public.delete_notifications(bigint[]),
  public.requests_snapshot()
to authenticated;
