/* ============================================================
   Reely Links — Tableau de bord (gestion multi-clients)
   ============================================================ */
(function () {
  'use strict';

  var D = null;
  var TAB = 'links';
  var IS_ADMIN = false;

  function P() { return (D && D.active) ? D.profiles[D.active] : null; }

  /* ---------- Suivi d'erreurs minimal (best-effort, jamais bloquant) ---------- */
  function logClientError(err, where) {
    try {
      var message = (err && err.message) || String((err && err.reason) || err || where);
      var prof = P();
      window.Store.addClientError('admin', message, err && err.stack, location.href, prof && prof.slug).catch(function () {});
    } catch (e) { /* on ne bloque jamais l'admin pour un souci de journalisation */ }
  }
  window.addEventListener('error', function (e) { logClientError(e.error || e.message, 'window.onerror'); });
  window.addEventListener('unhandledrejection', function (e) { logClientError(e.reason, 'unhandledrejection'); });

  var saveTimer = null;
  function persist() {
    postPreview();
    var prof = P(); if (!prof) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      window.Store.saveProfile(prof).catch(function (err) {
        toast('Sauvegarde impossible : ' + (err && err.message || 'erreur réseau'), true);
      });
    }, 500);
  }

  /* ---------- Utilitaires DOM ---------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(h) { var d = document.createElement('div'); d.innerHTML = h.trim(); return d.firstElementChild; }
  function ico(n, s) { return ICONS.svg(n, s || 20); }
  function hostOf(u) { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch (e) { return u || ''; } }

  /** Redimensionne et recompresse une image côté client avant l'envoi — une photo de téléphone
   *  à 4-5 Mo partirait sinon telle quelle, ralentissant la page publique pour chaque visiteur
   *  qui la charge. Les GIF (potentiellement animés) et les images déjà petites sont laissés
   *  tels quels ; en cas de pépin (format illisible, navigateur sans canvas.toBlob…), on
   *  renvoie simplement le fichier d'origine plutôt que de bloquer l'envoi. */
  function compressImage(file) {
    if (file.type === 'image/gif') return Promise.resolve(file);
    return new Promise(function (resolve) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        URL.revokeObjectURL(url);
        var MAX = 1600;
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h || (w <= MAX && h <= MAX) || typeof HTMLCanvasElement === 'undefined') { resolve(file); return; }
        var scale = MAX / Math.max(w, h);
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
        if (!canvas.toBlob) { resolve(file); return; }
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        var outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        canvas.toBlob(function (blob) {
          resolve(blob && blob.size < file.size ? new File([blob], file.name, { type: outType }) : file);
        }, outType, 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  /** Valide puis téléverse une image dans le stockage Supabase, renvoie l'URL publique. */
  function uploadImage(file, prefix) {
    if (!file.type || file.type.indexOf('image/') !== 0) return Promise.reject(new Error('Choisissez un fichier image.'));
    if (file.size > 5 * 1024 * 1024) return Promise.reject(new Error('Image trop lourde (5 Mo max).'));
    var prof = P(); if (!prof || !prof.id) return Promise.reject(new Error('Enregistrez d’abord le profil.'));
    return compressImage(file).then(function (toUpload) {
      return window.Store.uploadFile(prof.id, toUpload, prefix);
    });
  }

  /** Valide puis téléverse un PDF dans le stockage Supabase, renvoie l'URL publique. */
  function uploadDoc(file, prefix) {
    if (!file.type || file.type !== 'application/pdf') return Promise.reject(new Error('Choisissez un fichier PDF.'));
    if (file.size > 20 * 1024 * 1024) return Promise.reject(new Error('Fichier trop lourd (20 Mo max).'));
    var prof = P(); if (!prof || !prof.id) return Promise.reject(new Error('Enregistrez d’abord le profil.'));
    return window.Store.uploadFile(prof.id, file, prefix);
  }
  function isPdfUrl(u) { return /\.pdf(\?|#|$)/i.test(u || ''); }

  function toast(msg, isError) {
    var host = $('.toast-host') || (function () { var h = el('<div class="toast-host"></div>'); document.body.appendChild(h); return h; })();
    var t = el('<div class="toast">' + ico(isError ? 'close' : 'check', 18) + '<span>' + esc(msg) + '</span></div>');
    if (isError) t.style.background = 'var(--error)';
    host.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, 250); }, 2400);
  }

  function modal(title, body, footer) {
    var back = el('<div class="modal-back"><div class="modal" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h2>' + esc(title) + '</h2>' +
      '<button class="btn-icon" data-close aria-label="Fermer">' + ico('close') + '</button></div>' +
      '<div class="modal-body"></div><div class="modal-foot">' + (footer || '') + '</div></div></div>');
    $('.modal-body', back).innerHTML = body;
    document.body.appendChild(back);
    function close() { back.remove(); document.removeEventListener('keydown', key); }
    function key(e) { if (e.key === 'Escape') close(); }
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    back.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', key);
    var f = back.querySelector('input,select,textarea,button:not([data-close])');
    if (f) setTimeout(function () { f.focus(); }, 40);
    return { node: back, close: close };
  }

  function confirmBox(title, text, onYes, danger) {
    var m = modal(title, '<p class="t-body">' + esc(text) + '</p>',
      '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Annuler</button>' +
      '<button class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + ' btn-sm" data-yes>Confirmer</button>');
    $('[data-yes]', m.node).onclick = function () { m.close(); onYes(); };
  }

  /* ---------- Aperçu ---------- */
  function siteRoot() { return location.href.replace(/admin\.html.*$/, ''); }
  // Domaines perso avec sous-domaine par client (gh-carpiquet.reely-links.com) —
  // doit rester identique à APEX_DOMAINS dans assets/profile.js.
  var APEX_DOMAINS = ['reely-links.com', 'reely-links.fr', 'reely-links.info', 'reely-links.store'];
  function apexHost() {
    var host = location.hostname.toLowerCase().replace(/^www\./, '');
    return APEX_DOMAINS.indexOf(host) !== -1 ? host : '';
  }
  function publicUrl() {
    var p = P(); if (!p) return '';
    var apex = apexHost();
    if (apex) return location.protocol + '//' + p.slug + '.' + apex + '/';
    return siteRoot() + p.slug;
  }
  // Codes courts utilisés dans l'URL (ex. /ig/mon-slug, ou ig.mon-slug.reely-links.com)
  // pour garder la source de trafic dans les stats sans afficher de "?utm_source=..."
  // moche en bio — voir _redirects (routes /ig/*, /fb/*…) et assets/profile.js.
  var UTM_PLATFORMS = [
    { key: 'instagram', code: 'ig', label: 'Instagram' }, { key: 'facebook', code: 'fb', label: 'Facebook' },
    { key: 'linkedin', code: 'li', label: 'LinkedIn' }, { key: 'tiktok', code: 'tt', label: 'TikTok' }, { key: 'youtube', code: 'yt', label: 'YouTube' }
  ];
  function utmUrl(platform) {
    var p = P(); if (!p) return '';
    var plat = UTM_PLATFORMS.filter(function (x) { return x.key === platform; })[0];
    var code = plat ? plat.code : platform;
    var apex = apexHost();
    if (apex) return location.protocol + '//' + p.slug + '.' + apex + '/' + code;
    return siteRoot() + code + '/' + p.slug;
  }
  var previewSlug = null;
  function postPreview() {
    var p = P(); if (!p) return;
    var f = $('#preview'); if (!f) return;
    try { f.contentWindow.postMessage({ type: 'reely-preview-update', profile: p }, '*'); } catch (e) {}
  }
  function refreshPreview() {
    var p = P(); var f = $('#preview');
    if (!p) { if (f) f.removeAttribute('src'); $('#publicUrl').textContent = ''; return; }
    if (previewSlug !== p.slug) {
      previewSlug = p.slug;
      f.src = 'index.html?u=' + encodeURIComponent(p.slug) + '&preview=1';
      f.onload = postPreview;
    } else {
      postPreview();
    }
    $('#publicUrl').textContent = '…/index.html?u=' + p.slug;
  }

  /* ============================================================
     Onglet LIENS
     ============================================================ */
  function tabLinks() {
    var st = window.Store.statsFor(P().id);
    var links = P().links;
    var live = links.filter(function (l) { return l.type !== 'header' && window.Store.isLive(l); }).length;
    var hidden = links.filter(function (l) { return l.type !== 'header' && !window.Store.isLive(l); }).length;
    var ctr = st.views ? Math.round(st.clicks / st.views * 100) : 0;

    var html =
      '<div class="stat-row">' +
        stat('Vues', st.views, 'tous visiteurs confondus') +
        stat('Clics', st.clicks, '') +
        stat('Taux de clic', ctr + '%', '') +
        stat('Liens en ligne', live, hidden ? hidden + ' masqué(s)' : 'tous visibles') +
      '</div>' +
      '<div class="section-head">' +
        '<h2>' + ico('link', 19) + ' Mes liens</h2>' +
        '<span class="spacer"></span>' +
        '<button class="btn btn-quiet btn-sm" id="addHeader">' + ico('heading', 18) + 'Intertitre</button>' +
      '</div>';

    if (!links.length) {
      html += '<div class="empty"><p>Aucun lien pour l’instant.</p><p class="hint" style="margin-top:6px">Cliquez sur « Ajouter un lien » pour commencer.</p></div>';
    } else {
      html += '<div class="rows" id="rows">' + links.map(rowHtml).join('') + '</div>';
    }
    html += '<div class="callout" style="margin-top:20px">' + ico('sparkle', 19) +
      '<span>Glissez les poignées pour réordonner. Un lien <b>mis en avant</b> apparaît en grand en haut de page — n’en gardez qu’un seul actif à la fois.</span></div>';
    return html;

    function stat(label, val, sub) {
      return '<div class="stat"><span>' + label + '</span><b>' + val + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
    }
  }

  function rowHtml(l) {
    var st = window.Store.statsFor(P().id);
    if (l.type === 'header') {
      return '<div class="row is-header" data-id="' + esc(l.id) + '" draggable="false">' +
        '<span class="row-handle" draggable="true">' + ico('drag', 18) + '</span>' +
        '<span class="row-ico">' + ico('heading', 20) + '</span>' +
        '<span class="row-body"><span class="row-title">' + esc(l.title) + '<span class="tag-mini">Intertitre</span></span></span>' +
        '<span class="row-actions">' +
          '<button class="btn-icon" data-act="edit" aria-label="Modifier">' + ico('edit', 19) + '</button>' +
          '<button class="btn-icon" data-act="del" aria-label="Supprimer">' + ico('trash', 19) + '</button>' +
        '</span></div>';
    }
    var g = ICONS.guess(l.url);
    var iconName = l.icon || g.icon;
    var brand = l.brand || ICONS.brandColor(iconName) || g.brand;
    var tags = '';
    if (l.featured) tags += '<span class="tag-mini">Mis en avant</span>';
    if (l.badge) tags += '<span class="tag-mini ok">' + esc(l.badge) + '</span>';
    if (l.type === 'embed') tags += '<span class="tag-mini">Intégration</span>';
    var sched = l.schedule || {};
    if (sched.start || sched.end) {
      tags += '<span class="tag-mini ' + (window.Store.isLive(l) ? 'ok' : 'warn') + '">' +
        (window.Store.isLive(l) ? 'Programmé' : 'Hors période') + '</span>';
    }
    var clicks = st.links[l.id] || 0;

    return '<div class="row' + (l.visible ? '' : ' is-hidden') + '" data-id="' + esc(l.id) + '">' +
      '<span class="row-handle" draggable="true" title="Déplacer">' + ico('drag', 18) + '</span>' +
      '<span class="row-ico"' + (brand ? ' style="--brand:' + brand + '"' : '') + '>' +
        (/^https?:\/\//.test(iconName) ? '<img src="' + esc(iconName) + '" alt="">' : ico(iconName, 20)) + '</span>' +
      '<span class="row-body">' +
        '<span class="row-title truncate">' + esc(l.title || 'Sans titre') + tags + '</span>' +
        '<span class="row-url truncate">' + esc(hostOf(l.url)) + '</span>' +
      '</span>' +
      '<span class="row-actions">' +
        '<span class="row-clicks">' + ico('chart', 13) + clicks + '</span>' +
        '<label class="switch" title="Afficher / masquer"><input type="checkbox" data-act="vis"' + (l.visible ? ' checked' : '') + '><span></span></label>' +
        '<button class="btn-icon" data-act="edit" aria-label="Modifier">' + ico('edit', 19) + '</button>' +
        '<button class="btn-icon" data-act="del" aria-label="Supprimer">' + ico('trash', 19) + '</button>' +
      '</span></div>';
  }

  /* ---------- Annonces immobilières : titre/sous-titre/pastille standardisés ---------- */
  var IMMO_TYPES = [
    { key: 'maison', label: 'Maison' },
    { key: 'appartement', label: 'Appartement' },
    { key: 'local', label: 'Local commercial' }
  ];
  var IMMO_BADGES = [
    { key: 'exclu', label: 'Exclu' },
    { key: 'nouvelle_exclu', label: 'Nouvelle Exclu' },
    { key: 'baisse_prix', label: '↓ Baisse de prix' }
  ];
  function immoTypeLabel(key) { return (IMMO_TYPES.filter(function (t) { return t.key === key; })[0] || IMMO_TYPES[0]).label; }
  function buildImmoTitle(im) {
    var ts = immoTypeLabel(im.type) + (im.surface ? ' ' + im.surface + ' m²' : '');
    return ts + (im.localisation ? ' - ' + im.localisation : '');
  }
  function buildImmoSubtitle(im) {
    var parts = [];
    if (im.pieces) parts.push(im.pieces + ' pièces');
    if (im.chambres) parts.push(im.chambres + ' ch');
    if (im.sdb) parts.push(im.sdb + ' SDB');
    if (im.sde) parts.push(im.sde + ' SDE');
    return parts.join(' - ');
  }
  function buildImmoBadge(im) {
    return (im.badges || []).map(function (k) {
      return (IMMO_BADGES.filter(function (b) { return b.key === k; })[0] || {}).label || '';
    }).filter(Boolean).join(' · ');
  }

  /* ---------- Édition d'un lien ---------- */
  function editLink(id) {
    var isNew = !id;
    var l = isNew
      ? { id: window.Store.uid('l'), type: 'link', title: '', subtitle: '', url: '', icon: '', brand: null, featured: false, visible: true, badge: '', image: '', showTitle: true, schedule: { start: '', end: '' }, clicks: 0 }
      : JSON.parse(JSON.stringify(P().links.filter(function (x) { return x.id === id; })[0]));

    var immoOn = !!(l.immo && l.immo.on);
    var immo = Object.assign({ type: 'maison', surface: '', localisation: '', pieces: '', chambres: '', sdb: '', sde: '', badges: [] }, l.immo || {});

    var body =
      '<div class="stack">' +
        '<div class="field"><label for="f-url">Adresse du lien</label>' +
          '<input class="input" id="f-url" placeholder="https://instagram.com/moncompte" value="' + esc(l.url) + '">' +
          '<span class="hint">Collez l’URL : l’icône et la couleur de marque sont détectées automatiquement.</span></div>' +
        '<div class="field"><label>Ou importez un PDF <span class="hint">(brochure, grille tarifaire, honoraires…)</span></label>' +
          '<div class="inline" style="align-items:center;flex-wrap:wrap">' +
            '<button class="btn btn-ghost btn-sm" type="button" id="f-pdfUpload">' + ico('upload', 16) + 'Choisir un PDF</button>' +
            '<span id="f-pdfLink">' + (isPdfUrl(l.url) ? '<a class="btn btn-quiet btn-sm" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + ico('doc', 16) + 'Voir le fichier</a>' : '') + '</span>' +
            '<input type="file" id="f-pdfFile" accept="application/pdf" hidden>' +
          '</div></div>' +
        '<div class="field"><label for="f-type">Type de lien</label><select class="select" id="f-type">' +
          '<option value="link"' + (l.type === 'link' ? ' selected' : '') + '>Lien classique</option>' +
          '<option value="embed"' + (l.type === 'embed' ? ' selected' : '') + '>Intégration (YouTube / Spotify)</option>' +
        '</select></div>' +
        '<div class="field"><label>Annonce</label><div class="seg" id="f-immoSeg">' +
          '<button type="button" data-v="0" class="' + (!immoOn ? 'is-on' : '') + '">Annonce normale</button>' +
          '<button type="button" data-v="1" class="' + (immoOn ? 'is-on' : '') + '">Annonce immobilière</button>' +
        '</div></div>' +

        '<div id="f-normalFields"' + (immoOn ? ' hidden' : '') + '>' +
          '<div class="field"><label for="f-title">Titre</label>' +
            '<input class="input" id="f-title" placeholder="Réserver un appel" value="' + esc(l.title) + '"></div>' +
          '<div class="field"><label for="f-sub">Sous-titre <span class="hint">(facultatif)</span></label>' +
            '<input class="input" id="f-sub" placeholder="20 min pour cadrer votre projet" value="' + esc(l.subtitle || '') + '"></div>' +
          '<div class="field"><label for="f-badge">Pastille <span class="hint">(facultatif)</span></label>' +
            '<input class="input" id="f-badge" placeholder="Nouveau · Gratuit · Dernières places" value="' + esc(l.badge || '') + '"></div>' +
        '</div>' +

        '<div id="f-immoFields"' + (immoOn ? '' : ' hidden') + '>' +
          '<div class="field"><label>Type de bien</label><div class="seg" id="f-immoType">' +
            IMMO_TYPES.map(function (t) { return '<button type="button" data-v="' + t.key + '" class="' + ((immo.type || 'maison') === t.key ? 'is-on' : '') + '">' + t.label + '</button>'; }).join('') +
          '</div></div>' +
          '<div class="grid2">' +
            '<div class="field"><label for="f-surface">Superficie (m²)</label><input class="input" id="f-surface" type="number" min="0" placeholder="136" value="' + esc(immo.surface || '') + '"></div>' +
            '<div class="field"><label for="f-localisation">Localisation</label><input class="input" id="f-localisation" placeholder="Authie" value="' + esc(immo.localisation || '') + '"></div>' +
          '</div>' +
          '<div class="grid2">' +
            '<div class="field"><label for="f-pieces">Pièces</label><input class="input" id="f-pieces" type="number" min="0" value="' + esc(immo.pieces || '') + '"></div>' +
            '<div class="field"><label for="f-chambres">Chambres</label><input class="input" id="f-chambres" type="number" min="0" value="' + esc(immo.chambres || '') + '"></div>' +
          '</div>' +
          '<div class="grid2">' +
            '<div class="field"><label for="f-sdb">Salle de bain (SDB)</label><input class="input" id="f-sdb" type="number" min="0" value="' + esc(immo.sdb || '') + '"></div>' +
            '<div class="field"><label for="f-sde">Salle d’eau (SDE)</label><input class="input" id="f-sde" type="number" min="0" value="' + esc(immo.sde || '') + '"></div>' +
          '</div>' +
          '<div class="field"><label>Pastilles</label><div class="stack" style="gap:6px">' +
            IMMO_BADGES.map(function (b) {
              var checked = (immo.badges || []).indexOf(b.key) !== -1;
              return '<label class="inline" style="gap:8px;cursor:pointer"><input type="checkbox" data-immo-badge="' + b.key + '"' + (checked ? ' checked' : '') + '><span>' + esc(b.label) + '</span></label>';
            }).join('') +
          '</div></div>' +
          '<div class="callout" id="f-immoPreview" style="margin-top:6px"></div>' +
        '</div>' +
        '<div class="field"><label>Icône</label><div class="icon-grid" id="f-icons"></div></div>' +
        '<div class="field"><label>Photo <span class="hint">(facultatif — remplace la ligne classique par une grande vignette photo, idéal pour un bien immobilier)</span></label>' +
          '<div class="inline" style="align-items:center;flex-wrap:wrap">' +
            '<span id="f-imgPreview" style="width:64px;height:48px;border-radius:10px;overflow:hidden;flex:none;background:var(--surface-container);display:grid;place-items:center;color:var(--tertiary)">' +
              (l.image ? '<img src="' + esc(l.image) + '" alt="" style="width:100%;height:100%;object-fit:cover">' : ico('camera', 20)) +
            '</span>' +
            '<button class="btn btn-ghost btn-sm" type="button" id="f-imgUpload">' + ico('upload', 16) + 'Choisir une photo</button>' +
            '<button class="btn btn-quiet btn-sm" type="button" id="f-imgClear">Retirer</button>' +
            '<input type="file" id="f-imgFile" accept="image/*" hidden>' +
          '</div></div>' +
        '<div class="row-toggle" id="f-showTitleRow"><div><p>Afficher le titre sur la photo</p><small>Superpose le titre et le sous-titre en bas de la photo. Désactivez pour une photo seule.</small></div>' +
          '<label class="switch"><input type="checkbox" id="f-showTitle"' + (l.showTitle !== false ? ' checked' : '') + '><span></span></label></div>' +
        '<div class="grid2">' +
          '<div class="field"><label for="f-start">Publier à partir du</label><input class="input" id="f-start" type="datetime-local" value="' + esc((l.schedule && l.schedule.start) || '') + '"></div>' +
          '<div class="field"><label for="f-end">Retirer le</label><input class="input" id="f-end" type="datetime-local" value="' + esc((l.schedule && l.schedule.end) || '') + '"></div>' +
        '</div>' +
        '<div class="row-toggle"><div><p>Mettre en avant</p><small>Carte colorée pleine largeur, en haut de la liste.</small></div>' +
          '<label class="switch"><input type="checkbox" id="f-feat"' + (l.featured ? ' checked' : '') + '><span></span></label></div>' +
        '<div class="row-toggle"><div><p>Visible</p><small>Décochez pour préparer un lien sans le publier.</small></div>' +
          '<label class="switch"><input type="checkbox" id="f-vis"' + (l.visible ? ' checked' : '') + '><span></span></label></div>' +
      '</div>';

    var m = modal(isNew ? 'Ajouter un lien' : 'Modifier le lien', body,
      '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Annuler</button>' +
      '<button class="btn btn-primary btn-sm" data-save>' + ico('check', 18) + 'Enregistrer</button>');

    function paintImmoPreview() {
      var prev = $('#f-immoPreview', m.node); if (!prev) return;
      var t = buildImmoTitle(immo), s = buildImmoSubtitle(immo), b = buildImmoBadge(immo);
      prev.innerHTML = '<b>' + esc(t) + '</b>' + (s ? '<br><span class="hint">' + esc(s) + '</span>' : '') + (b ? '<br><span class="hint">Pastille : ' + esc(b) + '</span>' : '');
    }

    var normalBox = $('#f-normalFields', m.node), immoBox = $('#f-immoFields', m.node);
    var immoSeg = $('#f-immoSeg', m.node);
    immoSeg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b) return;
      immoOn = b.getAttribute('data-v') === '1';
      $$('button', immoSeg).forEach(function (x) { x.classList.remove('is-on'); });
      b.classList.add('is-on');
      normalBox.hidden = immoOn; immoBox.hidden = !immoOn;
    });

    var immoTypeSeg = $('#f-immoType', m.node);
    immoTypeSeg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b) return;
      immo.type = b.getAttribute('data-v');
      $$('button', immoTypeSeg).forEach(function (x) { x.classList.remove('is-on'); });
      b.classList.add('is-on');
      paintImmoPreview();
    });

    ['f-surface', 'f-localisation', 'f-pieces', 'f-chambres', 'f-sdb', 'f-sde'].forEach(function (id) {
      var n = $('#' + id, m.node), key = id.slice(2);
      n.addEventListener('input', function () { immo[key] = n.value; paintImmoPreview(); });
    });

    $$('[data-immo-badge]', m.node).forEach(function (n) {
      n.addEventListener('change', function () {
        var key = n.getAttribute('data-immo-badge');
        var i = immo.badges.indexOf(key);
        if (n.checked && i === -1) immo.badges.push(key);
        if (!n.checked && i !== -1) immo.badges.splice(i, 1);
        paintImmoPreview();
      });
    });
    paintImmoPreview();

    var chosen = l.icon || '';
    var grid = $('#f-icons', m.node);
    function paintIcons() {
      grid.innerHTML = ICONS.names().map(function (n) {
        return '<button type="button" data-i="' + n + '" class="' + (n === chosen ? 'is-on' : '') + '" title="' + n + '">' + ico(n, 19) + '</button>';
      }).join('');
    }
    paintIcons();
    grid.addEventListener('click', function (e) {
      var b = e.target.closest('[data-i]'); if (!b) return;
      chosen = b.getAttribute('data-i'); paintIcons();
    });

    $('#f-url', m.node).addEventListener('input', function () {
      if (chosen) return;
      var g = ICONS.guess(this.value);
      chosen = g.icon; paintIcons(); chosen = '';
      grid.querySelector('[data-i="' + g.icon + '"]').classList.add('is-on');
    });

    var imgUpload = $('#f-imgUpload', m.node), imgFile = $('#f-imgFile', m.node), imgClear = $('#f-imgClear', m.node), imgPreview = $('#f-imgPreview', m.node);
    imgUpload.onclick = function () { imgFile.click(); };
    imgFile.onchange = function () {
      var file = imgFile.files[0]; if (!file) return;
      imgUpload.disabled = true; imgUpload.textContent = 'Envoi…';
      uploadImage(file, 'link').then(function (url) {
        l.image = url;
        imgPreview.innerHTML = '<img src="' + esc(url) + '" alt="" style="width:100%;height:100%;object-fit:cover">';
        imgUpload.disabled = false; imgUpload.innerHTML = ico('upload', 16) + 'Choisir une photo';
      }).catch(function (err) {
        imgUpload.disabled = false; imgUpload.innerHTML = ico('upload', 16) + 'Choisir une photo';
        toast(err && err.message || 'Envoi impossible', true);
      });
      imgFile.value = '';
    };
    imgClear.onclick = function () {
      l.image = '';
      imgPreview.innerHTML = ico('camera', 20);
    };

    var pdfUpload = $('#f-pdfUpload', m.node), pdfFile = $('#f-pdfFile', m.node), pdfLink = $('#f-pdfLink', m.node);
    pdfUpload.onclick = function () { pdfFile.click(); };
    pdfFile.onchange = function () {
      var file = pdfFile.files[0]; if (!file) return;
      pdfUpload.disabled = true; pdfUpload.textContent = 'Envoi…';
      uploadDoc(file, 'doc').then(function (url) {
        $('#f-url', m.node).value = url;
        pdfLink.innerHTML = '<a class="btn btn-quiet btn-sm" href="' + esc(url) + '" target="_blank" rel="noopener">' + ico('doc', 16) + 'Voir le fichier</a>';
        if (!chosen) { chosen = 'doc'; paintIcons(); }
        var titleField = $('#f-title', m.node);
        if (!titleField.value.trim()) titleField.value = file.name.replace(/\.pdf$/i, '');
        pdfUpload.disabled = false; pdfUpload.innerHTML = ico('upload', 16) + 'Choisir un PDF';
        toast('PDF importé');
      }).catch(function (err) {
        pdfUpload.disabled = false; pdfUpload.innerHTML = ico('upload', 16) + 'Choisir un PDF';
        toast(err && err.message || 'Envoi impossible', true);
      });
      pdfFile.value = '';
    };

    $('[data-save]', m.node).onclick = function () {
      var url = $('#f-url', m.node).value.trim();
      var title, subtitle, badge;
      if (immoOn) {
        title = buildImmoTitle(immo); subtitle = buildImmoSubtitle(immo); badge = buildImmoBadge(immo);
      } else {
        title = $('#f-title', m.node).value.trim();
        subtitle = $('#f-sub', m.node).value.trim();
        badge = $('#f-badge', m.node).value.trim();
      }
      if (!title) { toast('Le titre est obligatoire', true); if (!immoOn) $('#f-title', m.node).focus(); return; }
      if (!url) { toast('L’adresse est obligatoire', true); $('#f-url', m.node).focus(); return; }

      l.url = url; l.title = title; l.subtitle = subtitle; l.badge = badge;
      l.immo = Object.assign({}, immo, { on: immoOn });
      l.type = $('#f-type', m.node).value;
      l.icon = chosen || ICONS.guess(url).icon;
      l.brand = ICONS.brandColor(l.icon);
      l.featured = $('#f-feat', m.node).checked;
      l.visible = $('#f-vis', m.node).checked;
      l.showTitle = $('#f-showTitle', m.node).checked;
      l.schedule = { start: $('#f-start', m.node).value, end: $('#f-end', m.node).value };

      if (l.featured) P().links.forEach(function (x) { if (x.id !== l.id) x.featured = false; });

      if (isNew) {
        if (l.featured) P().links.unshift(l); else P().links.push(l);
      } else {
        var i = P().links.findIndex(function (x) { return x.id === l.id; });
        P().links[i] = l;
      }
      persist(); m.close(); render();
      toast(isNew ? 'Lien ajouté' : 'Lien mis à jour');
    };
  }

  function editHeader(id) {
    var isNew = !id;
    var h = isNew ? { id: window.Store.uid('h'), type: 'header', title: '', visible: true }
                  : P().links.filter(function (x) { return x.id === id; })[0];
    var m = modal(isNew ? 'Ajouter un intertitre' : 'Modifier l’intertitre',
      '<div class="field"><label for="h-title">Texte</label><input class="input" id="h-title" placeholder="Nos services" value="' + esc(h.title) + '"><span class="hint">Sert à regrouper vos liens par thème.</span></div>',
      '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Annuler</button><button class="btn btn-primary btn-sm" data-save>Enregistrer</button>');
    $('[data-save]', m.node).onclick = function () {
      var v = $('#h-title', m.node).value.trim();
      if (!v) { toast('Le texte est obligatoire', true); return; }
      h.title = v;
      if (isNew) P().links.push(h);
      persist(); m.close(); render(); toast('Intertitre enregistré');
    };
  }

  /* ---------- Glisser-déposer ---------- */
  function wireDnD() {
    var list = $('#rows'); if (!list) return;
    var dragId = null;

    list.addEventListener('dragstart', function (e) {
      var handle = e.target.closest('.row-handle'); if (!handle) { e.preventDefault(); return; }
      var row = handle.closest('.row');
      dragId = row.getAttribute('data-id');
      row.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
    });
    list.addEventListener('dragend', function () {
      dragId = null;
      $$('.row', list).forEach(function (r) { r.classList.remove('is-dragging', 'is-over'); });
    });
    list.addEventListener('dragover', function (e) {
      e.preventDefault();
      var row = e.target.closest('.row'); if (!row || row.getAttribute('data-id') === dragId) return;
      $$('.row', list).forEach(function (r) { r.classList.remove('is-over'); });
      row.classList.add('is-over');
    });
    list.addEventListener('drop', function (e) {
      e.preventDefault();
      var row = e.target.closest('.row'); if (!row || !dragId) return;
      var targetId = row.getAttribute('data-id');
      if (targetId === dragId) return;
      var arr = P().links;
      var from = arr.findIndex(function (x) { return x.id === dragId; });
      var to = arr.findIndex(function (x) { return x.id === targetId; });
      arr.splice(to, 0, arr.splice(from, 1)[0]);
      persist(); render(); toast('Ordre mis à jour');
    });
  }

  /* ============================================================
     Onglet APPARENCE
     ============================================================ */
  function tabDesign() {
    var t = P().theme;
    var presets = Object.keys(window.Store.PRESETS).map(function (k) {
      var p = window.Store.PRESETS[k];
      return '<button class="swatch' + (t.preset === k ? ' is-on' : '') + '" data-preset="' + k + '">' +
        '<i style="background:linear-gradient(135deg,' + p.primary + ',' + (p.primary2 || p.primary) + ')"></i>' +
        '<span>' + p.label + '</span></button>';
    }).join('');

    var socialRows = (P().socials || []).map(function (s, i) {
      return '<div class="inline" data-si="' + i + '" style="margin-bottom:10px">' +
        '<span class="row-ico" style="--brand:' + (ICONS.brandColor(s.platform) || 'var(--primary)') + '">' + ico(s.platform, 20) + '</span>' +
        '<div class="field"><input class="input" data-surl value="' + esc(s.url) + '" placeholder="https://…"></div>' +
        '<button class="btn-icon" data-sdel aria-label="Retirer">' + ico('trash', 18) + '</button></div>';
    }).join('');

    var platforms = ['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'facebook', 'whatsapp', 'spotify', 'threads', 'pinterest', 'twitch', 'discord', 'telegram', 'snapchat', 'github'];

    return '' +
    '<div class="panel"><h3>Identité</h3><p class="hint">Ce que voient vos visiteurs en haut de page.</p>' +
      '<div class="stack">' +
        '<div class="grid2">' +
          '<div class="field"><label for="d-name">Nom affiché</label><input class="input" id="d-name" value="' + esc(P().name) + '"></div>' +
          '<div class="field"><label for="d-handle">Identifiant</label><input class="input" id="d-handle" value="' + esc(P().handle) + '" placeholder="@moncompte"></div>' +
        '</div>' +
        '<div class="field"><label for="d-bio">Bio</label><textarea class="textarea" id="d-bio" maxlength="200" placeholder="Une phrase qui dit ce que vous faites.">' + esc(P().bio) + '</textarea><span class="hint">200 caractères max.</span></div>' +
        '<div class="field"><label>Photo de profil / logo</label>' +
          '<div class="inline" style="align-items:center;flex-wrap:wrap">' +
            '<span class="avatar-fallback" id="d-avatarPreview" style="width:64px;height:64px;border-radius:50%;overflow:hidden;font-size:20px;flex:none"></span>' +
            '<button class="btn btn-ghost btn-sm" type="button" id="d-avatarUpload">' + ico('upload', 16) + 'Choisir un fichier</button>' +
            '<button class="btn btn-quiet btn-sm" type="button" id="d-avatarClear">Retirer</button>' +
            '<input type="file" id="d-avatarFile" accept="image/*" hidden>' +
          '</div>' +
          '<input class="input" id="d-avatar" value="' + esc(P().avatar) + '" placeholder="ou collez une URL d’image" style="margin-top:10px">' +
        '</div>' +
        '<div class="grid2">' +
          '<div class="field"><label for="d-initials">Initiales de secours</label><input class="input" id="d-initials" maxlength="3" value="' + esc(P().initials) + '"></div>' +
          '<div class="field"><label for="d-tags">Étiquettes</label><input class="input" id="d-tags" value="' + esc((P().tags || []).join(', ')) + '" placeholder="Studio, Vidéo, Paris"><span class="hint">Séparées par des virgules.</span></div>' +
        '</div>' +
        '<div class="row-toggle"><div><p>Badge « vérifié »</p><small>Petite pastille bleue sur la photo.</small></div>' +
          '<label class="switch"><input type="checkbox" id="d-verified"' + (P().verified ? ' checked' : '') + '><span></span></label></div>' +
      '</div></div>' +

    '<div class="panel"><h3>Thème</h3><p class="hint">Une palette par client — chacun garde son identité.</p>' +
      '<div class="swatches" id="presets">' + presets + '</div>' +
      '<div class="grid2" style="margin-top:18px">' +
        '<div class="field"><label for="d-primary">Couleur principale</label><div class="inline"><input type="color" id="d-primary" value="' + esc(t.primary) + '"><input class="input" id="d-primaryHex" value="' + esc(t.primary) + '"></div></div>' +
        '<div class="field"><label for="d-accent">Couleur secondaire</label><div class="inline"><input type="color" id="d-accent" value="' + esc(t.accent) + '"><input class="input" id="d-accentHex" value="' + esc(t.accent) + '"></div></div>' +
      '</div>' +
      '<div class="field" style="margin-top:14px"><label>Style des cartes</label><div class="seg" id="cardStyle">' +
        ['soft:Douces', 'glass:Verre', 'outline:Contour', 'solid:Pleines'].map(function (o) {
          var v = o.split(':');
          return '<button data-v="' + v[0] + '" class="' + (t.card === v[0] ? 'is-on' : '') + '">' + v[1] + '</button>';
        }).join('') + '</div></div>' +
      '<div class="field" style="margin-top:14px"><label>Mode</label><div class="seg" id="modeSeg">' +
        '<button data-v="light" class="' + (t.mode !== 'dark' ? 'is-on' : '') + '">' + ico('sun', 16) + ' Clair</button>' +
        '<button data-v="dark" class="' + (t.mode === 'dark' ? 'is-on' : '') + '">' + ico('moon', 16) + ' Sombre</button>' +
      '</div></div>' +
      '<div class="field" style="margin-top:14px"><label for="d-radius">Arrondi des cartes — <b id="radiusVal">' + t.radius + '</b> px</label>' +
        '<input type="range" id="d-radius" min="0" max="40" value="' + t.radius + '"></div>' +
      '<div class="row-toggle"><div><p>Halos animés en fond</p><small>Ambiance colorée. Désactivez pour un rendu plus sobre.</small></div>' +
        '<label class="switch"><input type="checkbox" id="d-orbs"' + (t.orbs !== false ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="row-toggle"><div><p>Barre d’actions flottante</p><small>Menu en bas de page (Partager, QR code, Contact, Ajouter aux contacts).</small></div>' +
        '<label class="switch"><input type="checkbox" id="d-dock"' + (t.dock !== false ? ' checked' : '') + '><span></span></label></div>' +
    '</div>' +

    '<div class="panel"><h3>Réseaux sociaux</h3><p class="hint">Affichés en pastilles rondes sous la bio.</p>' +
      '<div id="socialList">' + (socialRows || '<p class="hint">Aucun réseau pour l’instant.</p>') + '</div>' +
      '<div class="inline" style="margin-top:12px">' +
        '<select class="select" id="newPlatform">' + platforms.map(function (p) { return '<option value="' + p + '">' + p + '</option>'; }).join('') + '</select>' +
        '<button class="btn btn-ghost btn-sm" id="addSocial">' + ico('plus', 18) + 'Ajouter</button>' +
      '</div>' +
    '</div>';
  }

  function wireDesign() {
    var t = P().theme;
    function live(id, fn) {
      var n = $('#' + id); if (!n) return;
      var evt = (n.type === 'checkbox' || n.type === 'range' || n.type === 'color' || n.tagName === 'SELECT') ? 'input' : 'input';
      n.addEventListener(evt, function () { fn(n); persist(); });
    }
    live('d-name', function (n) { P().name = n.value; paintPicker(); });
    live('d-handle', function (n) { P().handle = n.value; paintPicker(); });
    live('d-bio', function (n) { P().bio = n.value; });
    live('d-avatar', function (n) { P().avatar = n.value.trim(); paintPicker(); paintAvatarPreview(); });
    live('d-initials', function (n) { P().initials = n.value.toUpperCase(); paintPicker(); paintAvatarPreview(); });
    live('d-tags', function (n) { P().tags = n.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean); });
    live('d-verified', function (n) { P().verified = n.checked; });
    live('d-orbs', function (n) { t.orbs = n.checked; });
    live('d-dock', function (n) { t.dock = n.checked; });
    live('d-radius', function (n) { t.radius = +n.value; $('#radiusVal').textContent = n.value; });

    function syncColor(colorId, hexId, key) {
      var c = $('#' + colorId), h = $('#' + hexId);
      c.addEventListener('input', function () { h.value = c.value; t[key] = c.value; if (key === 'primary') t.primary2 = c.value; t.preset = 'custom'; persist(); });
      h.addEventListener('change', function () {
        if (!/^#[0-9a-f]{6}$/i.test(h.value)) { h.value = t[key]; return; }
        c.value = h.value; t[key] = h.value; if (key === 'primary') t.primary2 = h.value; t.preset = 'custom'; persist();
      });
    }
    syncColor('d-primary', 'd-primaryHex', 'primary');
    syncColor('d-accent', 'd-accentHex', 'accent');

    var pres = $('#presets');
    if (pres) pres.addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]'); if (!b) return;
      var k = b.getAttribute('data-preset'), p = window.Store.PRESETS[k];
      Object.assign(t, { preset: k, primary: p.primary, primary2: p.primary2, accent: p.accent, bg: p.bg, mode: p.mode || 'light' });
      persist(); render();
    });

    seg('cardStyle', function (v) { t.card = v; });
    seg('modeSeg', function (v) { t.mode = v; });
    function seg(id, fn) {
      var n = $('#' + id); if (!n) return;
      n.addEventListener('click', function (e) {
        var b = e.target.closest('[data-v]'); if (!b) return;
        $$('button', n).forEach(function (x) { x.classList.remove('is-on'); });
        b.classList.add('is-on'); fn(b.getAttribute('data-v')); persist();
      });
    }

    function paintAvatarPreview() {
      var p = P(); var av = $('#d-avatarPreview'); if (!av) return;
      av.innerHTML = p.avatar ? '<img src="' + esc(p.avatar) + '" alt="" style="width:100%;height:100%;object-fit:cover">' : esc(p.initials || p.name.slice(0, 2).toUpperCase());
    }
    paintAvatarPreview();

    var avUpload = $('#d-avatarUpload'), avFile = $('#d-avatarFile'), avClear = $('#d-avatarClear');
    if (avUpload) avUpload.onclick = function () { avFile.click(); };
    if (avFile) avFile.onchange = function () {
      var file = avFile.files[0]; if (!file) return;
      avUpload.disabled = true; avUpload.textContent = 'Envoi…';
      uploadImage(file, 'avatar').then(function (url) {
        P().avatar = url; $('#d-avatar').value = url;
        paintAvatarPreview(); paintPicker(); persist();
        avUpload.disabled = false; avUpload.innerHTML = ico('upload', 16) + 'Choisir un fichier';
        toast('Photo mise à jour');
      }).catch(function (err) {
        avUpload.disabled = false; avUpload.innerHTML = ico('upload', 16) + 'Choisir un fichier';
        toast(err && err.message || 'Envoi impossible', true);
      });
      avFile.value = '';
    };
    if (avClear) avClear.onclick = function () {
      P().avatar = ''; $('#d-avatar').value = '';
      paintAvatarPreview(); paintPicker(); persist();
    };

    var list = $('#socialList');
    if (list) {
      list.addEventListener('input', function (e) {
        var inp = e.target.closest('[data-surl]'); if (!inp) return;
        P().socials[+inp.closest('[data-si]').getAttribute('data-si')].url = inp.value.trim();
        persist();
      });
      list.addEventListener('click', function (e) {
        var b = e.target.closest('[data-sdel]'); if (!b) return;
        P().socials.splice(+b.closest('[data-si]').getAttribute('data-si'), 1);
        persist(); render();
      });
    }
    var add = $('#addSocial');
    if (add) add.onclick = function () {
      P().socials.push({ platform: $('#newPlatform').value, url: '' });
      persist(); render();
    };
  }

  /* ============================================================
     Onglet STATISTIQUES
     ============================================================ */
  var STATS_DAYS = 14; // fenêtre du graphique jour par jour : 14, 30 ou 90 jours

  function tabStats() {
    var st = window.Store.statsFor(P().id);
    var links = P().links.filter(function (l) { return l.type !== 'header'; });
    var max = Math.max.apply(null, [1].concat(links.map(function (l) { return st.links[l.id] || 0; })));
    var ctr = st.views ? (st.clicks / st.views * 100).toFixed(1) : '0.0';

    var days = [], today = new Date();
    for (var i = STATS_DAYS - 1; i >= 0; i--) {
      var d = new Date(today); d.setDate(d.getDate() - i);
      var k = d.toISOString().slice(0, 10);
      var dayStats = st.days[k] || {};
      days.push({ k: k, views: dayStats.views || 0, clicks: dayStats.clicks || 0 });
    }
    var dmax = Math.max.apply(null, [1].concat(days.map(function (d) { return d.clicks; })));

    var bars = links.length
      ? links.slice().sort(function (a, b) { return (st.links[b.id] || 0) - (st.links[a.id] || 0); }).map(function (l) {
          var v = st.links[l.id] || 0;
          return barRow(esc(l.title), v, max, v ? 'data-reset-link="' + esc(l.id) + '"' : '');
        }).join('')
      : '<p class="hint">Aucun lien à mesurer.</p>';

    return '' +
      '<div class="stat-row">' +
        '<div class="stat"><span>Vues</span><b>' + st.views + '</b></div>' +
        '<div class="stat"><span>Clics</span><b>' + st.clicks + '</b></div>' +
        '<div class="stat"><span>Taux de clic</span><b>' + ctr + '%</b></div>' +
        '<div class="stat"><span>Clics / visite</span><b>' + (st.views ? (st.clicks / st.views).toFixed(2) : '0') + '</b></div>' +
      '</div>' +
      monthsPanel(st.months) +
      '<div class="panel"><div class="panel-head"><h3>Clics sur ' + STATS_DAYS + ' jours</h3>' +
        '<div class="seg" role="group" aria-label="Période du graphique">' + [14, 30, 90].map(function (n) {
          return '<button type="button" data-days="' + n + '"' + (n === STATS_DAYS ? ' class="is-on"' : '') + '>' + n + ' jours</button>';
        }).join('') + '</div></div>' +
        '<p class="hint">Du ' + dayLabel(days[0].k) + ' au ' + dayLabel(days[days.length - 1].k) + ' — passe (ou glisse) la souris sur les barres pour le détail d’un jour, avec la possibilité de le remettre à zéro (ex. tes propres clics de test).</p>' +
        '<div class="spark' + (STATS_DAYS > 30 ? ' is-dense' : '') + '" id="sparkChart">' + days.map(function (d) {
          return '<i class="' + (d.clicks === dmax && d.clicks > 0 ? 'hot' : '') + '" style="height:' + Math.max(3, d.clicks / dmax * 100) + '%" data-day="' + d.k + '" data-views="' + d.views + '" data-clicks="' + d.clicks + '"></i>';
        }).join('') + '<div class="spark-tip" id="sparkTip" hidden></div></div></div>' +
      '<div class="panel"><h3>Répartition par lien</h3><p class="hint">Le lien le plus cliqué mérite la première place.</p>' +
        '<div class="bars">' + bars + '</div></div>' +
      '<div class="panel"><h3>Sources de trafic</h3><p class="hint">D’où viennent tes visiteurs (Instagram, Facebook…).</p>' +
        '<div class="bars">' + sourceBars(st.sources) + '</div></div>' +
      '<div class="panel"><h3>Boutons et icônes</h3><p class="hint">Clics sur les boutons WhatsApp et sur les icônes des réseaux sociaux.</p>' +
        '<div class="bars">' + ctaBars(st.ctas) + '</div></div>' +
      reportPanel(st.months) +
      '<div class="panel"><h3>Mesure côté serveur</h3><p class="hint">Ces chiffres sont mesurés côté serveur, tous visiteurs et tous appareils confondus. Survole un lien, une source ou un bouton ci-dessus pour le remettre à zéro individuellement.</p>' +
        '<div class="callout warn">' + ico('trash', 19) + '<span>Remettre tous les compteurs de ce profil à zéro.' +
        '<br><button class="btn btn-danger btn-sm" id="resetStats" style="margin-top:10px">Réinitialiser</button></span></div>' +
        (IS_ADMIN ? '<div class="callout warn" style="margin-top:12px">' + ico('trash', 19) + '<span>Réinitialiser les statistiques de <b>tous les profils clients</b>, pas seulement celui-ci. Irréversible.' +
        '<br><button class="btn btn-danger btn-sm" id="resetAllStats" style="margin-top:10px">Tout réinitialiser</button></span></div>' : '') +
      '</div>';
  }

  /** Une ligne de barre de stat, avec un bouton de remise à zéro optionnel (ajouter un attribut
   *  data-reset-* pour l'activer) — utilisée pour les liens, les sources et les boutons rapides. */
  function barRow(label, v, max, resetAttr) {
    return '<div class="bar-row">' +
      '<div><div class="bar-label truncate">' + label + '</div>' +
      '<div class="bar-track"><i class="bar-fill" style="width:' + (v / max * 100) + '%;display:block"></i></div></div>' +
      '<div class="bar-val">' + v + '</div>' +
      (resetAttr ? '<button class="bar-reset" ' + resetAttr + ' title="Réinitialiser ce compteur" type="button">' + ico('trash', 14) + '</button>' : '<span></span>') +
    '</div>';
  }

  var SOURCE_LABELS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube', google: 'Google', direct: 'Accès direct', autre: 'Autre' };

  /** Libellé affiché d'un bouton : les boutons WhatsApp portent le texte choisi dans les réglages
   *  de la page (ils sont renommables), les icônes de réseaux sont comptées sous « social:… ». */
  function ctaLabel(k) {
    var c = P().contact || {};
    if (k === 'wa-visit') return 'WhatsApp « ' + (c.waVisitLabel || 'Demander une visite') + ' »';
    if (k === 'wa-sell') return 'WhatsApp « ' + (c.waSellLabel || 'Estimer mon bien') + ' »';
    if (k === 'whatsapp') return 'WhatsApp';
    if (k.indexOf('social:') === 0) return 'Icône ' + (SOURCE_LABELS[k.slice(7)] || k.slice(7));
    return k;
  }

  function ctaBars(ctas) {
    var keys = Object.keys(ctas || {});
    if (!keys.length) return '<p class="hint">Pas encore de clic sur ces boutons.</p>';
    var max = Math.max.apply(null, keys.map(function (k) { return ctas[k]; }));
    return keys.sort(function (a, b) { return ctas[b] - ctas[a]; }).map(function (k) {
      var v = ctas[k];
      return barRow(esc(ctaLabel(k)), v, max, v ? 'data-reset-cta="' + esc(k) + '"' : '');
    }).join('');
  }

  function sourceBars(sources) {
    var keys = Object.keys(sources || {});
    if (!keys.length) return '<p class="hint">Pas encore assez de visites pour connaître la source.</p>';
    var max = Math.max.apply(null, keys.map(function (k) { return sources[k]; }));
    return keys.sort(function (a, b) { return sources[b] - sources[a]; }).map(function (k) {
      var v = sources[k];
      return barRow(esc(SOURCE_LABELS[k] || k), v, max, v ? 'data-reset-source="' + esc(k) + '"' : '');
    }).join('');
  }

  var MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  /** "2026-11" -> « nov. », ou « novembre 2026 » avec long = true. */
  function monthName(ym, long) {
    var p = ym.split('-'), i = parseInt(p[1], 10) - 1;
    return long ? MONTHS_LONG[i] + ' ' + p[0] : MONTHS_FR[i];
  }

  /** Trafic mois par mois : une colonne par mois, du premier mois avec du trafic au mois en cours. */
  function monthsPanel(months) {
    var list = (months || []).slice();
    while (list.length > 1 && !list[0].views && !list[0].clicks) list.shift();
    var head = '<div class="panel"><h3>Trafic mois par mois</h3>';
    if (!list.some(function (m) { return m.views || m.clicks; })) return head + '<p class="hint">Pas encore de trafic enregistré.</p></div>';

    var cur = list[list.length - 1];
    var done = list.slice(0, -1).filter(function (m) { return m.views > 0; }); // le dernier mois est en cours
    var best = done.length ? done.reduce(function (a, b) { return b.views > a.views ? b : a; }) : null;
    var max = Math.max.apply(null, [1].concat(list.map(function (m) { return m.views; })));
    return head +
      '<p class="hint">' + (best ? 'Meilleur mois : <b>' + monthName(best.month, true) + '</b> (' + best.views + ' visites). ' : '') +
        'Mois en cours : ' + cur.views + ' visite' + (cur.views > 1 ? 's' : '') + ' et ' + cur.clicks + ' clic' + (cur.clicks > 1 ? 's' : '') + ' pour l’instant.</p>' +
      '<div class="months">' + list.map(function (m) {
        var isCur = m === cur;
        return '<div class="month-col' + (m === best ? ' hot' : '') + (isCur ? ' is-current' : '') + '" title="' +
          esc(monthName(m.month, true) + (isCur ? ' (en cours)' : '') + ' : ' + m.views + ' visites, ' + m.clicks + ' clics, ' + m.leads + ' contact(s) reçu(s)') + '">' +
          '<span class="month-val">' + m.views + '</span>' +
          '<div class="month-bar"><i style="height:' + Math.max(2, m.views / max * 100) + '%"></i></div>' +
          '<span class="month-lab">' + monthName(m.month) + '</span></div>';
      }).join('') + '</div></div>';
  }

  /* ---------- Rapport mensuel (admin) ---------- */
  // Brouillon par page (mois, destinataire, message) : survit aux re-rendus de l'onglet.
  var REPORT_DRAFTS = {};

  function previousMonthKey() {
    var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
  }

  function reportDraft(p, months) {
    if (!REPORT_DRAFTS[p.id]) {
      var done = (months || []).slice(0, -1);
      REPORT_DRAFTS[p.id] = {
        month: done.length ? done[done.length - 1].month : previousMonthKey(),
        to: (p.contact && p.contact.email) || p.inviteEmail || '',
        message: ''
      };
    }
    return REPORT_DRAFTS[p.id];
  }

  function reportPanel(months) {
    if (!IS_ADMIN) return '';
    var d = reportDraft(P(), months);
    var options = (months || []).slice(0, -1).map(function (m) { return m.month; }).reverse();
    if (options.indexOf(d.month) === -1) options.unshift(d.month);
    return '<div class="panel"><h3>Rapport mensuel</h3>' +
      '<p class="hint">Prépare le bilan d’un mois, vérifie-le, puis envoie-le au client : rien ne part sans ton clic. Le 1er de chaque mois, tu reçois aussi par email le récapitulatif de toutes les pages, à toi seul.</p>' +
      '<div class="grid2" style="margin-top:14px">' +
        '<div class="field"><label for="rp-month">Mois</label><select class="select" id="rp-month">' + options.map(function (k) {
          return '<option value="' + esc(k) + '"' + (k === d.month ? ' selected' : '') + '>' + monthName(k, true) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="field"><label for="rp-to">Email du client</label><input class="input" id="rp-to" type="email" value="' + esc(d.to) + '" placeholder="client@exemple.fr"></div>' +
      '</div>' +
      '<div class="field" style="margin-top:12px"><label for="rp-msg">Ton message (facultatif)</label>' +
        '<textarea class="textarea" id="rp-msg" maxlength="2000" placeholder="Ex. : Bonjour, novembre a été votre meilleur mois…">' + esc(d.message) + '</textarea></div>' +
      '<div class="report-actions">' +
        '<button class="btn btn-ghost btn-sm" type="button" id="rp-preview">' + ico('eye', 16) + 'Aperçu</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" id="rp-test">' + ico('mail', 16) + 'M’envoyer un test</button>' +
        '<button class="btn btn-primary btn-sm" type="button" id="rp-send">' + ico('share', 16) + 'Envoyer le rapport au client</button>' +
      '</div>' +
      '<div class="report-history" id="rp-history"><p class="hint">Chargement de l’historique…</p></div>' +
    '</div>';
  }

  function wireReport() {
    var previewBtn = $('#rp-preview'); if (!previewBtn) return;
    var p = P(), d = REPORT_DRAFTS[p.id];
    var monthSel = $('#rp-month'), toIn = $('#rp-to'), msgIn = $('#rp-msg');
    var buttons = [previewBtn, $('#rp-test'), $('#rp-send')];
    monthSel.onchange = function () { d.month = monthSel.value; };
    toIn.oninput = function () { d.to = toIn.value.trim(); };
    msgIn.oninput = function () { d.message = msgIn.value; };
    function busy(on) { buttons.forEach(function (b) { b.disabled = on; }); }
    function fail(err) { busy(false); toast((err && err.message) || 'Erreur réseau', true); }

    previewBtn.onclick = function () {
      busy(true);
      window.Store.reportAction('preview', p.id, d.month, { message: d.message }).then(function (res) {
        busy(false);
        if (!d.to && res.to) { d.to = res.to; toIn.value = res.to; }
        var m = modal('Aperçu : ' + res.subject,
          '<iframe class="report-frame" sandbox title="Aperçu du rapport" srcdoc="' + esc(res.html) + '"></iframe>',
          '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Fermer</button>');
        var box = $('.modal', m.node); if (box) box.classList.add('is-wide');
      }).catch(fail);
    };
    $('#rp-test').onclick = function () {
      busy(true);
      window.Store.reportAction('test', p.id, d.month, { message: d.message }).then(function (res) {
        busy(false); toast('Test envoyé à ' + res.to); paintReportHistory(p.id);
      }).catch(fail);
    };
    $('#rp-send').onclick = function () {
      var to = (toIn.value || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) { toast('Indique l’email du client', true); toIn.focus(); return; }
      confirmBox('Envoyer le rapport ?', 'Le bilan de ' + monthName(d.month, true) + ' de « ' + p.name + ' » va être envoyé à ' + to + '.', function () {
        busy(true);
        window.Store.reportAction('client', p.id, d.month, { message: d.message, to: to }).then(function (res) {
          busy(false); toast('Rapport envoyé à ' + res.to); paintReportHistory(p.id);
        }).catch(fail);
      });
    };
    paintReportHistory(p.id);
  }

  function paintReportHistory(profileId) {
    var host = $('#rp-history'); if (!host) return;
    var kinds = { client: 'Envoyé au client', test: 'Test', digest: 'Récapitulatif du 1er' };
    window.Store.listReports(profileId).then(function (rows) {
      if (!host.isConnected) return; // l'onglet a été redessiné entre-temps
      if (!rows.length) { host.innerHTML = '<p class="hint">Aucun rapport envoyé pour l’instant.</p>'; return; }
      host.innerHTML = '<p class="report-history-title">Historique</p><ul>' + rows.map(function (r) {
        return '<li><b>' + esc(kinds[r.kind] || r.kind) + '</b> · ' + esc(monthName(String(r.month).slice(0, 7), true)) +
          ' · ' + esc(r.recipient) + ' <span class="muted">· ' + esc(new Date(r.sent_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + '</span></li>';
      }).join('') + '</ul>';
    }).catch(function () { if (host.isConnected) host.innerHTML = '<p class="hint">Historique indisponible.</p>'; });
  }

  function wireStats() {
    var r = $('#resetStats');
    if (r) r.onclick = function () {
      confirmBox('Réinitialiser', 'Les compteurs de vues et de clics de ce profil repartent à zéro.', function () {
        window.Store.resetStats(P().id).then(function () { render(); toast('Compteurs remis à zéro'); })
          .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
      }, true);
    };
    var ra = $('#resetAllStats');
    if (ra) ra.onclick = function () {
      confirmBox('Tout réinitialiser', 'Ceci supprime définitivement l’historique de vues et de clics de TOUS les profils clients, pas seulement celui affiché. Cette action est irréversible. Continuer ?', function () {
        window.Store.resetAllStats().then(function () { render(); toast('Statistiques de tous les profils remises à zéro'); })
          .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
      }, true);
    };

    Array.prototype.forEach.call(document.querySelectorAll('.bar-reset'), function (btn) {
      btn.onclick = function () {
        var pid = P().id;
        if (btn.hasAttribute('data-reset-link')) {
          var linkId = btn.getAttribute('data-reset-link');
          var link = (P().links || []).filter(function (l) { return l.id === linkId; })[0];
          confirmBox('Réinitialiser ce lien', 'Les clics de « ' + (link ? link.title : 'ce lien') + ' » repartent à zéro. Les autres compteurs ne sont pas affectés.', function () {
            window.Store.resetStatsForLink(pid, linkId).then(function () { render(); toast('Compteur du lien remis à zéro'); })
              .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
          }, true);
        } else if (btn.hasAttribute('data-reset-source')) {
          var source = btn.getAttribute('data-reset-source');
          confirmBox('Réinitialiser cette source', 'Les vues et clics venant de cette source de trafic repartent à zéro. Les autres compteurs ne sont pas affectés.', function () {
            window.Store.resetStatsForSource(pid, source).then(function () { render(); toast('Compteur de la source remis à zéro'); })
              .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
          }, true);
        } else if (btn.hasAttribute('data-reset-cta')) {
          var cta = btn.getAttribute('data-reset-cta');
          confirmBox('Réinitialiser ce bouton', 'Les clics sur ce bouton repartent à zéro. Les autres compteurs ne sont pas affectés.', function () {
            window.Store.resetStatsForCta(pid, cta).then(function () { render(); toast('Compteur du bouton remis à zéro'); })
              .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
          }, true);
        }
      };
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-days]'), function (b) {
      b.onclick = function () { STATS_DAYS = parseInt(b.getAttribute('data-days'), 10); render(); };
    });

    wireSparkTooltip();
    wireReport();
  }

  /** Infobulle qui suit la souris (ou le doigt) sur le graphique « Clics sur 14 jours »,
   *  pour afficher vues + clics du jour survolé (le titre natif ne montrait que les clics),
   *  avec un bouton pour remettre à zéro uniquement ce jour-là (ex. activité de test du jour même). */
  var MONTHS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  function dayLabel(day) {
    var parts = day.split('-');
    return parseInt(parts[2], 10) + ' ' + MONTHS_FR[parseInt(parts[1], 10) - 1];
  }

  function wireSparkTooltip() {
    var spark = $('#sparkChart'), tip = $('#sparkTip');
    if (!spark || !tip) return;

    function show(bar) {
      var day = bar.getAttribute('data-day');
      var views = bar.getAttribute('data-views'), clicks = bar.getAttribute('data-clicks');
      var hasData = views !== '0' || clicks !== '0';
      tip.innerHTML = '<b>' + dayLabel(day) + '</b><span>' + views + ' vue(s)</span><span>' + clicks + ' clic(s)</span>' +
        (hasData ? '<button class="spark-tip-reset" data-day-reset="' + day + '" type="button">' + ico('trash', 12) + 'Réinitialiser ce jour</button>' : '');
      tip.hidden = false;
      var rect = bar.getBoundingClientRect(), prect = spark.getBoundingClientRect();
      tip.style.left = (rect.left - prect.left + rect.width / 2) + 'px';
    }
    function hide() { tip.hidden = true; }
    function fromPoint(x, y) {
      var el = document.elementFromPoint(x, y);
      if (el && el.hasAttribute('data-day')) show(el);
    }

    spark.addEventListener('mousemove', function (e) { fromPoint(e.clientX, e.clientY); });
    spark.addEventListener('mouseleave', hide);
    spark.addEventListener('touchstart', function (e) { fromPoint(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    spark.addEventListener('touchmove', function (e) { fromPoint(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    spark.addEventListener('touchend', hide);

    tip.onclick = function (e) {
      var btn = e.target.closest('[data-day-reset]');
      if (!btn) return;
      var day = btn.getAttribute('data-day-reset'), pid = P().id;
      confirmBox('Réinitialiser ce jour', 'Les vues et clics du ' + dayLabel(day) + ' repartent à zéro. Les autres jours de l’historique ne sont pas affectés.', function () {
        window.Store.resetStatsForDay(pid, day).then(function () { render(); toast('Compteurs du jour remis à zéro'); })
          .catch(function (err) { toast('Réinitialisation impossible : ' + (err && err.message || ''), true); });
      }, true);
    };
  }

  /* ============================================================
     Onglet CONTACTS (leads du formulaire public)
     ============================================================ */
  var LEADS_SCOPE = '*';
  var LEADS_SEARCH = '';
  var TX_LABELS = { achat: 'Achat', vente: 'Vente', location: 'Location' };
  var SOURCE_LABELS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube', google: 'Google', direct: 'Direct' };
  var STATUS_COLS = [
    { key: 'new', label: 'Nouveau' },
    { key: 'contacted', label: 'Contacté' },
    { key: 'qualified', label: 'Qualifié' },
    { key: 'lost', label: 'Perdu' }
  ];

  function findLinkTitle(linkId) {
    if (!linkId || !D) return '';
    for (var k in D.profiles) {
      var l = (D.profiles[k].links || []).filter(function (x) { return x.id === linkId; })[0];
      if (l) return l.title;
    }
    return '';
  }

  function matchesSearch(l, q) {
    if (!q) return true;
    var hay = [l.first_name, l.last_name, l.name, l.email, l.phone, l.message].filter(Boolean).join(' ').toLowerCase();
    return hay.indexOf(q.toLowerCase()) !== -1;
  }

  function tabLeads() {
    var header = '<div class="inline" style="flex-wrap:wrap;gap:12px;margin-bottom:18px;align-items:flex-end">' +
      '<div class="field" style="max-width:260px"><label for="leadsScope">Profil</label><select class="select" id="leadsScope">' +
        '<option value="*"' + (LEADS_SCOPE === '*' ? ' selected' : '') + '>Tous les profils</option>' +
        Object.keys(D.profiles).map(function (k) {
          var p = D.profiles[k];
          return '<option value="' + esc(p.id) + '"' + (LEADS_SCOPE === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>';
        }).join('') +
      '</select></div>' +
      '<div class="field" style="max-width:260px"><label for="leadsSearch">Rechercher</label><input class="input" id="leadsSearch" placeholder="Nom, email, message…" value="' + esc(LEADS_SEARCH) + '"></div>' +
      '<button class="btn btn-ghost btn-sm" id="exportLeadsCsv">' + ico('download', 18) + 'Exporter en CSV</button>' +
    '</div>';

    var leads = window.Store.leadsFor(LEADS_SCOPE).filter(function (l) { return matchesSearch(l, LEADS_SEARCH); });
    if (!leads.length) {
      return header + '<div class="empty"><p>Aucun message ne correspond.</p>' +
        '<p class="hint" style="margin-top:6px">Les demandes envoyées via le formulaire de contact de la page publique apparaîtront ici.</p></div>';
    }

    var board = '<div class="kanban" id="kanbanBoard">' + STATUS_COLS.map(function (col) {
      var items = leads.filter(function (l) { return (l.status || 'new') === col.key; });
      return '<div class="kanban-col">' +
        '<div class="kanban-col-head"><b>' + col.label + '</b><span class="kanban-count">' + items.length + '</span></div>' +
        '<div class="kanban-list" data-status="' + col.key + '">' +
          (items.length ? items.map(leadCardHtml).join('') : '<p class="hint" style="padding:10px">Aucun</p>') +
        '</div>' +
      '</div>';
    }).join('') + '</div>';

    return header + board;
  }

  function leadCardHtml(l) {
    var date = new Date(l.created_at).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    var name = [l.first_name, l.last_name].filter(Boolean).join(' ') || l.name || 'Sans nom';
    var meta = [l.email, l.phone].filter(Boolean).join(' · ');
    var tx = l.transaction_type
      ? '<span class="tag-mini">' + esc(TX_LABELS[l.transaction_type] || l.transaction_type) + '</span>' : '';
    var client = (LEADS_SCOPE === '*' && l.profiles) ? '<span class="tag-mini">' + esc(l.profiles.name) + '</span>' : '';
    var src = l.source && SOURCE_LABELS[l.source]
      ? '<span class="tag-mini ok">' + SOURCE_LABELS[l.source] + '</span>' : '';
    var consent = l.marketing_consent ? '<span class="tag-mini ok" title="A accepté les communications marketing">✓ Marketing OK</span>' : '';
    var propTitle = findLinkTitle(l.related_link_id);
    var status = l.status || 'new';
    return '<div class="kanban-card" draggable="true" data-id="' + esc(l.id) + '">' +
      '<div class="kanban-card-top"><b>' + esc(name) + '</b>' + tx + src + client + consent + '</div>' +
      '<div class="hint">' + esc(meta) + '</div>' +
      '<div class="hint">' + date + '</div>' +
      (propTitle ? '<div class="hint">Via : ' + esc(propTitle) + '</div>' : '') +
      (l.message ? '<p class="t-body clamp-2" style="margin-top:6px">' + esc(l.message) + '</p>' : '') +
      '<div class="kanban-card-actions">' +
        '<select class="select" data-act="status" style="min-height:34px;font-size:12.5px">' +
          STATUS_COLS.map(function (col) { return '<option value="' + col.key + '"' + (col.key === status ? ' selected' : '') + '>' + col.label + '</option>'; }).join('') +
        '</select>' +
        '<button class="btn-icon" data-act="detail" aria-label="Détails">' + ico('chat', 18) + '</button>' +
        '<button class="btn-icon" data-act="del" aria-label="Supprimer">' + ico('trash', 18) + '</button>' +
      '</div></div>';
  }

  function csvEscape(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportLeadsCsv() {
    var leads = window.Store.leadsFor(LEADS_SCOPE).filter(function (l) { return matchesSearch(l, LEADS_SEARCH); });
    var header = ['Client', 'Prénom', 'Nom', 'Email', 'Téléphone', 'Type', 'Statut', 'Source', 'Bien', 'Message', 'Consentement marketing', 'Date'];
    var rows = leads.map(function (l) {
      return [
        LEADS_SCOPE === '*' && l.profiles ? l.profiles.name : '',
        l.first_name || '', l.last_name || '', l.email || '', l.phone || '',
        TX_LABELS[l.transaction_type] || l.transaction_type || '', STATUS_COLS.filter(function (c) { return c.key === (l.status || 'new'); })[0].label,
        SOURCE_LABELS[l.source] || l.source || '', findLinkTitle(l.related_link_id),
        l.message || '', l.marketing_consent ? 'Oui' : 'Non', new Date(l.created_at).toLocaleString('fr-FR')
      ].map(csvEscape).join(',');
    });
    dl([header.map(csvEscape).join(','), rows.join('\n')].join('\n'), 'contacts.csv', 'text/csv');
  }

  function openLeadDetail(lead) {
    var name = [lead.first_name, lead.last_name].filter(Boolean).join(' ') || lead.name || 'Sans nom';
    var propTitle = findLinkTitle(lead.related_link_id);
    var m = modal(name,
      '<div class="stack">' +
        '<p class="t-body">' + esc(lead.email) + (lead.phone ? ' · ' + esc(lead.phone) : '') + '</p>' +
        (propTitle ? '<p class="hint">Bien concerné : ' + esc(propTitle) + '</p>' : '') +
        (lead.source ? '<p class="hint">Source : ' + esc(SOURCE_LABELS[lead.source] || lead.source) + '</p>' : '') +
        '<p class="t-body" style="white-space:pre-wrap;background:var(--surface-low);padding:12px;border-radius:var(--r-md)">' + esc(lead.message || '') + '</p>' +
        '<div><h3 class="t-head-sm" style="margin-bottom:8px">Notes internes</h3><div id="notesList" class="stack"></div></div>' +
        '<div class="inline"><textarea class="textarea" id="noteInput" placeholder="Ajouter une note…" style="min-height:60px"></textarea>' +
        '<button class="btn btn-primary btn-sm" id="addNoteBtn">Ajouter</button></div>' +
      '</div>',
      '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Fermer</button>');

    function paintNotes() {
      var notes = window.Store.notesFor(lead.id);
      $('#notesList', m.node).innerHTML = notes.length
        ? notes.map(function (n) {
            return '<div class="panel" style="padding:12px;margin:0"><p class="t-body">' + esc(n.note) + '</p>' +
              '<p class="hint" style="margin-top:4px">' + new Date(n.created_at).toLocaleString('fr-FR') + '</p></div>';
          }).join('')
        : '<p class="hint">Aucune note pour l’instant.</p>';
    }
    window.Store.onNotesUpdate(paintNotes);
    paintNotes();

    $('#addNoteBtn', m.node).onclick = function () {
      var ta = $('#noteInput', m.node);
      var v = ta.value.trim(); if (!v) return;
      window.Store.addNote(lead.id, v).then(function () { ta.value = ''; });
    };
  }

  function wireLeads() {
    var scope = $('#leadsScope');
    if (scope) scope.addEventListener('change', function () { LEADS_SCOPE = scope.value; render(); });
    var search = $('#leadsSearch');
    if (search) search.addEventListener('input', function () { LEADS_SEARCH = search.value; render(); });
    var exp = $('#exportLeadsCsv');
    if (exp) exp.onclick = exportLeadsCsv;

    var board = $('#kanbanBoard'); if (!board) return;
    var dragId = null;

    function leadById(id) { return window.Store.leadsFor(LEADS_SCOPE).filter(function (x) { return x.id === id; })[0]; }

    board.addEventListener('dragstart', function (e) {
      var card = e.target.closest('.kanban-card'); if (!card) { e.preventDefault(); return; }
      dragId = card.getAttribute('data-id');
      card.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
    });
    board.addEventListener('dragend', function () {
      dragId = null;
      $$('.kanban-card', board).forEach(function (c) { c.classList.remove('is-dragging'); });
      $$('.kanban-list', board).forEach(function (l) { l.classList.remove('is-over'); });
    });
    board.addEventListener('dragover', function (e) {
      var list = e.target.closest('.kanban-list'); if (!list) return;
      e.preventDefault();
      $$('.kanban-list', board).forEach(function (l) { l.classList.remove('is-over'); });
      list.classList.add('is-over');
    });
    board.addEventListener('drop', function (e) {
      var list = e.target.closest('.kanban-list'); if (!list || !dragId) return;
      e.preventDefault();
      var status = list.getAttribute('data-status');
      var lead = leadById(dragId);
      if (lead && (lead.status || 'new') !== status) {
        window.Store.updateLeadStatus(dragId, LEADS_SCOPE, status).then(function () { render(); });
      }
    });

    board.addEventListener('change', function (e) {
      var sel = e.target.closest('[data-act="status"]'); if (!sel) return;
      var id = sel.closest('.kanban-card').getAttribute('data-id');
      window.Store.updateLeadStatus(id, LEADS_SCOPE, sel.value).then(function () { render(); });
    });

    board.addEventListener('click', function (e) {
      var del = e.target.closest('[data-act="del"]');
      if (del) {
        var delId = del.closest('.kanban-card').getAttribute('data-id');
        confirmBox('Supprimer', 'Ce message sera définitivement supprimé.', function () {
          window.Store.deleteLead(delId, LEADS_SCOPE).then(function () { render(); toast('Message supprimé'); });
        }, true);
        return;
      }
      var detailBtn = e.target.closest('[data-act="detail"]');
      var card = e.target.closest('.kanban-card');
      if (detailBtn && card) {
        var lead = leadById(card.getAttribute('data-id'));
        if (lead) openLeadDetail(lead);
      }
    });
  }

  function paintLeadsBadge() {
    var n = $('#leadsCount'); if (!n) return;
    var count = window.Store.leadsFor('*').filter(function (l) { return (l.status || 'new') === 'new'; }).length;
    n.textContent = count || '';
  }

  /* ============================================================
     Onglet RÉGLAGES
     ============================================================ */
  function tabSettings() {
    var c = P().contact || {}, a = P().analytics || {}, s = P().seo || {};
    var ff = c.formFields || {};
    function ffOn(k) { return ff[k] !== false; }
    return '' +
    '<div class="panel"><h3>Adresse publique</h3><p class="hint">L’identifiant sert d’adresse : <code>' + esc(P().slug) + '</code></p>' +
      '<div class="field"><label for="s-slug">Identifiant</label><input class="input" id="s-slug" value="' + esc(P().slug) + '"></div>' +
      '<div class="callout" style="margin-top:14px">' + ico('qr', 19) + '<span>Générez un QR code pointant vers ce profil : idéal pour un flyer, une vitrine ou une carte de visite.' +
      '<br><button class="btn btn-ghost btn-sm" id="showQr" style="margin-top:10px">' + ico('qr', 18) + 'Voir le QR code</button></span></div></div>' +

    (IS_ADMIN ? '<div class="panel"><h3>Compte client</h3>' + (
      P().ownerId
        ? '<p class="hint">Compte lié' + (P().inviteEmail ? ' — ' + esc(P().inviteEmail) : '') + '. Le client peut se connecter et gérer ce profil lui-même.</p>'
        : (P().inviteEmail
            ? '<p class="hint">Invitation envoyée à <b>' + esc(P().inviteEmail) + '</b>, en attente qu’il l’accepte.</p>' +
              '<button class="btn btn-ghost btn-sm" id="resendInvite">' + ico('mail', 18) + 'Renvoyer l’invitation</button>'
            : '<p class="hint">Aucun compte relié. Envoyez une invitation pour que le client puisse se connecter et gérer ce profil.</p>' +
              '<div class="field"><label for="s-inviteEmail">Email du client</label><input class="input" id="s-inviteEmail" type="email" placeholder="client@exemple.fr"></div>' +
              '<button class="btn btn-primary btn-sm" id="sendInvite">' + ico('mail', 18) + 'Envoyer l’invitation</button>'
          )
    ) + '</div>' : '') +

    '<div class="panel"><h3>Liens pour vos bios</h3><p class="hint">Un lien différent par réseau pour savoir d’où viennent vraiment vos visiteurs (visible dans Statistiques et sur chaque contact).</p>' +
      '<div class="stack" id="utmLinks">' + UTM_PLATFORMS.map(function (p) {
        return '<div class="inline">' +
          '<span class="row-ico" style="--brand:' + (ICONS.brandColor(p.key) || 'var(--primary)') + '">' + ico(p.key, 20) + '</span>' +
          '<div class="field"><input class="input" readonly value="' + esc(utmUrl(p.key)) + '"></div>' +
          '<button class="btn-icon" data-copy aria-label="Copier le lien ' + p.label + '">' + ico('copy', 18) + '</button>' +
        '</div>';
      }).join('') + '</div></div>' +

    '<div class="panel"><h3>Contact</h3>' +
      '<div class="grid2">' +
        '<div class="field"><label for="s-email">Email</label><input class="input" id="s-email" type="email" value="' + esc(c.email || '') + '"></div>' +
        '<div class="field"><label for="s-phone">Téléphone</label><input class="input" id="s-phone" value="' + esc(c.phone || '') + '"></div>' +
      '</div>' +
      '<div class="field" style="margin-top:12px"><label for="s-whatsapp">WhatsApp <span class="hint">(facultatif)</span></label>' +
        '<input class="input" id="s-whatsapp" value="' + esc(c.whatsapp || '') + '" placeholder="+33612345678">' +
        '<span class="hint">Format international avec indicatif. Active les boutons rapides ci-dessous, bien visibles en haut de la page.</span></div>' +

      '<div class="row-toggle" style="margin-top:14px"><div><p>Bouton rapide n°1</p><small>Par défaut « Demander une visite » — modifiable pour tout type d’activité.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-waVisitOn"' + (c.waVisitOn ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="field" id="s-waVisitMsgRow"' + (c.waVisitOn ? '' : ' hidden') + ' style="display:grid;gap:8px">' +
        '<input class="input" id="s-waVisitLabel" value="' + esc(c.waVisitLabel || '') + '" placeholder="Demander une visite">' +
        '<textarea class="textarea" id="s-waVisitMsg" placeholder="Bonjour, je souhaite organiser une visite. Pouvez-vous me recontacter ?">' + esc(c.waVisitMsg || '') + '</textarea></div>' +

      '<div class="row-toggle"><div><p>Bouton rapide n°2</p><small>Par défaut « Estimer mon bien » — modifiable pour tout type d’activité.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-waSellOn"' + (c.waSellOn ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="field" id="s-waSellMsgRow"' + (c.waSellOn ? '' : ' hidden') + ' style="display:grid;gap:8px">' +
        '<input class="input" id="s-waSellLabel" value="' + esc(c.waSellLabel || '') + '" placeholder="Estimer mon bien">' +
        '<textarea class="textarea" id="s-waSellMsg" placeholder="Bonjour, je souhaite faire estimer mon bien en vue d’une mise en vente. Pouvez-vous me recontacter ?">' + esc(c.waSellMsg || '') + '</textarea></div>' +
      '<div class="row-toggle"><div><p>Afficher l’email en pied de page</p><small>Visible publiquement sur la page, en plus de servir aux notifications.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-showEmail"' + (c.showEmail !== false ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="row-toggle"><div><p>Afficher le téléphone en pied de page</p><small>Décochez pour le garder privé (utilisable quand même en interne).</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-showPhone"' + (c.showPhone !== false ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="row-toggle"><div><p>Afficher le formulaire de contact</p><small>Vignette « Nous contacter » en bas de page, qui se déplie au clic. Les messages arrivent dans l’onglet Contacts.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-form"' + (c.showForm ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="row-toggle"><div><p>Bouton « Nous écrire » en haut de page</p><small>À côté des boutons WhatsApp, pour retrouver le formulaire sans défiler tous les liens.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-formCta"' + (c.formCta !== false ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="row-toggle"><div><p>Demander un email avant d’ouvrir une annonce immobilière</p><small>Une popup demande l’email du visiteur (avec case de consentement marketing non cochée par défaut) avant de l’envoyer vers l’annonce. Désactivé : le lien s’ouvre directement, comme avant.</small></div>' +
        '<label class="switch"><input type="checkbox" id="s-leadGate"' + (c.leadGateOn ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="field" style="margin-top:12px"><label for="s-endpoint">Copier aussi vers <span class="hint">(facultatif)</span></label>' +
        '<input class="input" id="s-endpoint" value="' + esc(c.endpoint || '') + '" placeholder="https://formspree.io/f/xxxx">' +
        '<span class="hint">Chaque message est enregistré dans l’onglet Contacts. Renseignez une adresse ici pour recevoir aussi une copie via un service externe (Formspree, Zapier…).</span></div></div>' +

    '<div class="panel"><h3>Champs du formulaire</h3><p class="hint">Activez uniquement ce dont vous avez besoin — utile pour les activités hors immobilier.</p>' +
      ['firstName:Prénom', 'lastName:Nom', 'email:Email', 'phone:Téléphone', 'message:Contexte / message'].map(function (f) {
        var v = f.split(':');
        return '<div class="row-toggle"><p>' + v[1] + '</p><label class="switch"><input type="checkbox" data-ff="' + v[0] + '"' + (ffOn(v[0]) ? ' checked' : '') + '><span></span></label></div>';
      }).join('') +
      '<div class="row-toggle"><p>Champ « Vous êtes en... »</p><label class="switch"><input type="checkbox" data-ff="txType"' + (ffOn('txType') ? ' checked' : '') + '><span></span></label></div>' +
      '<div class="field" id="s-txOptionsRow"' + (ffOn('txType') ? '' : ' hidden') + '><label for="s-txOptions">Choix proposés</label>' +
        '<input class="input" id="s-txOptions" value="' + esc((c.txOptions || ['Achat', 'Vente', 'Location']).join(', ')) + '" placeholder="Achat, Vente, Location">' +
        '<span class="hint">Séparés par des virgules — remplacez par ce qui correspond à l’activité (ex. Réservation, Devis, Partenariat).</span></div></div>' +

    '<div class="panel"><h3>Référencement &amp; partage</h3><p class="hint">Ce qui s’affiche quand on partage le lien sur WhatsApp, LinkedIn ou en message privé.</p>' +
      '<div class="stack">' +
        '<div class="field"><label for="s-title">Titre</label><input class="input" id="s-title" value="' + esc(s.title || '') + '" placeholder="' + esc(P().name) + ' — tous mes liens"></div>' +
        '<div class="field"><label for="s-desc">Description</label><textarea class="textarea" id="s-desc" maxlength="160" placeholder="Une phrase qui donne envie de cliquer.">' + esc(s.description || '') + '</textarea></div>' +
        '<div class="field"><label for="s-image">Image de partage (URL)</label><input class="input" id="s-image" value="' + esc(s.image || '') + '" placeholder="1200 × 630 px"></div>' +
      '</div></div>' +

    '<div class="panel"><h3>Outils d’analyse</h3><p class="hint">Facultatif. Les identifiants sont injectés dans la page exportée.</p>' +
      '<div class="stack">' +
        '<div class="field"><label for="s-plausible">Plausible — domaine</label><input class="input" id="s-plausible" value="' + esc(a.plausible || '') + '" placeholder="liens.monclient.fr"></div>' +
        '<div class="field"><label for="s-ga4">Google Analytics 4</label><input class="input" id="s-ga4" value="' + esc(a.ga4 || '') + '" placeholder="G-XXXXXXXXXX"></div>' +
        '<div class="field"><label for="s-pixel">Meta Pixel</label><input class="input" id="s-pixel" value="' + esc(a.metaPixel || '') + '" placeholder="123456789012345"></div>' +
      '</div></div>' +

    '<div class="panel"><h3>Livraison</h3><p class="hint">Exportez une page autonome à déposer chez le client (Netlify, Vercel, o2switch, OVH…). Cette page fonctionne sans connexion à Reely : les liens s’ouvrent normalement mais les nouveaux clics/messages ne remontent plus dans ce tableau de bord.</p>' +
      '<div class="inline" style="flex-wrap:wrap;gap:10px">' +
        '<button class="btn btn-primary btn-sm" id="exportHtml">' + ico('download', 18) + 'Page HTML autonome</button>' +
        '<button class="btn btn-ghost btn-sm" id="exportJson">' + ico('doc', 18) + 'Sauvegarde JSON</button>' +
        '<button class="btn btn-ghost btn-sm" id="importJson">' + ico('upload', 18) + 'Importer</button>' +
      '</div>' +
      '<div class="callout" style="margin-top:14px">' + ico('sparkle', 19) + '<span>La page exportée est un fichier unique : aucune dépendance, aucun serveur, aucun cookie. Renommez-la <code>index.html</code> et déposez-la sur l’hébergement du client.</span></div></div>' +

    (IS_ADMIN ? '<div class="panel"><h3>Zone sensible</h3>' +
      '<div class="callout warn">' + ico('trash', 19) + '<span>Supprimer définitivement le profil <b>' + esc(P().name) + '</b> et tous ses liens.' +
      '<br><button class="btn btn-danger btn-sm" id="delProfile" style="margin-top:10px">Supprimer ce profil</button></span></div></div>' : '');
  }

  /** Transforme chaque .panel du conteneur en menu déroulant natif (<details>/<summary>). */
  function collapsibleizePanels(container) {
    $$('.panel', container).forEach(function (panel) {
      var h3 = panel.querySelector('h3'); if (!h3) return;
      var rest = Array.prototype.slice.call(panel.childNodes).filter(function (n) { return n !== h3; });

      var details = document.createElement('details');
      details.className = 'panel-details';
      var summary = document.createElement('summary');
      summary.appendChild(h3);
      var chev = document.createElement('span');
      chev.className = 'panel-chevron'; chev.innerHTML = ico('arrowRight', 16);
      summary.appendChild(chev);
      details.appendChild(summary);

      var inner = document.createElement('div'); inner.className = 'panel-body';
      rest.forEach(function (n) { inner.appendChild(n); });
      details.appendChild(inner);

      panel.classList.add('panel-collapsible');
      panel.appendChild(details);
    });
  }

  function wireSettings() {
    collapsibleizePanels($('#tabBody'));
    function bind(id, fn) { var n = $('#' + id); if (n) n.addEventListener('input', function () { fn(n); persist(); }); }
    bind('s-email', function (n) { P().contact.email = n.value.trim(); });
    bind('s-phone', function (n) { P().contact.phone = n.value.trim(); });
    bind('s-whatsapp', function (n) { P().contact.whatsapp = n.value.trim(); });
    bind('s-waVisitLabel', function (n) { P().contact.waVisitLabel = n.value.trim(); });
    bind('s-waVisitMsg', function (n) { P().contact.waVisitMsg = n.value.trim(); });
    bind('s-waSellLabel', function (n) { P().contact.waSellLabel = n.value.trim(); });
    bind('s-waSellMsg', function (n) { P().contact.waSellMsg = n.value.trim(); });

    var waVisitOn = $('#s-waVisitOn');
    if (waVisitOn) waVisitOn.addEventListener('change', function () {
      P().contact.waVisitOn = waVisitOn.checked;
      $('#s-waVisitMsgRow').hidden = !waVisitOn.checked;
      persist();
    });
    var waSellOn = $('#s-waSellOn');
    if (waSellOn) waSellOn.addEventListener('change', function () {
      P().contact.waSellOn = waSellOn.checked;
      $('#s-waSellMsgRow').hidden = !waSellOn.checked;
      persist();
    });
    bind('s-showEmail', function (n) { P().contact.showEmail = n.checked; });
    bind('s-showPhone', function (n) { P().contact.showPhone = n.checked; });
    bind('s-form', function (n) { P().contact.showForm = n.checked; });
    bind('s-formCta', function (n) { P().contact.formCta = n.checked; });
    bind('s-leadGate', function (n) { P().contact.leadGateOn = n.checked; });
    bind('s-endpoint', function (n) { P().contact.endpoint = n.value.trim(); });
    bind('s-txOptions', function (n) {
      P().contact.txOptions = n.value.split(',').map(function (v) { return v.trim(); }).filter(Boolean);
    });
    $$('[data-ff]').forEach(function (n) {
      n.addEventListener('input', function () {
        var key = n.getAttribute('data-ff');
        if (!P().contact.formFields) P().contact.formFields = {};
        P().contact.formFields[key] = n.checked;
        if (key === 'txType') { var row = $('#s-txOptionsRow'); if (row) row.hidden = !n.checked; }
        persist();
      });
    });
    bind('s-title', function (n) { P().seo.title = n.value; });
    bind('s-desc', function (n) { P().seo.description = n.value; });
    bind('s-image', function (n) { P().seo.image = n.value.trim(); });
    bind('s-plausible', function (n) { P().analytics.plausible = n.value.trim(); });
    bind('s-ga4', function (n) { P().analytics.ga4 = n.value.trim(); });
    bind('s-pixel', function (n) { P().analytics.metaPixel = n.value.trim(); });

    var slug = $('#s-slug');
    if (slug) slug.addEventListener('change', function () {
      var v = window.Store.slugify(slug.value);
      if (v === P().slug) { slug.value = v; return; }
      if (D.profiles[v]) { toast('Cet identifiant est déjà pris', true); slug.value = P().slug; return; }
      var old = P().slug, prof = P();
      delete D.profiles[old]; prof.slug = v; D.profiles[v] = prof; D.active = v;
      slug.value = v; persist(); render(); toast('Identifiant mis à jour');
    });

    var sendInvite = $('#sendInvite');
    if (sendInvite) sendInvite.onclick = function () {
      var email = ($('#s-inviteEmail').value || '').trim();
      if (!email) { toast('Entrez un email', true); return; }
      sendInvite.disabled = true;
      var prof = P();
      prof.inviteEmail = email;
      window.Store.saveProfile(prof).then(function () {
        return window.Store.auth.inviteClient(email);
      }).then(function () {
        toast('Invitation envoyée à ' + email); render();
      }).catch(function (err) {
        sendInvite.disabled = false;
        toast('Envoi impossible : ' + (err && err.message || ''), true);
      });
    };
    var resendInvite = $('#resendInvite');
    if (resendInvite) resendInvite.onclick = function () {
      resendInvite.disabled = true;
      window.Store.auth.inviteClient(P().inviteEmail).then(function () {
        toast('Invitation renvoyée à ' + P().inviteEmail);
        resendInvite.disabled = false;
      }).catch(function (err) {
        resendInvite.disabled = false;
        toast('Envoi impossible : ' + (err && err.message || ''), true);
      });
    };

    var utmList = $('#utmLinks');
    if (utmList) utmList.addEventListener('click', function (e) {
      var b = e.target.closest('[data-copy]'); if (!b) return;
      var input = b.previousElementSibling.querySelector('input');
      navigator.clipboard.writeText(input.value).then(function () { toast('Lien copié'); },
        function () { toast('Copie refusée par le navigateur', true); });
    });

    var qr = $('#showQr');
    if (qr) qr.onclick = function () {
      var url = publicUrl();
      var svg = window.QR.svg(url, { size: 240, dark: P().theme.primary });
      var m = modal('QR code — ' + P().name,
        '<div class="qr-box" style="display:grid;place-items:center;padding:20px;background:#fff;border-radius:16px">' + svg + '</div>' +
        '<p class="hint" style="text-align:center;margin-top:12px;word-break:break-all">' + esc(url) + '</p>',
        '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Fermer</button>' +
        '<button class="btn btn-primary btn-sm" data-dl>' + ico('download', 18) + 'Télécharger</button>');
      $('[data-dl]', m.node).onclick = function () { dl(svg, 'qr-' + P().slug + '.svg', 'image/svg+xml'); };
    };

    var eh = $('#exportHtml'); if (eh) eh.onclick = exportStandalone;
    var ej = $('#exportJson'); if (ej) ej.onclick = function () {
      dl(JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), profiles: D.profiles }, null, 2),
        'reely-links-sauvegarde.json', 'application/json');
      toast('Sauvegarde téléchargée');
    };
    var ij = $('#importJson'); if (ij) ij.onclick = function () {
      var inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'application/json,.json';
      inp.onchange = function () {
        var f = inp.files[0]; if (!f) return;
        var r = new FileReader();
        r.onload = function () {
          var j;
          try { j = JSON.parse(r.result); } catch (e) { toast('Fichier illisible', true); return; }
          var incoming = j.profiles || j;
          var used = Object.keys(D.profiles);
          var n = 0;
          var chain = Promise.resolve();
          Object.keys(incoming).forEach(function (k) {
            chain = chain.then(function () {
              var src = incoming[k];
              var base = window.Store.slugify(src.slug || k);
              var slug = base, i = 1;
              while (used.indexOf(slug) !== -1) { i++; slug = base + '-' + i; }
              used.push(slug);
              var prof = window.Store.blankProfile(slug, src.name || k);
              ['handle', 'bio', 'avatar', 'initials', 'verified', 'tags', 'theme', 'seo', 'contact', 'analytics', 'socials']
                .forEach(function (field) { if (src[field] !== undefined) prof[field] = src[field]; });
              prof.links = (src.links || []).map(function (l) {
                var copy = Object.assign({}, l);
                copy.id = window.Store.uid(l.type === 'header' ? 'h' : 'l');
                return copy;
              });
              return window.Store.saveProfile(prof).then(function () { n++; });
            });
          });
          chain.then(function () { return window.Store.load(); }).then(function (data) {
            D = data; render(); toast(n + ' profil(s) importé(s)');
          }).catch(function (err) { toast('Import échoué : ' + (err && err.message || ''), true); });
        };
        r.readAsText(f);
      };
      inp.click();
    };

    var dp = $('#delProfile');
    if (dp) dp.onclick = function () {
      confirmBox('Supprimer le profil', 'Le profil « ' + P().name + ' » et ses ' + P().links.length + ' lien(s) seront perdus. Cette action est irréversible.', function () {
        var id = P().id, slug = P().slug;
        window.Store.deleteProfile(id).then(function () {
          delete D.profiles[slug];
          D.active = Object.keys(D.profiles)[0] || null;
          render(); toast('Profil supprimé');
        }).catch(function (err) { toast('Suppression impossible : ' + (err && err.message || ''), true); });
      }, true);
    };
  }

  function dl(content, name, type) {
    var blob = new Blob([content], { type: type + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  /* ---------- Export d'une page autonome ---------- */
  function exportStandalone() {
    var files = ['assets/theme.css', 'assets/profile.css', 'assets/icons.js', 'assets/store.js', 'assets/qr.js', 'assets/profile.js'];
    toast('Préparation du fichier…');
    Promise.all(files.map(function (f) {
      return fetch(f).then(function (r) { if (!r.ok) throw new Error(f); return r.text(); });
    })).then(function (parts) {
      var p = JSON.parse(JSON.stringify(P()));
      delete p.published; // un fichier exporté s'affiche toujours, sans bandeau « Page masquée »
      var a = p.analytics || {};
      var tracking = '';
      if (a.plausible) tracking += '<script defer data-domain="' + a.plausible + '" src="https://plausible.io/js/script.js"><\/script>';
      if (a.ga4) tracking += '<script async src="https://www.googletagmanager.com/gtag/js?id=' + a.ga4 + '"><\/script>' +
        '<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","' + a.ga4 + '");<\/script>';
      if (a.metaPixel) tracking += '<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?' +
        'n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";' +
        'n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}' +
        '(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");fbq("init","' + a.metaPixel + '");fbq("track","PageView");<\/script>';

      var title = (p.seo && p.seo.title) || (p.name + ' — tous mes liens');
      var html = '<!doctype html>\n<html lang="fr">\n<head>\n' +
        '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
        '<title>' + esc(title) + '</title>\n' +
        '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@600;700&display=swap">\n' +
        '<link rel="icon" href="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 100 100\'><text y=\'.9em\' font-size=\'90\'>🔗</text></svg>">\n' +
        '<style>\n' + parts[0] + '\n' + parts[1] + '\n</style>\n' + tracking + '\n</head>\n' +
        '<body class="profile">\n<div id="app"></div>\n' +
        '<script>window.REELY_PROFILE = ' + JSON.stringify(p) + ';<\/script>\n' +
        '<script>' + parts[2] + '<\/script>\n' +
        '<script>' + parts[3] + '<\/script>\n' +
        '<script>' + parts[4] + '<\/script>\n' +
        '<script>' + parts[5] + '<\/script>\n' +
        '</body>\n</html>';

      dl(html, p.slug + '.html', 'text/html');
      toast('Page autonome exportée (' + Math.round(html.length / 1024) + ' Ko)');
    }).catch(function () {
      modal('Export impossible en accès direct',
        '<p class="t-body">Le navigateur bloque la lecture des fichiers du dossier quand la page est ouverte en <code>file://</code>.</p>' +
        '<p class="t-body" style="margin-top:12px">Lancez un petit serveur local depuis le dossier du projet, puis rouvrez <code>http://localhost:8000/admin.html</code> :</p>' +
        '<pre style="margin-top:12px;padding:14px;background:var(--surface-low);border-radius:12px;overflow:auto"><code>python3 -m http.server 8000</code></pre>' +
        '<p class="hint" style="margin-top:12px">La sauvegarde JSON, elle, fonctionne dans tous les cas.</p>',
        '<span class="spacer"></span><button class="btn btn-primary btn-sm" data-close>Compris</button>');
    });
  }

  /* ============================================================
     Coquille : navigation, sélecteur de profil, rendu
     ============================================================ */
  var TABS = {
    links:    { title: 'Liens',          icon: 'link',     render: tabLinks,    wire: wireDnD },
    leads:    { title: 'Contacts',       icon: 'mail',     render: tabLeads,    wire: wireLeads },
    design:   { title: 'Apparence',      icon: 'palette',  render: tabDesign,   wire: wireDesign },
    stats:    { title: 'Statistiques',   icon: 'chart',    render: tabStats,    wire: wireStats },
    settings: { title: 'Réglages',       icon: 'settings', render: tabSettings, wire: wireSettings }
  };

  function paintPicker() {
    var p = P(); if (!p) return;
    var av = $('#pickerAv');
    av.innerHTML = p.avatar ? '<img src="' + esc(p.avatar) + '" alt="">' : esc(p.initials || p.name.slice(0, 2).toUpperCase());
    av.className = 'picker-av' + (p.avatar ? '' : ' avatar-fallback');
    $('#pickerName').textContent = p.name;
    $('#pickerHandle').textContent = p.handle || ('@' + p.slug);
    $('#pickerMenu').innerHTML = Object.keys(D.profiles).map(function (k) {
      var x = D.profiles[k];
      return '<button class="picker-opt' + (k === D.active ? ' is-current' : '') + '" data-slug="' + esc(k) + '" role="option">' +
        '<span class="picker-av avatar-fallback" style="font-size:11px">' +
        (x.avatar ? '<img src="' + esc(x.avatar) + '" alt="">' : esc(x.initials || x.name.slice(0, 2).toUpperCase())) +
        '</span><span><b>' + esc(x.name) + '</b>' + (IS_ADMIN && x.published === false ? ' <span class="tag-mini warn">Masquée</span>' : '') +
        '<br><small class="muted">' + x.links.length + ' lien(s)</small></span></button>';
    }).join('');
  }

  /* ---------- Visibilité publique de la page (admin uniquement) ---------- */
  function paintPublishState() {
    var host = $('#pubState'), p = P();
    // Le client ne voit rien : si sa page est masquée, c'est l'agence qui l'en informe.
    if (!p || !IS_ADMIN) { host.hidden = true; return; }
    var on = p.published !== false;
    host.hidden = false;
    host.className = 'pub-state' + (on ? '' : ' is-off');
    host.title = on ? 'La page est visible par tout le monde' : 'La page n’est visible que par toi et le client';
    host.innerHTML =
      '<label class="switch"><input type="checkbox" id="pubToggle" aria-label="Page visible par le public"' + (on ? ' checked' : '') + '><span></span></label>' +
      '<span>' + (on ? 'En ligne' : 'Masquée') + '</span>';
    var input = $('#pubToggle', host);
    input.onchange = function () {
      if (input.checked) { setPublished(p, true, input); return; }
      input.checked = true; // on attend la confirmation avant de masquer
      confirmBox('Masquer la page ?',
        'La page « ' + p.name + ' » ne sera plus visible par le public : ses liens et QR codes afficheront « Cette page n’est pas disponible ». Tu pourras la remettre en ligne à tout moment.',
        function () { input.checked = false; setPublished(p, false, input); }, true);
    };
  }

  function setPublished(p, published, input) {
    input.disabled = true;
    window.Store.setPublished(p.id, published).then(function (value) {
      p.published = value !== false;
      paintPublishState();
      paintPicker();
      postPreview();
      toast(p.published ? 'Page remise en ligne' : 'Page masquée');
    }).catch(function (err) {
      input.checked = !published;
      input.disabled = false;
      toast('Visibilité inchangée : ' + (err && err.message || 'erreur réseau'), true);
    });
  }

  function renderEmpty() {
    $('#tabTitle').textContent = 'Bienvenue';
    $('#tabBody').innerHTML = '<div class="empty"><p>Vous n’avez pas encore de profil.</p>' +
      '<p class="hint" style="margin-top:6px">Cliquez sur « Nouveau profil client » dans le menu pour créer votre premier profil.</p></div>';
    $('#pickerName').textContent = 'Aucun profil';
    $('#pickerHandle').textContent = '';
    $('#pickerMenu').innerHTML = '';
    paintPublishState();
    refreshPreview();
  }

  function render() {
    if (!P()) { renderEmpty(); return; }
    var t = TABS[TAB];
    $('#tabTitle').textContent = t.title;
    $('#tabBody').innerHTML = t.render();
    $$('#nav .nav-item').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-tab') === TAB); });
    paintPicker();
    paintPublishState();
    paintLeadsBadge();
    if (t.wire) t.wire();
    refreshPreview();
  }

  /* ---------- Sécurité du compte (double authentification) ---------- */
  function openSecurityModal() {
    var m = modal('Sécurité du compte', '<div id="mfaBody"><p class="hint">Chargement…</p></div>',
      '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Fermer</button>');
    paintMfaPanel($('#mfaBody', m.node));
  }

  function paintMfaPanel(host) {
    window.Store.auth.mfaListFactors().then(function (res) {
      if (res.error) { host.innerHTML = '<p class="hint">Erreur : ' + esc(res.error.message) + '</p>'; return; }
      var verified = (res.data.totp || []).filter(function (f) { return f.status === 'verified'; });
      if (verified.length) {
        host.innerHTML =
          '<div class="callout">' + ico('check', 19) + '<span>Double authentification activée sur ce compte.</span></div>' +
          '<button class="btn btn-danger btn-sm" id="mfaOff" style="margin-top:14px">Désactiver</button>';
        $('#mfaOff', host).onclick = function () {
          confirmBox('Désactiver la double authentification', 'Ton compte ne sera plus protégé par un code à chaque connexion. Continuer ?', function () {
            window.Store.auth.mfaUnenroll(verified[0].id).then(function () { toast('Double authentification désactivée'); paintMfaPanel(host); });
          }, true);
        };
      } else {
        host.innerHTML =
          '<p class="hint">Ajoute un code à 6 chiffres (Google Authenticator, Authy…) exigé en plus de ton mot de passe ou de Google à chaque connexion.</p>' +
          '<button class="btn btn-primary btn-sm" id="mfaStart" style="margin-top:10px">Activer la double authentification</button>';
        $('#mfaStart', host).onclick = function () { startMfaEnroll(host); };
      }
    });
  }

  function startMfaEnroll(host) {
    host.innerHTML = '<p class="hint">Génération…</p>';
    window.Store.auth.mfaEnroll().then(function (res) {
      if (res.error) { host.innerHTML = '<p class="hint">Erreur : ' + esc(res.error.message) + '</p>'; return; }
      var factor = res.data;
      host.innerHTML =
        '<p class="hint">Scanne ce QR code avec ton application d’authentification (Google Authenticator, Authy…), puis entre le code généré.</p>' +
        '<div style="display:grid;place-items:center;padding:14px;background:#fff;border-radius:var(--r-md);margin:10px 0"><img src="' + esc(factor.totp.qr_code) + '" alt="QR code" width="180" height="180"></div>' +
        '<p class="hint" style="text-align:center;word-break:break-all">Ou saisis ce code manuellement : <code>' + esc(factor.totp.secret) + '</code></p>' +
        '<div class="field" style="margin-top:12px"><label for="mfa-verify-code">Code à 6 chiffres</label><input class="input" id="mfa-verify-code" inputmode="numeric" maxlength="6" placeholder="000000"></div>' +
        '<button class="btn btn-primary btn-sm" id="mfaConfirm">Vérifier et activer</button>' +
        '<p class="hint" id="mfaEnrollErr" style="color:var(--error);margin-top:8px"></p>';
      $('#mfaConfirm', host).onclick = function () {
        var code = $('#mfa-verify-code', host).value.trim();
        window.Store.auth.mfaChallenge(factor.id).then(function (ch) {
          if (ch.error) throw ch.error;
          return window.Store.auth.mfaVerify(factor.id, ch.data.id, code);
        }).then(function (res2) {
          if (res2.error) throw res2.error;
          toast('Double authentification activée');
          paintMfaPanel(host);
        }).catch(function (err) {
          $('#mfaEnrollErr', host).textContent = (err && err.message) || 'Code invalide.';
        });
      };
    });
  }

  function boot(session) {
    $('#brandMark').innerHTML = ico('link', 19);
    $('#burger').innerHTML = ico('grid');
    $('#pickerBtn').insertAdjacentHTML('beforeend', ico('grid', 16));
    $('#newProfile').innerHTML = ico('plus', 18) + 'Nouveau profil client';
    $('#newProfile').hidden = !IS_ADMIN;
    $('#securityBtn').innerHTML = ico('lock', 18) + 'Sécurité';
    $('#securityBtn').hidden = !IS_ADMIN;
    $('#securityBtn').onclick = openSecurityModal;
    $('#signOut').innerHTML = ico('logout', 18) + 'Se déconnecter';
    $('#openPublic').innerHTML = ico('eye', 18) + 'Voir en ligne';
    $('#addLink').innerHTML = ico('plus', 18) + 'Ajouter un lien';
    $('#copyUrl').innerHTML = ico('copy', 15);
    $('#refreshPreview').innerHTML = ico('external', 18) + 'Ouvrir';
    $('#sessionHint').textContent = (session && session.user && session.user.email) || '';

    $$('#nav .nav-item').forEach(function (b) {
      var k = b.getAttribute('data-tab');
      b.innerHTML = ico(TABS[k].icon) + '<span>' + TABS[k].title + '</span>' +
        (k === 'links' ? '<span class="nav-count" id="navCount"></span>' : '') +
        (k === 'leads' ? '<span class="nav-count" id="leadsCount"></span>' : '');
      b.onclick = function () { TAB = k; render(); $('#side').classList.remove('is-open'); };
    });

    $('#addLink').onclick = function () { if (!P()) { toast('Créez d’abord un profil', true); return; } if (TAB !== 'links') { TAB = 'links'; render(); } editLink(null); };
    $('#openPublic').onclick = function () { if (!P()) return; window.open('index.html?u=' + encodeURIComponent(P().slug), '_blank', 'noopener'); };
    $('#refreshPreview').onclick = function () { if (!P()) return; window.open('index.html?u=' + encodeURIComponent(P().slug), '_blank', 'noopener'); };
    $('#copyUrl').onclick = function () {
      if (!P()) return;
      navigator.clipboard.writeText(publicUrl()).then(function () { toast('Adresse copiée'); },
        function () { toast('Copie refusée par le navigateur', true); });
    };
    $('#signOut').onclick = function () {
      window.Store.auth.signOut().then(function () { location.href = 'login.html'; });
    };

    var btn = $('#pickerBtn'), menu = $('#pickerMenu');
    btn.onclick = function () {
      var open = menu.hidden;
      menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    };
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.picker')) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    });
    menu.addEventListener('click', function (e) {
      var o = e.target.closest('[data-slug]'); if (!o) return;
      D.active = o.getAttribute('data-slug');
      menu.hidden = true; render();
    });

    $('#newProfile').onclick = function () {
      var m = modal('Nouveau profil client',
        '<div class="stack">' +
          '<div class="field"><label for="np-name">Nom du client</label><input class="input" id="np-name" placeholder="Maison Lune"></div>' +
          '<div class="field"><label for="np-slug">Identifiant public</label><input class="input" id="np-slug" placeholder="maison-lune"><span class="hint">Utilisé dans l’adresse de la page.</span></div>' +
          '<div class="field"><label for="np-email">Email du client <span class="hint">(facultatif)</span></label><input class="input" id="np-email" type="email" placeholder="client@exemple.fr"><span class="hint">Une invitation lui sera envoyée par email pour qu’il définisse son mot de passe et gère ce profil lui-même.</span></div>' +
          (Object.keys(D.profiles).length ? '<div class="field"><label for="np-copy">Partir de</label><select class="select" id="np-copy">' +
            '<option value="">Un profil vierge</option>' +
            Object.keys(D.profiles).map(function (k) { return '<option value="' + k + '">Une copie de ' + esc(D.profiles[k].name) + '</option>'; }).join('') +
          '</select></div>' : '') +
        '</div>',
        '<span class="spacer"></span><button class="btn btn-quiet btn-sm" data-close>Annuler</button><button class="btn btn-primary btn-sm" data-create>Créer</button>');

      $('#np-name', m.node).addEventListener('input', function () {
        var s = $('#np-slug', m.node);
        if (!s.dataset.touched) s.value = window.Store.slugify(this.value);
      });
      $('#np-slug', m.node).addEventListener('input', function () { this.dataset.touched = '1'; });

      $('[data-create]', m.node).onclick = function () {
        var name = $('#np-name', m.node).value.trim();
        if (!name) { toast('Le nom est obligatoire', true); return; }
        var slug = window.Store.slugify($('#np-slug', m.node).value || name);
        if (D.profiles[slug]) { toast('Cet identifiant existe déjà', true); return; }
        var email = $('#np-email', m.node).value.trim();
        var copySrc = $('#np-copy', m.node);
        var src = copySrc ? copySrc.value : '';
        var prof;
        if (src) {
          prof = JSON.parse(JSON.stringify(D.profiles[src]));
          prof.id = null; prof.ownerId = null;
          prof.links.forEach(function (l) { l.id = window.Store.uid(l.type === 'header' ? 'h' : 'l'); });
        } else {
          prof = window.Store.blankProfile(slug, name);
        }
        prof.slug = slug; prof.name = name; prof.handle = '@' + slug; prof.inviteEmail = email;
        prof.initials = name.replace(/[^A-Za-zÀ-ÿ ]/g, '').split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase() || 'ND';

        var btn = $('[data-create]', m.node); btn.disabled = true;
        window.Store.saveProfile(prof).then(function (saved) {
          D.profiles[slug] = saved; D.active = slug;
          m.close(); TAB = 'design'; render();
          toast('Profil « ' + name + ' » créé');
          if (email) {
            window.Store.auth.inviteClient(email).then(function () {
              toast('Invitation envoyée à ' + email);
            }).catch(function (err) {
              toast('Profil créé, mais l’invitation a échoué : ' + (err && err.message || ''), true);
            });
          }
        }).catch(function (err) {
          btn.disabled = false;
          toast('Création impossible : ' + (err && err.message || ''), true);
        });
      };
    };

    $('#burger').onclick = function () {
      var s = $('#side');
      s.classList.add('is-open');
      var scrim = el('<div class="side-scrim"></div>');
      document.body.appendChild(scrim);
      scrim.onclick = function () { s.classList.remove('is-open'); scrim.remove(); };
    };

    $('#tabBody').addEventListener('click', function (e) {
      if (TAB !== 'links') return;
      var row = e.target.closest('.row'); if (!row) return;
      var id = row.getAttribute('data-id');
      var link = P().links.filter(function (x) { return x.id === id; })[0];
      if (!link) return;
      if (e.target.closest('[data-act="edit"]')) { link.type === 'header' ? editHeader(id) : editLink(id); }
      else if (e.target.closest('[data-act="del"]')) {
        confirmBox('Supprimer', '« ' + (link.title || 'Sans titre') + ' » sera retiré de la page.', function () {
          P().links = P().links.filter(function (x) { return x.id !== id; });
          persist(); render(); toast('Supprimé');
        }, true);
      }
    });
    $('#tabBody').addEventListener('change', function (e) {
      if (TAB !== 'links') return;
      var t = e.target.closest('[data-act="vis"]'); if (!t) return;
      var id = t.closest('.row').getAttribute('data-id');
      var link = P().links.filter(function (x) { return x.id === id; })[0];
      link.visible = t.checked;
      t.closest('.row').classList.toggle('is-hidden', !link.visible);
      persist();
    });
    document.addEventListener('click', function (e) {
      if (TAB === 'links' && e.target.closest('#addHeader')) editHeader(null);
    });

    document.addEventListener('keydown', function (e) {
      if (e.target.matches('input,textarea,select')) return;
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (P()) editLink(null); }
      if (e.key === 'p' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); $('#openPublic').click(); }
    });

    render();
  }

  function initApp(session) {
    if (!session) { location.href = 'login.html'; return; }
    Promise.all([window.Store.load(), window.Store.auth.isAdmin()]).then(function (r) {
      D = r[0]; IS_ADMIN = r[1];
      window.Store.onStatsUpdate(function () { if (D && (TAB === 'links' || TAB === 'stats')) render(); });
      window.Store.onLeadsUpdate(function () { paintLeadsBadge(); if (D && TAB === 'leads') render(); });
      boot(session);
    }).catch(function (err) {
      document.body.innerHTML = '<p style="padding:60px;text-align:center">Erreur de chargement : ' + esc((err && err.message) || 'inconnue') + '</p>';
    });
  }

  window.Store.auth.getSession().then(initApp);
})();
