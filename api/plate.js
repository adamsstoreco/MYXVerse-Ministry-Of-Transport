// /api/plate - same plate logic as the Discord bot (index.js), for the website staff area.
// Env (Vercel): ROBLOX_API_KEY, UNIVERSE_ID, LOG_CHANNEL_ID, DISCORD_BOT_TOKEN, STAFF_PW_CHANNEL_ID
const crypto = require("crypto");

const { ROBLOX_API_KEY, UNIVERSE_ID, LOG_CHANNEL_ID, DISCORD_BOT_TOKEN, STAFF_PW_CHANNEL_ID } = process.env;

const PLATE_STORE = "CustomPlates";
const INDEX_STORE = "CustomPlatesIndex";
const MAX_PLATE_LENGTH = 20;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const BASE = `https://apis.roblox.com/datastores/v1/universes/${UNIVERSE_ID}/standard-datastores/datastore/entries/entry`;

// ---------- staff code check (same rule as api/staff.js: last word of the latest message) ----------
const sha = (v) => crypto.createHash("sha256").update(String(v)).digest();

let cache = { v: "", t: 0 };
async function currentPassword() {
  if (Date.now() - cache.t < 30000) return cache.v;
  const r = await fetch(`https://discord.com/api/v10/channels/${STAFF_PW_CHANNEL_ID}/messages?limit=1`, {
    headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
  });
  if (!r.ok) throw new Error("discord " + r.status);
  const list = await r.json();
  const raw = list[0] && list[0].content ? list[0].content : "";
  const token = raw.replace(/[`*]/g, " ").trim().split(/\s+/).pop() || "";
  cache = { v: token, t: Date.now() };
  return token;
}

async function codeIsValid(input) {
  const given = String(input || "").trim();
  const current = await currentPassword();
  return given.length >= 6 && current.length >= 6 && crypto.timingSafeEqual(sha(given), sha(current));
}

// best-effort rate limit (per serverless instance only)
const fails = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (fails.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  fails.set(ip, arr);
  return arr.length >= 8;
}

// ---------- Roblox DataStore ----------
const u = (store, key) => `${BASE}?${new URLSearchParams({ datastoreName: store, entryKey: key })}`;

async function dsGet(store, key) {
  const r = await fetch(u(store, key), { headers: { "x-api-key": ROBLOX_API_KEY } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GET ${store}/${key} ${r.status}`);
  return r.json();
}
async function dsSet(store, key, value) {
  const r = await fetch(u(store, key), {
    method: "POST",
    headers: { "x-api-key": ROBLOX_API_KEY, "content-type": "application/json" },
    body: JSON.stringify(value),
  });
  if (!r.ok) throw new Error(`SET ${store}/${key} ${r.status}`);
}
async function dsDelete(store, key) {
  const r = await fetch(u(store, key), { method: "DELETE", headers: { "x-api-key": ROBLOX_API_KEY } });
  if (!r.ok && r.status !== 404) throw new Error(`DELETE ${store}/${key} ${r.status}`);
}

// ---------- helpers ----------
const describePlate = (d) =>
  !d ? "None" : d.plate ? "`" + String(d.plate).replace(/`/g, "") + "`"
  : d.prefix ? "`" + String(d.prefix).replace(/`/g, "") + "` + random number" : "None";
const clip = (t, max = 1000) => { const s = String(t || "None"); return s.length > max ? s.slice(0, max - 3) + "..." : s; };
const len = (s) => [...s].length;

async function robloxName(id) {
  try {
    const r = await fetch(`https://users.roblox.com/v1/users/${id}`);
    return r.ok ? (await r.json()).name || null : null;
  } catch { return null; }
}
async function robloxAvatar(id) {
  try {
    const r = await fetch(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png&isCircular=false`);
    return r.ok ? (await r.json()).data?.[0]?.imageUrl || null : null;
  } catch { return null; }
}

// returns true if the log was posted
async function sendLog(i) {
  if (!LOG_CHANNEL_ID) return false;
  try {
    const [name, avatar, staffRbx] = await Promise.all([
      robloxName(i.userId), robloxAvatar(i.userId), i.staffRobloxId ? robloxName(i.staffRobloxId) : null,
    ]);
    const unix = Math.floor(Date.now() / 1000);
    const target = name ? `**${name}**` : `user ID **${i.userId}**`;
    const staffText =
      `${clip(i.staffName, 40)} (via Website)` +
      (i.staffRobloxId
        ? staffRbx ? `\nRoblox: [${staffRbx}](https://www.roblox.com/users/${i.staffRobloxId}/profile)\nID: \`${i.staffRobloxId}\``
                   : `\nRoblox ID: \`${i.staffRobloxId}\``
        : "");
    const embed = {
      color: i.color,
      author: { name: `Executed by ${clip(i.staffName, 40)} (Website)` },
      title: i.title,
      description: i.summary(target),
      fields: [
        { name: "Staff Member", value: staffText, inline: true },
        { name: "Player", value: name ? `[${name}](https://www.roblox.com/users/${i.userId}/profile)\nID: \`${i.userId}\`` : `ID: \`${i.userId}\``, inline: true },
        { name: "Action", value: i.action, inline: true },
        { name: "Previous Plate", value: clip(i.oldValue), inline: true },
        { name: "New Plate", value: clip(i.newValue), inline: true },
        { name: i.extraLabel, value: clip(i.extraValue), inline: true },
        { name: "Date & Time", value: `<t:${unix}:F> (<t:${unix}:R>)`, inline: false },
      ],
      footer: { text: `Case PL-${Date.now().toString(36).toUpperCase()} • Plate Management System • Website` },
      timestamp: new Date().toISOString(),
    };
    if (avatar) embed.thumbnail = { url: avatar };
    const r = await fetch(`https://discord.com/api/v10/channels/${LOG_CHANNEL_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
    });
    return r.ok;
  } catch (e) {
    console.error("log failed:", e.message);
    return false;
  }
}

// ---------- handler ----------
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ message: "Method not allowed." });

  const missing = ["ROBLOX_API_KEY", "UNIVERSE_ID", "DISCORD_BOT_TOKEN", "STAFF_PW_CHANNEL_ID"].filter((n) => !process.env[n]);
  if (missing.length) return res.status(503).json({ message: "Server is not configured: " + missing.join(", ") });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ message: "Too many attempts. Try again in a few minutes." });

  const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const str = (v) => (typeof v === "string" ? v.trim() : "");

  try {
    if (!(await codeIsValid(str(b.password)))) {
      fails.get(ip).push(Date.now());
      await new Promise((r) => setTimeout(r, 400));
      return res.status(401).json({ message: "Incorrect or expired code." });
    }

    const userId = str(b.playerId);
    const staffName = str(b.staffName).slice(0, 40);
    if (!staffName) return res.status(400).json({ message: "Enter your name for the audit log." });
    if (!/^\d{1,20}$/.test(userId)) return res.status(400).json({ message: "The Roblox ID must contain numbers only." });

    const old = await dsGet(PLATE_STORE, userId);
    const base = { staffName, userId, color: 0xf1c40f };

    if (b.action === "setplate") {
      const plate = str(b.plate).toUpperCase();
      const staffRobloxId = str(b.staffId);
      const amount = Number(b.amount);
      if (!/^\d{1,20}$/.test(staffRobloxId)) return res.status(400).json({ message: "The staff Roblox ID must contain numbers only." });
      if (!(amount > 0)) return res.status(400).json({ message: "Enter a valid amount." });
      if (!["RM", "ROBUX"].includes(b.currency)) return res.status(400).json({ message: "Invalid currency." });
      if (b.currency === "ROBUX" && !Number.isInteger(amount)) return res.status(400).json({ message: "The Robux amount must be a whole number." });
      if (len(plate) < 1 || len(plate) > MAX_PLATE_LENGTH) return res.status(400).json({ message: `The plate must be between 1 and ${MAX_PLATE_LENGTH} characters.` });

      const taken = await dsGet(INDEX_STORE, plate);
      if (taken && String(taken.userId) !== userId)
        return res.status(409).json({ message: `The plate ${plate} is already assigned to user ID ${taken.userId}.` });

      if (old && old.plate) await dsDelete(INDEX_STORE, old.plate);
      await dsSet(PLATE_STORE, userId, { plate });
      await dsSet(INDEX_STORE, plate, { userId: Number(userId) });

      const logged = await sendLog({
        ...base, staffRobloxId, title: "Custom Plate Assigned", action: "Set Plate",
        summary: (t) => `${staffName} assigned a custom plate to ${t} (via website).`,
        oldValue: describePlate(old), newValue: describePlate({ plate }),
        extraLabel: "Payment", extraValue: b.currency === "RM" ? `RM ${amount.toFixed(2)}` : `${amount} Robux`,
      });
      return res.status(200).json({ message: `Done. User ID ${userId} now has the plate ${plate}.` + (logged ? "" : " (Warning: audit log was not sent.)") });
    }

    if (b.action === "setprefix") {
      const prefix = str(b.prefix).toUpperCase();
      if (len(prefix) < 1 || len(prefix) > MAX_PLATE_LENGTH) return res.status(400).json({ message: `The prefix must be between 1 and ${MAX_PLATE_LENGTH} characters.` });

      if (old && old.plate) await dsDelete(INDEX_STORE, old.plate);
      await dsSet(PLATE_STORE, userId, { prefix });

      const logged = await sendLog({
        ...base, title: "Prefix Plate Assigned", action: "Set Prefix",
        summary: (t) => `${staffName} assigned a prefix plate to ${t} (via website).`,
        oldValue: describePlate(old), newValue: describePlate({ prefix }),
        extraLabel: "Payment", extraValue: str(b.payment).slice(0, 60) || "Not recorded",
      });
      return res.status(200).json({ message: `Done. User ID ${userId} now has the prefix ${prefix} with a random number.` + (logged ? "" : " (Warning: audit log was not sent.)") });
    }

    if (b.action === "removeplate") {
      if (old && old.plate) await dsDelete(INDEX_STORE, old.plate);
      await dsDelete(PLATE_STORE, userId);

      const logged = await sendLog({
        ...base, color: 0xe74c3c, title: "Custom Plate Removed", action: "Remove Plate",
        summary: (t) => `${staffName} removed the custom plate from ${t} (via website).`,
        oldValue: describePlate(old), newValue: "None",
        extraLabel: "Reason", extraValue: str(b.reason).slice(0, 200) || "Not provided",
      });
      return res.status(200).json({ message: `Done. The custom plate for user ID ${userId} has been removed.` + (logged ? "" : " (Warning: audit log was not sent.)") });
    }

    return res.status(400).json({ message: "Unknown action." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "An error occurred. Check the Vercel function logs." });
  }
};
