import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/* ── app_errors logging ───────────────────────────────────────────────────────
 * Same block in every edge function (they are deliberately self-contained so
 * each can be pasted into the dashboard) — keep the copies in sync; only
 * APP_ERROR_SOURCE differs. Rows are emailed hourly by send-error-alerts.
 *
 * context = identifiers only (booking_number, slugs, dates, HTTP status, Stripe
 * event type). Never names, emails, phones, addresses, card data, API keys or
 * special-requirements text. As a backstop, keys that look personal or secret
 * are dropped and emails / key-shaped strings are masked. Never throws.
 *
 * This function is public, so unlike the others it has no x-alert-test: nothing
 * here accepts INTERNAL_API_KEY.
 */
const APP_ERROR_SOURCE = "send-contact-notification";
const APP_ERROR_BLOCKED_KEY = /(email|phone|name|address|card|cvc|iban|secret|token|key|password|note|requirement|health)/i;

function scrubAppErrorText(s: string): string {
  return s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g, "$1_$2_[redacted]")
    .replace(/\bwhsec_[A-Za-z0-9]+/g, "whsec_[redacted]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, "sk-ant-[redacted]")
    .replace(/\bre_[A-Za-z0-9_]{16,}/g, "re_[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
}

function scrubAppErrorContext(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[truncated]";
  if (typeof value === "string") return scrubAppErrorText(value).slice(0, 300);
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubAppErrorContext(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!APP_ERROR_BLOCKED_KEY.test(k)) out[k] = scrubAppErrorContext(v, depth + 1);
    }
    return out;
  }
  return value;
}

async function logAppError(
  message: string,
  context: Record<string, unknown> = {},
  severity: "error" | "warning" | "info" = "error",
): Promise<void> {
  const row = {
    source: APP_ERROR_SOURCE,
    severity,
    message: scrubAppErrorText(message).slice(0, 1000),
    context: scrubAppErrorContext(context),
  };
  // Always in the function logs too, so nothing depends on the insert working.
  console.error(`[app_errors] ${row.message}`, JSON.stringify(row.context));
  try {
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/app_errors`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (!res.ok) console.error("[app_errors] insert failed:", res.status, await res.text());
  } catch (e) {
    console.error("[app_errors] insert threw:", e instanceof Error ? e.message : e);
  }
}

/* ── end app_errors logging ─────────────────────────────────────────────────── */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Shared with claude-chat; salts the IP hash used for rate limiting.
const CHAT_IP_SALT = Deno.env.get("CHAT_IP_SALT") ?? "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
};

// PUBLIC function: the contact and partner forms call it without any key. All it
// can do is send one notification to our own inbox. It validates the input,
// escapes it, and is rate-limited per IP and in total
// (take_contact_notification_slot, migration 20261229000000).

const MAX_BODY_BYTES = 20_000;
const LIMITS = { name: 100, email: 255, phone: 40, subject: 250, message: 3000 };
const SOURCES = ["contact_form", "b2b_inquiry"];
const EMAIL_RE = /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[^\s@<>"(),;:\\]{2,}$/;

interface InquiryData {
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
  source: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

/** Trimmed text within the limit, null when empty, undefined when invalid. */
function cleanText(value: unknown, max: number, multiline = false): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text.length > max) return undefined;
  // eslint-disable-next-line no-control-regex -- rejecting them is the point
  const forbidden = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  if (forbidden.test(text)) return undefined;
  return text || null;
}

/** The validated inquiry, or the name of the first invalid field. */
function parseInquiry(body: unknown): InquiryData | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body";
  const b = body as Record<string, unknown>;
  const name = cleanText(b.name, LIMITS.name);
  if (!name) return "name";
  const email = cleanText(b.email, LIMITS.email);
  if (!email || !EMAIL_RE.test(email)) return "email";
  const phone = cleanText(b.phone, LIMITS.phone);
  if (phone === undefined) return "phone";
  const subject = cleanText(b.subject, LIMITS.subject);
  if (subject === undefined) return "subject";
  const message = cleanText(b.message, LIMITS.message, true);
  if (!message) return "message";
  if (typeof b.source !== "string" || !SOURCES.includes(b.source)) return "source";
  return { name, email, phone, subject, message, source: b.source };
}

/** Salted SHA-256. Never store or log the raw IP. */
async function hashIp(ip: string): Promise<string> {
  const data = new TextEncoder().encode(`${CHAT_IP_SALT}:contact:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return json({ error: "Request too large" }, 413);
  }
  let body: unknown;
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const inquiry = parseInquiry(body);
  if (typeof inquiry === "string") return json({ error: "Invalid input", field: inquiry }, 400);

  // Requests without an IP share one bucket, so a missing header is no way around.
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { data: slot, error: slotErr } = await supabase
    .rpc("take_contact_notification_slot", { p_ip_hash: await hashIp(ip) });
  if (slotErr) {
    // No limiter, no email. The inquiry itself is already in contact_inquiries.
    await logAppError(`Inquiry notification not sent, rate limiter failed: ${slotErr.message}`, {
      inquiry_source: inquiry.source,
    });
    return json({ error: "Temporarily unavailable" }, 503);
  }
  if (slot !== "ok") {
    // Not logged to app_errors: a flood must not become an alert flood.
    console.warn("Inquiry notification refused:", slot);
    return json({ error: "rate_limited" }, 429);
  }

  // Build the email
  const label = inquiry.source === "b2b_inquiry" ? "B2B Partnership" : "Contact";
  const subjectStr = `📩 New [${label}] inquiry from ${inquiry.name}`;
  const phoneStr = inquiry.phone ? inquiry.phone : "Not provided";
  const dateStr = new Date().toLocaleString("en-GB", { timeZone: "Europe/Athens" });

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
      <h2 style="color: #00838F;">New Inquiry: ${label}</h2>
      <p><strong>Name:</strong> ${escapeHtml(inquiry.name)}</p>
      <p><strong>Email:</strong> <a href="mailto:${escapeHtml(inquiry.email)}">${escapeHtml(inquiry.email)}</a></p>
      <p><strong>Phone:</strong> ${escapeHtml(phoneStr)}</p>
      <p><strong>Subject:</strong> ${escapeHtml(inquiry.subject ?? "No subject")}</p>
      <p><strong>Date:</strong> ${dateStr} (Athens time)</p>
      
      <div style="margin-top: 20px; padding: 15px; background: #f3f4f6; border-radius: 6px; white-space: pre-wrap;">${escapeHtml(inquiry.message)}</div>
      
      <p style="margin-top: 30px; font-size: 12px; color: #6b7280;">
        Source: ${escapeHtml(inquiry.source)} | Movability Admin Notification
      </p>
    </div>
  `;

  // Send via Resend
  const resReq = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: "Movability <hello@movability.gr>",
      to: "info@koinis.gr",
      reply_to: inquiry.email,
      subject: subjectStr,
      html,
    }),
  });

  const resData = await resReq.json().catch(() => null);

  if (!resReq.ok) {
    // The inquiry is still in contact_inquiries; only the notification is lost.
    await logAppError(`Inquiry notification rejected by Resend: HTTP ${resReq.status} ${resData?.message ?? ""}`, {
      inquiry_source: inquiry.source,
    });
    return json({ error: "Failed to send email" }, 502);
  }

  return json({ success: true });
});
