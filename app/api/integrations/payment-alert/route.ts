import { createHmac, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const NAME = "medminds_airtel_pop_review_v1";
const RECIPIENT = "260977259132";
const templateText = "MedMinds payment review requested. Purpose: {{1}}. Customer email: {{2}}. Amount submitted: ZMW {{3}}. Airtel transaction reference: {{4}}. Sender number: {{5}}. Review payment details and proof here: {{6}}. Confirm receipt in Airtel Money before approving access.";
function config() {
  const { WHATSAPP_ACCESS_TOKEN: token, WHATSAPP_GRAPH_VERSION: version, WHATSAPP_PHONE_NUMBER_ID: sender, WHATSAPP_BUSINESS_ACCOUNT_ID: waba } = process.env;
  if (!token || !version || !sender || !waba || !/^v\d+\.\d+$/.test(version) || !/^\d+$/.test(sender) || !/^\d+$/.test(waba)) throw new Error("WhatsApp sender configuration needs review.");
  return { token, version, sender, waba };
}
async function graph(path: string, init: RequestInit = {}) {
  const c = config();
  const r = await fetch(`https://graph.facebook.com/${c.version}/${path}`, { ...init,
    headers: { Authorization: `Bearer ${c.token}`, "content-type": "application/json", ...init.headers }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  const d = await r.json();
  if (!r.ok) throw new Error(`WhatsApp operation failed (HTTP ${r.status}, code ${Number(d.error?.code || 0)}).`);
  return d;
}
async function prepareTemplate() {
  const c = config();
  const d = await graph(`${c.waba}/message_templates?name=${NAME}&fields=name,status,language&limit=10`);
  const existing = d.data?.find((t: any) => t.name === NAME && t.language === "en_US");
  if (existing) return String(existing.status);
  const created = await graph(`${c.waba}/message_templates`, { method: "POST", body: JSON.stringify({ name: NAME, language: "en_US", category: "UTILITY",
    components: [{ type: "BODY", text: templateText, example: { body_text: [["Clinical Complete membership", "sample@example.com", "250.00", "SAMPLE123456", "0970000000", "https://www.medmindslc.online/admin/direct-payments"]] } }, { type: "FOOTER", text: "Requested admin payment notification" }] }) });
  return String(created.status || "PENDING");
}
export async function POST(request: Request) {
  const secret = process.env.MEDMINDS_PAYMENT_ALERT_SECRET;
  const timestamp = request.headers.get("x-payment-timestamp") || "";
  const signature = request.headers.get("x-payment-signature") || "";
  if (!secret || !/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 300000 || !/^[a-f0-9]{64}$/.test(signature)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (Number(request.headers.get("content-length") || 0) > 8192) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 8192) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  const expected = createHmac("sha256", secret).update(timestamp + "." + raw).digest("hex");
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const input = JSON.parse(raw);
    const status = await prepareTemplate();
    if (input.action === "prepare") return NextResponse.json({ ok: true, status, template: NAME, recipient: RECIPIENT });
    if (status !== "APPROVED") return NextResponse.json({ accepted: false, status: `template_${status.toLowerCase()}` }, { status: 503 });
    const reference = String(input.reference || ""); const revision = Number(input.revision);
    const email = String(input.email || ""); const reviewUrl = String(input.reviewUrl || "");
    if (!/^AIR-[a-f0-9]{48}$/.test(reference) || !Number.isInteger(revision) || revision < 1 || revision > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !Number.isFinite(input.amount) || input.amount < 0 || input.amount > 1000000 || !reviewUrl.startsWith("https://www.medmindslc.online/admin/direct-payments")) return NextResponse.json({ error: "Invalid payment alert" }, { status: 400 });
    const url = new URL(reviewUrl);
    if (url.origin !== "https://www.medmindslc.online" || url.pathname !== "/admin/direct-payments") return NextResponse.json({ error: "Invalid review URL" }, { status: 400 });
    if (!process.env.DATABASE_URL) throw new Error("Notification delivery storage is unavailable.");
    const sql = neon(process.env.DATABASE_URL);
    await sql`CREATE TABLE IF NOT EXISTS medminds_payment_alert_deliveries (id TEXT PRIMARY KEY, status TEXT NOT NULL, message_id TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    const id = `${reference}:${revision}`;
    const prior = await sql`SELECT status, message_id FROM medminds_payment_alert_deliveries WHERE id=${id}`;
    if (prior[0]?.status === "accepted") return NextResponse.json({ accepted: true, status: "accepted", messageId: prior[0].message_id });
    const claimed = await sql`INSERT INTO medminds_payment_alert_deliveries (id,status) VALUES (${id},'sending') ON CONFLICT (id) DO UPDATE SET status='sending',updated_at=NOW() WHERE medminds_payment_alert_deliveries.status='failed' OR (medminds_payment_alert_deliveries.status='sending' AND medminds_payment_alert_deliveries.updated_at < NOW()-INTERVAL '2 minutes') RETURNING id`;
    if (!claimed.length) return NextResponse.json({ accepted: false, status: "sending" }, { status: 202 });
    try {
      const text = (v: unknown) => String(v || "").replace(/[\r\n\t]/g, " ").slice(0, 500);
      const c = config();
      const result = await graph(`${c.sender}/messages`, { method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: RECIPIENT,
        type: "template", template: { name: NAME, language: { code: "en_US" }, components: [{ type: "body", parameters: [input.title, email, Number(input.amount).toFixed(2), input.transaction, input.senderPhone, reviewUrl].map(v => ({ type: "text", text: text(v) })) }] } }) });
      const messageId = result.messages?.[0]?.id;
      if (!messageId) throw new Error("WhatsApp did not return a message reference.");
      await sql`UPDATE medminds_payment_alert_deliveries SET status='accepted',message_id=${messageId},updated_at=NOW() WHERE id=${id}`;
      return NextResponse.json({ accepted: true, status: "accepted", messageId });
    } catch (error) { await sql`UPDATE medminds_payment_alert_deliveries SET status='failed',updated_at=NOW() WHERE id=${id}`; throw error; }
  } catch (error) { return NextResponse.json({ accepted: false, status: "retry_pending", error: error instanceof Error ? error.message : "WhatsApp alert could not be sent." }, { status: 503 }); }
}
