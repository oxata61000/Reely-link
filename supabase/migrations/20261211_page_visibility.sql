-- Visibilité des pages : un admin peut masquer / remettre en ligne la page
-- publique d'un client. Les pages existantes restent en ligne (défaut true).

alter table public.profiles
  add column if not exists is_published boolean not null default true;

-- Seul un admin peut changer is_published. Un client peut toujours modifier
-- le reste de sa page (saveProfile n'envoie jamais ce champ). Les rôles
-- serveur (postgres, service_role) ne sont pas concernés : la fonction reste
-- SECURITY INVOKER pour que current_user soit bien le rôle de l'appelant.
create or replace function public.guard_profile_publication()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.is_published is distinct from old.is_published
     and current_user in ('anon', 'authenticated')
     and not public.is_admin() then
    raise exception 'Seul un administrateur peut masquer ou remettre en ligne une page.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_publication on public.profiles;
create trigger guard_profile_publication
  before update of is_published on public.profiles
  for each row execute function public.guard_profile_publication();

-- Une page masquée n'est plus servie qu'aux admins, avec is_published = false
-- pour que la page affiche un bandeau et ne compte pas de vues. Son
-- propriétaire la voit indisponible comme le public : c'est l'agence qui
-- l'informe, rien ne lui indique qu'elle a été masquée.
create or replace function public.get_public_profile(p_slug text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'handle', p.handle, 'bio', p.bio,
    'avatar', p.avatar, 'initials', p.initials, 'verified', p.verified, 'tags', p.tags,
    'theme', p.theme, 'seo', p.seo, 'socials', p.socials, 'analytics', p.analytics,
    'is_published', p.is_published,
    'contact', jsonb_build_object(
      'email', case when coalesce((p.contact->>'showEmail')::boolean, true) then p.contact->>'email' else null end,
      'phone', case when coalesce((p.contact->>'showPhone')::boolean, true) then p.contact->>'phone' else null end,
      'showForm', p.contact->'showForm',
      'showEmail', p.contact->'showEmail',
      'showPhone', p.contact->'showPhone',
      'endpoint', p.contact->'endpoint',
      'whatsapp', p.contact->>'whatsapp',
      'waVisitOn', p.contact->'waVisitOn',
      'waVisitLabel', p.contact->>'waVisitLabel',
      'waVisitMsg', p.contact->>'waVisitMsg',
      'waSellOn', p.contact->'waSellOn',
      'waSellLabel', p.contact->>'waSellLabel',
      'waSellMsg', p.contact->>'waSellMsg',
      'formCta', p.contact->'formCta',
      'formFields', p.contact->'formFields',
      'txOptions', p.contact->'txOptions',
      'leadGateOn', p.contact->'leadGateOn'
    ),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'type', l.type, 'title', l.title, 'subtitle', l.subtitle, 'url', l.url,
        'icon', l.icon, 'brand', l.brand, 'featured', l.featured, 'visible', l.visible,
        'badge', l.badge, 'image', l.image, 'show_title', l.show_title,
        'schedule_start', l.schedule_start, 'schedule_end', l.schedule_end, 'position', l.position,
        'immo', l.immo
      ) order by l.position)
      from links l
      where l.profile_id = p.id
        and l.visible = true
        and (nullif(l.schedule_start, '') is null or nullif(l.schedule_start, '')::timestamptz <= now())
        and (nullif(l.schedule_end, '') is null or nullif(l.schedule_end, '')::timestamptz >= now())
    ), '[]'::jsonb)
  )
  from profiles p
  where p.slug = p_slug
    and (p.is_published or public.is_admin())
  limit 1;
$function$;
