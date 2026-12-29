// What happens after someone submits the ADU property check on sokodevelopmentaz.com
// (/adus, /casitas and /design-your-adu). Reached there as /api/adu-next.
//   kind "visit"  = they asked for a site visit time (pending our approval)
//   kind "booked" = they booked a call on Calendly (Calendly sends its own confirmation)
//   kind "design" = they finished the "Design your ADU" tool
// Each one adds a note to their Monday lead and emails Kris. Visits and designs also email the customer.
//
// Env vars (already set for qualify.js): MONDAY_API_TOKEN, RESEND_API_KEY, FROM_EMAIL, LEAD_NOTIFY_EMAIL
const { valid } = require("./lib/adu-lead-token");

const NOTIFY = "kris@sokodesigns.com";
const WINDOWS = { morning: "Morning, 8 to 11 AM", midday: "Midday, 11 AM to 2 PM", afternoon: "Afternoon, 2 to 5 PM" };
const PHONE = "480-660-3133";

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  let d;
  try { d = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Invalid submission." }); }

  const lead = d.lead || {};
  const id = String(lead.id || ""), email = String(lead.email || "").trim();
  if (!/^\d+$/.test(id) || !valid(id, email, lead.sig)) return json(403, { error: "Please submit the property check again." });
  const name = clean(lead.name, 80) || "there", phone = clean(lead.phone, 40), address = clean(lead.address, 200);
  const first = name.split(" ")[0];
  const who = [`Name: ${name}`, `Phone: ${phone}`, `Email: ${email}`, `Property: ${address}`];

  let subject, lines, customer = null, picture = null;

  if (d.kind === "visit") {
    const day = niceDay(d.day), window = WINDOWS[d.window];
    if (!day || !window) return json(400, { error: "Please pick a day and a time window." });
    const note = clean(d.note, 500);
    subject = `Site visit requested: ${name}, ${day}`;
    lines = ["🏠 SITE VISIT REQUESTED: PENDING YOUR TIME APPROVAL", `Day: ${day}`, `Time: ${window}`, note ? `Note: ${note}` : null, "", ...who, "",
      "They were told this time is NOT confirmed until SOKO contacts them. Reply to the customer to confirm or offer another time."];
    customer = {
      subject: "Your free site visit request: pending time approval",
      html: `<p>Hi ${esc(first)},</p><p>Thanks for asking us out to see your property. Here is the time you requested:</p>
        <p style="background:#F0F4F4;padding:14px 18px;border-left:3px solid #4A7C7E"><strong>${esc(day)}</strong><br>${esc(window)}<br>${esc(address)}</p>
        <p><strong>Pending time approval.</strong> This time isn't confirmed yet. We need to make sure it fits our schedule, and we'll contact you to confirm it or offer the closest time we have.</p>
        <p>Need to change something? Reply to this email or call ${PHONE}.</p>`,
    };
  } else if (d.kind === "booked") {
    subject = `Call booked: ${name}`;
    lines = ["📅 CALL BOOKED on Calendly, right after the property check. The date and time are in your Calendly email.", "", ...who];
  } else if (d.kind === "design") {
    const picks = (Array.isArray(d.picks) ? d.picks : []).slice(0, 30)
      .map((p) => Array.isArray(p) ? [clean(p[0], 40), clean(p[1], 300)] : null).filter((p) => p && p[0] && p[1]);
    if (!picks.length) return json(400, { error: "The design came through empty. Please try again." });
    picture = jpeg(d.picture);
    subject = `ADU design: ${name}`;
    lines = ["🎨 ADU DESIGN from the Design Your ADU tool", ...picks.map(([k, v]) => `${k}: ${v}`), "", ...who];
    customer = {
      subject: "Your ADU design from SOKO Development",
      html: `<p>Hi ${esc(first)},</p><p>Here is the space you designed.${picture ? " Your picture is attached." : ""}</p>
        <table style="border-collapse:collapse;width:100%">${picks.map(([k, v]) => `<tr><td style="padding:7px 10px 7px 0;color:#5A6B6B;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:7px 0">${linked(esc(v))}</td></tr>`).join("")}</table>
        <p>This is a concept to start the conversation, not a construction drawing. Size, layout and price are confirmed for your lot during design.</p>
        <p>Want to go through it together? <a href="https://calendly.com/kris-sokodesigns/30min">Book a call</a> or call ${PHONE}.</p>`,
    };
  } else return json(400, { error: "Unknown request." });

  const text = lines.filter((l) => l !== null).join("\n");
  const [noted, told] = await Promise.all([
    addNote(id, text, picture).catch((e) => { console.error("Monday note failed:", e.message); return false; }),
    send({ to: process.env.LEAD_NOTIFY_EMAIL || NOTIFY, subject, html: `<p>${linked(esc(text)).replace(/\n/g, "<br>")}</p>`, picture, replyTo: email }),
  ]);
  // Only tell the customer it worked if SOKO actually received it somewhere.
  if (!noted && !told) return json(502, { error: `We couldn't send that. Please call ${PHONE}.` });
  const emailed = customer ? await send({ to: email, subject: customer.subject, html: customer.html, picture }) : false;
  return json(200, { ok: true, emailed });
};

async function addNote(itemId, text, picture) {
  const token = process.env.MONDAY_API_TOKEN;
  const res = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: token, "API-Version": "2024-01" },
    body: JSON.stringify({ query: "mutation ($id: ID!, $body: String!) { create_update (item_id: $id, body: $body) { id } }", variables: { id: itemId, body: esc(text).replace(/\n/g, "<br>") } }),
  });
  const out = await res.json();
  const update = out && out.data && out.data.create_update && out.data.create_update.id;
  if (!update) throw new Error(JSON.stringify(out.errors || out).slice(0, 300));
  if (picture) {
    try {
      const form = new FormData();
      form.append("query", `mutation ($file: File!) { add_file_to_update (update_id: ${Number(update)}, file: $file) { id } }`);
      form.append("variables[file]", new Blob([picture], { type: "image/jpeg" }), "adu-design.jpg");
      const r = await fetch("https://api.monday.com/v2/file", { method: "POST", headers: { Authorization: token }, body: form });
      const j = await r.json();
      if (j.errors) console.error("Monday picture failed:", JSON.stringify(j.errors).slice(0, 300));
    } catch (e) { console.error("Monday picture failed:", e.message); }
  }
  return true;
}

async function send({ to, subject, html, picture, replyTo }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.error("Missing RESEND_API_KEY"); return false; }
  const from = process.env.FROM_EMAIL || "SOKO Designs <kris@sokodesigns.com>";
  const addr = (from.match(/<([^>]+)>/) || [])[1] || from;
  const payload = {
    from: `SOKO Development <${addr}>`, to: [to], subject: subject.replace(/[\r\n]+/g, " ").slice(0, 180), reply_to: replyTo || NOTIFY,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1A1A1A;line-height:1.6;font-size:15px">
      <div style="background:#4A7C7E;color:#fff;padding:18px 24px;font-family:Georgia,serif;font-size:22px;font-weight:bold">SOKO Development</div>
      <div style="border:1px solid #E3DED3;border-top:none;padding:22px 24px">${html}</div>
      <p style="font-size:11px;color:#8A877F;padding:0 24px">SOKO Development LLC, Arizona ROC 369315</p></div>`,
  };
  if (picture) payload.attachments = [{ filename: "adu-design.jpg", content: picture.toString("base64") }];
  try {
    const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(payload) });
    if (!res.ok) console.error("Resend error:", res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) { console.error("Resend error:", e.message); return false; }
}

// "2027-01-05" -> "Tuesday, January 5". Weekdays only, from tomorrow to 60 days out (Phoenix time).
function niceDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return "";
  const t = Date.parse(s + "T12:00:00Z");
  if (!t || new Date(t).toISOString().slice(0, 10) !== s) return "";
  const today = Date.parse(new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 10) + "T12:00:00Z");
  const ahead = (t - today) / 864e5, dow = new Date(t).getUTCDay();
  if (ahead < 1 || ahead > 60 || dow === 0 || dow === 6) return "";
  return new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}
function jpeg(s) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ""));
  if (!m || m[1].length > 3000000) return null;
  const b = Buffer.from(m[1], "base64");
  return b[0] === 0xff && b[1] === 0xd8 ? b : null;
}
// Only our own design links become clickable.
function linked(s) { return s.replace(/https:\/\/sokodevelopmentaz\.com\/design-your-adu#d=[0-9a-z]+/g, (u) => `<a href="${u}">${u}</a>`); }
function clean(s, n) { return String(s == null ? "" : s).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n); }
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function json(statusCode, obj) { return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) }; }
