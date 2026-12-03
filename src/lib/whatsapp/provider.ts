/*
 * Sends WhatsApp template messages through Erixon (meta.whatsappmessages.in), Aram's WhatsApp
 * Business API provider. Server-side only.
 *
 * Settings: ERIXON_API_TOKEN + ERIXON_VENDOR_UID (Erixon > Settings > API & Webhook), optional
 * ERIXON_API_BASE (default https://meta.whatsappmessages.in/api).
 * POST {base}/{vendorUid}/contact/send-template-message with a Bearer token; body values go in
 * field_1..field_N, the header image in header_image, an OTP in copy_code AND button_0 (Erixon
 * refuses an authentication template without button_0: "The button 0 field is required"). Success is
 * { "result": "success" } (an invalid token is { "result": "failed" } with HTTP 200).
 */

export type WhatsAppProvider = 'erixon';

export interface TemplateMessage {
  /** International digits, e.g. 919876543210 */
  to: string;
  template: string;
  language: string;
  /** Body variables {{1}}, {{2}}, ... in order */
  bodyValues: string[];
  /** Public URL of the header image, for templates with an image header */
  headerImage?: string;
  /** The code for an authentication template's copy-code button */
  copyCode?: string;
  /** Who the message is for, so Erixon can create the contact */
  contact?: { first_name?: string | null; last_name?: string | null; email?: string | null };
}

const ERIXON_DEFAULT_BASE = 'https://meta.whatsappmessages.in/api';

function erixonConfig() {
  const token = process.env.ERIXON_API_TOKEN?.trim();
  const vendorUid = process.env.ERIXON_VENDOR_UID?.trim();
  if (!token || !vendorUid) return null;
  return { token, vendorUid, base: (process.env.ERIXON_API_BASE?.trim() || ERIXON_DEFAULT_BASE).replace(/\/+$/, '') };
}

/** The provider messages go through, or null when WhatsApp is not set up. */
export function whatsappProvider(): WhatsAppProvider | null {
  return erixonConfig() ? 'erixon' : null;
}

/** The template language when none is set (Erixon templates are usually en_US). */
export function defaultTemplateLanguage() {
  return 'en_US';
}

/** Sends a template message. Throws with Erixon's reason when it is not accepted. */
export async function sendWhatsAppTemplate(message: TemplateMessage): Promise<void> {
  const cfg = erixonConfig();
  if (!cfg) throw new Error('WhatsApp is not set up');

  const body: Record<string, unknown> = {
    phone_number: message.to,
    template_name: message.template,
    template_language: message.language,
  };
  message.bodyValues.forEach((value, i) => (body[`field_${i + 1}`] = value));
  if (message.headerImage) body.header_image = message.headerImage;
  if (message.copyCode) {
    // The copy-code button is the template's button 0; Erixon needs the code under both names.
    body.copy_code = message.copyCode;
    body.button_0 = message.copyCode;
  }
  const contact = Object.fromEntries(Object.entries(message.contact ?? {}).filter(([, v]) => typeof v === 'string' && v.trim()));
  if (Object.keys(contact).length) body.contact = contact;

  const res = await fetch(`${cfg.base}/${encodeURIComponent(cfg.vendorUid)}/contact/send-template-message`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { result?: string; message?: string };
  if (!res.ok || data.result !== 'success') {
    throw new Error(`Erixon send failed (${res.status}): ${data.message ?? 'unknown error'}`);
  }
}
