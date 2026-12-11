-- Statistiques sur 14 / 30 / 90 jours, trafic mois par mois et rapport mensuel.

-- Une seule écriture par réseau : les codes courts (« ig », « fb »…) arrivés par
-- ?utm_source= étaient comptés à part de « instagram », « facebook »…
update public.link_events
set source = case source
  when 'ig' then 'instagram' when 'fb' then 'facebook' when 'li' then 'linkedin'
  when 'tt' then 'tiktok' when 'yt' then 'youtube' end
where source in ('ig', 'fb', 'li', 'tt', 'yt');

-- Supprimer un lien (ex. une annonce vendue) effaçait ses clics de l'historique :
-- les totaux des mois passés baissaient après coup. Les clics restent désormais
-- comptés, simplement sans lien associé.
alter table public.link_events drop constraint if exists link_events_link_id_fkey;
alter table public.link_events
  add constraint link_events_link_id_fkey
  foreign key (link_id) references public.links(id) on delete set null;

-- Vues et clics jour par jour sur les p_days derniers jours (jours UTC, comme
-- resetStatsForDay côté admin). SECURITY INVOKER : la RLS de link_events filtre.
create or replace function public.get_profile_daily_stats(p_profile_id uuid, p_days int default 90)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(day, jsonb_build_object('views', views, 'clicks', clicks)), '{}'::jsonb)
  from (
    select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day,
           count(*) filter (where kind = 'view') as views,
           count(*) filter (where kind = 'click') as clicks
    from link_events
    where profile_id = p_profile_id
      and created_at >= (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
                        - make_interval(days => least(greatest(p_days, 1), 366) - 1)
    group by 1
  ) t;
$$;

-- Trafic mois par mois (mois calendaires, heure de Paris), du plus ancien au mois en cours.
create or replace function public.get_profile_monthly_stats(p_profile_id uuid, p_months int default 12)
returns jsonb
language sql
stable
set search_path = public
as $$
  with months as (
    select generate_series(
      date_trunc('month', now() at time zone 'Europe/Paris') - make_interval(months => least(greatest(p_months, 1), 36) - 1),
      date_trunc('month', now() at time zone 'Europe/Paris'),
      interval '1 month') as m
  ),
  ev as (
    select date_trunc('month', created_at at time zone 'Europe/Paris') as m,
           count(*) filter (where kind = 'view') as views,
           count(*) filter (where kind = 'click') as clicks
    from link_events where profile_id = p_profile_id group by 1
  ),
  ld as (
    select date_trunc('month', created_at at time zone 'Europe/Paris') as m, count(*) as leads
    from leads where profile_id = p_profile_id group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'month', to_char(months.m, 'YYYY-MM'),
      'views', coalesce(ev.views, 0),
      'clicks', coalesce(ev.clicks, 0),
      'leads', coalesce(ld.leads, 0)
    ) order by months.m), '[]'::jsonb)
  from months
  left join ev on ev.m = months.m
  left join ld on ld.m = months.m;
$$;

-- Contenu du rapport d'un mois (p_month = n'importe quel jour du mois voulu),
-- comparé au mois précédent. Appelé par l'admin et par l'edge function send-report.
create or replace function public.get_monthly_report(p_profile_id uuid, p_month date)
returns jsonb
language sql
stable
set search_path = public
as $$
  with bounds as (
    select date_trunc('month', p_month::timestamp) at time zone 'Europe/Paris' as start_at,
           (date_trunc('month', p_month::timestamp) + interval '1 month') at time zone 'Europe/Paris' as end_at,
           (date_trunc('month', p_month::timestamp) - interval '1 month') at time zone 'Europe/Paris' as prev_start
  ),
  ev as (
    select e.kind, e.link_id, e.source, e.cta, (e.created_at >= b.start_at) as is_current
    from link_events e, bounds b
    where e.profile_id = p_profile_id and e.created_at >= b.prev_start and e.created_at < b.end_at
  )
  select jsonb_build_object(
    'profile', (select jsonb_build_object(
        'id', p.id, 'name', p.name, 'slug', p.slug, 'owner_id', p.owner_id,
        'contact_email', nullif(p.contact->>'email', ''), 'invite_email', p.invite_email,
        'is_published', p.is_published,
        'wa_visit_label', nullif(p.contact->>'waVisitLabel', ''),
        'wa_sell_label', nullif(p.contact->>'waSellLabel', ''))
      from profiles p where p.id = p_profile_id),
    'month', to_char(date_trunc('month', p_month::timestamp), 'YYYY-MM'),
    'views', (select count(*) from ev where is_current and kind = 'view'),
    'clicks', (select count(*) from ev where is_current and kind = 'click'),
    'prev_views', (select count(*) from ev where not is_current and kind = 'view'),
    'prev_clicks', (select count(*) from ev where not is_current and kind = 'click'),
    'leads', (select count(*) from leads l, bounds b
              where l.profile_id = p_profile_id and l.created_at >= b.start_at and l.created_at < b.end_at),
    'top_links', coalesce((select jsonb_agg(t order by t.clicks desc, t.title) from (
        select coalesce(nullif(k.title, ''), 'Lien') as title, count(*) as clicks
        from ev join links k on k.id = ev.link_id
        where ev.is_current and ev.kind = 'click'
        group by 1 order by 2 desc, 1 limit 5) t), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(t order by t.views desc, t.source) from (
        select coalesce(source, 'direct') as source, count(*) as views
        from ev where is_current and kind = 'view' group by 1) t), '[]'::jsonb),
    'ctas', coalesce((select jsonb_agg(t order by t.clicks desc, t.cta) from (
        select cta, count(*) as clicks
        from ev where is_current and kind = 'click' and cta is not null group by 1) t), '[]'::jsonb)
  );
$$;

-- Historique des rapports envoyés (écrit par l'edge function, lu par les admins).
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  month date not null,
  kind text not null check (kind in ('client', 'test', 'digest')),
  recipient text not null,
  message text,
  figures jsonb not null default '{}'::jsonb,
  sent_by uuid references auth.users(id) on delete set null,
  sent_at timestamptz not null default now()
);
create index if not exists reports_profile_sent_idx on public.reports (profile_id, sent_at desc);
alter table public.reports enable row level security;
drop policy if exists "admin read reports" on public.reports;
create policy "admin read reports" on public.reports for select to authenticated using (public.is_admin());

-- Le 1er du mois à 7 h UTC, récapitulatif du mois écoulé envoyé aux admins
-- seulement (jamais aux clients). Le secret partagé avec send-report vit dans Vault.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'report_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'report_cron_secret',
      'Secret partagé avec l''edge function send-report (récapitulatif du 1er du mois)');
  end if;
end $$;

select cron.schedule('monthly-report-digest', '0 7 1 * *', $cron$
  select net.http_post(
    url := 'https://gyemsuqhpqitxzsttcbp.supabase.co/functions/v1/send-report',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd5ZW1zdXFocHFpdHh6c3R0Y2JwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcwNjg1MTIsImV4cCI6MjEwMjY0NDUxMn0.rwNZMVIMtIf795kZl9l1lJSEy05ITmCUVPWcIGGYvAs',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'report_cron_secret')
    ),
    body := jsonb_build_object('mode', 'digest'),
    timeout_milliseconds := 60000
  );
$cron$);
