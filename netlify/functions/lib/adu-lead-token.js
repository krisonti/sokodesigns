// Signs an ADU lead so follow-up steps (visit request, design tool) can only touch
// the lead that person just created, and can only email the address on that lead.
const crypto = require("crypto");
function sign(id, email) {
  const key = process.env.MONDAY_API_TOKEN;
  if (!key) return "";
  return crypto.createHmac("sha256", key).update(`adu-next|${id}|${String(email).trim().toLowerCase()}`).digest("hex");
}
function valid(id, email, sig) {
  const want = Buffer.from(sign(id, email)), got = Buffer.from(String(sig || ""));
  return want.length > 0 && want.length === got.length && crypto.timingSafeEqual(want, got);
}
module.exports = { sign, valid };
