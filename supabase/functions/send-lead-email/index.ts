import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const TX_LABELS: Record<string, string> = { achat: "Achat", vente: "Vente", location: "Location" };

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  try {
    const { lead_id, reminder } = await req.json();
    if (!lead_id) return new Response(JSON.stringify({ error: "missing lead_id" }), { status: 400 });

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: lead } = await supabase.from("leads").select("*").eq("id", lead_id).single();
    if (!lead) return new Response(JSON.stringify({ skipped: "lead not found" }), { status: 200 });

    // Le profil est toujours dérivé du lead lui-même (jamais d'un profile_id
    // fourni par l'appelant) pour empêcher qu'une requête forgée ne fasse
    // fuiter les données d'un lead vers l'adresse de contact d'un autre profil.
    const { data: profile } = await supabase.from("profiles").select("name, contact").eq("id", lead.profile_id).single();
    if (!profile) return new Response(JSON.stringify({ skipped: "profile not found" }), { status: 200 });

    const to = profile.contact && profile.contact.email;
    if (!to) return new Response(JSON.stringify({ skipped: "no contact email configured on profile" }), { status: 200 });

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) return new Response(JSON.stringify({ skipped: "RESEND_API_KEY not configured" }), { status: 200 });

    const name = [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.name || "Contact";
    const lines = [
      `Nom : ${name}`,
      `Email : ${lead.email}`,
      lead.phone ? `Téléphone : ${lead.phone}` : "",
      lead.transaction_type ? `Type : ${TX_LABELS[lead.transaction_type] || lead.transaction_type}` : "",
      lead.source ? `Source : ${lead.source}` : "",
      "",
      lead.message || "",
      "",
      "—",
      "Envoyé automatiquement par Reely Links.",
    ].filter((l) => l !== "").join("\n");

    const subject = reminder
      ? `Rappel — contact en attente depuis 48h (${profile.name})`
      : `Nouveau contact — ${profile.name}`;
    const intro = reminder ? "Ce contact est toujours au statut \"Nouveau\" depuis plus de 48h :\n\n" : "";

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "Reely Links <contact@reely-links.com>",
        to: [to],
        reply_to: lead.email,
        subject: subject,
        text: intro + lines,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(JSON.stringify({ error: errText }), { status: 502 });
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500 });
  }
});
