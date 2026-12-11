// Mise en page des emails de rapport mensuel. Fonctions pures (aucun import)
// pour pouvoir les tester hors de l'edge runtime.

export interface ReportProfile {
  id: string;
  name: string;
  slug: string;
  owner_id: string | null;
  contact_email: string | null;
  invite_email: string | null;
  is_published: boolean;
  wa_visit_label: string | null;
  wa_sell_label: string | null;
}

export interface Report {
  profile: ReportProfile;
  month: string; // "AAAA-MM"
  views: number;
  clicks: number;
  prev_views: number;
  prev_clicks: number;
  leads: number;
  top_links: { title: string; clicks: number }[];
  sources: { source: string; views: number }[];
  ctas: { cta: string; clicks: number }[];
}

export interface Email {
  subject: string;
  html: string;
  text: string;
}

const SITE = "https://www.reely-links.com";
const ACCENT = "#4648d4";
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const SOURCES: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube",
  google: "Google", direct: "Accès direct", autre: "Autre",
};

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function previousMonthName(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return MONTHS[(m + 10) % 12] + (m === 1 ? ` ${y - 1}` : "");
}

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

export function sourceLabel(source: string): string {
  return SOURCES[source] || source;
}

export function ctaLabel(cta: string, p: ReportProfile): string {
  if (cta === "wa-visit") return `WhatsApp « ${p.wa_visit_label || "Demander une visite"} »`;
  if (cta === "wa-sell") return `WhatsApp « ${p.wa_sell_label || "Estimer mon bien"} »`;
  if (cta === "whatsapp") return "WhatsApp";
  if (cta.startsWith("social:")) return "Icône " + sourceLabel(cta.slice(7));
  return cta;
}

/** « +41 % par rapport à octobre », ou rien à comparer. */
function evolution(cur: number, prev: number, ym: string): { text: string; color: string } {
  const ref = previousMonthName(ym);
  if (!prev) return cur ? { text: `nouveau par rapport à ${ref}`, color: "#2e7d54" } : { text: "", color: "#888" };
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { text: `stable par rapport à ${ref}`, color: "#888" };
  return pct > 0
    ? { text: `+${pct} % par rapport à ${ref}`, color: "#2e7d54" }
    : { text: `${pct} % par rapport à ${ref}`, color: "#ba1a1a" };
}

function kpi(label: string, value: number, evo: { text: string; color: string } | null): string {
  return `<td width="33%" style="padding:14px 10px;text-align:center;background:#f6f6fb;border-radius:12px">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#666">${label}</div>
    <div style="font-size:28px;font-weight:700;color:#1c1b2e;margin:4px 0">${value}</div>
    <div style="font-size:12px;color:${evo ? evo.color : "#888"}">${evo ? esc(evo.text) : "&nbsp;"}</div>
  </td>`;
}

function section(title: string, body: string): string {
  return `<h3 style="font-size:15px;margin:26px 0 10px;color:#1c1b2e">${title}</h3>${body}`;
}

function barRows(rows: { label: string; value: number; suffix: string }[]): string {
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation">${rows.map((r) => {
    const pct = Math.round((r.value / total) * 100);
    return `<tr>
      <td width="28%" style="padding:5px 0;font-size:14px;color:#333">${esc(r.label)}</td>
      <td width="44%" style="padding:5px 10px"><div style="background:#ececf6;border-radius:6px;height:10px"><div style="background:${ACCENT};border-radius:6px;height:10px;width:${Math.max(pct, 2)}%"></div></div></td>
      <td width="28%" style="padding:5px 0;font-size:14px;color:#333;text-align:right;white-space:nowrap">${r.value} ${r.suffix} · ${pct} %</td>
    </tr>`;
  }).join("")}</table>`;
}

/** Bloc de chiffres d'un rapport, utilisé dans l'email client et dans le récapitulatif admin. */
export function renderReportBlock(r: Report): string {
  const parts: string[] = [];
  parts.push(`<table width="100%" cellpadding="0" cellspacing="6" role="presentation"><tr>
    ${kpi("Visites", r.views, evolution(r.views, r.prev_views, r.month))}
    ${kpi("Clics", r.clicks, evolution(r.clicks, r.prev_clicks, r.month))}
    ${kpi("Contacts reçus", r.leads, null)}
  </tr></table>`);

  if (r.sources.length) {
    parts.push(section("D’où viennent les visiteurs",
      barRows(r.sources.map((s) => ({ label: sourceLabel(s.source), value: s.views, suffix: s.views > 1 ? "visites" : "visite" })))));
  }
  if (r.top_links.length) {
    parts.push(section("Les liens les plus cliqués", `<ol style="margin:0;padding-left:20px;font-size:14px;color:#333;line-height:1.7">${
      r.top_links.map((l) => `<li>${esc(l.title)} <span style="color:#666">· ${l.clicks} clic${l.clicks > 1 ? "s" : ""}</span></li>`).join("")
    }</ol>`));
  }
  if (r.ctas.length) {
    parts.push(section("Boutons et icônes", `<ul style="margin:0;padding-left:20px;font-size:14px;color:#333;line-height:1.7">${
      r.ctas.map((c) => `<li>${esc(ctaLabel(c.cta, r.profile))} <span style="color:#666">· ${c.clicks} clic${c.clicks > 1 ? "s" : ""}</span></li>`).join("")
    }</ul>`));
  }
  if (!r.views && !r.clicks) {
    parts.push(`<p style="font-size:14px;color:#666;margin:18px 0 0">Aucune visite enregistrée ce mois-ci.</p>`);
  }
  return parts.join("");
}

function shell(inner: string, footer: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f1f6">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#f1f1f6"><tr><td align="center" style="padding:24px 12px">
<table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px 28px 8px">${inner}</td></tr>
<tr><td style="padding:18px 28px 26px;font-size:12px;color:#888;border-top:1px solid #eee">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

function textVersion(r: Report): string {
  const lines = [
    `Visites : ${r.views} (mois précédent : ${r.prev_views})`,
    `Clics : ${r.clicks} (mois précédent : ${r.prev_clicks})`,
    `Contacts reçus : ${r.leads}`,
  ];
  if (r.sources.length) lines.push("", "D’où viennent les visiteurs :", ...r.sources.map((s) => `- ${sourceLabel(s.source)} : ${s.views}`));
  if (r.top_links.length) lines.push("", "Les liens les plus cliqués :", ...r.top_links.map((l, i) => `${i + 1}. ${l.title} : ${l.clicks}`));
  if (r.ctas.length) lines.push("", "Boutons et icônes :", ...r.ctas.map((c) => `- ${ctaLabel(c.cta, r.profile)} : ${c.clicks}`));
  return lines.join("\n");
}

/** Email destiné au client (vouvoiement). `message` : mot personnel facultatif de l'agence. */
export function renderClientEmail(r: Report, message: string, senderName: string): Email {
  const month = monthLabel(r.month);
  const note = message.trim()
    ? `<div style="background:#f6f6fb;border-left:4px solid ${ACCENT};border-radius:8px;padding:14px 16px;margin:0 0 20px;font-size:14px;color:#333;line-height:1.55">${esc(message.trim()).replace(/\n/g, "<br>")}</div>`
    : "";
  const inner = `<p style="margin:0 0 4px;font-size:13px;color:#888">Bilan de ${esc(month)}</p>
    <h1 style="margin:0 0 20px;font-size:22px;color:#1c1b2e">Votre page ${esc(r.profile.name)}</h1>
    ${note}${renderReportBlock(r)}
    <p style="margin:26px 0 6px"><a href="${SITE}/${encodeURIComponent(r.profile.slug)}" style="display:inline-block;background:${ACCENT};color:#fff;text-decoration:none;font-size:14px;font-weight:700;padding:11px 20px;border-radius:999px">Voir votre page</a></p>`;
  const footer = `Envoyé par ${esc(senderName)} · Reely Links — pour toute question, répondez simplement à cet email.`;
  return {
    subject: `Votre page ${r.profile.name} : le bilan de ${month}`,
    html: shell(inner, footer),
    text: `Votre page ${r.profile.name} — bilan de ${month}\n\n${message.trim() ? message.trim() + "\n\n" : ""}${textVersion(r)}\n\nVoir votre page : ${SITE}/${r.profile.slug}\n\n${senderName} · Reely Links`,
  };
}

/** Récapitulatif du 1er du mois, pour les admins seulement (tutoiement). Rien n'est envoyé aux clients. */
export function renderDigestEmail(reports: Report[], month: string): Email {
  const label = monthLabel(month);
  const blocks = reports.map((r) =>
    `<h2 style="margin:30px 0 12px;font-size:18px;color:#1c1b2e">${esc(r.profile.name)}${r.profile.is_published ? "" : ' <span style="font-size:12px;color:#ba1a1a">(page masquée)</span>'}</h2>${renderReportBlock(r)}`
  ).join('<hr style="border:none;border-top:1px solid #eee;margin:28px 0 0">');
  const inner = `<p style="margin:0 0 4px;font-size:13px;color:#888">Récapitulatif mensuel</p>
    <h1 style="margin:0 0 12px;font-size:22px;color:#1c1b2e">Tes rapports de ${esc(label)} sont prêts</h1>
    <p style="margin:0;font-size:14px;color:#333;line-height:1.55">Rien n’a été envoyé aux clients. Pour envoyer un rapport, ouvre l’admin, choisis la page, puis <b>Statistiques → Rapport mensuel</b>.</p>
    <p style="margin:16px 0 0"><a href="${SITE}/admin.html" style="display:inline-block;background:${ACCENT};color:#fff;text-decoration:none;font-size:14px;font-weight:700;padding:11px 20px;border-radius:999px">Ouvrir l’admin</a></p>
    ${blocks || '<p style="font-size:14px;color:#666">Aucune page.</p>'}`;
  return {
    subject: `Tes rapports de ${label} sont prêts`,
    html: shell(inner, "Reely Links · récapitulatif automatique du 1er du mois, envoyé aux administrateurs uniquement."),
    text: `Tes rapports de ${label} sont prêts. Rien n’a été envoyé aux clients.\n\n` +
      reports.map((r) => `== ${r.profile.name}${r.profile.is_published ? "" : " (page masquée)"} ==\n${textVersion(r)}`).join("\n\n") +
      `\n\nOuvrir l’admin : ${SITE}/admin.html`,
  };
}
