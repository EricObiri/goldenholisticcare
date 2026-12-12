// Golden Holistic Care — website form handler (AWS Lambda, Node.js 22, Function URL)
// Receives contact / appointment requests from the static site, checks Cloudflare
// Turnstile, and sends a notification email through Brevo's transactional API.
//
// Environment variables:
//   BREVO_API_KEY     Brevo v3 API key (store it as a secure env var / Secrets Manager)
//   SENDER_EMAIL      verified Brevo sender on the authenticated domain, e.g. website@goldenholisticcare.com
//   SENDER_NAME       optional, default "Golden Holistic Care Website"
//   TO_EMAIL          where submissions go (practice inbox); comma-separate for several
//   TURNSTILE_SECRET  Cloudflare Turnstile secret key (if empty, the check is skipped)
//
// CORS is configured on the Function URL itself (allowed origin https://goldenholisticcare.com),
// so this code does not add CORS headers.

const FORMS = {
  contact: {
    subject: (f) => `Website message: ${f.subject || "New message"}`,
    required: ["name", "email", "message"],
    fields: [["name", "Name"], ["email", "Email"], ["phone", "Phone"], ["subject", "Subject"], ["message", "Message"]],
  },
  appointment: {
    subject: (f) => `Appointment request: ${f.name}`,
    required: ["name", "email", "phone"],
    fields: [
      ["name", "Name"], ["email", "Email"], ["phone", "Phone"], ["patientType", "Patient type"],
      ["visitType", "Visit type"], ["preferredDays", "Preferred days"], ["preferredTime", "Preferred time"],
      ["payment", "Payment"], ["notes", "Scheduling notes"],
    ],
  },
};

const MAX_LEN = 3000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const clean = (v) => {
  if (Array.isArray(v)) v = v.join(", ");
  return String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, MAX_LEN);
};

async function verifyTurnstile(token, ip) {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) return true;
  if (!token) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token, remoteip: ip || "" }),
  });
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}

export const handler = async (event) => {
  if (event.requestContext?.http?.method !== "POST") return json(405, { error: "Method not allowed" });

  let payload;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
    if (raw.length > 20000) return json(413, { error: "Too large" });
    payload = JSON.parse(raw);
  } catch {
    return json(400, { error: "Invalid request" });
  }

  const form = FORMS[payload.formType];
  if (!form) return json(400, { error: "Unknown form" });

  const input = payload.fields || {};
  // Honeypot: bots fill the hidden "website" field. Pretend success, send nothing.
  if (clean(input.website)) return json(200, { ok: true });

  const f = {};
  for (const [key] of form.fields) f[key] = clean(input[key]);
  for (const key of form.required) if (!f[key]) return json(422, { error: `Missing ${key}` });
  if (!EMAIL_RE.test(f.email)) return json(422, { error: "Invalid email" });

  const ip = event.requestContext?.http?.sourceIp;
  if (!(await verifyTurnstile(payload.turnstileToken, ip))) return json(403, { error: "Verification failed" });

  const rows = form.fields
    .filter(([k]) => f[k])
    .map(([k, label]) =>
      `<tr><td style="padding:8px 14px;font-weight:600;color:#0a1b3f;vertical-align:top;white-space:nowrap">${esc(label)}</td>` +
      `<td style="padding:8px 14px;color:#18223d">${esc(f[k]).replace(/\n/g, "<br>")}</td></tr>`)
    .join("");
  const htmlContent =
    `<div style="font-family:Arial,sans-serif;max-width:640px">` +
    `<h2 style="color:#0a1b3f;margin:0 0 6px">${esc(form.subject(f))}</h2>` +
    `<p style="color:#56627f;margin:0 0 16px">Submitted from goldenholisticcare.com</p>` +
    `<table style="border-collapse:collapse;background:#f3f6fe;border-radius:8px">${rows}</table>` +
    `<p style="color:#56627f;font-size:12px;margin-top:18px">Reply to this email to respond directly to the sender.</p></div>`;
  const textContent = form.fields.filter(([k]) => f[k]).map(([k, label]) => `${label}: ${f[k]}`).join("\n");

  const to = (process.env.TO_EMAIL || "").split(",").map((e) => e.trim()).filter(Boolean).map((email) => ({ email }));
  if (!process.env.BREVO_API_KEY || !process.env.SENDER_EMAIL || !to.length) {
    console.error("Missing BREVO_API_KEY, SENDER_EMAIL or TO_EMAIL");
    return json(500, { error: "Not configured" });
  }

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { email: process.env.SENDER_EMAIL, name: process.env.SENDER_NAME || "Golden Holistic Care Website" },
      to,
      replyTo: { email: f.email, name: f.name },
      subject: form.subject(f).slice(0, 200),
      htmlContent,
      textContent,
      tags: [`website-${payload.formType}`],
    }),
  });

  if (!res.ok) {
    // Log status only; never log the submission body.
    console.error("Brevo send failed", res.status);
    return json(502, { error: "Send failed" });
  }
  return json(200, { ok: true });
};
