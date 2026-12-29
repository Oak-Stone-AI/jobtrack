-- Saturday 8 AM phone reminder for the weekly email.
-- Each phone that turns reminders on stores its Web Push subscription here.
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_company_idx on public.push_subscriptions(company_id);
alter table public.push_subscriptions enable row level security;

-- People manage only their own phones, in their own company.
create policy "own push subscriptions" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.is_member(company_id)));
revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Which week each company was already reminded about (so it's sent once).
create table private.push_sent (
  company_id uuid not null references public.companies(id) on delete cascade,
  week_start date not null,
  sent_at timestamptz not null default now(),
  primary key (company_id, week_start)
);

-- Hash of the secret the hourly job must present. The secret itself lives in
-- the Vercel env (CRON_SECRET) and in the pg_cron job, never in the app.
create table private.app_secrets (
  name text primary key,
  hash text not null
);

create or replace function private.check_cron_secret(p_secret text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or not exists (
    select 1 from private.app_secrets s
    where s.name = 'cron' and s.hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

-- Called by the hourly job. Returns the owner phones to remind now and marks
-- those companies as reminded for that week. A company is due once it's
-- Saturday 8 AM or later in its time zone and that week's email isn't sent.
create or replace function public.cron_due_pushes(p_secret text)
returns table (endpoint text, p256dh text, auth text, company_name text, week_start date, hours numeric, receipts bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_cron_secret(p_secret);
  return query
  with zone as (
    select c.id as company_id, c.name,
      coalesce((select z.name from pg_catalog.pg_timezone_names z where z.name = es.time_zone limit 1), 'America/Denver') as tz
    from public.companies c
    left join public.email_settings es on es.company_id = c.id
  ), local as (
    select z.company_id, z.name, (now() at time zone z.tz) as lt from zone z
  ), due as (
    select l.company_id, l.name, (l.lt::date - 7) as ws
    from local l
    where extract(dow from l.lt) = 6 and extract(hour from l.lt) >= 8
      and not exists (select 1 from private.push_sent ps where ps.company_id = l.company_id and ps.week_start = l.lt::date - 7)
      and not exists (select 1 from public.weekly_reports wr where wr.company_id = l.company_id and wr.week_start = l.lt::date - 7 and wr.sent_at is not null)
      -- Only if something was logged that week (hours, or job receipts).
      and (exists (select 1 from public.hours h where h.company_id = l.company_id and h.date between l.lt::date - 7 and l.lt::date - 1)
        or exists (select 1 from public.receipts r where r.company_id = l.company_id and r.job_id is not null and r.date between l.lt::date - 7 and l.lt::date - 1))
  ), mark as (
    insert into private.push_sent (company_id, week_start)
    select d.company_id, d.ws from due d
    on conflict do nothing
    returning 1
  )
  select s.endpoint, s.p256dh, s.auth, d.name, d.ws,
    (select coalesce(sum(h.hours), 0) from public.hours h where h.company_id = d.company_id and h.date between d.ws and d.ws + 6),
    (select count(*) from public.receipts r where r.company_id = d.company_id and r.job_id is not null and r.date between d.ws and d.ws + 6)
  from due d
  join public.push_subscriptions s on s.company_id = d.company_id
  join public.members m on m.user_id = s.user_id and m.company_id = d.company_id and m.role = 'owner';
end $$;

-- Called when the push service says a phone's subscription is gone.
create or replace function public.cron_drop_push(p_secret text, p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_cron_secret(p_secret);
  delete from public.push_subscriptions where endpoint = p_endpoint;
end $$;

revoke all on function public.cron_due_pushes(text), public.cron_drop_push(text, text) from public;
grant execute on function public.cron_due_pushes(text), public.cron_drop_push(text, text) to anon, authenticated;
revoke all on function private.check_cron_secret(text) from public;

-- The hourly job itself (pg_cron + pg_net) and the secret hash are set up
-- outside this file, so the secret is never committed.
