













const TITLE = "📞 تماس دارید";
const BODY = "برای جواب دادن این‌جا را بزنید.";
const VIA = { meet: "Google Meet", jitsi: "Jitsi" };
const VIBRATE = [800, 400, 800, 400, 800, 1200, 800, 400, 800, 400, 800];   
const FRESH_MS = 3 * 60 * 1000;
const DONE_MS = 2 * 60 * 1000;
const LIVE_MS = 15 * 1000;                         
const OUT_MS = 60 * 1000;                          

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function entry(rk) {                         
  if (!/^[a-f0-9]{32}$/.test(rk || "")) return null;
  const hit = await (await caches.open("ponte-rooms")).match(new URL("ring/" + rk, self.registration.scope).href);
  if (!hit) return null;
  const t = await hit.text();
  try { const j = JSON.parse(t); if (j && typeof j.url === "string") return j; } catch (e) {   }
  return { url: t, name: "", mb: [] };
}
const doneKey = (rk) => new URL("done/" + rk, self.registration.scope).href;
async function isDone(rk) {                        
  const hit = await (await caches.open("ponte-rooms")).match(doneKey(rk));
  return !!hit && Date.now() - Number(await hit.text()) < DONE_MS;
}
async function isOut(rk) {                         
  const hit = await (await caches.open("ponte-rooms")).match(new URL("out/" + rk, self.registration.scope).href);
  return !!hit && Date.now() - Number(await hit.text()) < OUT_MS;
}
async function isLive(rk) {                        
  const hit = await (await caches.open("ponte-rooms")).match(new URL("live/" + rk, self.registration.scope).href);
  return !!hit && Date.now() - Number(await hit.text()) < LIVE_MS
    && (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).length > 0;
}
async function markDone(rk) {
  if (!/^[a-f0-9]{32}$/.test(rk || "")) return;
  await (await caches.open("ponte-rooms")).put(doneKey(rk), new Response(String(Date.now())));
  for (const n of await self.registration.getNotifications({ tag: "ponte-ring" })) n.close();
}

self.addEventListener("push", (e) => {
  let d = {};
  try { d = (e.data && e.data.json()) || {}; } catch (x) { d = {}; }
  e.waitUntil(d.t === "msg" ? onMsg(d) : onRing(d));
});

const roomOf = (url) => { const r = String(url || "").match(/[#&]r=([a-z0-9]{12,40})(?:&|$)/); return r ? r[1] : ""; };
async function quiet(title, data) {                
  await self.registration.showNotification(title, { tag: "ponte-quiet", silent: true, data, body: "" });   
  for (const n of await self.registration.getNotifications({ tag: "ponte-quiet" })) n.close();
}
async function onMsg(d) {
  const rk = typeof d.rk === "string" ? d.rk : "";
  const room = await entry(rk);
  const data = { rk, ts: Number(d.ts) || Date.now(), msg: 1 };
  const r = room && roomOf(room.url);
  const wins = r ? (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
    .filter((w) => roomOf(w.url) === r && w.visibilityState === "visible") : [];
  if (wins.length) {                                
    for (const w of wins) w.postMessage({ t: "msg", rk });
    return quiet("💬", data);
  }
  await self.registration.showNotification(room && room.name ? `💬 پیام تازه از «${room.name}»` : "💬 پیام تازه", {
    body: "برای دیدن پیام این‌جا را بزنید.", tag: "ponte-msg", renotify: true, vibrate: [300, 150, 300],
    icon: "icon-192.png", badge: "icon-192.png", lang: "fa", dir: "rtl", data,
  });
}

async function onRing(d) {
  const rk = typeof d.rk === "string" ? d.rk : "";
  const via = VIA[d.via] ? d.via : "";
  const data = { rk, ts: Number(d.ts) || Date.now(), via };
  if (rk && await isOut(rk)) return quiet("📞", data);   
  if (rk && !via && await isLive(rk)) return quiet("📞", data);   
  if (rk && await isDone(rk)) {                     
    await self.registration.showNotification("📞 تماس", { tag: "ponte-ring", silent: true, data, body: "" });
    for (const n of await self.registration.getNotifications({ tag: "ponte-ring" })) n.close();
    return;
  }
  const room = await entry(rk);
  const who = room && room.name ? `«${room.name}»` : "";
  const title = via ? `📞 ${who || "تماس"} در ${VIA[via]}` : who ? `📞 ${who} تماس می‌گیرد` : TITLE;
  await self.registration.showNotification(title, {
    body: via ? `برای رفتن به ${VIA[via]} «پاسخ» را بزنید.` : BODY,
    tag: "ponte-ring", renotify: true, requireInteraction: true, vibrate: VIBRATE,
    icon: "icon-192.png", badge: "icon-192.png", lang: "fa", dir: "rtl", data,
    actions: [{ action: "answer", title: "✅ پاسخ" }, { action: "decline", title: "❌ رد" }],
  });
  for (const w of await self.clients.matchAll({ type: "window", includeUncontrolled: true }))   
    w.postMessage({ t: "ring", rk, via });                                                         
  if (!via && room) await letters(rk, room);
}



async function letters(rk, room) {
  const r = roomOf(room.url), c = await caches.open("ponte-rooms");
  const peer = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
  if (r) await Promise.all((room.mb || []).map(async (b) => {
    if (!b || !b.on || !/^[a-z0-9]{1,8}$/.test(b.id || "") || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(b.url)) return;
    try {
      const q = `room=${r}&peer=${peer}&after=0&rk=${rk}`, j = await (await fetch(b.kind === "cf" ? `${b.url}/api/recv?${q}` : `${b.url}?op=recv&${q}`, { cache: "no-store" })).json();
      if (j && Array.isArray(j.rows) && !await isDone(rk)) await c.put(at("pre/" + rk + "/" + b.id), new Response(JSON.stringify({ at: Date.now(), j })));
    } catch (e) {   }
  }));
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(onTap(e.notification.data || {}, e.action || ""));
});

self.addEventListener("message", (e) => {          
  const d = e.data || {};
  if (d.t === "done") e.waitUntil(markDone(d.rk));
  if (d.t === "keep") e.waitUntil(keep().then((v) => { if (e.ports && e.ports[0]) e.ports[0].postMessage({ v }); }));
});

function outside(room, via) {                       
  if (via === "meet") {
    const m = room.match(/[#&]m=([a-z]{3}-[a-z]{4}-[a-z]{3})(?:&|$)/);
    return m ? "https://meet.google.com/" + m[1] : null;
  }
  if (via === "jitsi") {
    const r = room.match(/[#&]r=([a-z0-9]{12,40})(?:&|$)/);
    return r ? "https://meet.jit.si/p" + r[1] : null;
  }
  return null;
}

async function decline(room, rk) {                  
  await markDone(rk);
  const r = room && room.url.match(/[#&]r=([a-z0-9]{12,40})(?:&|$)/);
  if (!r) return;
  const peer = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
  const body = JSON.stringify({ t: "decline", mid: peer + ".1" });
  await Promise.all((room.mb || []).map((b) => {
    if (!b || typeof b.url !== "string" || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(b.url)) return null;
    const cf = b.kind === "cf";
    return fetch(cf ? b.url + "/api/send" : b.url, { method: "POST", headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(cf ? { room: r[1], peer, body } : { op: "send", room: r[1], peer, body }) }).catch(() => null);
  }));
}

async function onTap({ rk, ts, via, msg }, action) {
  const scope = self.registration.scope;
  const room = await entry(rk);
  if (action === "decline") return decline(room, rk);
  let url = room ? room.url : scope;
  if (msg) {                                        
    if (url !== scope) url += "&chat=" + Date.now();
    for (const w of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (w.url.startsWith(scope)) { await w.focus(); w.postMessage({ t: "pick", url }); return; }
    }
    await self.clients.openWindow(url);
    return;
  }
  if (action === "answer") await markDone(rk);
  if (via && action === "answer") {                 
    await self.clients.openWindow(outside(url, via) || url);
    return;
  }
  if (url !== scope && Date.now() - (ts || 0) < FRESH_MS)
    url += (action === "answer" ? "&pick=" : "&inc=") + Date.now() + (via ? "&via=" + via : "");
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const w of wins) {
    if (w.url.startsWith(scope)) { await w.focus(); w.postMessage({ t: "pick", url }); return; }
  }
  await self.clients.openWindow(url);
}







const SHELL = "ponte-shell-", OLD_MS = 7 * 24 * 3600 * 1000, NET_MS = 4000, LATER_MS = 15000;
const PARTS = ["config.js", "quality.js", "ov.js", "pic.js", "cam.js", "app.js"];
const at = (p) => new URL(p, self.registration.scope).href;
const num = (v) => String(v).split(".").reduce((x, y) => x * 1000 + Number(y), 0);
async function kept() {                             
  const hit = await (await caches.open("ponte-rooms")).match(at("shell"));
  try { const j = hit && await hit.json(); return j && j.v ? j : null; } catch (e) { return null; }
}
const part = async (v, p) => ((await caches.has(SHELL + v)) ? (await caches.open(SHELL + v)).match(at(p)) : undefined);

self.addEventListener("fetch", (e) => {
  const q = e.request, scope = self.registration.scope;
  if (q.method !== "GET" || !q.url.startsWith(scope)) return;
  const u = new URL(q.url), p = u.href.slice(scope.length).split(/[?#]/)[0], v = u.searchParams.get("v");
  if (q.mode === "navigate") { if (p === "" || p === "index.html") e.respondWith(page(e, v)); return; }
  if (v && PARTS.includes(p)) e.respondWith(part(v, p).catch(() => null).then((r) => r || fetch(q)));
});
async function page(e, want) {
  try {
    const k = await kept(), hit = k && !(want && num(want) > num(k.v)) && await part(k.v, "index");
    if (hit) {
      e.waitUntil(new Promise((r) => setTimeout(r, LATER_MS)).then(quietNow).then((yes) => (yes ? keep() : null)));
      if (Date.now() - k.at < OLD_MS) return hit;
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), NET_MS);      
      try { const r = await fetch(at("") + "?u=" + Date.now().toString(36), { cache: "no-store", signal: ac.signal }), h = r.ok && await r.text(); if (h && wholeOf(h)) return html(h); }
      catch (x) {   } finally { clearTimeout(t); }
      return hit;
    }
  } catch (x) {   }
  return fetch(e.request);
}
const html = (t) => new Response(t, { headers: { "Content-Type": "text/html; charset=utf-8" } });
function wholeOf(t) {                               
  const m = t.match(/<meta name="parts" content="(\d+\.\d+\.\d+) ([a-z0-9=. ]+)">/);
  if (!m) return null;
  const sums = Object.fromEntries(m[2].split(" ").map((x) => x.split("=")));
  return PARTS.every((p) => /^[0-9a-f]{64}$/.test(sums[p] || "") && t.includes(`src="${p}?v=${m[1]}"`)) ? { v: m[1], sums } : null;
}
async function quietNow() {                         
  const c = await caches.open("ponte-rooms");
  for (const q of await c.keys()) if (q.url.includes("/live/") && Date.now() - Number(await (await c.match(q)).text()) < LIVE_MS) return false;
  return true;
}
let keeping = null;
const keep = () => (keeping = keeping || fill().catch(() => kept().then((k) => (k ? k.v : ""), () => "")).then((v) => { keeping = null; return v; }));   
async function fill() {
  const u = "?u=" + Date.now().toString(36), get = async (p, init) => { const r = await fetch(at(p), init); if (!r.ok) throw new Error(p); return r.text(); };
  const rooms = await caches.open("ponte-rooms"), others = async (mine) => { for (const n of await caches.keys()) if (n.startsWith(SHELL) && n !== mine) await caches.delete(n); };
  const f = await get("flags.json" + u, { cache: "no-store" }).then(JSON.parse).catch(() => null);
  if (f && f.all && f.all.sh === false) { await rooms.delete(at("shell")); await others(""); return ""; }
  const live = ((await get("config.js" + u, { cache: "no-store" })).match(/\bVERSION\s*:\s*"(\d+\.\d+\.\d+)"/) || [])[1], k = await kept();
  if (!live) return k ? k.v : "";
  const mark = () => rooms.put(at("shell"), new Response(JSON.stringify({ v: live, at: Date.now() })));
  if (k && k.v === live && await part(live, "index")) { await mark(); return live; }
  const text = await get(u, { cache: "no-store" }), w = wholeOf(text);
  if (!w || w.v !== live) return k ? k.v : "";       
  const files = await Promise.all(PARTS.map(async (p) => {
    for (const cache of ["default", "reload"]) {     
      const t = await get(p + "?v=" + live, { cache });
      const sum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t.replace(/\r/g, "")))), (b) => b.toString(16).padStart(2, "0")).join("");
      if (sum === w.sums[p]) return t;
    }
    throw new Error("mixed " + p);
  }));
  await caches.delete(SHELL + live);
  const box = await caches.open(SHELL + live);
  await Promise.all(PARTS.map((p, i) => box.put(at(p), new Response(files[i], { headers: { "Content-Type": "text/javascript; charset=utf-8" } }))));
  await box.put(at("index"), html(text));            
  await mark(); await others(SHELL + live);
  return live;
}
