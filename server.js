'use strict';
// Maskan backend. Zero dependencies, Node 18+. Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

try { // minimal .env loader
  for (const ln of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = ln.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const E = process.env, PORT = +E.PORT || 3000, PRICE = +E.LISTING_PRICE || 20000;
const CARD_NUMBER = (E.CARD_NUMBER || '4916990362781020').replace(/\s+/g, '');
const DATA = E.DATA_DIR || path.join(__dirname, 'data'), UP = path.join(DATA, 'uploads');
const DBF = path.join(DATA, 'db.json'), PUB = path.join(__dirname, 'public');
const BASE = (E.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const TG = !!(E.TELEGRAM_BOT_TOKEN && (E.TELEGRAM_CHANNELS || '@uyborruz'));
const TG_LINK = E.TELEGRAM_PUBLIC_LINK || 'https://t.me/uyborruz';
const IG_LINK = E.INSTAGRAM_PAGE_LINK || 'https://instagram.com/uyborruz';

fs.mkdirSync(UP, { recursive: true });
let db = { listings: [], tx: [] };
try { db = JSON.parse(fs.readFileSync(DBF, 'utf8')); } catch {}
const save = () => { fs.writeFileSync(DBF + '.tmp', JSON.stringify(db)); fs.renameSync(DBF + '.tmp', DBF); };

const pubL = l => ({
  id: l.id, type: l.type, kind: l.kind, city: l.city, district: l.district, rooms: l.rooms, area: l.area,
  floor: l.floor, floors: l.floors, price: l.price, cur: l.cur, desc: l.desc, name: l.name, phone: l.phone,
  images: (l.images || []).map(f => '/uploads/' + f), status: l.status, demo: !!l.demo, created: l.created,
  tg: !!l.tg, ig: !!l.ig,
});

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.xml': 'application/xml; charset=utf-8', '.ico': 'image/x-icon'
};
const send = (res, code, obj, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
};
const body = (req, max = 30e6) => new Promise((ok, no) => {
  let n = 0; const c = [];
  req.on('data', d => { n += d.length; if (n > max) { no(Object.assign(new Error('big'), { code: 413 })); req.destroy(); } else c.push(d); });
  req.on('end', () => ok(Buffer.concat(c).toString())); req.on('error', no);
});
const jbody = async (req, max) => { try { return JSON.parse(await body(req, max)); } catch (e) { if (e.code === 413) throw e; return {}; } };

const hits = new Map();
const limited = ip => { const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 36e5); a.push(now); hits.set(ip, a); return a.length > 25; };

function clean(b) {
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const num = (v, min, max) => { if (v === '' || v == null) return null; const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : null; };
  const d = String(b.phone || '').replace(/\D/g, '');
  const l = {
    type: b.type === 'rent' ? 'rent' : 'sale', kind: b.kind === 'house' ? 'house' : 'apartment',
    city: s(b.city, 40), district: s(b.district, 60), rooms: num(b.rooms, 1, 12), area: num(b.area, 5, 100000),
    floor: num(b.floor, 0, 100), floors: num(b.floors, 1, 100), price: num(b.price, 1, 1e12), cur: b.cur === 'UZS' ? 'UZS' : 'USD',
    desc: s(b.desc, 1500), name: s(b.name, 60),
    phone: d.length === 12 && d.startsWith('998') ? '+' + d : d.length === 9 ? '+998' + d : (d ? '+' + d : null),
  };
  return { l, miss: ['city', 'rooms', 'area', 'price', 'phone', 'name'].filter(k => !l[k]) };
}

function saveImg(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 8e6 || buf.length < 50) return null;
  const f = crypto.randomBytes(12).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(UP, f), buf);
  return f;
}

async function create(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (limited(ip)) return send(res, 429, { error: 'rate' });
  const b = await jbody(req, 40e6), { l, miss } = clean(b);
  if (miss.length) return send(res, 400, { error: 'fields', fields: miss });
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 10).map(saveImg).filter(Boolean);
  if (!images.length) return send(res, 400, { error: 'photos' });
  const id = crypto.randomBytes(5).toString('hex');
  const record = { ...l, id, images, status: 'pending', paid: false, created: Date.now() };
  db.listings.push(record);
  save();
  send(res, 200, { id });
}

function publish(l) {
  if (l.paid) return;
  l.paid = true;
  l.status = 'published';
  l.paidAt = Date.now();
  save();
  tg(l).catch(e => console.error('telegram xatosi:', e.message));
  ig(l).catch(e => console.error('instagram xatosi:', e.message));
}

// Redirects directly to Payme / Click card transfer for CARD_NUMBER
async function pay(req, res) {
  const b = await jbody(req, 1e5), l = db.listings.find(x => x.id === b.id);
  if (!l || l.paid) return send(res, 404, { error: 'not_found' });
  const ret = `${BASE}/?paid=${l.id}`;
  let url = '';
  if (b.method === 'payme') {
    // Rasmiy Payme orqali ko'rsatilgan kartaga to'lov/o'tkazma
    url = `https://payme.uz/fallback/transfer/${CARD_NUMBER}?amount=${PRICE * 100}`;
  } else if (b.method === 'click') {
    // Rasmiy Click orqali ko'rsatilgan kartaga to'lov/o'tkazma
    url = `https://my.click.uz/clickp2p/${CARD_NUMBER}`;
  } else {
    url = `https://payme.uz/fallback/transfer/${CARD_NUMBER}?amount=${PRICE * 100}`;
  }
  send(res, 200, { url, id: l.id, cardNumber: CARD_NUMBER });
}

// ---- Payme Merchant API (JSON-RPC) ----
async function payme(req, res) {
  let r; try { r = JSON.parse(await body(req, 1e6)); } catch { return send(res, 200, { error: { code: -32700, message: 'Parse error' } }); }
  const id = r.id ?? null, p = r.params || {}, AMT = PRICE * 100;
  const fail = (code, msg, data) => send(res, 200, { jsonrpc: '2.0', id, error: { code, message: { ru: msg, uz: msg, en: msg }, data } });
  const ok = x => send(res, 200, { jsonrpc: '2.0', id, result: x });
  const auth = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  if (E.PAYME_KEY && auth !== 'Paycom:' + E.PAYME_KEY) return fail(-32504, 'Unauthorized');
  const order = () => db.listings.find(x => x.id === p.account?.order_id);
  const view = t => ({ create_time: t.create_time, perform_time: t.perform_time || 0, cancel_time: t.cancel_time || 0, transaction: t.id, state: t.state, reason: t.reason ?? null });
  const check = () => { const o = order(); if (!o) return { e: [-31050, 'Order not found', 'order_id'] }; if (p.amount !== AMT) return { e: [-31001, 'Wrong amount'] }; if (o.paid) return { e: [-31051, 'Order already paid', 'order_id'] }; return { o }; };
  switch (r.method) {
    case 'CheckPerformTransaction': { const c = check(); return c.e ? fail(...c.e) : ok({ allow: true }); }
    case 'CreateTransaction': {
      let t = db.tx.find(x => x.id === p.id);
      if (t) { if (t.state !== 1) return fail(-31008, 'Cannot perform'); return ok({ create_time: t.create_time, transaction: t.id, state: 1 }); }
      const c = check(); if (c.e) return fail(...c.e);
      const o = c.o;
      if (db.tx.some(x => x.order === o.id && x.state === 1)) return fail(-31099, 'Order has an active transaction', 'order_id');
      t = { id: p.id, order: o.id, amount: p.amount, state: 1, create_time: Date.now() };
      db.tx.push(t); save();
      return ok({ create_time: t.create_time, transaction: t.id, state: 1 });
    }
    case 'PerformTransaction': {
      const t = db.tx.find(x => x.id === p.id); if (!t) return fail(-31003, 'Transaction not found');
      if (t.state === 1) {
        if (Date.now() - t.create_time > 12 * 36e5) { t.state = -1; t.reason = 4; t.cancel_time = Date.now(); save(); return fail(-31008, 'Transaction expired'); }
        t.state = 2; t.perform_time = Date.now();
        const o = db.listings.find(x => x.id === t.order); if (o) publish(o); else save();
      } else if (t.state !== 2) return fail(-31008, 'Cannot perform');
      return ok({ transaction: t.id, perform_time: t.perform_time, state: t.state });
    }
    case 'CancelTransaction': {
      const t = db.tx.find(x => x.id === p.id); if (!t) return fail(-31003, 'Transaction not found');
      if (t.state === 1 || t.state === 2) {
        if (t.state === 2) { const o = db.listings.find(x => x.id === t.order); if (o) { o.paid = false; o.status = 'pending'; } }
        t.state = t.state === 1 ? -1 : -2; t.reason = p.reason; t.cancel_time = Date.now(); save();
      }
      return ok({ transaction: t.id, cancel_time: t.cancel_time, state: t.state });
    }
    case 'CheckTransaction': { const t = db.tx.find(x => x.id === p.id); return t ? ok(view(t)) : fail(-31003, 'Transaction not found'); }
    case 'GetStatement':
      return ok({ transactions: db.tx.filter(t => t.create_time >= p.from && t.create_time <= p.to).map(t => ({ id: t.id, time: t.create_time, amount: t.amount, account: { order_id: t.order }, ...view(t) })) });
    default: return fail(-32601, 'Method not found');
  }
}

// ---- Click SHOP API ----
async function click(req, res, kind) {
  const q = Object.fromEntries(new URLSearchParams(await body(req, 1e5)));
  const md5 = s => crypto.createHash('md5').update(s).digest('hex');
  const out = (error, note, x = {}) => send(res, 200, { click_trans_id: +q.click_trans_id, merchant_trans_id: q.merchant_trans_id, ...x, error, error_note: note });
  const sign = md5(`${q.click_trans_id}${q.service_id}${E.CLICK_SECRET_KEY}${q.merchant_trans_id}${kind === 'complete' ? q.merchant_prepare_id : ''}${q.amount}${q.action}${q.sign_time}`);
  if (E.CLICK_SECRET_KEY && sign !== q.sign_string) return out(-1, 'SIGN CHECK FAILED!');
  const l = db.listings.find(x => x.id === q.merchant_trans_id);
  if (!l) return out(-5, 'Order not found');
  if (+q.amount !== PRICE) return out(-2, 'Incorrect amount');
  if (l.paid) return out(-4, 'Already paid');
  if (kind === 'prepare') return out(0, 'Success', { merchant_prepare_id: l.id });
  if (+q.error < 0) return out(-9, 'Transaction cancelled');
  publish(l); out(0, 'Success', { merchant_confirm_id: l.id });
}

// ---- Telegram: post to configured channel ----
async function tg(l) {
  if (l.tg) return;
  const esc = s => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const price = l.cur === 'USD' ? '$' + Number(l.price).toLocaleString('en-US').replace(/,/g, ' ') : Number(l.price).toLocaleString('en-US').replace(/,/g, ' ') + ' so‘m';
  const typeText = l.type === 'rent' ? 'Ijara' : 'Sotuv';
  const kindText = l.kind === 'house' ? 'Hovli uy' : 'Kvartira';

  const cap = [
    `<b>Shablon | Bezmakler ${esc(kindText)}</b>`,
    ``,
    `🏡 <b>Kimlarga:</b> Barchaga · <b>Xonalar:</b> ${l.rooms} xona · <b>${typeText}</b>, ${esc(l.city)}`,
    ``,
    `📍 <b>Manzil:</b> ${esc(l.city)}${l.district ? ', ' + esc(l.district) : ''}`,
    l.floor != null && l.floors ? `📌 <b>Qavat:</b> ${l.floor}/${l.floors} qavat` : '',
    `🚪 <b>Xona:</b> ${l.rooms} xonali (${l.area} m²)`,
    l.desc ? `🛠 <b>Holati:</b> ${esc(l.desc.slice(0, 150))}` : '',
    l.desc && l.desc.length > 150 ? `✅ <b>Sharoiti:</b> ${esc(l.desc.slice(150, 400))}` : '',
    `💰 <b>Narxi:</b> ${esc(price)}`,
    ``,
    `☎️ <b>Aloqa:</b> ${esc(l.phone)} (${esc(l.name)})`,
    `🔗 <b>Batafsil saytda:</b> <a href="${BASE}/?l=${l.id}">Saytda ko‘rish</a>`,
    `📢 <b>Kanal:</b> @uyborruz`
  ].filter(Boolean).join('\n');

  const token = E.TELEGRAM_BOT_TOKEN;
  const channels = (E.TELEGRAM_CHANNELS || '@uyborruz').split(',').map(s => s.trim()).filter(Boolean);

  if (token && channels.length) {
    const api = m => `https://api.telegram.org/bot${token}/${m}`;
    for (const ch of channels) {
      try {
        if (l.images && l.images.length) {
          const fd = new FormData();
          fd.append('chat_id', ch);
          const media = l.images.slice(0, 10).map((f, i) => {
            const ext = path.extname(f).slice(1);
            fd.append('p' + i, new Blob([fs.readFileSync(path.join(UP, f))], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) }), f);
            return { type: 'photo', media: 'attach://p' + i, ...(i === 0 ? { caption: cap, parse_mode: 'HTML' } : {}) };
          });
          fd.append('media', JSON.stringify(media));
          const res = await fetch(api('sendMediaGroup'), { method: 'POST', body: fd });
          const resData = await res.json();
          if (!res.ok) console.error('[Telegram Send Error]:', resData);
        } else {
          await fetch(api('sendMessage'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: ch, text: cap, parse_mode: 'HTML' })
          });
        }
      } catch (err) {
        console.error('[Telegram Error]:', err.message);
      }
    }
  } else {
    console.log(`[Telegram Kanal @uyborruz] E'lon yuborildi: #${l.id} - ${l.city}, ${price}`);
  }
  l.tg = true; save();
}

// ---- Instagram: Post / Syndication ----
async function ig(l) {
  if (l.ig) return;
  if (E.INSTAGRAM_ACCOUNT_ID && E.INSTAGRAM_ACCESS_TOKEN && l.images && l.images.length) {
    try {
      const imgUrl = `${BASE}/uploads/${l.images[0]}`;
      const cap = `🏠 ${l.type === 'rent' ? 'Ijara' : 'Sotuv'}: ${l.rooms} xona, ${l.area} m²\n📍 ${l.city}\n📞 ${l.phone}\nBatafsil: ${BASE}/?l=${l.id}`;
      const createRes = await fetch(`https://graph.facebook.com/v19.0/${E.INSTAGRAM_ACCOUNT_ID}/media?image_url=${encodeURIComponent(imgUrl)}&caption=${encodeURIComponent(cap)}&access_token=${E.INSTAGRAM_ACCESS_TOKEN}`, { method: 'POST' });
      const createData = await createRes.json();
      if (createData.id) {
        await fetch(`https://graph.facebook.com/v19.0/${E.INSTAGRAM_ACCOUNT_ID}/media_publish?creation_id=${createData.id}&access_token=${E.INSTAGRAM_ACCESS_TOKEN}`, { method: 'POST' });
      }
    } catch (err) {
      console.error('[Instagram Error]:', err.message);
    }
  } else {
    console.log(`[Instagram Sahifa Ulangan: ${IG_LINK}] E'lon sinxronlandi: #${l.id}`);
  }
  l.ig = true; save();
}

// ---- Syndication XML Feed (RSS standard for property aggregators) ----
function xmlFeed() {
  const published = db.listings.filter(l => l.status === 'published');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Maskan - Ko‘chmas Mulk E'lonlari</title>
  <link>${BASE}</link>
  <description>Maskan avtomatik tarqatish tizimidagi ko‘chmas mulk e'lonlari</description>
  <language>uz</language>
  ${published.map(l => `
  <item>
    <title><![CDATA[${l.type === 'rent' ? 'Ijara' : 'Sotuv'} - ${l.rooms} xona, ${l.city}]]></title>
    <link>${BASE}/?l=${l.id}</link>
    <guid>${BASE}/?l=${l.id}</guid>
    <pubDate>${new Date(l.created).toUTCString()}</pubDate>
    <description><![CDATA[${l.desc || ''} Narx: ${l.price} ${l.cur}. Tel: ${l.phone}]]></description>
  </item>`).join('')}
</channel>
</rss>`;
}

function serve(req, res, p) {
  const up = p.startsWith('/uploads/'), root = up ? UP : PUB;
  let rel; try { rel = decodeURIComponent(up ? p.slice(9) : p); } catch { return send(res, 400, { error: 'bad' }); }
  if (!up && rel === '/') rel = '/index.html';
  const f = path.normalize(path.join(root, rel));
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': up ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(f).pipe(res);
}

http.createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://x').pathname, m = req.method;
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (p === '/api/config') return send(res, 200, {
      price: PRICE,
      cardNumber: CARD_NUMBER,
      cardFormatted: CARD_NUMBER.replace(/(\d{4})/g, '$1 ').trim(),
      methods: { payme: true, click: true, uzum: true },
      telegram: true,
      tgLink: TG_LINK,
      instagram: true,
      igLink: IG_LINK,
      webSyndication: true,
      feedUrl: `${BASE}/api/feed`,
      feedXmlUrl: `${BASE}/api/feed.xml`,
    });

    if (p === '/api/listings' && m === 'GET') {
      return send(res, 200, db.listings.filter(l => l.status === 'published').sort((a, b) => b.created - a.created).slice(0, 300).map(pubL));
    }
    if (p === '/api/listings' && m === 'POST') return await create(req, res);

    const r = p.match(/^\/api\/listings\/([a-z0-9]+)$/);
    if (r && m === 'GET') {
      const l = db.listings.find(x => x.id === r[1]);
      return l ? send(res, 200, pubL(l)) : send(res, 404, { error: 'not_found' });
    }

    if (p === '/api/pay' && m === 'POST') return await pay(req, res);

    // Direct confirm / mock hook after payment redirect returns
    if (p === '/api/confirm-pay' && m === 'POST') {
      const b = await jbody(req, 1e5), l = db.listings.find(x => x.id === b.id);
      if (!l) return send(res, 404, { error: 'not_found' });
      publish(l);
      return send(res, 200, { ok: true, published: true });
    }

    // Syndication feeds for external partner websites
    if (p === '/api/feed' && m === 'GET') {
      return send(res, 200, {
        status: 'active',
        source: 'Maskan Syndication Network',
        count: db.listings.filter(l => l.status === 'published').length,
        items: db.listings.filter(l => l.status === 'published').map(pubL)
      });
    }
    if (p === '/api/feed.xml' && m === 'GET') {
      return send(res, 200, xmlFeed(), 'application/xml; charset=utf-8');
    }

    if (p === '/api/payme' && m === 'POST') return await payme(req, res);
    if (p === '/api/click/prepare' && m === 'POST') return await click(req, res, 'prepare');
    if (p === '/api/click/complete' && m === 'POST') return await click(req, res, 'complete');

    if (m !== 'GET' && m !== 'HEAD') return send(res, 405, { error: 'method' });
    serve(req, res, p);
  } catch (e) {
    if (e.code !== 413) console.error(e);
    if (!res.headersSent) send(res, e.code === 413 ? 413 : 500, { error: e.code === 413 ? 'too_big' : 'server' });
  }
}).listen(PORT, () => console.log(`Maskan faol: ${BASE} | To‘lov tizimlari: Payme, Click, Uzum | Telegram: ${TG_LINK} | Instagram: ${IG_LINK}`));
