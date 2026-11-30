/**
 * New Build questionnaire -> Monday board "New Build Intake" (18442081527).
 *
 * Called by /intake/new-build right after the Apps Script has filed the
 * answers and uploads in Drive. One item per submission, status "New".
 * The headline answers get their own columns so the board is scannable; the
 * full questionnaire goes in "All answers".
 *
 * Env vars:
 *   MONDAY_API_TOKEN = required (shared with the other forms)
 */

const MONDAY_API_URL = "https://api.monday.com/v2";
const BOARD_ID = "18442081527";
const GROUP_ID = "topics";

// Board 18442081527 column ids.
const COL = {
  status: "color_mm9kxme4",
  email: "email_mm9kqs9e",
  phone: "phone_mm9k2cw9",
  address: "text_mm9km839",
  parcel: "text_mm9kp3fh",
  sqft: "numeric_mm9kmz93",
  beds: "text_mm9kggjn",
  baths: "text_mm9kmxr",
  stories: "text_mm9k3zrk",
  garage: "text_mm9knp2y",
  buildings: "long_text_mm9kvbf6",
  style: "text_mm9kqqtx",
  budget: "text_mm9kxxw2",
  permit: "text_mm9kvbq8",
  folder: "link_mm9k1p1f",
  answers: "long_text_mm9k8b1m",
  ref: "text_mm9kab6m",
};

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  const token = process.env.MONDAY_API_TOKEN;
  if (!token) return json(500, { error: "Server is missing MONDAY_API_TOKEN." });

  let d;
  try { d = JSON.parse(event.body || "{}"); }
  catch { return json(400, { error: "Invalid submission." }); }

  const name = str(d.name, 120);
  const email = str(d.email, 200);
  if (!name || !email.includes("@")) return json(400, { error: "Name and email are required." });

  const address = str(d.address, 200);
  const cols = { [COL.status]: { label: "New" } };
  cols[COL.email] = { email, text: email };
  const phone = str(d.phone, 40).replace(/[^0-9+]/g, "");
  if (phone.length >= 7) cols[COL.phone] = { phone, countryShortName: "US" };
  text(cols, COL.address, address);
  text(cols, COL.parcel, d.parcel);
  const sqft = Number(String(d.sqft || "").replace(/[^0-9.]/g, ""));
  if (sqft > 0) cols[COL.sqft] = String(sqft);
  text(cols, COL.beds, d.beds);
  text(cols, COL.baths, d.baths);
  text(cols, COL.stories, d.stories);
  text(cols, COL.garage, d.garage);
  text(cols, COL.style, d.style);
  text(cols, COL.budget, d.budget);
  text(cols, COL.permit, d.permit);
  text(cols, COL.ref, d.sid);
  long(cols, COL.buildings, d.buildings);
  long(cols, COL.answers, d.answers);
  const folder = String(d.folderUrl || "");
  if (/^https:\/\/(drive|docs)\.google\.com\//.test(folder)) cols[COL.folder] = { url: folder, text: "Drive folder" };

  const itemName = address ? `${name} — ${address}` : name;
  let out = await createItem(token, itemName, cols);
  let id = out && out.data && out.data.create_item && out.data.create_item.id;

  // A malformed phone or email can make Monday reject the whole item. Never
  // lose the submission over that: retry without those two columns.
  if (!id) {
    console.error("create_item failed, retrying without phone/email:", JSON.stringify((out && out.errors) || out).slice(0, 400));
    delete cols[COL.phone]; delete cols[COL.email];
    cols[COL.answers] = { text: `Email: ${email}\nPhone: ${str(d.phone, 40)}\n\n${str(d.answers, 9000)}` };
    out = await createItem(token, itemName, cols);
    id = out && out.data && out.data.create_item && out.data.create_item.id;
  }
  if (!id) {
    console.error("create_item failed:", JSON.stringify((out && out.errors) || out).slice(0, 400));
    return json(502, { error: "Monday rejected the submission." });
  }
  return json(200, { ok: true, itemId: id });
};

function str(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }
function text(cols, id, v) { const s = str(v, 250).replace(/\s*\n\s*/g, " "); if (s) cols[id] = s; }
function long(cols, id, v) { const s = str(v, 9500); if (s) cols[id] = { text: s }; }

async function createItem(token, itemName, columnValues) {
  try {
    const res = await fetch(MONDAY_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: token, "API-Version": "2024-01" },
      body: JSON.stringify({
        query: `mutation ($board: ID!, $group: String!, $name: String!, $cols: JSON!) {
          create_item (board_id: $board, group_id: $group, item_name: $name, column_values: $cols) { id }
        }`,
        variables: { board: BOARD_ID, group: GROUP_ID, name: itemName.slice(0, 255), cols: JSON.stringify(columnValues) },
      }),
    });
    return await res.json();
  } catch (err) {
    return { errors: [{ message: String(err && err.message) }] };
  }
}

function json(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
}
