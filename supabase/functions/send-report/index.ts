import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { type Report, renderClientEmail, renderDigestEmail } from "./render.ts";

// Rapport mensuel d'une page client.
//   mode "preview" : renvoie l'email sans l'envoyer (admin)
//   mode "test"    : l'envoie à l'admin connecté (admin)
//   mode "client"  : l'envoie au client, à l'adresse choisie dans l'admin (admin)
//   mode "digest"  : récapitulatif du mois écoulé pour toutes les pages, envoyé
//                    aux admins seulement — appel pg_cron du 1er du mois
//                    (en-tête x-cron-secret = REPORT_CRON_SECRET)

const SENDER_NAME = "Martin";
const FROM = `${SENDER_NAME} <contact@reely-links.com>`;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

/** Premier jour du mois précédent, heure de Paris : "AAAA-MM-01". */
function previousMonth(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  let y = Number(parts.find((p) => p.type === "year")!.value);
  let m = Number(parts.find((p) => p.type === "month")!.value) - 1;
  if (m === 0) { m = 12; y -= 1; }
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

async function sendEmail(to: string[], email: { subject: string; html: string; text: string }): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to, subject: email.subject, html: email.html, text: email.text }),
  });
  if (!res.ok) throw new Error(`Envoi refusé par Resend : ${await res.text()}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  async function report(profileId: string, month: string): Promise<Report> {
    const { data, error } = await admin.rpc("get_monthly_report", { p_profile_id: profileId, p_month: month });
    if (error || !data || !data.profile) throw new Error(error?.message || "Page introuvable.");
    return data as Report;
  }

  async function log(rows: Record<string, unknown>[]): Promise<void> {
    const { error } = await admin.from("reports").insert(rows);
    if (error) console.error("historique des rapports :", error.message);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || "");

    /* ---------- Récapitulatif du 1er du mois (pg_cron) ---------- */
    if (mode === "digest") {
      const secret = Deno.env.get("REPORT_CRON_SECRET");
      if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Accès refusé." }, 403);

      const month = previousMonth();
      const { data: profiles, error } = await admin.from("profiles").select("id").order("created_at");
      if (error) throw new Error(error.message);
      const reports = await Promise.all((profiles || []).map((p: { id: string }) => report(p.id, month)));

      const { data: admins } = await admin.from("admins").select("user_id");
      const emails: string[] = [];
      for (const a of admins || []) {
        const { data } = await admin.auth.admin.getUserById(a.user_id);
        if (data?.user?.email) emails.push(data.user.email);
      }
      if (!emails.length) return json({ skipped: "aucun admin avec un email" });

      await sendEmail(emails, renderDigestEmail(reports, month.slice(0, 7)));
      await log(reports.map((r) => ({ profile_id: r.profile.id, month, kind: "digest", recipient: emails.join(", "), figures: r })));
      return json({ ok: true, pages: reports.length });
    }

    /* ---------- Actions de l'admin ---------- */
    const authHeader = req.headers.get("Authorization") || "";
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: isAdmin } = await userClient.rpc("is_admin");
    // Sans session côté serveur, getUser() doit recevoir le jeton explicitement.
    const { data: who } = await userClient.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (!isAdmin || !who?.user) return json({ error: "Accès réservé à l'administrateur." }, 403);

    const profileId = String(body.profile_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(profileId)) return json({ error: "Page invalide." }, 400);
    const month = /^\d{4}-\d{2}/.test(String(body.month || "")) ? `${String(body.month).slice(0, 7)}-01` : previousMonth();
    const message = String(body.message || "").slice(0, 2000);

    const r = await report(profileId, month);
    const email = renderClientEmail(r, message, SENDER_NAME);

    if (mode === "preview") {
      let suggested = r.profile.contact_email || r.profile.invite_email || "";
      if (!suggested && r.profile.owner_id) {
        const { data } = await admin.auth.admin.getUserById(r.profile.owner_id);
        suggested = data?.user?.email || "";
      }
      return json({ subject: email.subject, html: email.html, to: suggested });
    }

    if (mode === "test") {
      const to = who.user.email!;
      await sendEmail([to], { ...email, subject: `[Test] ${email.subject}` });
      await log([{ profile_id: r.profile.id, month, kind: "test", recipient: to, message, figures: r, sent_by: who.user.id }]);
      return json({ ok: true, to });
    }

    if (mode === "client") {
      const to = String(body.to || "").trim();
      if (!EMAIL_RE.test(to)) return json({ error: "Adresse email du client invalide." }, 400);
      await sendEmail([to], email);
      await log([{ profile_id: r.profile.id, month, kind: "client", recipient: to, message, figures: r, sent_by: who.user.id }]);
      return json({ ok: true, to });
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
