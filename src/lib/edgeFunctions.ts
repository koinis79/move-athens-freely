// Calls from the browser to Supabase edge functions.
//
// Everything in src/ ends up in the public JS bundle, and so does every VITE_
// variable. Never put INTERNAL_API_KEY, or any other secret, in here.
import { supabase } from "@/integrations/supabase/client";

const FUNCTIONS_URL = "https://lmgpuqgwkiapgpdsxvmb.supabase.co/functions/v1";

/**
 * Admin-only function: authenticates with the logged-in user's session token.
 * The function verifies the token and checks profiles.role = 'admin'.
 */
export async function callAdminFunction(name: string, body: Record<string, unknown>): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Not logged in");
  return fetch(`${FUNCTIONS_URL}/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(body),
  });
}

/** Limits enforced by send-contact-notification; keep the forms within them. */
export const INQUIRY_LIMITS = { name: 100, email: 255, phone: 40, subject: 250, message: 3000 } as const;

/** Same rule as send-contact-notification. */
export function isInquiryEmail(email: string): boolean {
  return email.length <= INQUIRY_LIMITS.email && /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[^\s@<>"(),;:\\]{2,}$/.test(email);
}

export interface InquiryNotification {
  name: string;
  email: string;
  phone: string | null;
  subject: string;
  message: string;
  source: "contact_form" | "b2b_inquiry";
}

/**
 * Public: emails the team about an inquiry that was just saved. No key; the
 * function validates and rate-limits. Never throws: the inquiry is already in
 * contact_inquiries, so the visitor doesn't need to hear about a failed email.
 */
export async function notifyInquiry(inquiry: InquiryNotification): Promise<void> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/send-contact-notification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(inquiry),
    });
    if (!res.ok) console.warn("Inquiry notification failed: HTTP", res.status);
  } catch (err) {
    console.warn("Inquiry notification failed:", err);
  }
}
