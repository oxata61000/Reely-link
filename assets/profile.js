/* ============================================================
   Reely Links — Rendu de la page publique
   Source des données, par ordre de priorité :
     1. window.REELY_PROFILE  (page exportée autonome)
     2. ?u=<slug>              (lecture publique Supabase)
   En mode aperçu (?preview=1), le profil peut aussi être mis à
   jour en direct par le gestionnaire via postMessage, sans
   recharger la page ni refaire une requête réseau à chaque frappe.
   ============================================================ */
(function () {
  'use strict';

  var qs = new URLSearchParams(location.search);
  var isPreview = qs.get('preview') === '1';
  var root = document.getElementById('app');
  var P = null;
  var lastClickedLinkId = null;

  // Codes courts /ig/, /fb/… utilisés dans les liens de bio (voir _redirects
  // et admin.js/UTM_PLATFORMS) : la source de trafic vient du préfixe d'URL,
  // pas d'un "?utm_source=..." affiché dans le lien.
  var PLATFORM_CODES = { ig: 'instagram', fb: 'facebook', li: 'linkedin', tt: 'tiktok', yt: 'youtube' };
  function pathParts() { return location.pathname.replace(/^\/+/, '').split('/').filter(Boolean); }

  // Domaines perso avec sous-domaine par client (gh-carpiquet.reely-links.com) —
  // doit rester identique à APEX_DOMAINS dans admin.js.
  var APEX_DOMAINS = ['reely-links.com', 'reely-links.fr', 'reely-links.info', 'reely-links.store'];
  function slugFromHost() {
    var host = location.hostname.toLowerCase().replace(/^www\./, '');
    for (var i = 0; i < APEX_DOMAINS.length; i++) {
      var apex = APEX_DOMAINS[i];
      if (host === apex) return ''; // domaine nu = pas un client
      var suffix = '.' + apex;
      if (host.length > suffix.length && host.slice(-suffix.length) === suffix) {
        return host.slice(0, host.length - suffix.length);
      }
    }
    return '';
  }

  /* ---------- Source de trafic (Instagram, Facebook, ...) ---------- */
  function detectSource() {
    var utm = qs.get('utm_source');
    if (utm) { utm = utm.toLowerCase(); return PLATFORM_CODES[utm] || utm; } // « ig » et « instagram » comptent ensemble
    var platform = PLATFORM_CODES[pathParts()[0]];
    if (platform) return platform;
    var ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch (e) {}
    if (/instagram\.com/i.test(ref)) return 'instagram';
    if (/facebook\.com|fb\.com|l\.facebook/i.test(ref)) return 'facebook';
    if (/tiktok\.com/i.test(ref)) return 'tiktok';
    if (/google\./i.test(ref)) return 'google';
    if (!ref) return 'direct';
    return ref;
  }
  var PAGE_SOURCE = detectSource();

  /* ---------- Résolution du profil ---------- */
  // Support d'un futur domaine perso (tondomaine.fr/slug) en plus de
  // l'adresse actuelle (?u=slug) : voir _redirects à la racine du site.
  function slugFromPath() {
    var parts = pathParts();
    if (PLATFORM_CODES[parts[0]] && parts[1]) return parts[1];
    var seg = parts[0];
    if (!seg || /\.[a-z0-9]+$/i.test(seg)) return '';
    if (['admin', 'login'].indexOf(seg.toLowerCase()) !== -1) return '';
    return seg;
  }

  var requestedSlug = qs.get('u') || slugFromHost() || slugFromPath();
  function resolve() {
    // Toujours renvoyer une Promise, même si getPublicProfile (ou sb() en dessous) lève une
    // erreur de façon synchrone (ex. SDK Supabase pas chargé) — sinon resolve().then(...).catch(...)
    // plus bas ne rattraperait jamais rien et la page resterait blanche.
    try {
      if (window.REELY_PROFILE) return Promise.resolve(window.REELY_PROFILE);
      if (!requestedSlug) return Promise.resolve(null);
      return Promise.resolve(window.Store.getPublicProfile(requestedSlug));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  /* ---------- Suivi d'erreurs minimal (best-effort, jamais bloquant) ---------- */
  function logClientError(err, where) {
    try {
      var message = (err && err.message) || String(err && err.reason || err || where);
      window.Store.addClientError('public', message, err && err.stack, location.href, requestedSlug).catch(function () {});
    } catch (e) { /* on ne bloque jamais l'affichage pour un souci de journalisation */ }
  }
  window.addEventListener('error', function (e) { logClientError(e.error || e.message, 'window.onerror'); });
  window.addEventListener('unhandledrejection', function (e) { logClientError(e.reason, 'unhandledrejection'); });

  /** Affiché si le profil n'a pas pu être chargé (réseau coupé, Supabase indisponible…),
   *  à la place d'un écran blanc permanent. */
  function renderLoadError() {
    root.innerHTML = '<div style="min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:32px;text-align:center;font-family:system-ui,-apple-system,sans-serif">' +
      '<p style="font-size:15px;color:#555;max-width:320px">Cette page est momentanément indisponible. Vérifiez votre connexion et réessayez.</p>' +
      '<button type="button" id="retryLoad" style="padding:11px 22px;border-radius:999px;border:none;background:#4648d4;color:#fff;font-size:14px;font-weight:600;cursor:pointer">Réessayer</button>' +
    '</div>';
    var btn = document.getElementById('retryLoad');
    if (btn) btn.onclick = function () { location.reload(); };
  }

  /** Page inexistante ou masquée par un admin : même message, pour ne rien révéler. */
  function renderUnavailable() {
    document.title = 'Page indisponible';
    root.innerHTML = '<div style="min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:32px;text-align:center;font-family:system-ui,-apple-system,sans-serif">' +
      '<p style="margin:0;font-size:18px;font-weight:700;color:#333">Page indisponible</p>' +
      '<p style="margin:0;font-size:15px;color:#555;max-width:320px">Cette page n’est pas disponible pour le moment.</p>' +
    '</div>';
  }

  /* ---------- Utilitaires ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
  function safeUrl(u) {
    var s = String(u || '').trim();
    return /^(https?:|mailto:|tel:|#|\/)/i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
  }
  /* ---------- Application du thème ---------- */
  function applyTheme(t) {
    var r = document.documentElement, b = document.body;
    r.style.setProperty('--primary', t.primary);
    r.style.setProperty('--primary-container', t.primary2 || t.primary);
    r.style.setProperty('--accent', t.accent || t.primary);
    r.style.setProperty('--card-radius', (t.radius || 28) + 'px');
    b.style.setProperty('--page-bg', t.bg || '');
    r.setAttribute('data-mode', t.mode === 'dark' ? 'dark' : 'light');
    b.setAttribute('data-card', t.card || 'soft');
    b.setAttribute('data-bg', t.orbs === false ? 'plain' : 'orbs');
    if (t.font && t.font !== 'Montserrat') r.style.setProperty('--font-display', "'" + t.font + "', " + "var(--font-body)");
  }

  /* ---------- Métadonnées / SEO ---------- */
  function applyMeta() {
    var title = (P.seo && P.seo.title) || (P.name + ' — tous mes liens');
    var desc = (P.seo && P.seo.description) || P.bio || ('Retrouvez tous les liens de ' + P.name + '.');
    document.title = title;
    function meta(attr, key, val) {
      var m = document.head.querySelector('meta[' + attr + '="' + key + '"]');
      if (!m) { m = document.createElement('meta'); m.setAttribute(attr, key); document.head.appendChild(m); }
      m.setAttribute('content', val);
    }
    meta('name', 'description', desc);
    meta('property', 'og:title', title);
    meta('property', 'og:description', desc);
    meta('property', 'og:type', 'profile');
    meta('property', 'og:url', location.href);
    meta('name', 'twitter:card', 'summary_large_image');
    var img = (P.seo && P.seo.image) || P.avatar;
    if (img) { meta('property', 'og:image', img); meta('name', 'twitter:image', img); }
    meta('name', 'theme-color', P.theme.primary);

    var ld = document.head.querySelector('script[data-ld]');
    if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.setAttribute('data-ld', '1'); document.head.appendChild(ld); }
    ld.textContent = JSON.stringify({
      '@context': 'https://schema.org', '@type': 'Person',
      name: P.name, description: desc, image: P.avatar || undefined,
      url: location.href,
      sameAs: (P.socials || []).map(function (s) { return s.url; }).filter(Boolean)
    });
  }

  /* ---------- Suivi des clics ---------- */
  function track(kind, link, cta) {
    // Une page masquée n'est servie qu'aux admins : leurs passages ne comptent pas.
    if (isPreview || (P && P.published === false)) return;
    try { window.Store.bump(P.id, kind, link && link.id, PAGE_SOURCE, cta); } catch (e) {}
    var name = kind === 'view' ? 'pageview' : 'link_click';
    var props = link ? { link: link.title, url: link.url } : {};
    if (window.plausible) window.plausible(name, { props: props });
    if (window.gtag) window.gtag('event', name, props);
    if (window.fbq && kind !== 'view') window.fbq('trackCustom', 'LinkClick', props);
  }

  /* ---------- Blocs de rendu ---------- */
  function renderHead() {
    var av = P.avatar
      ? '<img src="' + esc(P.avatar) + '" alt="' + esc(P.name) + '" loading="eager" decoding="async" width="128" height="128">'
      : '<div class="avatar-fallback" style="width:100%;height:100%">' + esc(P.initials || P.name.slice(0, 2).toUpperCase()) + '</div>';
    var badge = P.verified ? '<span class="p-verified" title="Compte vérifié">' + ICONS.svg('check', 15) + '</span>' : '';
    var tags = (P.tags || []).map(function (t, i) {
      return '<span class="chip' + (i % 2 ? '' : ' chip-primary') + '">' + esc(t) + '</span>';
    }).join('');
    var socials = (P.socials || []).filter(function (s) { return s.url; }).map(function (s) {
      var brand = ICONS.brandColor(s.platform);
      return '<a class="p-social" href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener me"' +
             ' aria-label="' + esc(s.platform) + '" data-social="' + esc(s.platform) + '"' +
             (brand ? ' style="--brand:' + brand + '"' : '') + '>' + ICONS.svg(s.platform, 21) + '</a>';
    }).join('');

    return '<header class="p-head">' +
      '<div class="p-avatar">' + av + badge + '</div>' +
      '<h1 class="t-display p-name">' + esc(P.name) + '</h1>' +
      (P.handle ? '<p class="p-handle">' + esc(P.handle) + '</p>' : '') +
      (P.bio ? '<p class="p-bio">' + esc(P.bio) + '</p>' : '') +
      (tags ? '<div class="p-tags">' + tags + '</div>' : '') +
      (socials ? '<nav class="p-socials" aria-label="Réseaux sociaux">' + socials + '</nav>' : '') +
      '</header>';
  }

  function renderLink(l, i) {
    if (l.type === 'header') {
      return '<div class="p-sep"><span>' + esc(l.title) + '</span></div>';
    }
    if (l.type === 'embed') {
      var yt = String(l.url).match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
      if (yt) {
        return '<div class="p-embed p-embed-yt" style="--i:' + i + '">' +
          '<iframe src="https://www.youtube-nocookie.com/embed/' + yt[1] + '" title="' + esc(l.title) +
          '" loading="lazy" allowfullscreen allow="accelerometer;clipboard-write;encrypted-media;picture-in-picture"></iframe></div>';
      }
      var sp = String(l.url).match(/spotify\.com\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/);
      if (sp) {
        return '<div class="p-embed" style="--i:' + i + '">' +
          '<iframe src="https://open.spotify.com/embed/' + sp[1] + '/' + sp[2] +
          '" height="152" title="' + esc(l.title) + '" loading="lazy" allow="encrypted-media"></iframe></div>';
      }
    }

    var g = ICONS.guess(l.url);
    var icon = l.icon || g.icon;
    var brand = l.brand || ICONS.brandColor(icon) || g.brand;
    var sub = l.subtitle || '';
    var badge = (l.badge ? l.badge.split(' · ') : []).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) {
      return '<span class="p-badge' + (/complet|limit|dernier|bientôt|baisse/i.test(p) ? ' is-hot' : '') + '">' + esc(p) + '</span>';
    }).join('');

    if (l.image) {
      var showTitle = l.showTitle !== false;
      return '<a class="p-link p-link-photo' + (l.featured ? ' is-featured' : '') + '" href="' + esc(safeUrl(l.url)) + '"' +
        ' target="_blank" rel="noopener" data-id="' + esc(l.id) + '" style="--i:' + i + '">' +
        '<span class="p-link-photo-img"><img src="' + esc(l.image) + '" alt="" loading="lazy"></span>' +
        (badge ? '<span class="p-link-photo-badge">' + badge + '</span>' : '') +
        '<span class="p-go p-link-photo-go">' + ICONS.svg('arrowRight', 19) + '</span>' +
        (showTitle ? '<span class="p-link-photo-body"><span class="p-link-title">' + esc(l.title) + '</span>' +
          (sub ? '<span class="p-link-sub clamp-1">' + esc(sub) + '</span>' : '') + '</span>' : '') +
      '</a>';
    }

    var iconHtml = /^https?:\/\//.test(icon) ? '<img src="' + esc(icon) + '" alt="">' : ICONS.svg(icon, 26);

    return '<a class="p-link' + (l.featured ? ' is-featured' : '') + '" href="' + esc(safeUrl(l.url)) + '"' +
      ' target="_blank" rel="noopener" data-id="' + esc(l.id) + '" style="--i:' + i + (brand && !l.featured ? ';--brand:' + brand : '') + '">' +
      '<span class="p-ico">' + iconHtml + '</span>' +
      '<span class="p-link-body">' +
        '<span class="p-link-title">' + esc(l.title) + badge + '</span>' +
        (sub ? '<span class="p-link-sub clamp-1">' + esc(sub) + '</span>' : '') +
      '</span>' +
      '<span class="p-go">' + ICONS.svg('arrowRight', 19) + '</span>' +
    '</a>';
  }

  function renderLinks() {
    var now = new Date();
    var live = (P.links || []).filter(function (l) { return window.Store.isLive(l, now); });
    live = live.filter(function (l, i) {
      if (l.type !== 'header') return true;
      for (var j = i + 1; j < live.length; j++) {
        if (live[j].type === 'header') return false;
        return true;
      }
      return false;
    });
    if (!live.length) return '<p class="muted" style="text-align:center;margin-top:40px">Aucun lien publié pour le moment.</p>';
    return '<div class="p-links">' + live.map(renderLink).join('') + '</div>';
  }

  function renderContact() {
    var c = P.contact || {};
    if (!c.showForm) return '';
    var ff = c.formFields || {};
    var on = function (k) { return ff[k] !== false; };
    var txOptions = (c.txOptions && c.txOptions.length) ? c.txOptions : ['Achat', 'Vente', 'Location'];

    var rows = '';
    if (on('firstName') || on('lastName')) {
      rows += '<div class="p-form-row">' +
        (on('firstName') ? '<div class="field"><label for="cf-first">Prénom</label><input class="input" id="cf-first" name="firstName" required placeholder="Camille"></div>' : '') +
        (on('lastName') ? '<div class="field"><label for="cf-last">Nom</label><input class="input" id="cf-last" name="lastName" required placeholder="Dupont"></div>' : '') +
      '</div>';
    }
    if (on('email') || on('phone')) {
      rows += '<div class="p-form-row">' +
        (on('email') ? '<div class="field"><label for="cf-mail">Email</label><input class="input" id="cf-mail" name="email" type="email" required placeholder="camille@exemple.fr"></div>' : '') +
        (on('phone') ? '<div class="field"><label for="cf-phone">Téléphone</label><input class="input" id="cf-phone" name="phone" type="tel" placeholder="06 12 34 56 78"></div>' : '') +
      '</div>';
    }
    if (on('txType')) {
      rows += '<div class="field"><label for="cf-type">Vous êtes en...</label><select class="select" id="cf-type" name="transactionType">' +
        '<option value="">Sélectionnez</option>' +
        txOptions.map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + '</option>'; }).join('') +
      '</select></div>';
    }
    if (on('message')) {
      rows += '<div class="field"><label for="cf-msg">Contexte</label><textarea class="textarea" id="cf-msg" name="message" required placeholder="Parlez-nous de votre projet…"></textarea></div>';
    }

    return '<div class="p-contact-card" id="contactCard">' +
      '<button class="p-contact-trigger" type="button" data-act="toggle-contact" aria-expanded="false" aria-controls="contactPanel">' +
        '<span class="p-ico">' + ICONS.svg('mail', 26) + '</span>' +
        '<span class="p-link-body">' +
          '<span class="p-link-title">Nous contacter</span>' +
          '<span class="p-link-sub">Une question, un projet ? On répond sous 24 h.</span>' +
        '</span>' +
        '<span class="p-go">' + ICONS.svg('arrowRight', 19) + '</span>' +
      '</button>' +
      '<div class="p-contact-panel" id="contactPanel">' +
        '<div><form class="p-form" id="contactForm" novalidate>' +
          '<div class="p-hp" aria-hidden="true"><label for="cf-orgnote">Ne pas remplir</label><input id="cf-orgnote" name="org_note" tabindex="-1" autocomplete="off"></div>' +
          rows +
          '<button class="btn btn-primary btn-block" type="submit">Envoyer' + ICONS.svg('arrowRight', 20) + '</button>' +
          '<p class="hint" id="cf-status" role="status" aria-live="polite"></p>' +
        '</form></div>' +
      '</div>' +
    '</div>';
  }

  function renderFoot() {
    var c = P.contact || {};
    var bits = [];
    if (c.email && c.showEmail !== false) bits.push('<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>');
    if (c.phone && c.showPhone !== false) bits.push('<a href="tel:' + esc(c.phone.replace(/\s/g, '')) + '">' + esc(c.phone) + '</a>');
    return bits.length ? '<footer class="p-foot"><p class="t-label">' + bits.join(' · ') + '</p></footer>' : '';
  }

  function waDigits(v) { return String(v || '').replace(/[^0-9]/g, ''); }

  /* ---------- Boutons rapides (WhatsApp + accès direct au formulaire) ---------- */
  function renderCtaRow() {
    var c = P.contact || {};
    var btns = [];
    if (c.whatsapp) {
      if (c.waVisitOn) btns.push({ act: 'wa-visit', label: c.waVisitLabel || 'Demander une visite' });
      if (c.waSellOn) btns.push({ act: 'wa-sell', label: c.waSellLabel || 'Estimer mon bien' });
      if (!c.waVisitOn && !c.waSellOn) btns.push({ act: 'whatsapp', label: 'WhatsApp' });
    }
    var html = btns.map(function (b) {
      return '<button class="p-cta-btn" data-act="' + b.act + '">' +
        '<span class="p-cta-ico">' + ICONS.svg('whatsapp', 16) + '</span><span>' + esc(b.label) + '</span></button>';
    }).join('');
    if (c.showForm && c.formCta !== false) {
      html += '<button class="p-cta-btn p-cta-btn-outline" data-act="contact">' +
        '<span class="p-cta-ico p-cta-ico-outline">' + ICONS.svg('mail', 16) + '</span><span>Nous écrire</span></button>';
    }
    return html ? '<div class="p-cta-row">' + html + '</div>' : '';
  }

  function renderDock() {
    var c = P.contact || {};
    var cta = c.email
      ? '<button class="dock-cta" data-act="contact">' + ICONS.svg('mail', 18) + 'Contact</button>'
      : '';
    return '<div class="p-dock" role="toolbar" aria-label="Actions">' +
      '<button data-act="share" aria-label="Partager ce profil" title="Partager">' + ICONS.svg('share', 20) + '</button>' +
      '<button data-act="qr" aria-label="Afficher le QR code" title="QR code">' + ICONS.svg('qr', 20) + '</button>' +
      '<button data-act="vcard" aria-label="Ajouter aux contacts" title="Ajouter aux contacts">' + ICONS.svg('contact', 20) + '</button>' +
      cta +
    '</div>';
  }

  /* ---------- Feuilles / modales ---------- */
  function sheet(title, bodyHtml) {
    var back = el('<div class="sheet-backdrop"><div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="sheet-head"><h2 class="t-head-md">' + esc(title) + '</h2>' +
      '<button class="btn-icon" data-close aria-label="Fermer">' + ICONS.svg('close', 20) + '</button></div>' +
      bodyHtml + '</div></div>');
    document.body.appendChild(back);
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    back.addEventListener('click', function (e) { if (e.target === back || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    var f = back.querySelector('button, a, input');
    if (f) f.focus();
    return { node: back, close: close };
  }

  function toast(msg) {
    var host = document.querySelector('.toast-host') || (function () {
      var h = el('<div class="toast-host"></div>'); document.body.appendChild(h); return h;
    })();
    var t = el('<div class="toast">' + ICONS.svg('check', 18) + '<span>' + esc(msg) + '</span></div>');
    host.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, 250); }, 2200);
  }

  function shareSheet() {
    var url = location.href.split('?')[0] + (window.REELY_PROFILE ? '' : '?u=' + P.slug);
    if (navigator.share) {
      navigator.share({ title: P.name, text: P.bio || '', url: url }).catch(function () {});
      return;
    }
    sheet('Partager', '<div class="copy-row"><input class="input" value="' + esc(url) + '" readonly id="shareUrl">' +
      '<button class="btn btn-primary btn-sm" id="copyBtn">' + ICONS.svg('copy', 18) + 'Copier</button></div>');
    document.getElementById('copyBtn').onclick = function () {
      var i = document.getElementById('shareUrl'); i.select();
      navigator.clipboard.writeText(i.value).then(function () { toast('Lien copié'); });
    };
  }

  function qrSheet() {
    var url = location.href.split('?')[0] + (window.REELY_PROFILE ? '' : '?u=' + P.slug);
    var svg = window.QR ? window.QR.svg(url, { size: 240, dark: P.theme.primary, light: '#ffffff' }) : '';
    var s = sheet('QR code', '<div class="qr-box">' + svg + '</div>' +
      '<p class="hint" style="text-align:center;margin-bottom:16px">À imprimer sur vos flyers, vitrines ou cartes de visite.</p>' +
      '<button class="btn btn-ghost btn-block" id="dlQr">' + ICONS.svg('download', 20) + 'Télécharger le SVG</button>');
    document.getElementById('dlQr').onclick = function () {
      var blob = new Blob([svg], { type: 'image/svg+xml' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'qr-' + P.slug + '.svg'; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    };
  }

  /* ---------- Capture d'email avant une annonce immobilière ---------- */
  function leadGateKey() { return 'reely-lead-' + P.id; }
  function leadAlreadyGiven() {
    try { return !!localStorage.getItem(leadGateKey()); } catch (e) { return false; }
  }
  function markLeadGiven() {
    try { localStorage.setItem(leadGateKey(), '1'); } catch (e) {}
  }

  function leadGateSheet(link) {
    var s = sheet('Avant de voir l’annonce', '' +
      '<p class="hint" style="margin-bottom:14px">Laissez votre email pour accéder à l’annonce — ' + esc(P.name) + ' pourra vous recontacter à ce sujet.</p>' +
      '<form id="lgForm">' +
        '<div class="field"><label for="lg-email">Email</label><input class="input" id="lg-email" type="email" required placeholder="vous@exemple.fr"></div>' +
        '<label class="inline" style="gap:8px;margin-top:14px;align-items:flex-start;cursor:pointer">' +
          '<input type="checkbox" id="lg-consent" style="margin-top:3px">' +
          '<span class="hint">J’accepte de recevoir par email des communications de ' + esc(P.name) + '. Désinscription possible à tout moment.</span>' +
        '</label>' +
        '<button class="btn btn-primary btn-block" type="submit" style="margin-top:16px">Voir l’annonce</button>' +
        '<p class="hint" id="lg-status" style="margin-top:8px;min-height:16px"></p>' +
      '</form>');
    var form = document.getElementById('lgForm');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn && submitBtn.disabled) return; // garde anti double-clic
      var email = document.getElementById('lg-email').value.trim();
      if (!email) return;
      var consent = document.getElementById('lg-consent').checked;
      var status = document.getElementById('lg-status');
      if (submitBtn) submitBtn.disabled = true;
      status.textContent = 'Un instant…';
      window.Store.addLead(P.id, {
        email: email, marketingConsent: consent,
        message: 'A demandé à voir l’annonce.', linkId: link.id, source: PAGE_SOURCE
      }).catch(function () {}).then(function () {
        markLeadGiven();
        s.close();
        window.open(safeUrl(link.url), '_blank', 'noopener');
      });
    });
  }

  function vcard() {
    var c = P.contact || {};
    var lines = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + P.name, 'N:;' + P.name + ';;;'];
    if (c.email && c.showEmail !== false) lines.push('EMAIL;TYPE=INTERNET:' + c.email);
    if (c.phone && c.showPhone !== false) lines.push('TEL;TYPE=CELL:' + c.phone);
    if (P.bio) lines.push('NOTE:' + P.bio.replace(/\n/g, ' '));
    lines.push('URL:' + location.href.split('?')[0]);
    (P.socials || []).forEach(function (s) { if (s.url) lines.push('X-SOCIALPROFILE;TYPE=' + s.platform + ':' + s.url); });
    lines.push('END:VCARD');
    var blob = new Blob([lines.join('\r\n')], { type: 'text/vcard' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = window.Store.slugify(P.name) + '.vcf'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast('Fiche contact téléchargée');
  }

  /* ---------- Page d'accueil (reely-links.com sans client) ---------- */
  // Vitrine express le temps de voir si ça capte du trafic — à remplacer par
  // une vraie page de présentation plus tard. Numéro WhatsApp à modifier ici
  // si besoin.
  var LANDING_WHATSAPP = '33781103721';
  function renderLanding() {
    document.title = 'Reely Links — votre page de liens en 5 minutes';
    var waMsg = encodeURIComponent('Bonjour, je suis tombé sur Reely Links et j’aimerais en savoir plus.');
    return '<div class="bg-orbs" aria-hidden="true"><i></i><i></i></div>' +
      '<div class="shell">' +
        '<header class="p-head">' +
          '<div class="p-avatar"><div class="avatar-fallback" style="width:100%;height:100%">RL</div></div>' +
          '<h1 class="t-display p-name">Reely Links</h1>' +
          '<p class="p-bio">Une page de liens sur mesure pour les professionnels : tous vos liens, votre WhatsApp et votre formulaire de contact réunis sur une seule adresse, personnalisée pour chaque client.</p>' +
        '</header>' +
        '<div class="p-cta-row">' +
          '<a class="p-cta-btn" href="https://wa.me/' + LANDING_WHATSAPP + '?text=' + waMsg + '" target="_blank" rel="noopener">' +
            '<span class="p-cta-ico">' + ICONS.svg('whatsapp', 16) + '</span><span>En savoir plus</span></a>' +
          '<a class="p-cta-btn p-cta-btn-outline" href="/login.html">' +
            '<span class="p-cta-ico p-cta-ico-outline">' + ICONS.svg('lock', 16) + '</span><span>Se connecter</span></a>' +
        '</div>' +
      '</div>';
  }

  /* ---------- Montage ---------- */
  function mount() {
    if (!P) {
      if (requestedSlug) { renderUnavailable(); return; }
      applyTheme(window.Store.defaultTheme('indigo'));
      root.innerHTML = renderLanding();
      return;
    }
    applyTheme(P.theme);
    applyMeta();
    root.innerHTML =
      '<div class="bg-orbs" aria-hidden="true"><i></i><i></i></div>' +
      '<div class="shell">' + renderHead() + renderCtaRow() + renderLinks() + renderContact() + renderFoot() + '</div>' +
      (P.theme.dock !== false ? renderDock() : '') +
      (isPreview ? '<div class="preview-flag">Aperçu</div>'
        : P.published === false ? '<div class="preview-flag is-unpublished">Page masquée : tu la vois car tu es connecté en admin. Les visiteurs voient «&nbsp;Page indisponible&nbsp;».</div>' : '');
    track('view');
  }

  // Délégation d'événements sur #app : attachée une seule fois, survit aux
  // remontages déclenchés par le postMessage de l'aperçu admin.
  root.addEventListener('click', function (e) {
    if (!P) return;
    var a = e.target.closest('.p-link');
    if (a) {
      var id = a.getAttribute('data-id');
      var link = (P.links || []).filter(function (l) { return l.id === id; })[0];
      if (link && link.type === 'link') lastClickedLinkId = link.id;
      track('click', link);
      if (isPreview) { e.preventDefault(); return; }
      if (link && link.immo && link.immo.on && P.contact && P.contact.leadGateOn && !leadAlreadyGiven()) {
        e.preventDefault(); leadGateSheet(link);
      }
      return;
    }
    var s = e.target.closest('[data-social]');
    // Les icônes ne sont pas des liens de la page : comptées comme bouton (cta « social:instagram »…),
    // un link_id inventé serait refusé par la base et le clic perdu.
    if (s) { track('click', { id: null, title: s.getAttribute('data-social'), url: s.href }, 'social:' + s.getAttribute('data-social')); if (isPreview) e.preventDefault(); }

    var b = e.target.closest('[data-act]');
    if (b) {
      var act = b.getAttribute('data-act');
      if (act === 'share') shareSheet();
      else if (act === 'qr') qrSheet();
      else if (act === 'vcard') vcard();
      else if (act === 'toggle-contact') openContact(!document.getElementById('contactCard').classList.contains('is-open'));
      else if (act === 'contact') {
        var card = document.getElementById('contactCard');
        if (card) { openContact(true); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        else location.href = 'mailto:' + (P.contact.email || '');
      }
      else if (act === 'whatsapp' || act === 'wa-visit' || act === 'wa-sell') {
        var num = waDigits(P.contact && P.contact.whatsapp);
        if (!num) return;
        var msg;
        if (act === 'wa-visit') msg = (P.contact.waVisitMsg || '').trim() || 'Bonjour, je souhaite organiser une visite. Pouvez-vous me recontacter ?';
        else if (act === 'wa-sell') msg = (P.contact.waSellMsg || '').trim() || 'Bonjour, je souhaite faire estimer mon bien en vue d’une mise en vente. Pouvez-vous me recontacter ?';
        else msg = 'Bonjour, je vous contacte depuis votre page ' + P.name + '.';
        track('click', { id: null, title: act === 'wa-visit' ? 'WhatsApp — Visite' : act === 'wa-sell' ? 'WhatsApp — Estimation' : 'WhatsApp' }, act);
        window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(msg), '_blank', 'noopener');
      }
    }
  });

  function openContact(open) {
    var card = document.getElementById('contactCard'); if (!card) return;
    card.classList.toggle('is-open', open);
    var trigger = card.querySelector('.p-contact-trigger');
    trigger.setAttribute('aria-expanded', String(open));
    if (open) setTimeout(function () { var f = document.getElementById('cf-first'); if (f) f.focus(); }, 350);
  }

  root.addEventListener('submit', function (e) {
    if (!P || e.target.id !== 'contactForm') return;
    e.preventDefault();
    var form = e.target;
    var submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn && submitBtn.disabled) return; // garde anti double-clic
    var status = document.getElementById('cf-status');
    var fd = new FormData(form);
    var ff = (P.contact && P.contact.formFields) || {};
    var required = ['firstName', 'lastName', 'email', 'message'].filter(function (k) { return ff[k] !== false; });
    if (required.some(function (k) { return !fd.get(k); })) {
      status.textContent = 'Merci de remplir tous les champs obligatoires.'; status.style.color = 'var(--error)'; return;
    }
    // Anti-spam silencieux : uniquement le champ piège (les remplisseurs automatiques
    // de formulaire ignorent en général les champs masqués par CSS + tabindex="-1").
    if (fd.get('org_note')) {
      form.reset(); status.textContent = 'Message envoyé, merci !'; status.style.color = 'var(--success)';
      return;
    }
    var lead = {
      firstName: fd.get('firstName') || '', lastName: fd.get('lastName') || '',
      email: fd.get('email') || '', phone: fd.get('phone') || '',
      transactionType: fd.get('transactionType') || '', message: fd.get('message') || '',
      linkId: lastClickedLinkId, source: PAGE_SOURCE
    };
    if (submitBtn) submitBtn.disabled = true;
    status.textContent = 'Envoi en cours…'; status.style.color = '';
    window.Store.addLead(P.id, lead).then(function () {
      form.reset(); status.textContent = 'Message envoyé, merci !'; status.style.color = 'var(--success)';
      if (submitBtn) submitBtn.disabled = false;
      var endpoint = (P.contact && P.contact.endpoint) || '';
      if (endpoint) fetch(endpoint, { method: 'POST', body: fd, headers: { Accept: 'application/json' } }).catch(function () {});
    }).catch(function (err) {
      if (submitBtn) submitBtn.disabled = false;
      if (err && /trop de messages/i.test(err.message || '')) {
        status.textContent = err.message; status.style.color = 'var(--error)'; return;
      }
      var body = 'De : ' + lead.firstName + ' ' + lead.lastName + ' <' + lead.email + '>' +
        (lead.phone ? '\nTéléphone : ' + lead.phone : '') + (lead.transactionType ? '\nType : ' + lead.transactionType : '') +
        '\n\n' + lead.message;
      location.href = 'mailto:' + (P.contact.email || '') +
        '?subject=' + encodeURIComponent('Contact via ' + P.name) + '&body=' + encodeURIComponent(body);
      status.textContent = "L'envoi a échoué. Votre logiciel de messagerie va s'ouvrir."; status.style.color = 'var(--error)';
    });
  });

  // Dans l'aperçu de l'admin, les données envoyées par l'éditeur font foi : la réponse
  // réseau, qui peut arriver après (et être vide pour une page masquée vue par son
  // client), ne doit pas les écraser.
  var previewFed = false;
  if (isPreview) {
    window.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'reely-preview-update') { previewFed = true; P = e.data.profile; mount(); }
    });
  }

  resolve().then(function (profile) {
    if (previewFed) return;
    P = profile; mount();
  }).catch(function (err) {
    logClientError(err, 'resolve');
    if (!previewFed) renderLoadError();
  });
})();
