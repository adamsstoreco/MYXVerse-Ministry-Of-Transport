// Vercel serverless function: POST /api/staff  { "password": "..." }
//
// The access code is the LATEST message in a private Discord channel
// (posted weekly by the bot, see weekly-password.js). Staff-only content lives
// in this file, on the server, so it is never shipped inside the public HTML.
//
// Vercel env vars needed (Project > Settings > Environment Variables):
//   DISCORD_BOT_TOKEN     the MOT bot token (never put it in index.html)
//   STAFF_PW_CHANNEL_ID   ID of the private channel where the code is posted

const crypto = require('crypto');

// ---- Edit staff-only content here. Leave url '' to show a card without a link. ----
const STAFF_ITEMS = [
  {
    title: { en: 'Staff Handbook', ms: 'Buku Panduan Staf' },
    desc: { en: 'Rules, duties and conduct for MOT officers.', ms: 'Peraturan, tugas dan tatatertib pegawai MOT.' },
    url: ''
  },
  {
    title: { en: 'Duty Roster', ms: 'Jadual Tugas' },
    desc: { en: 'Weekly duty schedule and shift assignments.', ms: 'Jadual tugas mingguan dan pembahagian syif.' },
    url: ''
  },
  {
    title: { en: 'SOP & Procedures', ms: 'SOP & Prosedur' },
    desc: { en: 'Standard operating procedures for registration and enforcement.', ms: 'Prosedur operasi standard untuk pendaftaran dan penguatkuasaan.' },
    url: ''
  },
  {
    title: { en: 'Internal Report Form', ms: 'Borang Laporan Dalaman' },
    desc: { en: 'Submit incident and activity reports to management.', ms: 'Hantar laporan insiden dan aktiviti kepada pengurusan.' },
    url: ''
  }
];

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// Best-effort brute-force limit: 8 wrong tries per 5 minutes per IP (per warm instance).
const fails = new Map();
const WINDOW = 5 * 60 * 1000;
const MAX_FAILS = 8;
function tooMany(ip) {
  const now = Date.now();
  const arr = (fails.get(ip) || []).filter((t) => now - t < WINDOW);
  fails.set(ip, arr);
  return arr.length >= MAX_FAILS;
}
function addFail(ip) {
  const arr = fails.get(ip) || [];
  arr.push(Date.now());
  fails.set(ip, arr);
  if (fails.size > 5000) fails.clear();
}

// Read the latest message in the password channel (cached 30s).
let cache = { v: '', t: 0 };
async function currentPassword() {
  if (Date.now() - cache.t < 30000) return cache.v;
  const r = await fetch(
    `https://discord.com/api/v10/channels/${process.env.STAFF_PW_CHANNEL_ID}/messages?limit=1`,
    { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } }
  );
  if (!r.ok) throw new Error('discord ' + r.status);
  const list = await r.json();
  const raw = list[0] && list[0].content ? list[0].content : '';
  // The code is the last word of the message, e.g. "Staff portal code: `3F9A-B2C1-7D0E`"
  const token = raw.replace(/[`*]/g, ' ').trim().split(/\s+/).pop() || '';
  cache = { v: token, t: Date.now() };
  return token;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!process.env.DISCORD_BOT_TOKEN || !process.env.STAFF_PW_CHANNEL_ID) {
    return res.status(500).json({ error: 'not_configured' });
  }

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ error: 'rate' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  const given = String((body && body.password) || '').trim();

  let current;
  try {
    current = await currentPassword();
  } catch (e) {
    return res.status(502).json({ error: 'upstream' });
  }

  // Both must be non-trivial: an empty channel message must never match an empty guess.
  if (given.length < 6 || current.length < 6 || !same(given, current)) {
    addFail(ip);
    await new Promise((r) => setTimeout(r, 400));
    return res.status(401).json({ error: 'denied' });
  }

  return res.status(200).json({ items: STAFF_ITEMS });
};
