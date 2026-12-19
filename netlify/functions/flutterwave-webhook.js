// Receives Flutterwave's "charge.completed" webhook, re-checks the payment with Flutterwave,
// then emails the payer a ticket with a QR code.
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const QRCode = require("qrcode");
const path = require("path");
const fs = require("fs");

// Keep this in sync with the tiers in public/index.html (same order!). null = any amount accepted.
const TIERS = [
  { status: "Member", price: 5000 },
  { status: "Distributor", price: 10000 },
  { status: "Manager", price: 20000 },
  { status: "Senior Manager", price: 30000 },
  { status: "Executive Manager", price: 50000 },
  { status: "Director", price: 100000 },
  { status: "World-Team", price: null }
];

const env = (k, d) => process.env[k] || d;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const naira = (n) => "₦" + Number(n).toLocaleString("en-NG");

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Flutterwave v3 sends your secret hash as-is in the "verif-hash" header.
// (This project uses the v3 API. v4 accounts use a different header and verify call.)
function webhookIsGenuine(headers) {
  const secretHash = process.env.FLW_SECRET_HASH || "";
  if (!secretHash) return false; // never accept webhooks if no secret hash is configured
  return safeEqual(headers["verif-hash"] || "", secretHash);
}

// The QR code holds "reference.signature". A scanner can recompute the signature to spot fake tickets.
function ticketCode(reference) {
  const sig = crypto.createHmac("sha256", env("TICKET_SECRET", "change-me")).update(reference).digest("hex").slice(0, 12);
  return reference + "." + sig;
}

function mailer() {
  return nodemailer.createTransport({
    host: env("SMTP_HOST", "smtp.gmail.com"),
    port: Number(env("SMTP_PORT", "465")),
    secure: Number(env("SMTP_PORT", "465")) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

function readLogo() {
  const candidates = [
    path.join(__dirname, "logo.png"),
    path.join(process.env.LAMBDA_TASK_ROOT || "", "netlify", "functions", "logo.png"),
    path.join(process.cwd(), "netlify", "functions", "logo.png")
  ];
  for (const p of candidates) {
    try { return fs.readFileSync(p); } catch (e) { /* try next */ }
  }
  return null; // email still goes out without the logo
}

// Never trust the webhook body alone: ask Flutterwave directly whether this payment really succeeded.
async function verifyWithFlutterwave(id) {
  const r = await fetch("https://api.flutterwave.com/v3/transactions/" + encodeURIComponent(id) + "/verify", {
    headers: { Authorization: "Bearer " + process.env.FLW_SECRET_KEY, "Content-Type": "application/json" }
  });
  const j = await r.json();
  if (j.status !== "success" || !j.data || String(j.data.status).toLowerCase() !== "successful") {
    throw new Error("Flutterwave did not confirm this payment");
  }
  return j.data;
}

function ticketHtml(t, hasLogo) {
  return `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border:1px solid #e3e4e0;border-radius:14px;overflow:hidden">
<div style="background:#ffffff;padding:20px 24px;border-bottom:4px solid #FCA403">
${hasLogo ? '<img src="cid:brandlogo" width="180" alt="Orchestra" style="display:block;margin-bottom:14px">' : ""}
<div style="font-size:13px;color:#5f625f">Your ticket</div>
<div style="font-size:22px;font-weight:bold;color:#111">${esc(t.event)}</div>
</div>
<div style="padding:24px">
<p style="margin:0 0 16px">Hi ${esc(t.name)}, your payment was received. Show this QR code at entry.</p>
<div style="text-align:center;margin:8px 0 20px"><img src="cid:ticketqr" width="220" height="220" alt="Ticket QR code"></div>
<table style="width:100%;font-size:14px;border-collapse:collapse">
<tr><td style="padding:6px 0;color:#5f625f">Name</td><td style="text-align:right"><b>${esc(t.name)}</b></td></tr>
<tr><td style="padding:6px 0;color:#5f625f">Status</td><td style="text-align:right"><b>${esc(t.status)}</b></td></tr>
<tr><td style="padding:6px 0;color:#5f625f">Date</td><td style="text-align:right"><b>${esc(t.date)}</b></td></tr>
<tr><td style="padding:6px 0;color:#5f625f">Venue</td><td style="text-align:right"><b>${esc(t.venue)}</b></td></tr>
<tr><td style="padding:6px 0;color:#5f625f">Amount paid</td><td style="text-align:right"><b>${esc(naira(t.amount))}</b></td></tr>
<tr><td style="padding:6px 0;color:#5f625f">Reference</td><td style="text-align:right"><b>${esc(t.reference)}</b></td></tr>
</table>
<p style="font-size:12px;color:#5f625f;margin:20px 0 0">Keep this email. Each ticket is valid for one person. Questions? Write to ${esc(env("SUPPORT_EMAIL", "support.orchestra.team@gmail.com"))}.</p>
</div></div>`;
}

// Works out which tier the payer chose. Uses the "meta" we sent from the page;
// falls back to the tier number we put inside the reference (ORC-T3-...).
function tierFromTx(tx) {
  const meta = (tx.meta && typeof tx.meta === "object" && !Array.isArray(tx.meta)) ? tx.meta : {};
  if (meta.status) {
    const byName = TIERS.find((t) => t.status === meta.status);
    if (byName) return byName;
  }
  const m = /^ORC-T(\d+)-/.exec(String(tx.tx_ref || ""));
  return m ? TIERS[Number(m[1])] : undefined;
}

async function handleSuccess(eventData) {
  const tx = await verifyWithFlutterwave(eventData.id);
  const meta = (tx.meta && typeof tx.meta === "object" && !Array.isArray(tx.meta)) ? tx.meta : {};

  const reference = tx.tx_ref;
  const amount = Number(tx.amount);
  const tier = tierFromTx(tx);
  const status = tier ? tier.status : (meta.status || "Unknown");
  const name = meta.customer_name || (tx.customer && tx.customer.name) || "Guest";
  const email = tx.customer && tx.customer.email;
  const expected = tier ? tier.price : undefined;
  const organizer = env("ORGANIZER_EMAIL", process.env.SMTP_USER);
  const from = env("FROM_EMAIL", "Orchestra Support <" + process.env.SMTP_USER + ">");
  const event = env("EVENT_NAME", "Orchestrate to Dominate 2.0: Going Beyond Award Ceremony");
  const date = env("EVENT_DATE", "Tuesday, 9 February 2027");
  const venue = env("EVENT_VENUE", "Ibadan City (exact location to be announced)");
  const transport = mailer();

  // The payment must be in Naira, tied to a real tier, and at least the tier price
  // (stops people editing the price in their browser).
  if (tx.currency !== "NGN" || !tier || (expected !== null && amount < expected) || !email) {
    await transport.sendMail({
      from, to: organizer,
      subject: "Payment needs review: " + reference,
      text: `No ticket was sent.\nReference: ${reference}\nName: ${name}\nEmail: ${email}\nStatus claimed: ${status}\nPaid: ${amount} ${tx.currency}\nExpected: ${!tier ? "unknown status" : expected === null ? "any amount" : naira(expected)}`
    });
    return;
  }

  const qr = await QRCode.toBuffer(ticketCode(reference), { width: 440, margin: 2 });
  const logo = readLogo();
  const attachments = [{ filename: "ticket-qr.png", content: qr, cid: "ticketqr" }];
  if (logo) attachments.push({ filename: "logo.png", content: logo, cid: "brandlogo" });

  await transport.sendMail({
    from, to: email, bcc: organizer,
    subject: `Your ticket for ${event}`,
    html: ticketHtml({ event, name, status, amount, reference, date, venue }, !!logo),
    attachments
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method not allowed" };
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  if (!webhookIsGenuine(event.headers || {})) return { statusCode: 401, body: "Invalid signature" };

  let payload;
  try { payload = JSON.parse(raw); } catch (e) { return { statusCode: 400, body: "Bad JSON" }; }

  if (payload.event !== "charge.completed") return { statusCode: 200, body: "Ignored" };
  const data = payload.data || {};
  // Flutterwave also sends charge.completed for failed attempts, so check the status.
  if (String(data.status).toLowerCase() !== "successful") return { statusCode: 200, body: "Not successful" };

  try {
    await handleSuccess(data);
  } catch (e) {
    console.error("Ticket email failed:", e);
    return { statusCode: 500, body: "Failed" }; // Flutterwave can retry
  }
  return { statusCode: 200, body: "OK" };
};
