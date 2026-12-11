/* ============================================================
   Reely Links — Modèle de données + persistance
   Multi-profils, multi-comptes : un profil = un compte (Reely ou
   un client). Stockage : Supabase (Postgres + Auth + RLS).
   Toutes les opérations de données renvoient des Promises.
   ============================================================ */
(function (global) {
  'use strict';

  var cfg = global.REELY_SUPABASE;
  var _sb = null;
  // Initialisation paresseuse : une page HTML exportée en autonome (voir
  // exportStandalone() dans admin.js) embarque store.js sans le SDK Supabase
  // ni la config — elle n'en a pas besoin puisque window.REELY_PROFILE
  // court-circuite déjà toute lecture réseau côté profile.js.
  function sb() {
    if (!_sb) {
      if (!cfg || !global.supabase) throw new Error('Supabase non configuré sur cette page.');
      _sb = global.supabase.createClient(cfg.url, cfg.anonKey);
    }
    return _sb;
  }

  /* ---------- Thèmes prêts à l'emploi ---------- */
  var PRESETS = {
    indigo:   { label: 'Indigo & Sage', primary: '#4648d4', primary2: '#6063ee', accent: '#7fbf9e', bg: 'linear-gradient(160deg,#eef1ff 0%,#f9f9ff 45%,#e9f7f0 100%)' },
    noir:     { label: 'Noir & Or',     primary: '#c8a24a', primary2: '#e0bd6a', accent: '#8b7333', bg: 'linear-gradient(160deg,#101014 0%,#17171d 60%,#0d0d10 100%)', mode: 'dark' },
    corail:   { label: 'Corail',        primary: '#e4572e', primary2: '#f47f52', accent: '#f4b942', bg: 'linear-gradient(160deg,#fff2ec 0%,#fffaf7 50%,#fdf0e0 100%)' },
    ocean:    { label: 'Océan',         primary: '#0b7fa8', primary2: '#12a1c9', accent: '#4fd1c5', bg: 'linear-gradient(160deg,#e6f6fb 0%,#f7fdff 50%,#e3f6f2 100%)' },
    forest:   { label: 'Forêt',         primary: '#2f6b4f', primary2: '#3f8a66', accent: '#a8c686', bg: 'linear-gradient(160deg,#eaf3ed 0%,#f8fbf9 55%,#f0f4e6 100%)' },
    violet:   { label: 'Violet néon',   primary: '#8b5cf6', primary2: '#a78bfa', accent: '#22d3ee', bg: 'linear-gradient(160deg,#14101f 0%,#1c1630 60%,#0f0d18 100%)', mode: 'dark' },
    rose:     { label: 'Rose poudré',   primary: '#c2477a', primary2: '#dd6e9c', accent: '#f0a3b6', bg: 'linear-gradient(160deg,#fdeef4 0%,#fff9fb 50%,#f7eaf2 100%)' },
    mono:     { label: 'Monochrome',    primary: '#111827', primary2: '#374151', accent: '#9ca3af', bg: '#f4f4f5' }
  };

  function uid(prefix) {
    return (prefix || 'id') + '_' + Math.random().toString(36).slice(2, 9);
  }

  function defaultTheme(preset) {
    var p = PRESETS[preset] || PRESETS.indigo;
    return {
      preset: preset || 'indigo',
      primary: p.primary,
      primary2: p.primary2,
      accent: p.accent,
      bg: p.bg,
      mode: p.mode || 'light',
      card: 'soft',
      radius: 28,
      orbs: true,
      dock: true,
      font: 'Montserrat'
    };
  }

  function blankProfile(slug, name) {
    return {
      id: null,
      slug: slug,
      name: name || 'Nouveau profil',
      handle: '@' + slug,
      bio: '',
      avatar: '',
      initials: (name || 'NP').slice(0, 2).toUpperCase(),
      verified: false,
      tags: [],
      theme: defaultTheme('indigo'),
      seo: { title: '', description: '', image: '' },
      contact: { email: '', phone: '', showForm: false, showEmail: true, showPhone: true, endpoint: '' },
      analytics: { plausible: '', ga4: '', metaPixel: '' },
      socials: [],
      inviteEmail: '',
      ownerId: null,
      published: true,
      links: []
    };
  }

  /* ---------- Règles métier (pures, inchangées) ---------- */
  function isLive(link, now) {
    if (!link.visible) return false;
    var t = (now || new Date()).getTime();
    var s = link.schedule || {};
    if (s.start && t < new Date(s.start).getTime()) return false;
    if (s.end && t > new Date(s.end).getTime()) return false;
    return true;
  }

  function slugify(str) {
    return String(str).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profil';
  }

  /* ---------- Mapping lignes SQL <-> objets applicatifs ---------- */
  function mapLinkRow(row) {
    return {
      id: row.id, type: row.type, title: row.title || '', subtitle: row.subtitle || '',
      url: row.url || '', icon: row.icon || '', brand: row.brand || null,
      featured: !!row.featured, visible: row.visible !== false, badge: row.badge || '',
      image: row.image || '', showTitle: row.show_title !== false,
      schedule: { start: row.schedule_start || '', end: row.schedule_end || '' },
      immo: row.immo || null,
      clicks: 0
    };
  }

  function mapProfileRow(row) {
    var linkRows = (row.links || []).slice().sort(function (a, b) { return a.position - b.position; });
    return {
      id: row.id, slug: row.slug, name: row.name, handle: row.handle || '', bio: row.bio || '',
      avatar: row.avatar || '', initials: row.initials || '', verified: !!row.verified,
      tags: row.tags || [], theme: row.theme || defaultTheme(), seo: row.seo || {},
      contact: row.contact || {}, analytics: row.analytics || {}, socials: row.socials || [],
      inviteEmail: row.invite_email || '', ownerId: row.owner_id,
      published: row.is_published !== false,
      links: linkRows.map(mapLinkRow)
    };
  }

  /* ---------- Authentification ---------- */
  function signIn(email, password, captchaToken) {
    return sb().auth.signInWithPassword({ email: email, password: password, options: captchaToken ? { captchaToken: captchaToken } : undefined });
  }
  function signInWithGoogle(redirectTo) { return sb().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo } }); }
  function signOut() { return sb().auth.signOut(); }
  function getSession() { return sb().auth.getSession().then(function (r) { return r.data.session; }); }
  function getUser() { return sb().auth.getUser().then(function (r) { return r.data.user; }); }
  function onAuthChange(fn) { sb().auth.onAuthStateChange(function (event, session) { fn(session); }); }
  function resetPassword(email, redirectTo, captchaToken) {
    return sb().auth.resetPasswordForEmail(email, { redirectTo: redirectTo, captchaToken: captchaToken });
  }
  function updatePassword(password) { return sb().auth.updateUser({ password: password }); }

  /* ---------- Double authentification (TOTP) ---------- */
  function mfaEnroll() { return sb().auth.mfa.enroll({ factorType: 'totp' }); }
  function mfaChallenge(factorId) { return sb().auth.mfa.challenge({ factorId: factorId }); }
  function mfaVerify(factorId, challengeId, code) { return sb().auth.mfa.verify({ factorId: factorId, challengeId: challengeId, code: code }); }
  function mfaListFactors() { return sb().auth.mfa.listFactors(); }
  function mfaUnenroll(factorId) { return sb().auth.mfa.unenroll({ factorId: factorId }); }
  function mfaLevel() { return sb().auth.mfa.getAuthenticatorAssuranceLevel(); }
  // Les comptes sont créés uniquement par invitation (admin) — plus d'auto-inscription publique.
  function isAdmin() {
    return sb().rpc('is_admin').then(function (res) { return !res.error && !!res.data; });
  }
  function inviteClient(email) {
    return sb().functions.invoke('invite-client', { body: { email: email } }).then(function (res) {
      if (res.error) throw new Error((res.data && res.data.error) || res.error.message);
      return res.data;
    });
  }

  /* ---------- Fichiers (logo, photos de liens) ---------- */
  var MEDIA_BUCKET = 'media';
  function uploadFile(profileId, file, prefix) {
    var ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    var path = profileId + '/' + (prefix || 'file') + '-' + Date.now() + '.' + ext;
    return sb().storage.from(MEDIA_BUCKET).upload(path, file, { upsert: true, cacheControl: '3600' })
      .then(function (res) {
        if (res.error) throw res.error;
        return sb().storage.from(MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
      });
  }

  /* ---------- Profils + liens ---------- */
  function load() {
    return sb().from('profiles').select('*, links(*)').order('created_at').then(function (res) {
      if (res.error) throw res.error;
      var profiles = {};
      (res.data || []).forEach(function (row) {
        var p = mapProfileRow(row);
        profiles[p.slug] = p;
      });
      var slugs = Object.keys(profiles);
      return { profiles: profiles, active: slugs[0] || null };
    });
  }

  function getPublicProfile(slug) {
    return sb().rpc('get_public_profile', { p_slug: slug }).then(function (res) {
      if (res.error || !res.data) return null;
      return mapProfileRow(res.data);
    });
  }

  function syncLinks(profileId, links) {
    return sb().from('links').select('id').eq('profile_id', profileId).then(function (existing) {
      if (existing.error) throw existing.error;
      var existingIds = (existing.data || []).map(function (r) { return r.id; });
      var keepIds = links.map(function (l) { return l.id; });
      var toDelete = existingIds.filter(function (id) { return keepIds.indexOf(id) === -1; });
      var rows = links.map(function (l, i) {
        return {
          id: l.id, profile_id: profileId, position: i, type: l.type,
          title: l.title || '', subtitle: l.subtitle || '', url: l.url || '',
          icon: l.icon || '', brand: l.brand || null,
          featured: !!l.featured, visible: l.visible !== false, badge: l.badge || '',
          image: l.image || null, show_title: l.showTitle !== false,
          schedule_start: (l.schedule && l.schedule.start) || null,
          schedule_end: (l.schedule && l.schedule.end) || null,
          immo: l.immo || null
        };
      });
      var tasks = [];
      if (rows.length) tasks.push(sb().from('links').upsert(rows));
      if (toDelete.length) tasks.push(sb().from('links').delete().in('id', toDelete));
      return Promise.all(tasks);
    }).then(function (results) {
      (results || []).forEach(function (r) { if (r && r.error) throw r.error; });
    });
  }

  function saveProfile(profile) {
    return getUser().then(function (user) {
      var row = {
        slug: profile.slug, name: profile.name, handle: profile.handle, bio: profile.bio,
        avatar: profile.avatar, initials: profile.initials, verified: !!profile.verified,
        tags: profile.tags || [], theme: profile.theme, seo: profile.seo || {},
        contact: profile.contact || {}, analytics: profile.analytics || {}, socials: profile.socials || [],
        invite_email: profile.inviteEmail || null,
        updated_at: new Date().toISOString()
      };
      var q;
      if (profile.id) {
        q = sb().from('profiles').update(row).eq('id', profile.id).select().single();
      } else {
        row.owner_id = profile.inviteEmail ? null : (user && user.id) || null;
        q = sb().from('profiles').insert(row).select().single();
      }
      return q.then(function (res) {
        if (res.error) throw res.error;
        profile.id = res.data.id;
        profile.ownerId = res.data.owner_id;
        return syncLinks(profile.id, profile.links || []);
      }).then(function () { return profile; });
    });
  }

  /** Met une page en ligne ou la masque au public. Réservé aux admins : un trigger
   *  côté base (guard_profile_publication) refuse ce changement à tout autre compte.
   *  Volontairement hors de saveProfile(), qui n'envoie jamais is_published. */
  function setPublished(profileId, published) {
    return sb().from('profiles').update({ is_published: !!published }).eq('id', profileId)
      .select('is_published').single().then(function (res) {
        if (res.error) throw res.error;
        return res.data.is_published;
      });
  }

  function deleteProfile(profileId) {
    return sb().from('profiles').delete().eq('id', profileId).then(function (res) {
      if (res.error) throw res.error;
    });
  }

  /* ---------- Statistiques (cache local + rafraîchissement réseau) ---------- */
  var statsCache = {}, statsLoading = {}, statsListeners = [];
  function onStatsUpdate(fn) { statsListeners.push(fn); }
  function notifyStats() { statsListeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }
  function emptyStats() { return { views: 0, clicks: 0, links: {}, days: {}, months: [], sources: {}, ctas: {} }; }

  function statsFor(profileId) {
    if (!profileId) return emptyStats();
    if (!statsCache[profileId] && !statsLoading[profileId]) refreshStats(profileId);
    return statsCache[profileId] || emptyStats();
  }

  function refreshStats(profileId) {
    statsLoading[profileId] = true;
    // Tout est agrégé côté serveur : les totaux (globaux, par lien, par source, par bouton),
    // le détail jour par jour des 90 derniers jours (jours UTC, mêmes clés que
    // resetStatsForDay) et le trafic mois par mois des 12 derniers mois (heure de Paris).
    return Promise.all([
      sb().rpc('get_profile_stats', { p_profile_id: profileId }),
      sb().rpc('get_profile_daily_stats', { p_profile_id: profileId, p_days: 90 }),
      sb().rpc('get_profile_monthly_stats', { p_profile_id: profileId, p_months: 12 })
    ]).then(function (results) {
      statsLoading[profileId] = false;
      var aggRes = results[0], daysRes = results[1], monthsRes = results[2];
      var failed = aggRes.error || daysRes.error || monthsRes.error;
      if (failed) { console.warn(failed); return; }
      var agg = aggRes.data || {};
      var s = emptyStats();
      s.views = agg.views || 0; s.clicks = agg.clicks || 0;
      s.links = agg.links || {}; s.sources = agg.sources || {}; s.ctas = agg.ctas || {};
      s.days = daysRes.data || {};
      s.months = monthsRes.data || [];
      statsCache[profileId] = s;
      notifyStats();
    });
  }

  function resetStats(profileId) {
    return sb().from('link_events').delete().eq('profile_id', profileId).then(function (res) {
      if (res.error) throw res.error;
      delete statsCache[profileId];
      notifyStats();
    });
  }

  function resetAllStats() {
    return sb().from('link_events').delete().gte('id', 0).then(function (res) {
      if (res.error) throw res.error;
      statsCache = {};
      notifyStats();
    });
  }

  /** Remises à zéro ciblées : un seul lien, une seule source de trafic ou un seul bouton rapide,
   *  sans toucher au reste des statistiques du profil. */
  function resetStatsForLink(profileId, linkId) {
    return sb().from('link_events').delete().eq('profile_id', profileId).eq('link_id', linkId).then(function (res) {
      if (res.error) throw res.error;
      delete statsCache[profileId];
      notifyStats();
    });
  }

  function resetStatsForSource(profileId, source) {
    return sb().from('link_events').delete().eq('profile_id', profileId).eq('source', source).then(function (res) {
      if (res.error) throw res.error;
      delete statsCache[profileId];
      notifyStats();
    });
  }

  function resetStatsForCta(profileId, cta) {
    return sb().from('link_events').delete().eq('profile_id', profileId).eq('cta', cta).then(function (res) {
      if (res.error) throw res.error;
      delete statsCache[profileId];
      notifyStats();
    });
  }

  /** Remise à zéro des vues et clics d'une seule journée (ex. jour de test), sans toucher
   *  au reste de l'historique. day au format "AAAA-MM-JJ" (même fuseau — UTC — que les
   *  clés utilisées par statsFor() / refreshStats() ci-dessus). */
  function resetStatsForDay(profileId, day) {
    var start = day + 'T00:00:00.000Z';
    var endDate = new Date(start);
    endDate.setUTCDate(endDate.getUTCDate() + 1);
    return sb().from('link_events').delete().eq('profile_id', profileId)
      .gte('created_at', start).lt('created_at', endDate.toISOString()).then(function (res) {
        if (res.error) throw res.error;
        delete statsCache[profileId];
        notifyStats();
      });
  }

  /* ---------- Rapports mensuels (admin) ---------- */
  function listReports(profileId) {
    return sb().from('reports').select('id, month, kind, recipient, sent_at').eq('profile_id', profileId)
      .order('sent_at', { ascending: false }).limit(12).then(function (res) {
        if (res.error) throw res.error;
        return res.data || [];
      });
  }

  /** Aperçu ou envoi du rapport d'un mois via l'edge function send-report.
   *  action : 'preview' (rien n'est envoyé), 'test' (à l'admin connecté) ou 'client'.
   *  month : "AAAA-MM". extra : { message, to }. */
  function reportAction(action, profileId, month, extra) {
    var body = { mode: action, profile_id: profileId, month: month };
    if (extra && extra.message) body.message = extra.message;
    if (extra && extra.to) body.to = extra.to;
    return sb().functions.invoke('send-report', { body: body }).then(function (res) {
      if (!res.error) return res.data;
      // Le message d'erreur utile est dans le corps de la réponse de la fonction.
      var ctx = res.error.context;
      if (ctx && ctx.status === 404) throw new Error('La fonction d’envoi des rapports n’est pas encore déployée.');
      if (ctx && typeof ctx.json === 'function') {
        return ctx.json().then(function (b) { throw new Error((b && b.error) || res.error.message); },
          function () { throw res.error; });
      }
      throw res.error;
    });
  }

  function bump(profileId, kind, linkId, source, cta) {
    // Pas de télémétrie possible sur une page exportée en autonome (pas de SDK/config Supabase) : no-op silencieux.
    if (!profileId || !cfg || !global.supabase) return Promise.resolve();
    return sb().from('link_events').insert({ profile_id: profileId, link_id: linkId || null, kind: kind, source: source || null, cta: cta || null })
      .then(function (res) { if (res.error) console.warn(res.error); });
  }

  /* ---------- Contacts (leads) ---------- */
  var leadsCache = {}, leadsLoading = {}, leadsListeners = [];
  function onLeadsUpdate(fn) { leadsListeners.push(fn); }
  function notifyLeads() { leadsListeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  /** scope = id de profil, ou '*' pour tous les profils accessibles (RLS s'occupe du filtrage). */
  function leadsFor(scope) {
    if (!scope) return [];
    if (!leadsCache[scope] && !leadsLoading[scope]) refreshLeads(scope);
    return leadsCache[scope] || [];
  }

  function refreshLeads(scope) {
    leadsLoading[scope] = true;
    var q = sb().from('leads').select('*, profiles(name, slug)').order('created_at', { ascending: false });
    if (scope !== '*') q = q.eq('profile_id', scope);
    return q.then(function (res) {
      leadsLoading[scope] = false;
      if (res.error) { console.warn(res.error); return; }
      leadsCache[scope] = res.data || [];
      notifyLeads();
    });
  }

  function addLead(profileId, lead) {
    // Sur une page exportée en autonome (pas de SDK/config Supabase), rejette proprement
    // pour laisser profile.js basculer sur son repli mailto:.
    if (!cfg || !global.supabase) return Promise.reject(new Error('Supabase non configuré sur cette page.'));
    return sb().from('leads').insert({
      profile_id: profileId,
      name: [lead.firstName, lead.lastName].filter(Boolean).join(' '),
      first_name: lead.firstName || null, last_name: lead.lastName || null,
      email: lead.email, phone: lead.phone || null, transaction_type: lead.transactionType || null,
      message: lead.message, related_link_id: lead.linkId || null, source: lead.source || null,
      marketing_consent: !!lead.marketingConsent
    }).then(function (res) { if (res.error) throw res.error; });
  }

  function markLeadRead(leadId, scope, isRead) {
    return sb().from('leads').update({ is_read: isRead }).eq('id', leadId)
      .then(function (res) { if (res.error) throw res.error; leadsCache = {}; return refreshLeads(scope); });
  }

  function updateLeadStatus(leadId, scope, status) {
    return sb().from('leads').update({ status: status, is_read: true }).eq('id', leadId)
      .then(function (res) { if (res.error) throw res.error; leadsCache = {}; return refreshLeads(scope); });
  }

  function deleteLead(leadId, scope) {
    return sb().from('leads').delete().eq('id', leadId)
      .then(function (res) { if (res.error) throw res.error; leadsCache = {}; return refreshLeads(scope); });
  }

  /* ---------- Notes internes (historique par contact) ---------- */
  var notesCache = {}, notesLoading = {}, notesListeners = [];
  function onNotesUpdate(fn) { notesListeners.push(fn); }
  function notifyNotes() { notesListeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  function notesFor(leadId) {
    if (!leadId) return [];
    if (!notesCache[leadId] && !notesLoading[leadId]) refreshNotes(leadId);
    return notesCache[leadId] || [];
  }

  function refreshNotes(leadId) {
    notesLoading[leadId] = true;
    return sb().from('lead_notes').select('*').eq('lead_id', leadId).order('created_at', { ascending: true })
      .then(function (res) {
        notesLoading[leadId] = false;
        if (res.error) { console.warn(res.error); return; }
        notesCache[leadId] = res.data || [];
        notifyNotes();
      });
  }

  function addNote(leadId, note) {
    return getUser().then(function (user) {
      return sb().from('lead_notes').insert({ lead_id: leadId, note: note, author_id: user && user.id })
        .then(function (res) { if (res.error) throw res.error; return refreshNotes(leadId); });
    });
  }

  /* ---------- Suivi d'erreurs ---------- */
  // Best-effort, jamais bloquant : sur une page exportée en autonome (pas de SDK/config
  // Supabase) ou en cas d'échec réseau, on avale l'erreur plutôt que d'en lever une nouvelle.
  function addClientError(context, message, stack, url, profileSlug) {
    if (!cfg || !global.supabase) return Promise.resolve();
    try {
      return sb().from('client_errors').insert({
        context: context, message: String(message || '').slice(0, 2000),
        stack: stack ? String(stack).slice(0, 4000) : null,
        url: url || null, profile_slug: profileSlug || null
      }).then(function () {}).catch(function () {});
    } catch (e) { return Promise.resolve(); }
  }

  global.Store = {
    PRESETS: PRESETS,
    uid: uid, blankProfile: blankProfile, defaultTheme: defaultTheme,
    isLive: isLive, slugify: slugify,

    auth: {
      signIn: signIn, signInWithGoogle: signInWithGoogle, signOut: signOut,
      getSession: getSession, getUser: getUser, onAuthChange: onAuthChange,
      resetPassword: resetPassword, updatePassword: updatePassword,
      isAdmin: isAdmin, inviteClient: inviteClient,
      mfaEnroll: mfaEnroll, mfaChallenge: mfaChallenge, mfaVerify: mfaVerify,
      mfaListFactors: mfaListFactors, mfaUnenroll: mfaUnenroll, mfaLevel: mfaLevel
    },

    load: load, getPublicProfile: getPublicProfile,
    saveProfile: saveProfile, deleteProfile: deleteProfile, setPublished: setPublished, uploadFile: uploadFile,
    createProfile: function (opts) {
      var p = blankProfile(opts.slug, opts.name);
      p.inviteEmail = opts.inviteEmail || '';
      return saveProfile(p);
    },

    bump: bump, statsFor: statsFor, resetStats: resetStats, resetAllStats: resetAllStats,
    resetStatsForLink: resetStatsForLink, resetStatsForSource: resetStatsForSource, resetStatsForCta: resetStatsForCta,
    resetStatsForDay: resetStatsForDay,
    onStatsUpdate: onStatsUpdate, listReports: listReports, reportAction: reportAction,
    leadsFor: leadsFor, addLead: addLead, markLeadRead: markLeadRead, updateLeadStatus: updateLeadStatus,
    deleteLead: deleteLead, onLeadsUpdate: onLeadsUpdate,
    notesFor: notesFor, addNote: addNote, onNotesUpdate: onNotesUpdate,
    addClientError: addClientError
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.Store;
})(typeof window !== 'undefined' ? window : this);
