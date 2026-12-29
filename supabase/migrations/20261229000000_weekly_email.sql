-- Weekly email: who it goes to, the template, the company's time zone, and
-- each week's edited draft. Owners only: workers never see these.
create table public.email_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  send_to text not null default '',
  message text,
  time_zone text not null default 'America/Denver',
  updated_at timestamptz not null default now()
);

create table public.weekly_reports (
  company_id uuid not null references public.companies(id) on delete cascade,
  week_start date not null,
  send_to text,
  subject text,
  body text,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (company_id, week_start)
);

alter table public.email_settings enable row level security;
alter table public.weekly_reports enable row level security;

create policy "owner only email settings" on public.email_settings for all to authenticated
  using ((select private.is_owner(company_id))) with check ((select private.is_owner(company_id)));
create policy "owner only weekly reports" on public.weekly_reports for all to authenticated
  using ((select private.is_owner(company_id))) with check ((select private.is_owner(company_id)));

revoke all on public.email_settings, public.weekly_reports from anon;
grant select, insert, update, delete on public.email_settings, public.weekly_reports to authenticated;
