"use strict";

(() => {
  const C = window.PONTE_CONFIG, PQ = window.PonteQuality;
  const $ = (id) => document.getElementById(id);
  const show = (id, on = true) => { $(id).hidden = !on; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const Q = new URLSearchParams(location.search);
  const TEST = Q.has("test");
  const RELAY = TEST && Q.has("relay");
  const ABC = "abcdefghijkmnpqrstuvwxyz23456789";
  const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ABC[b % 32]).join("");
  const ROOM_RE = /^[a-z0-9]{12,40}$/;

  const me = TEST && /^[a-z0-9]{10}$/.test(Q.get("me") || "") ? Q.get("me") : rnd(10);
  let room = null, meet = null;
  let pc = null, dc = null, vSender = null, local = null, camTrack = null, other = null, polite = false;
  let V = null;
  let CAM = null, vMain = null, camPic = null, camSum = null, camWait = 0;
  let PIC = null, own = null, rtpPic = null;
  let noMic = false;
  const gone = new Set();
  const quit = new Map();
  const seqOf = (m) => Number(String((m && m.mid) || "").split(".")[1]) || 0;
  let peerAway = false;
  let peerMicSeq = 0;
  let peerCamSeq = 0, camOffAt = 0, rvFrames = -1, rvAt = 0;
  let makingOffer = false, ignoreOffer = false, offerAfter = 0, offerTimer = null;
  let answered = null;
  let offMid = null;
  let helloTimer = null, statsTimer = null, failTimer = null, waitTimer = null, discTimer = null, ringTimer = null;
  let connectedAt = 0, prev = null, last = null, wake = null, audioCtx = null;
  let sess = null, joinedAt = 0, inAt = 0, peered = false, peerRep = null, repTick = 0;
  let mode = "idle", modeAt = 0, liveTimer = null, liveKey = "";
  let hearing = null, peerSlow = null;
  let facing = "user", qc = null, level = PQ.START, ringer = null, seq = 0, rk = null, pushTimer = null, ghostTimer = null;
  let lastFromPeer = 0, inc = null, byeTimer = null;
  let earlyHello = null;

  let preOid = null, preN = 0, preTo = null, preReady = false, preCands = [], preAll = [], preTimer = null, answeredOid = null, answeredN = 0, preOut = null;
  let skew = 0, joinJ = 0, polledAt = 0, preHelloT = null;
  const seen = new Set();
  let lHello = null, lHelloO = false;
  const lTx = new Set();
  const dbg = { ways: { steps: 0, twice: 0, won: 0 }, mailSends: 0, dcSends: 0, polls: 0, held: 0, levels: [], ringing: false };
  window.__ponte = dbg;

  const LOG_MAX = 160, LOG_HEAD = 40, LOG_PAGES = 4, LOG_KEY = "ponte.log", LOG_CHARS = 3800;
  const plog = { pid: rnd(8), ev: [], cut: 0 };

  const LOG_WORDS = ["disconnected"];
  const scrub = (s) => String(s == null ? "" : s)
    .replace(/[a-z][\w+.-]*:\/\/[^\s)'"]*/gi, "<url>")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>").replace(/\b[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}\b/gi, "<ip>")
    .replace(/\b[a-z0-9]{12,}\b/g, (w) => (LOG_WORDS.indexOf(w) >= 0 ? w : "<id>"))
    .replace(/\s+/g, " ").trim().slice(0, 100);
  function L(code, detail) {
    try {
      if (plog.ev.length >= LOG_MAX) { plog.ev.splice(LOG_HEAD, 1); plog.cut++; }
      plog.ev.push(Math.round(performance.now()) + " " + code + (detail == null || detail === "" ? "" : " " + scrub(detail)));
      logSave();
    } catch (e) {   }
  }
  dbg.log = () => plog.ev.slice(); dbg.pid = () => plog.pid;
  window.addEventListener("error", (e) => L("err", ((e.error && e.error.name) || "Error") + " " + (e.message || "") + " @" + (e.lineno || 0)));
  window.addEventListener("unhandledrejection", (e) => { const r = e.reason; L("rej", r && r.name ? r.name + " " + (r.message || "") : String(r)); });
  let logT = null;
  function logLoad() { try { const a = JSON.parse(localStorage.getItem(LOG_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function logRec() {
    const ev = plog.ev.slice();
    if (plog.cut) ev.splice(LOG_HEAD, 0, "… " + plog.cut + " cut");
    let s = ev.join("|");
    while (s.length > LOG_CHARS && ev.length > LOG_HEAD + 2) { ev.splice(LOG_HEAD + 1, 1); s = ev.join("|"); }
    return { pid: plog.pid, ...logMeta(), ev: s.slice(0, LOG_CHARS), n: plog.ev.length + plog.cut };
  }

  const Q_DUE = [5, 10, 20, 30, 40, 50, 60], Q_STEP = 30, Q_KEEP = 24, Q_NEW = 4, Q_MIN = 2000;
  const qDue = (k) => 1000 * (k < Q_DUE.length ? Q_DUE[k] : 60 + Q_STEP * (k - Q_DUE.length + 1));
  const qAcc = () => ({ ms: 0, out: 0, inB: 0, lost: 0, got: 0, rtts: [] });
  let qSid = 0;
  const qNew = () => ({ sid: ++qSid, k: 0, prev: null, path: "?", all: qAcc(), win: qAcc() });
  const qMed = (a) => { const r = a.slice().sort((x, y) => x - y); return r.length ? r[r.length >> 1] : null; };
  const qKb = (bytes, ms) => (ms >= Q_MIN ? Math.round((bytes * 8) / ms) : null);
  const qLoss = (a) => (a.lost + a.got > 0 ? Math.round((1000 * a.lost) / (a.lost + a.got)) / 10 : 0);
  const qSum = (a) => ({ rtt: qMed(a.rtts), up: qKb(a.out, a.ms), down: qKb(a.inB, a.ms), loss: a.ms > 0 ? qLoss(a) : null });
  const qEnd = (c) => (!c ? "?" : ({ host: "l", srflx: "n", prflx: "n", relay: "r" }[c.candidateType] || "?") +
    ({ udp: "u", tcp: "t", tls: "s" }[(c.candidateType === "relay" && c.relayProtocol) || c.protocol] || "?"));
  const qPath = (lc, rc) => qEnd(lc) + "-" + qEnd(rc);
  const qText = (v) => (v.rtt == null ? "-" : v.rtt) + " " + qKb(v.out, v.ms) + "/" + qKb(v.inB, v.ms) + " " + qLoss(v) +
    " " + v.path + (v.n > 1 ? " x" + v.n : "");

  function qStep(q, x, on, age) {
    const p = q.prev;
    q.prev = on ? x : null; q.path = x.path || q.path;
    if (!on) return;
    if (x.rtt != null) { q.win.rtts.push(x.rtt); if (q.all.rtts.length < 1800) q.all.rtts.push(x.rtt); }
    if (p) {
      const d = { ms: x.t - p.t, out: x.out - p.out, inB: x.inB - p.inB, lost: Math.max(0, x.lost - p.lost), got: x.got - p.got };
      if (d.ms > 0 && d.out >= 0 && d.inB >= 0 && d.got >= 0) {
        for (const a of [q.all, q.win]) { a.ms += d.ms; a.out += d.out; a.inB += d.inB; a.lost += d.lost; a.got += d.got; }
      }
    }
    if (age >= qDue(q.k) - 500) { while (age >= qDue(q.k) - 500) q.k++; qOut(q, age); }
  }
  const qs = [];
  function qOut(q, age) {
    const w = q.win;
    if (w.ms < Q_MIN) return;
    q.win = qAcc();
    const v = { ms: w.ms, out: w.out, inB: w.inB, lost: w.lost, got: w.got, rtt: qMed(w.rtts), path: q.path, n: 1 };
    const e0 = plog.ev[plog.ev.length - 1];
    L("q", qText(v));
    const e = plog.ev[plog.ev.length - 1];
    if (e === e0 || !/^\d+ q /.test(e || "")) return;
    qs.push({ e, sid: q.sid, late: age > Q_DUE[Q_DUE.length - 1] * 1000 + 1000, v });
    qCap();
  }
  function qCap() {
    for (let i = qs.length - 1; i >= 0; i--) if (plog.ev.indexOf(qs[i].e) < 0) qs.splice(i, 1);
    if (qs.length <= Q_KEEP) return;
    let best = -1;
    for (let i = 0; i + 1 < qs.length - Q_NEW; i++) {
      const a = qs[i], b = qs[i + 1];
      if (a.sid !== b.sid || !a.late || !b.late || (plog.cut && plog.ev.indexOf(a.e) < LOG_HEAD)) continue;
      if (best < 0 || a.v.n + b.v.n < qs[best].v.n + qs[best + 1].v.n) best = i;
    }
    if (best < 0) return;
    const a = qs[best], b = qs[best + 1], rt = [a.v.rtt, b.v.rtt].filter((r) => r != null);
    const v = { ms: a.v.ms + b.v.ms, out: a.v.out + b.v.out, inB: a.v.inB + b.v.inB, lost: a.v.lost + b.v.lost,
      got: a.v.got + b.v.got, rtt: rt.length ? Math.max(...rt) : null, path: a.v.path === b.v.path ? b.v.path : "mix", n: a.v.n + b.v.n };
    const ib = plog.ev.indexOf(b.e);
    b.e = b.e.slice(0, b.e.indexOf(" ")) + " q " + scrub(qText(v)); b.v = v;
    plog.ev[ib] = b.e;
    plog.ev.splice(plog.ev.indexOf(a.e), 1); qs.splice(best, 1);
  }

  let offerWhy = null;
  function offerFor(p, why, now) { offerWhy = { p, why, at: now == null ? Date.now() : now }; }
  function offerReason(p, up, now) {
    const w = offerWhy && offerWhy.p === p && (now == null ? Date.now() : now) - offerWhy.at < 10000 ? offerWhy.why : "";
    offerWhy = null;
    return w || (up || (p && p.remoteDescription) ? "neg" : "first");
  }

  function logSave(now) {
    if (!now) { if (!logT) logT = setTimeout(() => logSave(true), 400); return; }
    clearTimeout(logT); logT = null;
    try {
      const all = logLoad(), i = all.findIndex((x) => x && x.pid === plog.pid), rec = logRec();
      if (i >= 0) { rec.s = all[i].s || 0; all[i] = rec; } else all.push(rec);
      localStorage.setItem(LOG_KEY, JSON.stringify(all.slice(-LOG_PAGES)));
    } catch (e) {   }
  }
  let devHi = null;
  try {
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues && navigator.userAgentData.mobile)
      navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"])
        .then((h) => { devHi = { model: h.model || "", os: h.platformVersion || "" }; dbg.devHi = devHi; logSave(); }).catch(() => {});
  } catch (e) {   }
  function logMeta() {
    const ua = navigator.userAgent, f = family(), ia = dbg.inapp || "";
    const br = /telegram/.test(ia) ? "tg" : /whatsapp/.test(ia) ? "wa" : ia ? "webview" : /SamsungBrowser/.test(ua) ? "Samsung" : f.br;
    const am = ua.match(/Android ([\d.]+)(?:; ([^;)]+))?/);
    let osv = IOS_V ? Math.floor(IOS_V / 100) + "." + (IOS_V % 100) : am ? am[1] : "";
    let model = am && am[2] ? am[2].replace(/^SAMSUNG /i, "").replace(/ Build\/.*/, "").trim() : "";
    if (model === "K") { model = ""; if (am[1] === "10" && !ia) osv = ""; }
    if (devHi) { if (devHi.os) osv = devHi.os; if (devHi.model) model = devHi.model; }
    return { v: C.VERSION, dev: f.dev, br, osv: osv.split(".").slice(0, 2).join("."), bv: (ua.match(/(?:SamsungBrowser|CriOS|Chrome|FxiOS|Firefox|Version)\/(\d+)/) || [])[1] || "",
      model: model.replace(/[^\w .()+-]/g, "").slice(0, 24), test: TEST ? 1 : 0 };
  }

  const setStatus = (t) => { $("status").textContent = t; };
  let ladderAuto = false;
  const openLadder = () => { const b = $("ladderBox"); if (!b.open) { b.open = true; ladderAuto = true; } };
  function setMode(m) { if (m !== mode) { mode = m; modeAt = Date.now(); L("mode", m); markLive(/^(negotiating|connected)$/.test(m)); } }

  function mailboxes() {
    let list = C.MAILBOXES.filter((m) => m.url);
    if (TEST && Q.get("mb"))
      list = Q.get("mb").split(",").map((k) => (k === "dead" ? { id: "dead", kind: "cf", url: "http://127.0.0.1:9" }
        : k === "vx" && /^http:/.test(location.origin) ? { id: "vx", kind: "cf", url: Q.get("vxat") || location.origin, ways: Q.get("ways") ? Q.get("ways").split(".").map((p) => ":" + p) : null }
        : C.MAILBOXES.find((m) => m.id === k || m.kind === k))).filter((m) => m && m.url);
    return list.map((m) => ({ ...m, id: m.id || m.kind, def: m.on !== false, after: 0, ok: null, downSince: 0, queue: [], busy: false, timer: null, polling: false, way: 0, used: 0, usual: 0, vain: 0, seen: {}, shut: {} }));
  }
  const ALL = mailboxes();
  let MB = ALL.filter((b) => b.def);

  const TEST_ROOM = /^[a-z0-9]{8}[0-9a-f]{16}$/;
  const SWITCHES = ["pre", "rf", "ru", "ov", "qt", "os", "vp", "wy", "hr", "ol", "wl", "rd", "dv", "dp"];
  function flagsOf(j, test) {
    if (!j || typeof j !== "object" || j.v !== 1) return null;
    const f = { mb: {} };
    for (const part of [j.all, test ? j.test : null]) {
      if (!part || typeof part !== "object") continue;
      for (const k of SWITCHES) if (typeof part[k] === "boolean") f[k] = part[k];
      if (part.mb && typeof part.mb === "object") for (const k of Object.keys(part.mb)) if (typeof part.mb[k] === "boolean") f.mb[k] = part.mb[k];
    }
    return f;
  }
  function mergeFlags(def, list) {
    const f = { pre: def.pre, mb: Object.assign({}, def.mb) };
    if ("rf" in def) f.rf = def.rf;
    if ("ru" in def) f.ru = def.ru;
    if ("ov" in def) f.ov = def.ov;
    if ("qt" in def) f.qt = def.qt;
    if ("os" in def) f.os = def.os;
    if ("vp" in def) f.vp = def.vp;
    if ("wy" in def) f.wy = def.wy;
    const got = list.filter(Boolean);
    for (const k of SWITCHES) {
      const xs = got.map((x) => x[k]).filter((x) => typeof x === "boolean");
      if (xs.length) f[k] = xs.every(Boolean);
    }
    const ids = new Set([].concat(...got.map((x) => Object.keys(x.mb))));
    ids.forEach((k) => { f.mb[k] = got.map((x) => x.mb[k]).filter((x) => typeof x === "boolean").every(Boolean); });
    return f;
  }

  const fsrc = new Map();
  const isTestRoom = () => !!room && TEST_ROOM.test(room);
  function flagsNow() {
    const def = { pre: !C.FLAGS || C.FLAGS.pre !== false, rf: !C.FLAGS || C.FLAGS.rf !== false, ru: !C.FLAGS || C.FLAGS.ru !== false, ov: !!C.FLAGS && C.FLAGS.ov === true, os: !!C.FLAGS && C.FLAGS.os === true, vp: !!C.FLAGS && C.FLAGS.vp === true, qt: !C.FLAGS || C.FLAGS.qt !== false, wy: !C.FLAGS || C.FLAGS.wy !== false, mb: {} };
    for (const b of ALL) def.mb[b.id] = b.def;
    return mergeFlags(def, Array.from(fsrc.values(), (j) => flagsOf(j, isTestRoom())));
  }
  let preFail = false, preFailOf = null;
  const preOn = () => !preFail && !OLD_NEG && !(TEST && Q.has("nopre")) && flagsNow().pre;
  function loadFlags() {
    const got = (k) => (j) => { fsrc.set(k, j && typeof j === "object" ? j : null); applyFlags(); };
    ALL.filter((b) => b.kind === "gas").forEach((b, i) => {
      const ask = () => timed(b.url + "?op=flags", { cache: "no-store" }, 10000).then((r) => r.json());

      sleep(0).then(() => (b.first ? b.first.p.then((j) => (j && "flags" in j ? j : ask())) : ask())).then((j) => j && j.flags)
        .catch(() => null).then(got("gas" + i));
    });

    let was = null;
    if (!TEST || Q.has("sh")) { try { const x = JSON.parse(store.get("ponte.flags") || "null"); if (x && Date.now() - x.at < 864e5) was = x.j; } catch (e) {   } }
    if (was) got("own")(was);
    const own = timed(new URL(C.FLAGS_URL || "flags.json", location.href).href, { cache: "no-store" }, 5000)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { if (j) store.set("ponte.flags", JSON.stringify({ at: Date.now(), j })); got("own")(j || was); });
    return was ? Promise.resolve() : own;
  }
  function useBoxes() {
    const f = flagsNow();
    let on = ALL.filter((b) => f.mb[b.id] !== false && (b.def || f.mb[b.id] === true));
    if (!on.length) on = ALL.filter((b) => b.def);
    if (!on.length) on = ALL;
    const added = on.filter((b) => !MB.includes(b));
    for (const b of MB) if (!on.includes(b)) { clearTimeout(b.timer); b.timer = null; b.queue = []; }
    MB = on;
    if (added.length && room && mode !== "idle") startPolling();
  }
  function applyFlags() {
    useBoxes();
    if (!preOn() && pc && !other) { resetPeer(); dbg.preDropped = (dbg.preDropped || 0) + 1; }
    if (!quietOn()) { linesDrop("off"); quietDrop("off"); }
    rfCheck();
  }

  let turnUse = null;
  let turn = null, turnAt = 0, turnAsk = null, turnTry = 0, turnTimer = null;
  const ICE_KEPT = "ponte.ice", ICE_KEEP_MS = 60 * 60 * 1000;
  const ICE_HANG_MS = [5000, 14000], ICE_AGAIN_MS = [3000, 6000, 12000, 25000];
  const TURN_OLD_MS = 20 * 60 * 1000, TURN_DEAD_MS = 100 * 60 * 1000;
  const ICE_URL = /^turns?:turn\.cloudflare\.com:443\?transport=tcp$/;
  const iceOk = (s) => Array.isArray(s) && s.length >= 1 && s.length <= 2 && s.every((x) => x && Array.isArray(x.urls) &&
    x.urls.length > 0 && x.urls.every((u) => ICE_URL.test(u)) && typeof x.username === "string" && typeof x.credential === "string");
  const turnLive = () => (turn && Date.now() - turnAt < TURN_DEAD_MS ? turn : []);
  const turnOld = () => !turn || Date.now() - turnAt > TURN_OLD_MS;

  let rfOff = "";

  const cfReach = () => MB.some((b) => b.id === "cf" && b.ok === true);
  const relayFirst = () => !RELAY && !rfOff && turnLive().length > 0 && !cfReach() && flagsNow().rf !== false && !(TEST && Q.has("norf"));

  const RELAY_UDP = "turn:turn.cloudflare.com:3478?transport=udp";
  let ruOff = "";
  const relays = () => (ruOff || flagsNow().ru === false || (TEST && Q.has("noru")) ? turnLive() : turnLive().map((s) => ({ ...s, urls: [RELAY_UDP, ...s.urls] })));

  const iceCfg = () => ({ iceServers: C.ICE.concat(relays()), bundlePolicy: "max-bundle", ...(RELAY || relayFirst() ? { iceTransportPolicy: "relay" } : {}) });
  const rfOf = (p) => { try { return !RELAY && p.getConfiguration().iceTransportPolicy === "relay"; } catch (e) { return false; } };

  let warm = null;
  const WARM_MS = 4 * 60 * 1000;
  const cfgOf = (p) => { const c = iceCfg(); try { c.iceCandidatePoolSize = p.getConfiguration().iceCandidatePoolSize || 0; } catch (e) {   } return c; };
  const warmOk = (w) => !!w && Date.now() - w.at < WARM_MS && (w.turn || !turnLive().length) && w.rf === relayFirst();

  let turnOut = Promise.resolve(), turnSending = false;
  function warmUp() {
    if (pc || !room || OLD_NEG || !window.RTCPeerConnection || warmOk(warm) || (TEST && Q.has("nowarm"))) return;
    if (turnSending) { turnOut.then(() => setTimeout(warmUp, 0)); return; }
    dropWarm();
    try { warm = { pc: new RTCPeerConnection({ ...iceCfg(), iceCandidatePoolSize: 1 }), at: Date.now(), turn: turnLive().length > 0, rf: relayFirst() }; dbg.warmed = (dbg.warmed || 0) + 1; }
    catch (e) { warm = null; return; }
    const w = warm;
    setTimeout(() => { if (warm === w) dropWarm(); }, WARM_MS);
  }
  function dropWarm() { if (warm) { try { warm.pc.close(); } catch (e) {   } warm = null; } }
  function takeWarm() {
    const w = warm; warm = null;
    if (warmOk(w)) { dbg.warmUsed = (dbg.warmUsed || 0) + 1; return w.pc; }
    if (w) { try { w.pc.close(); } catch (e) {   } }
    return null;
  }
  function askTurn() {
    if (turnAsk) return turnAsk;
    const r = room;
    if (!r) return Promise.resolve(false);
    clearTimeout(turnTimer);
    if (TEST && Q.has("turnfail") && (dbg.turnFails || 0) < (Number(Q.get("turnfail")) || 1)) {
      dbg.turnFails = (dbg.turnFails || 0) + 1; turnLater(); return Promise.resolve(false);
    }
    let sent = null;
    turnSending = true;
    turnOut = new Promise((x) => { sent = () => { turnSending = false; x(); }; });
    turnAsk = roomKey(r).then((k) => new Promise((done) => {
      const list = TEST && Q.get("ice") ? MB.filter((b) => b.kind === Q.get("ice")) : MB;
      let left = 0, got = false;
      if (!list.length) { sent(); done(false); return; }
      const kept = turn ? null : iceKept(k);
      if (kept && room === r) {
        turn = kept.ice; turnAt = kept.at; iceUse("kept", false);
        if (!turnOld()) { sent(); done(true); return; }
      }
      turnUse = (b, ice) => {
        if (got || room !== r || !iceOk(ice)) return;
        got = true; keyIs(b, ice, k); done(true);
      };
      const use = turnUse;
      const ask = (b) => (b.kind === "cf" ? over(b, `/api/ice?rk=${k}`, { cache: "no-store" }, 20000) : fetch(`${b.url}?op=ice&rk=${k}`, { cache: "no-store" })).then((x) => x.json());
      const round = () => list.forEach((b) => {
        const f = b.first && b.first.room === r && !b.first.key ? b.first : null;
        if (!f && b.kind === "gas" && b.first && b.first.room === r && !b.took) return;
        left++;
        if (f) f.key = true;
        (f ? f.p.then((j) => (j && "ice" in j ? j : ask(b))) : ask(b))
          .then((j) => { if (j) use(b, j.ice); })
          .catch(() => {})
          .finally(() => { if (--left === 0) done(got); });
      });
      round();
      ICE_HANG_MS.forEach((ms) => setTimeout(() => { if (!got && left && room === r) { L("turn", "hang"); round(); } }, ms));
      sent();
    })).catch(() => false).then((x) => { turnAsk = null; turnUse = null; sent(); if (!x && room === r) turnLater(); return x; });
    return turnAsk;
  }
  function keyIs(b, ice, k) {
    const had = turnLive().length > 0;
    turn = ice; turnAt = Date.now(); turnTry = 0; clearTimeout(turnTimer);
    store.set(ICE_KEPT, JSON.stringify({ rk: k, at: turnAt, ice: turn }));
    iceUse(b.kind, had, b.id);
  }
  function keyIn(b, ice, k) {
    if (turnUse) turnUse(b, ice);
    else if (iceOk(ice) && turnOld()) keyIs(b, ice, k);
  }
  function turnLater() {
    clearTimeout(turnTimer);
    if (!turnLive().length && turnTry < ICE_AGAIN_MS.length) turnTimer = setTimeout(askTurn, ICE_AGAIN_MS[turnTry++]);
  }
  function iceKept(k) {
    if (TEST && (Q.has("turnfail") || Q.get("ice"))) return null;
    try {
      const j = JSON.parse(store.get(ICE_KEPT) || "null"), old = j ? Date.now() - j.at : -1;
      return j && j.rk === k && old >= 0 && old < ICE_KEEP_MS && iceOk(j.ice) ? j : null;
    } catch (e) { return null; }
  }
  function iceUse(from, had, id) {
    dbg.turnFrom = from; L("turn", id || from);
    if (pc && !other && !localRelay && !had) { resetPeer(); dbg.preRedo = (dbg.preRedo || 0) + 1; }
    if (pc && pc.setConfiguration) {
      try { pc.setConfiguration(cfgOf(pc)); } catch (e) {   }

      if (connectedAt && sess && !sess.rfMoved && relayFirst() && last && !last.relayed) { sess.rfMoved = true; dbg.rfMove = (dbg.rfMove || 0) + 1; L("rf.move"); restart(true, "rf move"); }
    }
    else if (!pc && warm && !had) { dropWarm(); warmUp(); }
    if (!pc) prePeer();
  }
  let turnReady = Promise.resolve(false), turnRoom = null;
  const sendPath = (b) => (b.kind === "cf" ? "/api/send" : "");

  const lpWait = (b) => {
    if (mode === "connected" || mode === "idle") return 0;
    if (b.kind === "gas") return C.LONG_POLL_MS || 0;
    const ms = flagsNow().hr === false ? 0 : C.HOLD_MS[mode] || 0;
    if (!many(b) || frailOn(b)) return ms;
    if (mode === "waiting" && !preOut && Date.now() - inAt < 2000) return 0;
    return b.used > 3 && b.used < 20 ? Math.min(ms, 1000) : ms;
  };
  const recvPath = (b, wait, k) => {
    const q = `room=${room}&peer=${me}&after=${b.after}` + (wait ? `&wait=${wait}` : "") + (k ? `&rk=${k}` : "");
    return b.kind === "cf" ? `/api/recv?${q}` : `?op=recv&${q}`;
  };
  const payload = (b, body) => JSON.stringify(b.kind === "gas" ? { op: "send", room, peer: me, body } : { room, peer: me, body });

  const NOFOLLOW = { redirect: "manual" };
  const taken = async (r) => r.type === "opaqueredirect" || (r.ok && !(await r.json().catch(() => ({ error: "json" }))).error);

  async function timed(url, init, ms) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try { return await fetch(url, { ...init, signal: ac.signal }); } finally { clearTimeout(t); }
  }
  const inTime = (r, ms) => new Promise((yes, no) => {
    const t = setTimeout(() => { no(new Error("late")); if (r.body && r.body.cancel) r.body.cancel().catch(() => {}); }, ms);
    r.json().then(yes, no).finally(() => clearTimeout(t));
  });

  const WAY_USES = +(TEST && Q.get("wu")) || 6, FRAIL = "ponte.frail";
  let frail = null;
  const isFrail = () => (frail === null ? (frail = Date.now() - Number(store.get(FRAIL) || 0) < 7 * 86400000) : frail);

  let guessed = false;
  const foresee = (on) => { if (on ? isFrail() || flagsNow().wl === false : !guessed) return; guessed = frail = on; L("frail", on ? "3" : "4"); };
  const frailOn = (b) => isFrail() && (!guessed || (b.usual > 0 && b.usual <= 800));
  const many = (b) => !!b.ways && flagsNow().wy !== false;
  const root = (b) => (many(b) ? b.url.replace(/(:\d+)?$/, b.ways[b.way]) : b.url);
  function nextWay(b) {
    let w = b.way;
    do w = (w + 1) % b.ways.length; while (w !== b.way && b.shut[w]);
    if (w === b.way) { if (!b.shut[w]) return false; b.shut = {}; w = (w + 1) % b.ways.length; }
    b.way = w; b.used = 0; dbg.ways.steps++;
    return true;
  }
  const wayFor = (b, len, held) => {
    const n = 1 + Math.ceil(len / 1200) + (held ? frailOn(b) ? 2 : 1 : 0);
    if (b.used && frailOn(b) && b.used + n > WAY_USES) nextWay(b);
    b.used += n;
    return !b.seen[b.way];
  };
  const once = (b, len) => { if (many(b)) wayFor(b, len); return root(b); };
  const hungMs = (b, cold, len, n) => (frailOn(b) || (n > 1 && b.usual) ? (cold ? Math.min(5000, Math.max(1500, 8 * b.usual)) : Math.min(3000, Math.max(700, 4 * b.usual))) + len / 12
    : cold || !b.usual || b.vain > 1 || mode === "connected" ? 0 : Math.min(5000, Math.max(1500, 6 * b.usual)) + len / 3);
  const over = (b, path, init, ms, held) => (!many(b) ? timed(b.url + path, init, ms) : new Promise((yes, no) => {
    let left = 0, n = 0, done = false, t = null, by = false;
    const tried = {};
    const go = () => {
      const len = (init.body || "").length, cold = wayFor(b, len, held), w = b.way, at = Date.now(), mine = ++n;
      const more = () => {
        clearTimeout(t); t = null;
        if (!b.seen[w]) b.shut[w] = true;
        if (done || n > 2 || (b.way === w && !nextWay(b))) return false;
        dbg.ways.twice++; go();
        return true;
      };
      left++; tried[w] = true;
      timed(root(b) + path, init, ms).then((r) => {
        left--; b.seen[w] = true; b.shut[w] = false;
        const took = Date.now() - at;
        if (!cold || !b.usual) b.usual = b.usual ? 0.7 * b.usual + 0.3 * took : cold ? took / 2 : took;
        if (mine < n) {
          b.vain++;
          if (by) { by = frail = false; L("frail", "0"); } else foresee(false);
          if (!frail && b.way !== w) { b.way = w; b.used = 1; }
        }
        if (done) return;
        done = true; clearTimeout(t);
        if (mine > 1) { dbg.ways.won++; if (!frail || guessed) { guessed = false; by = frail = true; L("frail", "1"); } }
        yes(r);
      }, (e) => {
        left--;
        if (done) { if (frail) store.set(FRAIL, String(Date.now())); return; }
        if (frailOn(b) && Date.now() - at < 700 && more()) return;
        if (Date.now() - at > 8000) { if (!b.seen[w]) b.shut[w] = true; if (b.way === w) nextWay(b); }
        if (!left) {
          const k = b.seen[b.way] ? -1 : b.ways.findIndex((_x, i) => b.seen[i] && !tried[i]);
          if (k >= 0) { b.way = k; b.used = 0; }
          done = true; clearTimeout(t); no(e);
        }
      });
      const wait = n < 3 ? hungMs(b, cold, len, n) : 0;
      if (wait) t = setTimeout(more, wait);
    };
    go();
  }));

  const hedged = (url, init, ms, slow) => new Promise((yes, no) => {
    let left = 1;
    const go = (n) => timed(url, init, n).then((r) => { clearTimeout(t); yes(r); }, (e) => { clearTimeout(t); if (--left < 1) no(e); });
    const t = setTimeout(() => { left++; slow(); go(ms); }, ms);
    go(2.5 * ms);
  });

  const rttOf = (b) => Math.max(b.rtt || 0, b.out ? Date.now() - b.out : 0);
  const askMs = (b) => (b.ok === false && MB.some((x) => x.ok) ? 10000 : Math.min(25000, Math.max(10000, 2 * (b.rtt || 0))));
  async function send(b, init) {
    const t = Date.now(), ms = askMs(b);
    b.out = b.out || t;
    try { const r = await over(b, sendPath(b), init, ms); b.rtt = Date.now() - t; return r; }
    catch (e) { if (Date.now() - t >= ms) b.rtt = ms; throw e; }
    finally { if (b.out === t) b.out = 0; }
  }
  function mark(b, ok) {
    if (ok && outAt) { outMs += Date.now() - outAt; outAt = 0; }
    if (ok) { const was = b.ok; b.ok = true; b.downSince = 0; if (was !== true) { L("mb", (b.id || b.kind) + " ok"); if (b.id === "cf") { rfCheck(); foresee(false); } if (b.kind === "cf") setTimeout(logSend, 1000); } return; }
    if (!b.downSince) { b.downSince = Date.now(); L("mb", (b.id || b.kind) + " miss"); if (b.id === "cf" && b.ok === null) foresee(true); }
    if (Date.now() - b.downSince > 10000 && b.ok !== false) { b.ok = false; L("mb", (b.id || b.kind) + " down"); }
    if (!outAt && MB.every((x) => x.downSince || x.ok === false)) outAt = Date.now();
  }
  function rfCheck() {
    if (!pc && warm && warm.rf !== relayFirst()) { dropWarm(); warmUp(); }
    else if (pc && !other && rfOf(pc) && !relayFirst()) { resetPeer(); dbg.rfRedo = (dbg.rfRedo || 0) + 1; L("rf.off", rfOff || "cf"); prePeer(); }
  }

  function post(msg) {
    if (msg.t === "hello" && !lTx.has(msg.o ? "o" : "h")) { lTx.add(msg.o ? "o" : "h"); L("tx", "hello" + (msg.o ? " o" : "")); }
    const live = MB.filter((b) => b.ok !== false);
    for (const b of live.length ? live : MB) {

      if (msg.t === "hello" && !(b.kind === "gas" && holdUntil && !b.busy)) {

        if (b.kind !== "gas" && !msg.o && oneLetter() && many(b) && isFrail() && !(b.first && b.first.room === room && b.ok)) readFirst(b, msg);
        else aside(b, msg);
        continue;
      }

      if (b.busy && pc && b.ans === pc && b.kind !== "gas" && !connectedAt && oneLetter() && msg.t === "cand" && / typ relay /.test((msg.c || {}).candidate || "")) { aside(b, msg, true); continue; }
      b.queue.push(msg); flush(b);
    }
    dbg.mailSends++;
  }

  const told = (t) => t.replace(/(candidate:\S+ \d+ \w+ )(\d+)( \S+ \d+ typ relay [^"\\\r\n]*?generation (\d+))/g,
    (all, x, p, y, g) => x + (1000 * (Math.min(+g, 7000) + 1) + 10 * Math.min(9, p >>> 24) + ((p >>> 16) & 7)) + y);

  function aside(b, msg, sure) {
    send(b, { method: "POST", headers: { "Content-Type": "text/plain" }, body: payload(b, told(JSON.stringify(b.rtt ? { ...msg, r: b.rtt } : msg))),
      ...(b.kind === "gas" ? NOFOLLOW : {}) }).then((r) => sure && taken(r), () => !sure).then((ok) => { if (sure && !ok) { b.queue.push(msg); flush(b); } });
  }
  async function readFirst(b, msg) {
    const r = room;
    await sleep(0);
    if (b.first && b.first.room === r) { await b.first.p; await sleep(30); }
    if (room === r && !other && !preOut && mode === "waiting") aside(b, msg);
  }

  const oneLetter = () => flagsNow().ol !== false;
  let ansUntil = 0, ansTimer = null;
  function ansWait(p, sdp, oid) {
    if (connectedAt) return;
    if (MB.some((b) => b.kind === "gas") && !/ typ (srflx|relay) /.test(sdp)) hold(oid && turnLive().length ? Math.max(C.GATHER_MS || 800, C.RELAY_WAIT_MS || 0) : C.GATHER_MS || 800);
    if (!/ typ relay /.test(sdp)) ansHold(p);
  }
  function ansHold(p) {
    let only = false;
    try { only = p.getConfiguration().iceTransportPolicy === "relay"; } catch (e) {   }
    if (!only || !oneLetter() || !turnLive().length) return;
    ansUntil = Date.now() + (C.ONE_MS || 0); clearTimeout(ansTimer); ansTimer = setTimeout(ansGo, C.ONE_MS || 0);
  }
  function ansGo() {
    if (!ansUntil) return;
    ansUntil = 0; clearTimeout(ansTimer); ansTimer = null;
    for (const b of MB) if (b.kind !== "gas") flush(b);
  }
  function asOne(f) {
    if (!oneLetter()) return f();
    const h = holdUntil, u = ansUntil;
    holdUntil = h || 1; ansUntil = u || 1;
    f();
    if (!u) ansGo();
    if (!h) release();
  }

  let holdUntil = 0, holdTimer = null;
  function hold(ms) { holdUntil = Date.now() + ms; clearTimeout(holdTimer); holdTimer = setTimeout(release, ms); }
  function release() {
    if (!holdUntil) return;
    holdUntil = 0; clearTimeout(holdTimer); holdTimer = null;
    for (const b of MB) flush(b);
  }
  async function flush(b) {
    if (b.busy || !b.queue.length) return;
    if (b.kind === "gas" && holdUntil) return;
    if (b.kind !== "gas" && ansUntil && b.queue.every((m) => /^(desc|cand|nomic)$/.test(m.t))) return;
    b.busy = true;
    const batch = (b.spare || []).splice(0).concat(b.queue.splice(0));
    b.ans = batch.some((m) => m.t === "desc" && m.d.type === "answer") ? pc : null;
    if (TEST && b.kind !== "gas" && dbg.one === undefined && b.ans) dbg.one = +/ typ relay /.test(JSON.stringify(batch));

    const took = Math.round(rttOf(b)), say = took > 3000 && batch.some((m) => m.t === "desc");
    const body = JSON.stringify(batch.length > 1 ? { t: "multi", m: batch, ...(say ? { r: took } : {}) } : say ? { ...batch[0], r: took } : batch[0]);
    const sure = batch.some((m) => /^(bye|decline|got)$/.test(m.t));
    let ok = false;
    for (let i = 0; i < 3 && !ok; i++) {
      try {
        const r = await send(b, { method: "POST", headers: { "Content-Type": "text/plain" }, body: payload(b, told(body)),
          ...(b.kind === "gas" && !sure ? NOFOLLOW : {}) });
        ok = await taken(r);
      } catch (e) {   }
      if (!ok) await sleep(600 * (i + 1));
    }
    mark(b, ok);
    b.busy = false;
    if (b.queue.length) flush(b);
  }

  function interval() {
    if (mode === "negotiating" && Date.now() - modeAt > 30000) return C.POLL_MS.waiting;
    if (mode === "standby" && resumeFresh()) return C.POLL_MS.negotiating;
    if (mode === "connected" && netNow() && pc && pc.signalingState === "have-local-offer") return C.POLL_MS.negotiating;
    if (mode === "connected" && still && Date.now() - still < 15000) return C.POLL_MS.negotiating;
    return C.POLL_MS[mode] || 1000;
  }

  async function letter(b, k) {
    if (!k || !window.caches) return null;
    try {
      const c = await caches.open("ponte-rooms"), at = new URL("pre/" + k + "/" + b.id, location.href).href, hit = await c.match(at);
      if (!hit) return null;
      c.delete(at);
      const x = await hit.json(), old = Date.now() - x.at;
      if (!x.j || !(old >= 0 && old < 60000)) return null;
      if (typeof x.j.now === "number") x.j.now += old;
      dbg.letters = (dbg.letters || 0) + 1; L("letter", b.id + " " + old);
      return x.j;
    } catch (e) { return null; }
  }
  async function pollOne(b) {
    b.timer = null;
    if (!room || mode === "idle" || !MB.includes(b)) return;
    b.polling = true;
    dbg.polls++;

    const first = !b.first || b.first.room !== room, t0 = Date.now();
    let open = null, k = "", pre = null;
    if (first) { b.first = { room, key: false }; b.first.p = new Promise((x) => { open = x; }); }
    const wait = first ? 0 : lpWait(b);
    b.lp = false;
    try {
      if (first && !(TEST && (Q.has("turnfail") || Q.get("ice")))) k = await roomKey(room).catch(() => "");
      if (first) pre = await letter(b, k);
      b.heldAt = wait ? Date.now() : 0;
      if (wait) setTimeout(prePeer, heldMs(b) + 20);
      const r = pre || await (first && b.kind === "gas" ? hedged(b.url + recvPath(b, 0, k), { cache: "no-store" }, askMs(b), () => { mark(b, false); checkServers(); })
        : over(b, recvPath(b, wait, k), { cache: "no-store" }, askMs(b) + (b.kind === "gas" ? wait : 0), b.kind !== "gas" && wait));
      b.closed = r.status === 403;
      if (!pre && !r.ok) throw new Error("recv " + r.status);

      if (wait && !pre && b.kind !== "gas" && /no-transform/.test(r.headers.get("Cache-Control") || "")) { polledAt = Date.now(); if (mode === "waiting" && !pc) prePeer(); }
      const w0 = b.way, j = pre || await (wait && b.kind !== "gas" ? inTime(r, wait + Math.max(1500, 4 * b.usual)) : r.json())
        .catch((e) => { if (wait && many(b) && b.way === w0) { nextWay(b); if ((!frail || guessed) && e.message === "late") { guessed = false; frail = true; L("frail", "2"); } } throw e; });
      if (j && j.error === "closed") { b.closed = true; throw new Error("closed"); }
      const { now, rows } = j;
      b.lp = !!(wait && j.w) || (first && b.kind === "gas");
      if (b.lp && b.kind !== "gas") dbg.held++;
      mark(b, true);
      if (first) { b.took = Date.now() - t0; open(j); if (k && j.ice) keyIn(b, j.ice, k); }
      if (typeof now === "number") skew = now - Date.now();
      const got = [];
      for (const row of rows || []) {
        b.after = Math.max(b.after, row.id);
        let m;
        try { m = JSON.parse(row.body); } catch (x) { continue; }
        if (m && m.t === "note" && typeof m.mid === "string") noteRow(b, row.id, m.mid);
        if (m && m.t !== "rep" && m.r > 3000) farBy = Math.max(farBy, Math.min(12000, m.r));
        if (m && m.t === "hello") m.way = (rttOf(b) + (typeof m.r === "number" ? m.r : rttOf(b))) / 2 + Math.min(rttOf(b), Math.max(0, now - row.ts));
        for (const x of m && m.t === "multi" && Array.isArray(m.m) ? m.m : [m]) got.push([row.peer, x, now - row.ts]);
      }

      for (const [from, x] of got) if (x && x.t === "bye") quit.set(from, Math.max(quit.get(from) || 0, seqOf(x)));
      const old = rxOld(got);
      if (old.quiet.size) L("rx.old", old.quiet.size + " " + Math.round(old.max / 1000));
      for (const [from, x, age] of got) await deliver(from, x, age, old.quiet.has(x));
      if (!rows || rows.length < 60) { if (!pre) polledAt = Date.now(); if (mode === "waiting" && !pc) prePeer(); }
    } catch (e) { mark(b, false); }
    if (first) { b.took = b.took || Date.now() - t0; open(null); }
    b.polling = false; b.heldAt = 0;
    if (mode === "idle" || b.timer || !MB.includes(b)) return;
    checkServers();
    b.timer = setTimeout(() => pollOne(b), b.ok === false ? Math.max(interval(), 5000) : pre || (b.lp && lpWait(b)) ? 0 : interval());
  }
  function startPolling() { for (const b of MB) if (!b.timer && !b.polling) pollOne(b); }
  function kick() {
    for (const b of MB) if (b.timer) { clearTimeout(b.timer); b.timer = null; pollOne(b); }
  }
  function stopPolling() { for (const b of MB) { clearTimeout(b.timer); b.timer = null; } }
  function checkServers() {
    if (mode === "connected" || mode === "idle") return;
    if (MB.length && MB.every((b) => b.closed)) {
      setStatus("این لینک باز نمی‌شود. لینک درست را از کسی که فرستاده بگیرید.");
      return;
    }
    if (MB.length && MB.every((b) => b.ok === false)) {
      setStatus("سرور در دسترس نیست — از «راه‌های دیگر» استفاده کنید");
      openLadder();
    }
  }

  function staleRx(m, age) {
    if (!(age > 20000) || !m || typeof m !== "object") return false;
    if (m.t === "hello") return true;
    if (m.t === "bye" && !m.to) return age >= 30000;
    if (m.t === "decline") return age >= 90000;
    if (m.t === "note" || m.t === "got") return false;
    return m.to !== me;
  }
  function rxOld(got) {
    const quiet = new Set(), mids = new Set();
    let max = 0;
    for (const [, m, age] of got) {
      if (!staleRx(m, age) || m.t === "cand" || m.t === "rep" || m.t === "log") continue;
      if (m.mid) { if (seen.has(m.mid) || mids.has(m.mid)) continue; mids.add(m.mid); }
      quiet.add(m); max = Math.max(max, age);
    }
    return { quiet, max };
  }

  async function deliver(from, m, age, quiet) {
    if (!m || typeof m !== "object") return;
    noteK(from, m);

    const c0 = conN, mid = m.mid && (m.t === "desc" || m.t === "cand" ? m.mid + " " + conN : m.mid);
    if (mid) { if (seen.has(mid)) return; seen.add(mid); if (seen.size > 5000) seen.clear(); }
    if (quiet) {   } else if (m.t === "hello") { if (from !== lHello || !!m.o !== lHelloO) { lHello = from; lHelloO = !!m.o; L("rx", "hello" + (m.o ? " o" : "") + " " + Math.round(age || 0)); } }
    else if (m.t !== "cand" && m.t !== "rep" && m.t !== "log") L("rx", m.t + (m.d && m.d.type ? " " + m.d.type : "") + (age ? " " + Math.round(age) : ""));
    try { await onSignal(from, m, age); } catch (e) { console.warn("signal", e); L("err", "signal " + (e && e.name) + " " + (e && e.message)); }
    if (conN !== c0 && m.mid && m.t === "desc") seen.add(m.mid + " " + conN);
  }

  let netAt = 0, still = 0;
  const netNow = () => !!netAt && Date.now() - netAt < 10000;

  let conTop = 0;
  let conN = 0, heldK = 0, joinK = 0;
  const peerK = new Map();
  function noteK(from, m) {
    if (!m || typeof m.k !== "number" || m.k <= (peerK.get(from) || 0)) return;
    peerK.set(from, m.k);
  }

  function signal(msg, both = false, why = "", spare = false) {
    msg.mid = me + "." + ++seq;
    if (netNow() && (msg.t === "desc" || msg.t === "cand")) { both = true; if (msg.t === "desc") msg.net = 1; }
    if (msg.t === "desc" || msg.t === "cand") { msg.k = conN; if (msg.d && heldK) msg.a = heldK; }
    if (msg.t === "desc" && narrow()) msg.n = 1;
    if (msg.d && msg.d.type === "offer") { offMid = msg.mid; if (answered && answered.p === pc && answered.mid) msg.w = answered.mid; }
    const live = dc && dc.readyState === "open" && pc && pc.connectionState === "connected";
    if (msg.t !== "cand" && msg.t !== "rep" && msg.t !== "log") L("tx", msg.t + (msg.d && msg.d.type ? " " + msg.d.type : "") + (why ? " " + why : "") + (msg.to && live ? " dc" : ""));
    if (msg.to && live) {
      try { dc.send(told(JSON.stringify(msg))); dbg.dcSends++; if (!both) return; } catch (e) {   }
    }
    if (!spare) { post(msg); return; }

    for (const b of MB) (b.spare || (b.spare = [])).push(msg);
    const p = pc;
    setTimeout(() => {
      const left = MB.filter((b) => b.spare && b.spare.includes(msg)); for (const b of left) b.spare = b.spare.filter((x) => x !== msg);
      if (pc !== p || !left.length) return;
      if (dc && dc.readyState === "open" && pc.connectionState === "connected") try { dc.send(told(JSON.stringify(msg))); return; } catch (e) {   }
      post(msg);
    }, 6000 + 2 * slowBy);
  }

  const devOf = new Map(), phoneOf = new Map();

  let tabId = "", phone = "", peerAt = 0, downAt = 0, asking = false;
  async function busyIfLive(from) {
    if (asking || !pc) return;
    asking = true;
    const p = pc, came = async () => { let n = 0; (await p.getStats()).forEach((s) => { if (s.type === "inbound-rtp" || s.type === "transport") n += s.bytesReceived || 0; }); return n; };
    try {
      const was = await came();
      await sleep(1500);
      if (pc === p && p.connectionState === "connected" && (await came()) > was) post({ t: "busy", to: from, mid: me + "." + ++seq });
    } catch (e) {   }
    asking = false;
  }
  function phoneId() {
    if (TEST) return Q.get("ph") || devId();
    try { phone = phone || localStorage.getItem("ponte.phone") || ""; } catch (e) {   }
    if (!phone) { phone = rnd(8); try { localStorage.setItem("ponte.phone", phone); } catch (e) {   } }
    return phone;
  }
  function devId() {
    try { tabId = tabId || sessionStorage.getItem("ponte.tab") || ""; } catch (e) {   }
    if (!tabId) { tabId = rnd(6); try { sessionStorage.setItem("ponte.tab", tabId); } catch (e) {   } }
    return tabId;
  }
  function keepsPeer(from, m) {
    const up = !!pc && pc.connectionState === "connected";
    if (typeof m.dv !== "string" || m.dv === devOf.get(other) || (typeof m.ph === "string" && m.ph === phoneOf.get(other))) return up;
    if (!up && Date.now() - Math.max(lastFromPeer, peerAt, downAt) > 12000 + (connectedAt ? lateBy() : 0)) return false;
    dbg.third = (dbg.third || 0) + 1; L("third", up ? "up" : connectedAt ? "break" : "setup");
    if (up) busyIfLive(from);
    return true;
  }
  function onBusy(from) {
    if (!local || connectedAt || (other && other !== from)) return;
    dbg.gotBusy = true;
    leave("الان در تماس دیگری هستند. کمی بعد دوباره زنگ بزنید.");
  }

  let lag = 0;
  const lateBy = () => Math.max(0, lag - 3000);

  let slowBy = 0;
  let outMs = 0, outAt = 0;
  const outage = () => outMs + (outAt ? Date.now() - outAt : 0);
  const offerWait = () => (C.OFFER_WAIT_MS || 0) + 3 * slowBy;
  let farBy = 0;
  function lagOf(m) {
    const x = typeof m.j === "number" && m.j && typeof m.s === "number" ? Date.now() + skew - m.j - m.s : 0;
    lag = x > 0 && x < 25000 ? x : 0;
    slowBy = Math.max(0, Math.min(25000, Number(m.way) || 0) - 3000);
  }

  async function onSignal(from, m, age) {
    if (m.n === 1) slowOf.add(from);
    if (m.t === "hello") {
      lagOf(m);
      if (age > 20000) return;
      if (typeof m.ph === "string" && m.ph === phoneId()) return;
      if (gone.has(from)) return;
      if (seqOf(m) < (quit.get(from) || 0)) return;
      if (from === other) lastFromPeer = Date.now();

      if (typeof m.dv === "string") devOf.set(from, m.dv);
      if (typeof m.ph === "string") phoneOf.set(from, m.ph);

      const pre = preOn();

      const held = m.l && typeof m.l[me] === "string" && m.l[me] === (qOid || (quiet && quiet.from === from && quiet.oid));
      earlyHello = { from, l: m.l, s: m.s, j: pre ? m.j : undefined, o: pre && !held ? helloOffer(m) : null, age: Math.max(0, age || 0), at: Date.now(), n: seqOf(m), k: m.k };
      if (mode === "standby" && !document.body.classList.contains("incall")) { ring(from, seqOf(m), earlyHello); return; }
      if (!local) return;
      if (held && (!other || other === from)) return;
      if (await lineMeet(from, m, m.q)) return;
      if (m.q && !other) { startPeer(from, true); return; }
      if (other && other !== from) {
        if (keepsPeer(from, m)) return;
        resetPeer();
      }

      if (other === from && pc && !connectedAt && heldK && typeof m.k === "number" && m.k > heldK) { dbg.anew = (dbg.anew || 0) + 1; L("anew", "hello"); sess = null; resetPeer(); }

      if (!pc && !other && !turnLive().length && turnAsk && !cfReach() && flagsNow().rf !== false) {
        const my = turnNo;
        await Promise.race([turnAsk, sleep(2000)]);
        if (pc || other || my !== turnNo) return;
      }
      if (await takeOffer(from, earlyHello)) return;
      if (other) return;

      const w = typeof m.s === "number" ? m.s + Math.max(0, age || 0) : null;
      if (!pre || typeof m.j !== "number" || !m.j || !joinJ) { startPeer(from, false, w !== null && inAt ? Date.now() - inAt > w : null); return; }

      if (joinJ !== m.j ? joinJ < m.j : me < from) startPeer(from, false, !!(preOid && preOut === preOid));
      else startPeer(from, false, w !== null && w < (C.PRE_WAIT_MS || 0));
      return;
    }
    if (m.t === "decline") { if (age < 90000) onDecline(); return; }
    if (m.t === "busy") { if (m.to === me && age < 20000) onBusy(from); return; }
    if (m.t === "bye" && !m.to) {

      quit.set(from, seqOf(m));
      if (age < 30000 && inc && !inc.via && (!ringer || ringer === from)) missed();
      if (from === other && qWait && age < 30000) leave("طرف مقابل تماس را تمام کرد.", true);
        return;
    }
    if (m.t === "note") { onNote(from, m); return; }
    if (m.t === "got") { onGot(m); return; }
    if (m.to === me && m.t === "qa" && !local) { quietMore(from, m); return; }
    if (m.to !== me || !local) return;
    if (gone.has(from)) return;

    if (m.t === "bye" && m.end && typeof m.a === "number" && m.a <= joinK) { L("rx.dead", "bye"); return; }
    if (m.t === "qa") { const b = qBusy; qBusy = (async () => { await b; await lineTake(from, m); })(); await qBusy; return; }
    if (m.t === "qno") {
      const q = lines.get(from);
      if (q && q.oid === m.oid) lineLost(q, "gone there"); else if (!q && !m.oid) lineAsk();
      return;
    }
    if (!other && m.t === "cand" && lines.has(from)) { await lineMore(lines.get(from), [m.c]); return; }
    if ((m.t === "desc" || m.t === "here") && await lineMeet(from, m, m.oid)) { if (m.t === "here" || (m.d && m.d.type === "answer")) return; }
    if (m.t === "here") {
      if (other === from && typeof m.k === "number") heldK = m.k;
      if (other === from) signal({ t: "ok", to: from, oid: m.oid }, true); else if (!other) startPeer(from, true);
      return;
    }
    if (m.t === "ok") {
      if (from === other && qWait && m.oid === qOid) { lastFromPeer = Date.now(); qWait = 0; if (pc && pc.connectionState === "connected") { if (sess && sess.sig == null) sess.sig = 0; onState(); } }
      return;
    }
    if (!other && m.t === "desc" && deadN.has(m.a)) { startPeer(from, true); return; }
    if (!other) startPeer(from, false, m.t === "desc" ? true : null);
    if (from !== other) { if (m.t === "desc") seen.delete(m.mid + " " + conN); return; }
    lastFromPeer = Date.now();
    if (m.t === "desc" || m.t === "cand") lastNeg = lastFromPeer;
    if (m.t === "chat" || m.t === "img") { onChat(m); return; }
    if (m.t === "bye") {
      if (m.end) { leave("طرف مقابل تماس را تمام کرد.", true); return; }
      setStatus("صفحهٔ طرف مقابل بسته شد. کمی منتظر می‌مانم…");
      gone.add(from);
      resetPeer();
      setMode("waiting");
      startHello(2000);
      clearTimeout(byeTimer);
      byeTimer = setTimeout(() => { if (local && !other && mode === "waiting") leave("طرف مقابل برنگشت؛ تماس تمام شد.", true); }, 60000);
      return;
    }
    if (m.t === "redo") { if (!connectedAt && !preFail) fallBack(false); return; }
    if (m.t === "rep") { peerRep = m.r; return; }
    if (m.t === "log") { logTake(m.logs); return; }
    if (m.t === "cv") { if (m.m && m.m.k === "w") camOpen(); if (CAM) CAM.take(m.m); return; }
    if (m.t === "slow") { peerSlow = { q: Number(m.q) || 0, at: Date.now() }; return; }
    if (m.t === "nomic") {
      const n = Number(String(m.mid || "").split(".")[1]) || 0;
      if (n > peerMicSeq) { peerMicSeq = n; show("peerNoMic", !m.off); dbg.peerNoMic = !m.off; }
      return;
    }
    if (m.t === "cam") {
      const n = Number(String(m.mid || "").split(".")[1]) || 0;
      if (n > peerCamSeq) {
        peerCamSeq = n;
        if (m.on) { if (remoteLive()) remoteVideo(true); } else { camOffAt = Date.now(); if (!own) remoteVideo(false); }
      }
      return;
    }
    if (m.t === "away" || m.t === "back") {
      peerAway = m.t === "away"; dbg.peerAway = peerAway;
      if (mode === "connected") setStatus(peerAway ? "طرف مقابل از صفحهٔ تماس بیرون رفته؛ با برگشتنش تصویر برمی‌گردد." : "وصل شدید ✅");
      return;
    }
    if (m.t === "desc") await onDesc(m);
    else if (m.t === "cand") {
      if (!connectedAt) { heard.push(m.c); if (heard.length > 60) heard.shift(); }
      try { await pc.addIceCandidate(m.c); } catch (e) { if (!ignoreOffer) console.warn("cand", e); }
    }
  }
  async function onDesc(m) {
    const d = m.d;
    if (!d || !pc) return;
    if (typeof m.a === "number" && m.a !== conN) {
      dbg.dead = (dbg.dead || 0) + 1; L("rx.dead", d.type + " for");
      if (!pc.remoteDescription && pc.signalingState === "stable" && !makingOffer && pc.onnegotiationneeded) { offerAfter = 0; clearTimeout(offerTimer); pc.onnegotiationneeded(); }
      return;
    }
    if (m.net && connectedAt) netAt = Date.now();
    if (preFail && m.oid && other === preFailOf) return;
    if (d.type === "offer" && m.oid && m.oid === answeredOid && pc.remoteDescription) return;
    if (d.type === "answer" && m.oid && preOid && m.oid !== preOid) {
      dbg.preStale = (dbg.preStale || 0) + 1; sendPre(); return;
    }
    if (d.type === "answer" && (pc.signalingState === "stable" || twSelf === pc)) return;

    if (d.type === "answer" && (m.oid ? !preOid : m.w && m.w !== offMid)) { dbg.staleAns = (dbg.staleAns || 0) + 1; L("rx.dead", "answer to"); return; }

    const anew = d.type === "offer" && !connectedAt && heldK && typeof m.k === "number" && m.k > heldK;
    if (anew) { dbg.anew = (dbg.anew || 0) + 1; L("anew", "offer"); renew(); }
    const collision = d.type === "offer" && (makingOffer || (pc.signalingState !== "stable" && twSelf !== pc));

    ignoreOffer = !polite && collision && !(preOid && !preTo) && !(roleOf(d) && !pc.remoteDescription) && !(m.w && m.w === offMid && !makingOffer);
    if (ignoreOffer) return;
    if (typeof m.k === "number") heldK = m.k;
    try {
      await setRemote(d);
      if (anew) for (const c of heard) await pc.addIceCandidate(c).catch(() => {});
      if (d.type === "offer") {
        if (TEST && Q.has("ansfail") && !dbg.ansFailed) { dbg.ansFailed = 1; throw new Error("test: answer refused"); }
        await setLocal();
      }
    } catch (e) {
      if (d.type !== "offer" || connectedAt || !pc) throw e;
      console.warn("answer", e);
      renew(); if (typeof m.k === "number") heldK = m.k;
      await setRemote(d);

      for (const c of heard) await pc.addIceCandidate(c).catch(() => {});
      await setLocal();
    }
    if (preOid) { preOid = preTo = null; clearTimeout(preTimer); }
    if (d.type === "offer") {
      if (m.oid) { answeredOid = m.oid; answeredN = seqOf(m); }
      answered = { p: pc, role: roleOf(pc.localDescription), mid: m.mid };

      ansWait(pc, (pc.localDescription && pc.localDescription.sdp) || "", m.oid);
      const ans = m.oid ? { t: "desc", to: other, d: pc.localDescription, oid: m.oid } : { t: "desc", to: other, d: pc.localDescription, w: m.mid };
      const lost = TEST && Q.has("noans") && (m.oid || Q.get("noans")) && !dbg.noAns;
      if (lost) { dbg.noAns = 1; ans.mid = me + "." + ++seq; } else signal(ans);
      if (!(lost && Q.get("noans") === "all")) descAgain(ans, 0);
    }
  }

  const AGAIN_MS = [5000, 5000, 10000, 20000];
  let againTimer = null;

  function descAgain(msg, n) {
    clearTimeout(againTimer);
    const p = pc, offer = msg.d && msg.d.type === "offer";
    if (n >= AGAIN_MS.length) return;
    againTimer = setTimeout(() => {
      if (offer && pc === p && other && !connectedAt && p.signalingState === "stable" && !/^(connected|completed)$/.test(p.iceConnectionState)) return addrAgain(p);
      if (pc !== p || (p.connectionState === "connected" && !(offer && netNow())) || p.signalingState !== (offer ? "have-local-offer" : "stable")) return;
      const d = offer ? offerOf(p) : p.localDescription;
      if (!d || d.type !== msg.d.type) return;
      msg.d = d;
      dbg.again = (dbg.again || 0) + 1; L("tx", "desc " + d.type + " again");
      post(msg);
      descAgain(msg, n + 1);
    }, AGAIN_MS[n]);
  }

  function addrAgain(p) {
    const s = (p.localDescription && p.localDescription.sdp) || "", mid = (/^a=mid:(\S+)/m.exec(s) || [])[1] || "0";
    const l = [...new Set(s.match(/^a=candidate:.+$/gm) || [])].slice(0, 20);
    if (l.length) L("tx", "cand again");
    for (const c of l) signal({ t: "cand", to: other, c: { candidate: c.slice(2).trim(), sdpMid: mid, sdpMLineIndex: 0 } });
  }

  const roleOf = (d) => ((d && /\ba=setup:(active|passive)\b/.exec(d.sdp || "")) || [])[1] || "";
  function offerOf(p) {
    const d = p.localDescription;
    if (!d || d.type !== "offer" || connectedAt || !answered || answered.p !== p || !answered.role) return d;
    return { type: d.type, sdp: d.sdp.replace(/\ba=setup:actpass\b/g, "a=setup:" + answered.role) };
  }

  const UA0 = navigator.userAgent;
  const verOf = (m) => (m ? Number(m[1]) * 100 + Number(m[2] || 0) : 0);
  const IOS_V = /iPhone|iPad|iPod/.test(UA0) ? verOf(UA0.match(/ OS (\d+)_(\d+)/)) : 0;
  const SAFARI_V = IOS_V || (/Safari/.test(UA0) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(UA0) ? verOf(UA0.match(/Version\/(\d+)\.(\d+)/)) : 0);
  const PCP = window.RTCPeerConnection ? RTCPeerConnection.prototype : {};
  const OLD_NEG = (SAFARI_V > 0 && SAFARI_V < 1504) || !("restartIce" in PCP) || (!!PCP.setLocalDescription && PCP.setLocalDescription.length > 0);
  dbg.oldNeg = OLD_NEG;
  async function setLocal() {
    if (!OLD_NEG) return pc.setLocalDescription();
    return pc.setLocalDescription(pc.signalingState === "have-remote-offer" ? await pc.createAnswer() : await pc.createOffer());
  }

  function lowRate(d) {
    try {
      if (!d || typeof d.sdp !== "string" || !d.sdp) return d;
      const nl = d.sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
      const ls = d.sdp.split(nl), out = [];
      let changed = false;
      for (let i = 0; i < ls.length;) {
        let j = i + 1;
        while (j < ls.length && !ls[j].startsWith("m=")) j++;
        const sec = ls.slice(i, j);
        const op = sec[0].startsWith("m=audio ") ? sec.map((l) => /^a=rtpmap:(\d+) opus\/48000\b/i.exec(l)).find(Boolean) : null;
        if (op) {
          const head = "a=fmtp:" + op[1] + " ";
          let fm = sec.findIndex((l) => l.startsWith(head));
          if (fm < 0) { fm = sec.indexOf(op.input) + 1; sec.splice(fm, 0, head + "usedtx=1"); changed = true; }
          else {
            const rest = sec[fm].slice(head.length).replace(/[;\s]+$/, "");
            if (!/(^|;)\s*usedtx=/i.test(rest)) { sec[fm] = head + (rest ? rest + ";" : "") + "usedtx=1"; changed = true; }
          }
          if (!sec.some((l) => /^a=(max)?ptime:/i.test(l))) { sec.splice(fm + 1, 0, "a=ptime:60"); changed = true; }
        }
        out.push(...sec);
        i = j;
      }
      return changed ? { type: d.type, sdp: out.join(nl) } : d;
    } catch (e) { return d; }
  }

  async function setRemote(d0, p = pc) {
    const d = lowRate(d0);
    if (tw && tw.p === p && (tw.on || twSelf === p)) { tw.late = twSelf === p; tw.on = false; tw.again = true; }
    const raw = async (e) => {
      if (d === d0) throw e;
      await p.setRemoteDescription(d0);
      L("sdp.raw", e && e.name);
    };
    try { await p.setRemoteDescription(d); } catch (e) {
      if (d.type === "offer" && p.signalingState === "have-local-offer") {
        await p.setLocalDescription({ type: "rollback" });
        await p.setRemoteDescription(d).catch(raw);
      } else await raw(e);
    }
    if (p === pc && sess && sess.sig == null) {
      sess.sig = Math.max(0, Date.now() - sess.t0);
      if (rfOf(pc)) {
        const p = pc;
        clearTimeout(rfTimer);
        rfTimer = setTimeout(() => { if (pc === p && !connectedAt) rfDrop("slow"); }, TEST && Q.get("rfms") ? Number(Q.get("rfms")) : RF_MS + Math.max(lateBy(), 2 * slowBy));
      }
    }
  }

  const RF_MS = 15000;
  let rfTimer = null;
  function rfDrop(why) {
    if (rfOff || !pc || !rfOf(pc)) return;
    rfOff = why; dbg.rfOff = why; L("rf.drop", why);
    try { pc.setConfiguration(cfgOf(pc)); } catch (e) {   }
    restart(true, "rf");
  }

  let ruBad = 0, ruTls = null, ruN = [0, 0, 0, 0], ruQ = [], ruTried = false, ruAt = 0, ruOver = false;

  const ruBack = (dead) => ruOff === "bad" && (dead || ruOver || Date.now() - ruAt > 10000);
  function ruTick(r, lc, rtt, lost, got, lossOut, asked, told, own, lives) {

    const now4 = [lost || 0, got || 0, ...own]; if (now4.some((v, i) => v < ruN[i])) ruN = now4;
    const [dl, dg, ol, oh] = now4.map((v, i) => v - ruN[i]), heardRtp = dl + dg >= 20, heardOwn = ol + oh >= 600;
    if (heardRtp || heardOwn) ruN = now4;
    if (ruQ.length && asked < ruQ[ruQ.length - 1][0]) ruQ = [];
    ruQ.push([asked || 0, told || 0]); ruQ = ruQ.slice(-15);
    let k = ruQ.length - 1; while (k > 0 && ruQ[ruQ.length - 1][0] - ruQ[k][0] < 6) k--;
    const q = asked - ruQ[k][0], deaf = q >= 6 && 3 * (told - ruQ[k][1]) <= q;
    r.forEach((s) => {
      const c = s.type === "candidate-pair" && s.responsesReceived > 0 && r.get(s.localCandidateId);
      if (c && c.candidateType === "relay" && c.relayProtocol && c.relayProtocol !== "udp" && s.totalRoundTripTime > 0) ruTls = Math.round((1000 * s.totalRoundTripTime) / s.responsesReceived);
    });
    if (ruOff === "bad" && lc && lc.candidateType === "relay" && lc.relayProtocol && lc.relayProtocol !== "udp") ruOver = true;
    if (ruOff || ruTried || localRelay < 2 || !lc || lc.candidateType !== "relay" || lc.relayProtocol !== "udp") { ruBad = 0; return; }
    const lossIn = Math.max(heardRtp ? dl / (dl + dg) : 0, heardOwn ? ol / (ol + oh) : 0);
    const bad = (!lives && (deaf || Math.max(lossIn, lossOut || 0) >= 0.2)) || (rtt != null && rtt > (ruTls != null ? Math.max(600, 2 * ruTls + 200) : 800));
    if (bad) ruBad++; else if (heardRtp || heardOwn) ruBad = 0;
    if (ruBad >= 4) { ruTried = true; ruSet("bad"); }
  }

  function ruSet(why) {
    ruOff = why; ruBad = 0; ruQ = []; ruAt = Date.now(); ruOver = false; dbg.ruOff = why; L("ru", why || "on");
    try { pc.setConfiguration(cfgOf(pc)); } catch (e) {   return; }
    netAt = Date.now();
    restart(true, "ru");
  }

  const DEEP = 5;
  let tw = null, twSelf = null;
  function voiceFirst(sdp, red) {
    const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n", ls = sdp.split(nl), i = ls.findIndex((l) => l.startsWith("m=audio "));
    if (i < 0) return null;
    let j = i + 1; while (j < ls.length && !ls[j].startsWith("m=")) j++;
    const pt = (n) => { const m = ls.slice(i, j).map((l) => new RegExp("^a=rtpmap:(\\d+) " + n + "/48000\\b", "i").exec(l)).find(Boolean); return m && m[1]; };
    const op = pt("opus"), rd = pt("red"), h = ls[i].split(" "), all = h.slice(3);
    if (!op || !rd || !all.includes(op) || !all.includes(rd)) return null;
    ls[i] = [...h.slice(0, 3), ...(red ? [rd, op] : [op, rd]), ...all.filter((x) => x !== op && x !== rd)].join(" ");
    return ls.join(nl);
  }

  function ownAnswer(sdp, mine, was) {
    const D = /^a=(sendrecv|sendonly|recvonly|inactive)\b/m, cut = (s) => s.split(/^(?=m=)/m), t = cut(sdp), m = cut(mine), w = cut(was);
    const dir = (x) => { const d = (D.exec(x) || [0, "sendrecv"])[1]; return [d.startsWith("send"), d.includes("recv")]; };
    if (t.length !== m.length || m.length !== w.length || m.some((x, i) => i && dir(x)[0] && !dir(w[i])[0])) return null;
    return t.map((x, i) => { if (!i) return x; const [s, v] = dir(x), [ms, mv] = dir(m[i]); return x.replace(D, "a=" + (s && mv ? (v && ms ? "sendrecv" : "sendonly") : v && ms ? "recvonly" : "inactive")); }).join("");
  }

  function twTick(p, sent, lost, at, now, room, ours, heavy = 0) {
    if (!tw || tw.p !== p || sent < tw.t) tw = { p, on: false, again: false, off: false, s: sent, l: lost, t: sent, now, at, was: 0, bad: 0, why: "", hs: sent, hl: lost, out: null, top: DEEP };
    const upto = at > tw.at ? sent - (sent - tw.t) * Math.min(1, Math.max(0, now - at) / Math.max(1, now - tw.now)) : null;
    tw.t = sent; tw.now = now; tw.at = at;
    if (upto !== null && upto - tw.hs >= 30) { tw.out = Math.min(1, Math.max(0, lost - tw.hl) / (upto - tw.hs)); tw.hs = upto; tw.hl = lost; }
    if (heavy && tw.off && !tw.on && tw.why === "ov") { tw.off = false; tw.why = ""; }
    if (tw.off) return tw.on ? "off" : "";
    if (ours) {
      if (tw.on || tw.again) { tw.off = true; tw.again = false; tw.why = "ov"; return tw.on ? "off" : ""; }
      if (upto !== null) { tw.s = upto; tw.l = lost; }
      return "";
    }
    if (tw.again) return room || heavy ? "on" : "";
    if (heavy && !tw.on) { if (upto !== null) { tw.s = upto; tw.l = lost; } tw.was = heavy; tw.bad = 0; return "on"; }
    const n = upto === null ? 0 : upto - tw.s; if (n < 100) return "";
    const share = Math.max(0, lost - tw.l) / n; tw.s = upto; tw.l = lost;
    if (!tw.on) { if (share < 0.02 || !room) return ""; tw.was = share; tw.bad = 0; return "on"; }
    tw.bad = share >= (tw.was >= 0.2 ? tw.was + 0.4 * (1 - tw.was) : Math.min(0.3, Math.max(0.15, 2.5 * tw.was))) ? tw.bad + 1 : 0;
    if (tw.bad > 1 && tw.k > 1) { tw.top = tw.k >> 1; tw.bad = 0; }
    if (tw.bad > 1) { tw.off = true; tw.why = String(Math.round(100 * share)); return "off"; }
    return "";
  }

  let hv = null;
  function heavyTick(p, now4, out) {
    if (!hv || hv.p !== p) hv = { p, i: 0, o: 0, ni: 0, no: 0, c: now4, on: false, calm: 0 };
    if (now4.some((v, k) => v < hv.c[k])) hv.c = now4;
    const [l, g, ol, og] = now4.map((v, k) => v - hv.c[k]); let seen = false;
    if (l + g >= 20 || ol + og >= 1200) { const s = l + g >= 20 ? l / (l + g) : ol / (ol + og); hv.i = hv.ni++ ? 0.6 * hv.i + 0.4 * s : s; hv.c = now4; seen = true; }
    if (out != null) { hv.o = hv.no++ ? 0.6 * hv.o + 0.4 * out : out; seen = true; }
    const s = Math.max(hv.ni > 1 || hv.i >= 0.35 ? hv.i : 0, hv.no > 1 || hv.o >= 0.35 ? hv.o : 0);
    if (seen) { hv.calm = hv.on && s < 0.1 ? hv.calm + 1 : 0; hv.on = hv.on ? hv.calm < 6 : s >= 0.2; }
    return hv.on ? Math.max(s, 0.1) : 0;
  }

  const deepK = (share) => (share <= 0.02 ? 1 : Math.max(1, Math.min(DEEP, Math.ceil(Math.log(0.02) / Math.log(Math.min(0.95, share))) - 1)));
  const DEEPER = `const S = new Map();
  onmessage = ({ data: m }) => { if (m.gone) S.delete(m.id); else S.set(m.id, m.k); };
  onrtctransform = ({ transformer: t }) => {
    const id = t.options.id, past = []; if (!S.has(id)) S.set(id, t.options.k);
    t.readable.pipeThrough(new TransformStream({ transform(f, c) {
      try {
        const u = new Uint8Array(f.data), k = S.get(id) || 1, ts = (f.timestamp === undefined ? f.getMetadata().rtpTimestamp : f.timestamp) >>> 0; let i = 0, skip = 0, n = 0;
        while (i + 4 < u.length && u[i] & 128) { skip += ((u[i + 2] & 3) << 8) | u[i + 3]; i += 4; n++; }
        const pt = u[i] & 127, cur = u.slice(++i + skip);
        if (pt === t.options.pt && (n || skip === 0) && cur.length) {
          const use = []; let size = 1 + cur.length;
          for (let j = past.length - 1; j >= 0 && use.length < k; j--) { const p = past[j], w = (ts - p.ts) >>> 0; if (!w || w > 16383 || p.d.length > 1023 || size + 4 + p.d.length > 1120) break; size += 4 + p.d.length; use.unshift(p); }
          if (use.length || !n) {
            const o = new Uint8Array(size); let h = 0;
            for (const p of use) { const w = (ts - p.ts) >>> 0, l = p.d.length; o[h] = 128 | pt; o[h + 1] = w >> 6; o[h + 2] = ((w & 63) << 2) | (l >> 8); o[h + 3] = l & 255; h += 4; }
            o[h++] = pt; for (const p of use) { o.set(p.d, h); h += p.d.length; } o.set(cur, h);
            f.data = o.buffer;
          }
          past.push({ ts, d: cur }); if (past.length > 8) past.shift();
        } else past.length = 0;
      } catch (e) { /* as it came */ }
      c.enqueue(f);
    } })).pipeTo(t.writable).catch(() => {});
  };`;
  let deepW = null, deepN = 0;
  function deepTo(p, k) {
    if (!window.RTCRtpScriptTransform || !tw || tw.p !== p) return;
    k = Math.min(k, tw.top);
    tw.low = k < (tw.k || 1) ? (tw.low || 0) + 1 : 0; if (k === (tw.k || 1) || (tw.low && tw.low < 6)) return;
    try {
      const x = p.getTransceivers().find((y) => y.mid !== null && y.sender.track && y.sender.track.kind === "audio"), s = x && x.sender; if (!s) return;
      if (!s.transform) {
        const sdp = (p.remoteDescription || {}).sdp || "", pt = Number((/^a=rtpmap:(\d+) opus\/48000\b/im.exec(sdp) || [])[1]); if (!pt) return;
        deepW = deepW || new Worker(URL.createObjectURL(new Blob([DEEPER], { type: "text/javascript" })));
        s.transform = new RTCRtpScriptTransform(deepW, { id: ++deepN, k, pt }); s.__deep = deepN;
      }
      deepW.postMessage({ id: s.__deep, k });
      tw.k = k; tw.low = 0; if (levelDrift()) applyLevel(level);
      L("deep", k + " " + Math.round(100 * Math.max(hv ? hv.i : 0, hv ? hv.o : 0)));
    } catch (e) { tw.top = 1; L("deep", "no " + ((e && e.name) || "")); }
  }

  function deepWait(p, on) {
    const ms = on ? 60 * DEEP : null;
    for (const x of p.getReceivers()) if (x.track && x.track.kind === "audio" && "jitterBufferTarget" in x && (x.__wait || null) !== ms) { try { x.jitterBufferTarget = x.__wait = ms; } catch (e) { x.__wait = ms; } }
  }

  async function twSet(p, on) {
    if (twSelf || makingOffer || p !== pc || OLD_NEG || netNow() || p.signalingState !== "stable" || p.connectionState !== "connected") return;
    const t = tw, ice = (s) => (/^a=ice-ufrag:(\S+)/m.exec(s || "") || [])[1];
    const rem = p.remoteDescription, loc = p.localDescription, sdp0 = rem && loc && voiceFirst(rem.sdp, on);

    const full = on && !!hv && hv.p === p && hv.on, sdp = sdp0 && sdp0.replace(/\busedtx=\d/g, "usedtx=" + (full ? 0 : 1));
    if (!sdp || p.getTransceivers().some((x) => x.mid === null)) { if (!sdp) t.off = true; return; }
    const role = roleOf(rem) || (roleOf(loc) === "active" ? "passive" : "active");
    try {
      const o = await p.createOffer();
      if (p !== pc || makingOffer || netNow() || p.signalingState !== "stable" || p.remoteDescription.sdp !== rem.sdp || ice(o.sdp) !== ice(loc.sdp)) return;
      const ans = ownAnswer(sdp, o.sdp, loc.sdp); if (!ans) return;
      twSelf = p; t.late = false;
      const a = p.setLocalDescription(o), b = p.setRemoteDescription({ type: "answer", sdp: ans.replace(/\ba=setup:\w+/g, "a=setup:" + role) });
      b.catch(() => {}); await a; await b;
      if (!t.late) { t.on = on; t.again = false; }
      L("red", on ? "on " + Math.round(100 * t.was) : "off " + t.why);
      if (full && t.on && tw === t) deepTo(p, deepK(Math.max(hv.i, hv.o)));
    } catch (e) {
      t.off = true; t.on = t.again = false; L("red", "no " + ((e && e.name) || ""));
      if (p.signalingState === "have-local-offer") await p.setLocalDescription({ type: "rollback" }).catch(() => {});
    } finally { twSelf = null; }
  }
  dbg.tw = () => tw && { on: tw.on, off: tw.off, was: tw.was, why: tw.why, k: tw.k || 1, top: tw.top }; dbg.hv = () => hv && { on: hv.on, i: hv.i, o: hv.o };

  function restart(any = false, why = "restart") {
    if (!pc || (polite && !any)) return;
    if (turnOld()) {
      const p = pc;
      askTurn().then((got) => { if (got && pc === p && !/^(connected|completed)$/.test(p.iceConnectionState)) restart(any, why); });
    }
    if (typeof pc.restartIce === "function") { offerFor(pc, why); try { pc.restartIce(); } catch (e) {   } return; }
    if (polite) return;
    const p = pc;
    p.createOffer({ iceRestart: true }).then((o) => p.setLocalDescription(o))
      .then(() => { if (pc === p) { const msg = { t: "desc", to: other, d: offerOf(p) }; signal(msg, false, why); descAgain(msg, 0); } }).catch(() => {});
  }

  function callId(x, y) {
    let h = 2166136261;
    for (const ch of x < y ? x + y : y + x) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return (h >>> 0).toString(36);
  }

  function startPeer(from, lead = false, older = null, answering = false, q = null) {
    const adopt = !!pc && !other;
    other = from; peerAt = Date.now();
    if (dbg.call !== callId(me, other)) { dbg.call = callId(me, other); L("call", dbg.call); }
    polite = me > from;

    const waits = answering || (!lead && (older === true || (older === null && polite)));
    offerAfter = waits ? Date.now() + offerWait() : 0;
    peered = true;
    setMode("negotiating"); kick();
    sess = { t0: Date.now(), connAt: 0, setup: null, sig: null, failed: false, drops: 0, st: "new", q: qNew(), video: false };
    if (adopt) {
      if (!V) { openVoice(pc); if (V) for (const s of pc.getSenders()) if (s.track) put(s, s.track); }

      dbg.preUsed = (dbg.preUsed || 0) + 1;

      if (preOid && !pc.remoteDescription && !waits) { if (MB.some((b) => b.kind === "gas")) hold(C.GATHER_MS || 800); }
      else for (const c of preCands.splice(0)) signal({ t: "cand", to: from, c });
      clearTimeout(preTimer);
      if (preOid && !pc.remoteDescription) preTimer = setTimeout(sendPre, waits ? offerWait() : 0);
      watchPre();
    } else {
      if (!q && MB.some((b) => b.kind === "gas")) hold(C.GATHER_MS || 800);
      buildPc(q ? q.pc : takeWarm() || new RTCPeerConnection(iceCfg()), q);
    }
    if (turnOld()) { turnTry = 0; askTurn(); }
    if (noMic) signal({ t: "nomic", to: other });
    setStatus("در حال وصل شدن…");
    lastFromPeer = 0; lastNeg = 0; heard = [];
    clearTimeout(ghostTimer);
    let out = outage();
    ghostTimer = setTimeout(function late() {
      if (pc && (pc.connectionState !== "connected" || qWait) && !lastFromPeer) {
        const lost = outage() - out; out += lost;
        if (lost > 1000) { ghostTimer = setTimeout(late, lost); return; }
        dbg.ghost = (dbg.ghost || 0) + 1;
        resetPeer(); setMode("waiting"); setStatus("منتظر طرف مقابل…"); startHello();
      }
    }, 15000 + 2 * slowBy);
    clearTimeout(waitTimer);
    waitTimer = setTimeout(notYet, 45000);
  }

  const slowOf = new Set();

  const UP_MS = 900;
  function clockUp(p) {
    if (p.upAt != null) return;
    p.upAt = p.upTook = 0;
    const f = () => { const t = Date.now(); if (!p.upAt && pathUp(p)) p.upAt = t; if (p.upAt && !p.upTook && p.connectionState === "connected") { p.upTook = Math.max(1, t - p.upAt); if (pc === p && upSlow()) L("mode", "slow keys"); } };
    p.addEventListener("iceconnectionstatechange", f); p.addEventListener("connectionstatechange", f);
  }
  const upSlow = () => !!pc && (pc.upTook > UP_MS || (pc.upAt > 0 && !pc.upTook && pc.connectionState === "connecting" && Date.now() - pc.upAt > UP_MS));
  const narrow = () => upSlow() || ((TEST && Q.has("narrow")) ? Q.get("narrow") !== "0" : MB.some((b) => b.kind === "gas" && b.ok && b.took > 6000) || /slow/.test((navigator.connection && navigator.connection.effectiveType) || ""));
  const ovWay = () => (!window.PV || !PV.can() ? "" : TEST && Q.has("ov") ? (Q.get("ov") === "soft" ? "soft" : Q.get("ov") === "0" ? "" : "ov") : flagsNow().ov ? "ov" : flagsNow().os ? "soft" : "");
  const ovOn = () => !!ovWay();
  const put = (sender, track) => (V ? V.put(sender, track) : sender.replaceTrack(track)).catch(() => {});
  const camHeld = () => !!V && V.holds();
  const camWaits = () => camHeld() && !(PIC && PIC.S.live);

  function ownPicture(s) {
    const v = $("remoteView");
    if (s) { if (!own) rtpPic = v.srcObject; own = s; v.muted = true; v.srcObject = s; remoteVideo(true); v.play().catch(() => {}); return; }
    if (!own) return;
    own = null; v.srcObject = rtpPic; rtpPic = null;
    remoteVideo(!!v.srcObject && v.srcObject.getVideoTracks().some((t) => t.readyState === "live" && !t.muted)); v.play().catch(() => {});
  }

  const camWay = () => !!window.CV && CV.can() && !OLD_NEG && (TEST && Q.has("vp") ? Q.get("vp") !== "0" : !!flagsNow().vp);
  function camOpen() {
    if (CAM) return true;
    if (!camWay() || !pc || !connectedAt || (V && V.holds()) || !dc || dc.readyState !== "open") return false;
    const p = pc, peer = other;
    const c = CAM = CV.open({
      first: !polite,
      cfg: () => { const g = iceCfg(); if (camLeg) { g.iceServers = camServers(g.iceServers); g.iceTransportPolicy = "relay"; } return g; },
      send: (m) => { if (CAM === c && dc && dc.readyState === "open") try { dc.send(JSON.stringify({ t: "cv", to: peer, m })); } catch (e) {   } },
      tell: (t) => { if (CAM === c) L("cv", t); },
      track: (t) => { if (CAM === c && pc === p) camSeen(t); },
      up: (s) => {
        if (CAM !== c || pc !== p) return;
        const was = vMain = vSender; vSender = s; camWait = 0;
        if (camTrack) { if (was) put(was, null); put(s, camTrack); }
        camSum = camSum || {}; if (qc) level = qc.apart();
        setTimeout(() => { if (CAM === c) applyLevel(level); }, 100);
      },
      down: () => {
        if (CAM !== c || pc !== p) return;
        const x = vSender; vSender = vMain; vMain = null; camPic = null; camCount(null); camWait = Date.now();
        if (V) V.put(x, null).catch(() => {});
        if (rvOn) show("peerStill", true);
        if (qc) { qc.apart(); level = qc.held(); }
      },
    });
    dbg.cv = CAM.S;
    return true;
  }
  function camBack() {
    camWait = 0; viewTo(null);
    if (!pc || !camTrack) return;
    const had = !!vSender; if (!had) vSender = pc.addTrack(camTrack, local);
    if (had || V) put(vSender, camTrack);
    setTimeout(() => applyLevel(level), 100);
  }
  function camStop() {
    const c = CAM; if (!c) return;
    if (c.S.up) c.down();
    camBack(); camGone();
  }
  function camGone() {
    if (CAM) CAM.stop();
    CAM = vMain = camPic = null; camWait = 0; camCount(null); rvOn = false; rvMain = null;
  }

  function camServers(list) {
    const tls = list.map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => /^turns:/.test(u)) })).filter((s) => s.urls.length);
    return tls.length ? [{ ...tls[0], urls: tls[0].urls.slice(0, 1) }] : list;
  }
  let rvOn = false, rvMain = null;
  function viewTo(s) {
    const v = $("remoteView");
    if (!s && !rvOn) return;
    show("peerStill", false);
    if (s && !rvOn) rvMain = own ? rtpPic : v.srcObject;
    const x = s || rvMain;
    rvOn = !!s; if (!s) rvMain = null;
    if (own) { rtpPic = x; return; }
    v.muted = true; v.srcObject = x; v.play().catch(() => {});
    remoteVideo(!!s || (!!x && remoteLive() && !x.getVideoTracks()[0].muted));
  }
  function camSeen(track) {
    const s = camPic = new MediaStream([track]), x = document.createElement("video");
    x.muted = true; x.playsInline = true; x.srcObject = s;
    const seen = () => { x.onloadeddata = null; x.srcObject = null; if (camPic === s) { dbg.camShown = (dbg.camShown || 0) + 1; viewTo(s); } };
    x.onloadeddata = seen; x.play().catch(() => {});
  }

  function camCount(r) {
    if (!camSum) return null;
    const z = { out: 0, inB: 0, lost: 0, got: 0, sent: 0, seen: 0 };
    camSum.base = camSum.base || { ...z }; camSum.now = camSum.now || { ...z };
    if (!r) { for (const k in z) camSum.base[k] += camSum.now[k]; camSum.now = { ...z }; return null; }
    const c = { ...z }; let pair = null, loss = null;
    r.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = r.get(s.selectedCandidatePairId); });
    if (!pair) r.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
    r.forEach((s) => {
      if (s.type === "outbound-rtp") { c.out += s.bytesSent || 0; c.sent += s.framesEncoded || s.framesSent || 0; }
      if (s.type === "inbound-rtp") { c.inB += s.bytesReceived || 0; c.lost += Math.max(0, s.packetsLost || 0); c.got += s.packetsReceived || 0; c.seen += s.framesDecoded || 0; }
      if (s.type === "remote-inbound-rtp" && s.fractionLost != null) loss = Math.max(loss || 0, s.fractionLost);
    });
    camSum.now = c;
    return { pair, loss, rtt: pair && pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null, avail: (pair && pair.availableOutgoingBitrate) || 0 };
  }

  let camAsk = 0, camAns = -1, camBad = 0, mfWas = -1, camLeg = false;
  function camTick(x, lc, main, coming) {
    camLeg = !!lc && lc.candidateType === "relay" && lc.relayProtocol !== "udp";
    if (V && V.holds()) { camStop(); return; }
    if (!CAM) {
      if (camLeg && (camTrack || coming) && Date.now() - connectedAt > 1500 && Date.now() - camAsk > 5000) { camAsk = Date.now(); if (camOpen()) CAM.ask(); }
      return;
    }
    if (camWait && (CAM.S.gone || main || Date.now() - camWait > 8000)) camBack();
    if (camPic && !(rvOn && camPic === (own ? rtpPic : $("remoteView").srcObject)) && camSum && camSum.now && camSum.now.seen > 3) viewTo(camPic);
    if (!x || !x.pair) { camAns = -1; camBad = 0; return; }
    const ans = x.pair.responsesReceived || 0;
    camBad = x.rtt > 2500 || (camAns >= 0 && ans === camAns) ? camBad + 1 : 0; camAns = ans;
    if (camBad >= 2) { camBad = 0; camAns = -1; CAM.lost("stuck " + x.rtt); }
  }
  function openVoice(p) {
    camGone();
    if (PIC) PIC.stop();
    if (V) V.stop();
    V = PIC = null; dbg.ov = dbg.pic = null;
    if (!ovOn()) return;
    let g = null;
    const v = V = PV.open(p, {
      soft: ovWay() === "soft", narrow: () => narrow() || (!!other && slowOf.has(other)),
      wide: (TEST && Number(Q.get("ovwide"))) || 0,
      tell: (t) => { if (V === v) L("ov", t); },
      moved: (m) => {
        if (V !== v || pc !== p) return;
        if (camTrack && other && vSender) signal({ t: "cam", to: other, on: !v.holds() });
        if (m === "ov" && camTrack && qc) level = qc.held();
        if (m === "rtp") setTimeout(() => { if (V === v) applyLevel(level); }, 300);
        if (g && m === "rtp") g.away();
        show("videoPaused", !!camTrack && (camWaits() || !PQ.LEVELS[level].v));
      },

      loop: () => (TEST && Q.has("ovloop")) || (/Android/.test(navigator.userAgent) && !(local ? local.getAudioTracks() : []).some((t) => t.getSettings && t.getSettings().echoCancellation === "all")),

      flow: () => (camTrack && PQ.LEVELS[level].v ? PQ.LEVELS[level].v.kbps : 0),
      still: (on, ms) => { if (V === v && !on && ms > 1500 && qc) { level = qc.held(); applyLevel(level); } },
      slot: () => { if (g && V === v) g.slot(); },
      twice: () => flagsNow().dv !== false,
      lossy: () => !!hv && hv.p === p && hv.on,
      picture: (t) => { if (g && V === v) g.put(t); },
    });
    dbg.ov = V.S;
    if (window.PC && PC.can() && !(TEST && Q.has("nopic"))) g = PIC = PC.open(p, v, {
      tell: (t) => { if (V === v) L("pic", t); },
      live: () => { if (V === v) show("videoPaused", !!camTrack && (camWaits() || !PQ.LEVELS[level].v)); },
      still: (on) => { if (V === v) show("peerStill", on); },
      shown: (s) => { if (V === v) ownPicture(s); },
    });
    dbg.pic = PIC && PIC.S;
  }

  function buildPc(p, q = null) {
    for (const b of MB) b.spare = null;
    pc = p; vSender = null; localRelay = 0; stalls = 0; conN = q && q.num ? q.num : ++conTop; heldK = 0; qWait = 0; qOid = null;
    L("pc", "new" + (rfOf(p) ? " rf" : "") + (RELAY ? " relay" : "") + (turnLive().length ? "" : " noturn"));
    const ct = new Set();
    try {
      clockUp(p);
      p.addEventListener("iceconnectionstatechange", () => { if (pc === p) { L("ice", p.iceConnectionState); watchKeys(p); } });
      p.addEventListener("icegatheringstatechange", () => { if (pc === p) L("gather", p.iceGatheringState); });
    } catch (e) {   }
    dc = q ? q.dc : pc.createDataChannel("sig", { negotiated: true, id: 0 });

    const p0 = pc, peer = other;
    if (other) openVoice(p);

    dc.onmessage = (e) => { if (pc !== p0) return; let m; try { m = JSON.parse(e.data); } catch (x) { return; } deliver(peer || other, m, 0); };
    pc.onicecandidate = (e) => {
      if (!e.candidate) { release(); if (!other && pc === p0) preIsReady(); return; }
      if (TEST && Q.has("stallrelay") && stalls < (Number(Q.get("stallrelay")) || 1)) return;
      const spare = / typ relay /.test(e.candidate.candidate || "") && ++localRelay > 1;
      const ty = ((e.candidate.candidate || "").match(/ typ (\w+)/) || [])[1];
      if (ty && !ct.has(ty)) { ct.add(ty); L("cand", ty + (ty === "relay" ? "" : " " + ((e.candidate.candidate || "").match(/ (udp|tcp) /i) || ["", ""])[1].toLowerCase())); }
      if (!other) {
        if (pc !== p0) return;
        preCands.push(e.candidate); preAll.push(e.candidate);
        if (spare) return;
        if (preReady && / typ relay /.test(e.candidate.candidate || "")) preHello(150);
        else if (/ typ relay /.test(e.candidate.candidate || "") || (!turnLive().length && / typ srflx /.test(e.candidate.candidate || ""))) preIsReady();
        return;
      }
      signal({ t: "cand", to: other, c: e.candidate }, false, "", spare && !holdUntil);
      if (ansUntil && / typ relay /.test(e.candidate.candidate || "")) ansGo();
      if (holdUntil && / typ (srflx|relay) /.test(e.candidate.candidate || "")) setTimeout(release, 60);
    };
    pc.onnegotiationneeded = async () => {
      if (OLD_NEG && polite && !pc.remoteDescription) return;
      const p1 = pc;
      if (!other) {
        if (p1.remoteDescription || p1.signalingState !== "stable") return;
        try {
          makingOffer = true;
          await setLocal();
          if (pc !== p1) return;
          preOid = me + "." + ++preN; preTo = null; preAll = preAll.slice(-20);
          const sdp = (p1.localDescription && p1.localDescription.sdp) || "";
          if (/ typ relay /.test(sdp) || (!turnLive().length && / typ srflx /.test(sdp)) || p1.iceGatheringState === "complete") preIsReady();
          if (other) sendPre();
        } catch (e) { console.warn("pre", e); } finally { makingOffer = false; }
        return;
      }
      if (!p1.remoteDescription && !connectedAt && offerAfter > Date.now()) {
        clearTimeout(offerTimer);
        offerTimer = setTimeout(() => {
          offerAfter = 0;
          if (pc === p1 && !p1.remoteDescription && p1.signalingState === "stable" && p1.onnegotiationneeded) { dbg.offerLate = (dbg.offerLate || 0) + 1; p1.onnegotiationneeded(); }
        }, offerAfter - Date.now());
        return;
      }
      try {
        makingOffer = true;
        const why = offerReason(p1, !!connectedAt);
        await setLocal();
        const msg = { t: "desc", to: other, d: offerOf(pc) };
        signal(msg, false, msg.d && msg.d.type === "offer" ? why : "");
        descAgain(msg, 0);
      } catch (e) { console.warn("offer", e); } finally { makingOffer = false; }
    };
    pc.ontrack = (e) => attachRemote(e.track, e.streams[0]);
    pc.onconnectionstatechange = onState;
    let armed = false;
    pc.onicegatheringstatechange = () => { if (pc === p0 && !armed && p0.iceGatheringState === "gathering") { armed = true; watchStall(p0); } };
    if (q) { localRelay = q.relay; if (!localRelay && p0.connectionState !== "connected") watchStall(p0); }
    for (const t of local.getTracks()) {
      const x = q && (t.kind === "audio" || q.num) ? pc.getTransceivers().find((y) => y.receiver && y.receiver.track && y.receiver.track.kind === t.kind && !y.sender.track) : null;
      const s = x ? x.sender : pc.addTrack(t, local);
      if (x) q.puts.push(put(s, t)); else if (V) put(s, t);
      if (t.kind === "video") vSender = s;
    }
    if (!q && !local.getAudioTracks().length) {
      try { pc.addTransceiver("audio", { direction: "sendrecv" }); } catch (e) {   }
    }
  }

  function renew() {
    const old = pc;
    old.ontrack = old.onicecandidate = old.onnegotiationneeded = old.onconnectionstatechange = old.onicegatheringstatechange = null;
    if (dc) dc.onmessage = null;
    try { old.close(); } catch (e) {   }
    makingOffer = ignoreOffer = false;
    buildPc(new RTCPeerConnection(iceCfg()));
    dbg.renewed = (dbg.renewed || 0) + 1;
  }

  const STALL_MS = 12000, STALL_MAX = 5;
  let stallTimer = null, localRelay = 0, stalls = 0, heard = [];

  let lastNeg = 0;
  const stallGoing = () => !connectedAt && !localRelay && stalls < STALL_MAX;
  function notYet() {
    if (!pc || pc.connectionState === "connected") return;
    L("notyet", pc.connectionState + " " + pc.iceConnectionState);
    openLadder();
    clearTimeout(waitTimer);
    if (stallGoing() || Date.now() - lastNeg < 35000) {
      setStatus("هنوز وصل نشده؛ دوباره تلاش می‌کنم… یا از «راه‌های دیگر» استفاده کنید");
      waitTimer = setTimeout(notYet, 10000);
    } else setStatus("وصل نشد — از «راه‌های دیگر» استفاده کنید");
  }
  function watchStall(p) {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (pc !== p || connectedAt || localRelay) return;
      if (rfOf(p) && !rfOff) {
        stalls++; dbg.stalls = (dbg.stalls || 0) + 1;
        if (!other) { rfOff = "stall"; dbg.rfOff = "stall"; const n = stalls; resetPeer(); prePeer(n); return; }
        rfDrop("stall"); watchStall(p); return;
      }
      if (!other) {
        if (turnLive().length && stalls < STALL_MAX) { const n = stalls + 1; dbg.stalls = (dbg.stalls || 0) + 1; resetPeer(); prePeer(n); }
        return;
      }
      if (stalls >= STALL_MAX) { notYet(); return; }
      stalls++; dbg.stalls = (dbg.stalls || 0) + 1;
      if (turnLive().length) restart(true, "restart stall");
      else askTurn().then((got) => { if (got && pc === p && !connectedAt && p.iceConnectionState === "new") restart(true, "restart stall"); });
      watchStall(p);
    }, STALL_MS + stalls * 4000);
  }

  function onState() {
    const s = pc.connectionState;
    if (qWait && s === "connected") {
      if (qWait === 1) { qWait = 2; lineTell("here", qOid); }
      return;
    }
    if (sess && sess.st === "connected" && s !== "connected") {
      sess.q.prev = null; qOut(sess.q, Date.now() - sess.connAt); downAt = Date.now();
    }
    L("pc", s);
    if (sess) {
      if (s === "connected" && !sess.connAt) { sess.connAt = Date.now(); sess.setup = sess.connAt - sess.t0; }
      if (sess.st === "connected" && s !== "connected") sess.drops++;
      if (V && s === "connected" && sess.drops) V.again();
      if (s === "failed" && !sess.connAt) sess.failed = true;
      sess.st = s;
    }
    if (s === "connected") {
      clearTimeout(failTimer); clearTimeout(waitTimer); clearTimeout(discTimer); clearTimeout(ghostTimer); stopHello();
      clearTimeout(pushTimer); pushTimer = null; ringStop(); markOut(false); clearTimeout(byeTimer);
      setMode("connected");
      if (!connectedAt) setTimeout(logSend, 5000);
      connectedAt = connectedAt || Date.now();
      setStatus("وصل شدید ✅");
      if (ladderAuto) { $("ladderBox").open = false; ladderAuto = false; }
      if (noMic && other) signal({ t: "nomic", to: other });
      if (!qc) { qc = PQ.create(); level = qc.state.level; }
      applyLevel(level);
      startStats();
    } else if (s === "disconnected") {
      setMode("negotiating"); kick();
      setStatus("اتصال ضعیف شد… دوباره وصل می‌کنم");
      if (ruBack()) { ruSet(""); return; }
      clearTimeout(discTimer);
      discTimer = setTimeout(() => { if (pc && pc.connectionState === "disconnected") restart(false, "restart disc"); }, 3000);
    } else if (s === "failed") {
      setMode("negotiating"); kick();
      setStatus("اتصال قطع شد؛ دوباره تلاش می‌کنم…");
      if (ruBack(true)) { ruSet(""); return; }
      restart(false, "restart fail");
      clearTimeout(failTimer);
      failTimer = setTimeout(notYet, 20000);
    }
  }

  function netChanged() {
    if (quiet) quietLost("net");
    for (const b of ALL) Object.assign(b, { used: 0, usual: 0, seen: {}, shut: {} });
    for (const q of [...lines.values()]) lineLost(q, "net");

    if (pc && preOid && !other && mode === "waiting" && quietOn()) { deadN.add(conN); resetPeer(); prePeer(); return; }
    if (!pc || pc.connectionState === "closed") return;
    if (connectedAt) netAt = Date.now();
    restart(true, "restart net");
  }

  function resetPeer() {
    endSession(); release();
    ruOff = ""; ruTried = ruOver = false; ruBad = 0;
    clearTimeout(offerTimer); offerAfter = 0; clearTimeout(againTimer); answered = null;
    clearTimeout(preTimer); clearTimeout(preHelloT); preOid = preTo = null; preReady = false; preCands = []; preAll = []; answeredOid = null; qOid = null; qWait = 0;
    clearTimeout(fbTimer); clearTimeout(keysTimer);
    if (pc) {
      pc.ontrack = pc.onicecandidate = pc.onnegotiationneeded = pc.onconnectionstatechange = pc.onicegatheringstatechange = null;
      if (dc) dc.onmessage = null;
      pc.close();
    }
    camGone(); camSum = null;
    if (PIC) PIC.stop();
    if (V) V.stop();
    ownPicture(null); show("peerStill", false);
    V = PIC = null; dbg.ov = dbg.pic = null;
    pc = null; dc = null; vSender = null; other = null; makingOffer = ignoreOffer = false; prev = null; connectedAt = 0; qc = null; heard = []; hearing = peerSlow = null;
    clearInterval(statsTimer); clearTimeout(failTimer); clearTimeout(waitTimer); clearTimeout(discTimer); clearTimeout(ghostTimer);
    clearTimeout(stallTimer);
    remoteVideo(false); imgParts = {}; bars(0); show("peerNoMic", false); peerMicSeq = 0; peerAway = false;
    peerCamSeq = 0; camOffAt = 0; rvFrames = -1; rvAt = 0;
    $("remoteAudio").srcObject = null;
  }

  function attachRemote(track, stream) {
    const s = stream || new MediaStream([track]);
    if (track.kind === "audio") {
      $("remoteAudio").srcObject = s;
      $("remoteAudio").play().catch(() => {});
    } else {
      const v = $("remoteView");
      v.muted = true;
      if (rvOn) rvMain = s;
      else if (own) rtpPic = s;
      else {
        v.srcObject = s;
        remoteVideo(!(V && track.muted));
      }
      v.play().catch(() => {});
      track.onmute = () => { if (!own && !rvOn) remoteVideo(false); };
      track.onunmute = () => { if (rvOn && !camWait) return; ownPicture(null); viewTo(null); remoteVideo(true); };
      track.onended = () => { if (!own && !rvOn) remoteVideo(false); };
    }
  }

  let vStill = 0, vLast = -1, aMute = 0, vMute = 0, camAt = 0, micAt = 0;
  function heal(vFrames) {
    if (!pc || pc.connectionState !== "connected" || document.visibilityState !== "visible" || !local) { vStill = aMute = vMute = 0; vLast = -1; return; }
    const sendsVideo = !!camTrack && !!PQ.LEVELS[level].v && !camHeld() && !camWait;
    vStill = sendsVideo && vLast >= 0 && vFrames === vLast ? vStill + 1 : 0; vLast = vFrames;
    vMute = camTrack && camTrack.muted ? vMute + 1 : 0;
    const a = local.getAudioTracks()[0];
    aMute = a && a.muted ? aMute + 1 : 0;
    const now = Date.now();
    if (now - camAt > 15000 && camTrack && (camTrack.readyState === "ended" || vMute >= 3 || vStill >= 3)) { camAt = now; vStill = vMute = 0; reviveCam(); }
    if (now - micAt > 15000 && a && !noMic && (a.readyState === "ended" || aMute >= 3)) { micAt = now; aMute = 0; reviveMic(); }
  }
  async function reviveCam() {
    dbg.healCam = (dbg.healCam || 0) + 1;
    const old = camTrack;
    try { old.stop(); } catch (e) {   }
    let st = null;
    try { st = await getCam(facing); } catch (e) { return; }
    if (camTrack !== old || !local) { st.getTracks().forEach((t) => t.stop()); return; }
    local.removeTrack(old);
    camTrack = st.getVideoTracks()[0];
    local.addTrack(camTrack);
    if (vSender) await put(vSender, camTrack);
    setSelf();
  }
  async function reviveMic() {
    dbg.healMic = (dbg.healMic || 0) + 1;
    const old = local.getAudioTracks()[0];
    let st = null;
    try { st = await getMic(); } catch (e) { return; }
    const t = st.getAudioTracks()[0];
    if (!t || !local || local.getAudioTracks()[0] !== old) { st.getTracks().forEach((x) => x.stop()); return; }
    t.enabled = !old || old.enabled;
    const x = V ? V.voiceSender() : pc && pc.getSenders().find((q) => q.track === old);
    if (old) { try { old.stop(); } catch (e) {   } local.removeTrack(old); }
    local.addTrack(t);
    if (x) await put(x, t);
  }

  const camH = () => { try { return (camTrack && camTrack.getSettings().height) || 0; } catch (e) { return 0; } };

  function encOf(L, kind) {
    const e = PQ.encodings(L, kind, camH()), k = tw && tw.p === pc && tw.on ? tw.k || 1 : 1;
    return kind === "audio" && k > 1 ? { ...e, maxBitrate: Math.min(e.maxBitrate, k > 3 ? 12000 : 16000) } : e;
  }
  async function applyLevel(L) {
    level = L;
    dbg.levels.push(L);
    $("dQual").textContent = PQ.LEVELS[L].name;
    show("videoPaused", !!camTrack && (camWaits() || !PQ.LEVELS[L].v));
    if (!pc) return;
    for (const s of pc.getSenders().concat(CAM && CAM.S.up && vSender ? [vSender] : [])) {
      const kind = s.track ? s.track.kind : s === vSender ? "video" : null;
      if (!kind) continue;
      const e = encOf(L, kind);
      const p = s.getParameters();
      if (!p.encodings || !p.encodings.length) continue;
      Object.assign(p.encodings[0], e);
      try { await s.setParameters(p); } catch (err) {
        try {
          const q = s.getParameters();
          if (q.encodings && q.encodings.length) {
            q.encodings[0].maxBitrate = e.maxBitrate;
            if ("active" in e) q.encodings[0].active = e.active;
            await s.setParameters(q);
          }
        } catch (err2) {   }
      }
    }
  }
  function levelDrift() {
    if (!pc) return false;
    return pc.getSenders().concat(CAM && CAM.S.up && vSender ? [vSender] : []).some((s) => {
      if (!s.track) return false;
      const p = s.getParameters(), e = encOf(level, s.track.kind);
      if (!p.encodings || !p.encodings.length) return false;
      return p.encodings[0].maxBitrate !== e.maxBitrate || (p.encodings[0].active !== false) !== e.active;
    });
  }

  function fakeAudio() {
    const ac = new AC();
    const o = ac.createOscillator();
    const dst = ac.createMediaStreamDestination();
    o.frequency.value = 440; o.connect(dst); o.start();
    return dst.stream;
  }
  function fakeVideo(face) {
    const c = Object.assign(document.createElement("canvas"), { width: 320, height: 240 });
    const g = c.getContext("2d");
    const bg = face === "environment" ? "#664422" : "#224466";
    let x = 0;
    const id = setInterval(() => { g.fillStyle = bg; g.fillRect(0, 0, 320, 240); g.fillStyle = "#fc3"; g.fillRect(x = (x + 7) % 280, 100, 40, 40); }, 100);
    const st = c.captureStream(10);
    const t = st.getVideoTracks()[0], stop = t.stop.bind(t);
    t.stop = () => { clearInterval(id); stop(); };
    return st;
  }
  async function getCam(face) {
    if (TEST && !Q.has("dev")) return fakeVideo(face);

    const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
    try { return await navigator.mediaDevices.getUserMedia({ video: { ...base, facingMode: { exact: face } } }); }
    catch (e) { return navigator.mediaDevices.getUserMedia({ video: { ...base, facingMode: face } }); }
  }

  let turnNo = 0, joinOn = 0;

  async function join(fromRing = false) {

    if (joinOn && joinOn === turnNo) { L("join", "twice"); return; }
    const my = joinOn = ++turnNo, over = () => my !== turnNo;
    hideIncoming(); note("");
    L("join", fromRing ? "ring" : ""); lTx.clear();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      L("gum", "none"); joinOn = 0;
      note(IOS && STANDALONE ? "روی این آیفون تماس فقط از Safari کار می‌کند، نه از نماد صفحهٔ اصلی. Safari را باز کنید و Ponte را آن‌جا باز کنید."
        : "این مرورگر تماس ندارد. صفحه را در Safari (آیفون) یا Chrome باز کنید.");
      return;
    }
    show("lobby", false); show("call"); document.body.classList.add("incall");

    if (!$("guide").hidden) { show("guide", false); $("pushBtn").disabled = false; }
    if (pfKind) { pfKind = null; show("permfix", false); }
    $("callGrid").appendChild($("chat")); show("chat", false);
    stageLayout();
    warmUp();
    setStatus("در حال گرفتن میکروفون…");
    await guide("mic");
    if (over()) return;
    const t0 = Date.now(), still = pending("mic");
    try {
      if (TEST && Q.get("micms")) await sleep(Number(Q.get("micms")));
      const st = await getMic(); still(true);
      if (over()) { st.getTracks().forEach((t) => t.stop()); L("mic", "late"); return; }
      local = st; noMic = false; L("mic", "ok " + (Date.now() - t0));
    } catch (e) {
      const ms = Date.now() - t0;
      still(); permDone("mic");
      if (over()) return;
      local = new MediaStream(); noMic = true;
      micHelp(e, ms);
      if (/NotAllowed|Security|Permission/.test((e && e.name) || "") && noAsk("mic", ms)) permHelp("mic", "noask");
    }
    $("mic").classList.toggle("on", !noMic);
    await Promise.race([flagsIn, sleep(C.FLAGS_WAIT_MS || 0)]);
    if (over()) return;
    keepAwake(true);
    if (fromRing) swTell({ t: "done" });
    joinK = conN = ++conTop;
    joinedAt = inAt = Date.now(); joinJ = inAt + skew; peered = false; dbg.rings = 0; qFails = 0; qWant = false; linesDrop();
    setMode("waiting");
    setStatus(fromRing ? "در حال وصل شدن…" : "در حال زنگ زدن… منتظر جواب بمانید");

    const e = !ringer && earlyHello && !gone.has(earlyHello.from) && Date.now() - earlyHello.at + earlyHello.age < 20000 ? earlyHello : null;

    const pre = preOn();
    const eo = pre && earlyHello && earlyHello.o && (ringer ? earlyHello.from === ringer : e === earlyHello)
      && Date.now() - earlyHello.at + earlyHello.age < 20000 ? earlyHello : null;

    const rh = pre && ringer && earlyHello && earlyHello.from === ringer && typeof earlyHello.j === "number" && earlyHello.j && typeof earlyHello.s === "number"
      ? earlyHello.s + earlyHello.age + (Date.now() - earlyHello.at) < (C.PRE_WAIT_MS || 0) : false;
    const qk = ringer && quietFits(earlyHello) ? quiet : null;
    if (!qk) quietDrop("left");
    earlyHello = null;
    if (!qk && (ringer || e) && !turnLive().length && turnAsk) await Promise.race([turnAsk, sleep(2000)]);
    if (over()) return;
    if (qk && !qk.off && !pc && !other) { ringer = null; await quietAnswer(qk); if (over()) return; }
    else if (eo && !pc && !other) { if (!ringer) dbg.early = Date.now() - eo.at; ringer = null; await takeOffer(eo.from, eo); }
    else if (ringer) { if (!pc) { if (rh) startPeer(ringer, false, true); else startPeer(ringer, true); } ringer = null; }
    else if (e && !pc && !other) {
      dbg.early = Date.now() - e.at;
      startPeer(e.from, false, typeof e.s === "number" ? Date.now() - inAt > e.s + e.age + (Date.now() - e.at) : null);
    }
    quietDrop();
    if (!connectedAt) startHello();
    startPolling(); kick();
    if (!fromRing) { markOut(true); ringLater(); }
    setTimeout(prePeer, (C.PRE_MS || 0) + 50);
  }

  function startHello(every = 5000) {
    stopHello();
    const say = () => { prePeer(); post(helloMsg()); };

    const h = () => {
      const left = other && !connectedAt ? peerAt + offerWait() + 100 - Date.now() : 0;
      clearTimeout(helloLate);
      if (left > 0) helloLate = setTimeout(() => { if (helloTimer && !connectedAt) say(); }, left); else say();
    };
    say();
    helloTimer = setInterval(h, every);
  }
  function stopHello() { clearInterval(helloTimer); clearTimeout(helloLate); helloTimer = null; }
  function helloMsg() {

    const pre = preOn();
    const m = !pre ? { t: "hello", mid: me + "." + ++seq, s: inAt ? Date.now() - inAt : 0 }
      : { t: "hello", mid: me + "." + ++seq, s: inAt ? Date.now() - inAt : 0, j: joinJ };
    m.dv = devId(); m.ph = phoneId();
    m.k = pc ? conN : conTop + 1;
    if (narrow()) m.n = 1;
    if (qWait) m.q = qOid;
    if (lines.size) { m.l = {}; for (const [f, q] of lines) m.l[f] = q.oid; }
    if (pre && preOid && preReady && pc && !other && pc.localDescription && pc.localDescription.type === "offer") {

      m.o = { oid: preOid, d: { type: "offer", sdp: pc.localDescription.sdp }, c: preAll.slice(-20) };
      if (quietOn() && qFails < 3) m.o.q = 1;
      preCands = [];
      preOut = preOid;
    }
    return m;
  }

  const HELD_MS = 2000;
  let helloLate = null;
  const heldMs = (b) => Math.max(HELD_MS, Math.min(6000, (b.took || 0) / 2));
  const nobodyYet = () => polledAt >= inAt || MB.some((b) => b.heldAt && Date.now() - b.heldAt >= heldMs(b));
  function prePeer(stallN = 0) {
    if (pc || other || !local || mode !== "waiting" || !preOn() || !window.RTCPeerConnection) return;
    if (lines.size && !qWant) return;
    if (!inAt || Date.now() - inAt < (C.PRE_MS || 0) || !nobodyYet()) return;
    if (!turnLive().length && turnAsk) return;
    try { buildPc(takeWarm() || new RTCPeerConnection(iceCfg())); } catch (e) { return; }
    stalls = stallN;
    dbg.pre = (dbg.pre || 0) + 1;
  }
  function preIsReady() {
    if (preReady || !preOid) return;
    preReady = true;
    dbg.preAt = Date.now() - inAt;
    preHello(300);
  }

  function preHello(ms) {
    clearTimeout(preHelloT);
    const p = pc;
    preHelloT = setTimeout(() => { if (helloTimer && pc === p && preOid && preReady && !other) post(helloMsg()); }, ms);
  }
  function helloOffer(m) {
    const o = m && m.o;
    return o && typeof o.oid === "string" && o.d && o.d.type === "offer" && typeof o.d.sdp === "string" ? o : null;
  }
  async function takeOffer(from, h) {
    const o = h && h.o;
    if (o && o.oid === answeredOid && other === from && pc) { await preAdd(o); return true; }

    if (o && !connectedAt && other === from && pc && pc.remoteDescription && answeredOid && h.n > answeredN) { dbg.preNewer = (dbg.preNewer || 0) + 1; sess = null; resetPeer(); }
    if (!o || connectedAt || (other && other !== from) || (pc && pc.remoteDescription) || o.oid === answeredOid) return false;

    const mine = !!pc && (makingOffer || (!!pc.localDescription && pc.localDescription.type === "offer"));
    if (mine && (!preOid || preTo)) return false;

    if (mine && preOut === preOid) {
      const a = joinJ, b = Number(h.j) || 0;
      if (a && b && a !== b ? a < b : me < from) {
        dbg.preKept = (dbg.preKept || 0) + 1;
        if (!other) startPeer(from, false, true);
        return true;
      }
    }
    if (pc && (mine || !other)) { sess = null; resetPeer(); }
    if (pc) offerAfter = Date.now() + offerWait();
    else startPeer(from, false, null, true);
    dbg.helloOffer = (dbg.helloOffer || 0) + 1;
    await onDesc({ d: o.d, oid: o.oid, k: h.k });
    answeredN = h.n || 0;
    await preAdd(o);
    watchPre();
    return true;
  }
  async function preAdd(o) {
    const p = pc;
    for (const c of Array.isArray(o.c) ? o.c.slice(0, 20) : []) {
      if (pc !== p || !c || typeof c.candidate !== "string") break;
      if (!connectedAt && !heard.some((x) => x && x.candidate === c.candidate)) heard.push(c);
      await pc.addIceCandidate(c).catch(() => {});
    }
  }
  function sendPre() {
    clearTimeout(preTimer);
    if (!pc || !other || !preOid || pc.remoteDescription || !pc.localDescription || pc.localDescription.type !== "offer") return;
    preTo = other;
    dbg.preSent = (dbg.preSent || 0) + 1;
    const msg = { t: "desc", to: other, d: pc.localDescription, oid: preOid };
    signal(msg, false, "pre"); descAgain(msg, 0);
    for (const c of preAll) signal({ t: "cand", to: other, c });
    preCands = [];
    if (pc.iceGatheringState === "complete") release();
  }

  let quiet = null;
  let qOid = null, qWait = 0;
  const lines = new Map(), deadN = new Set();
  let qBusy = null, qWant = false, qFails = 0;
  const quietOn = () => preOn() && !!flagsNow().qt && !(TEST && Q.get("qt") === "0") && !!PCP.getTransceivers;
  function lineShut(q, why) {
    if (q.off) return;
    q.off = true; if (why) L("quiet", why);
    clearTimeout(q.t); clearTimeout(q.t2);
    const p = q.pc; if (!p) return;
    p.ontrack = p.onicecandidate = p.onconnectionstatechange = null; if (q.dc) q.dc.onmessage = null;
    try { p.close(); } catch (e) {   }
  }
  function lineWatch(q, lost) {
    const p = q.pc;
    try { clockUp(p); } catch (e) {   }
    p.ontrack = (e) => q.tracks.push([e.track, e.streams[0]]);
    p.onconnectionstatechange = () => {
      const s = p.connectionState; clearTimeout(q.t2); L("quiet", s);
      if (s === "connected") dbg.quietUp = Date.now() - q.at;
      else if (s === "failed") lost("failed");
      else if (s === "disconnected") q.t2 = setTimeout(() => lost("lost"), 4000);
    };
    p.onicecandidate = (e) => {
      if (!e.candidate) { if (q.cands.length > (q.idle || 0) || !q.sent) lineSay(q); return; }
      q.cands.push(e.candidate); q.all.push(e.candidate);
      const far = / typ relay /.test(e.candidate.candidate || ""); if (far && ++q.relay > 1 && q.sent) { q.idle = (q.idle || 0) + 1; return; }
      if (q.sent || far) { clearTimeout(q.t); q.t = setTimeout(() => lineSay(q), 200); }
    };
  }
  function lineSay(q, whole) {
    clearTimeout(q.t);
    const p = q.pc, d = p.localDescription;
    if (q.off || !d || p.connectionState === "connected") return;
    const c = whole ? q.all.slice(-20) : q.cands, first = d.type === "answer" && (whole || !q.sent); q.cands = []; q.idle = 0;
    if (!first && !c.length) return;
    q.sent = Date.now();
    post({ t: "qa", to: q.from, mid: me + "." + ++seq, oid: q.oid, c, ...(first ? { d: { type: "answer", sdp: d.sdp } } : {}) });
  }
  async function lineMore(q, l) {
    for (const c of Array.isArray(l) ? l.slice(0, 20) : []) {
      if (!c || typeof c.candidate !== "string" || q.heard.some((x) => x.candidate === c.candidate)) continue;
      q.heard.push(c); if (!q.off && q.pc && q.pc.remoteDescription) await q.pc.addIceCandidate(c).catch(() => {});
    }
  }
  async function lineOn(q, k) {
    clearTimeout(q.t); clearTimeout(q.t2); q.off = true;
    dbg.quietUsed = q.pc.connectionState === "connected" ? 2 : 1; L("quiet", dbg.quietUsed === 2 ? "used" : "used early");
    startPeer(q.from, false, null, true, q);
    if (typeof k === "number") heldK = k;
    for (const c of q.heard) heard.push(c);
    for (const [t, s] of q.tracks) attachRemote(t, s);
    const p = q.pc; await Promise.all(q.puts);

    if (pc === p && p.onnegotiationneeded && p.signalingState === "stable" && p.getTransceivers().some((t) => t.mid === null && (t.sender.track || t.sender === vSender))) p.onnegotiationneeded();
  }

  function lineTell(t, oid) {
    const d = dc, p = pc, to = other, say = (both) => { if (pc === p && other === to) signal({ t, to, oid, k: conN }, both); };
    if (!d) return;
    if (d.readyState === "open") say(true);
    else { d.addEventListener("open", () => say(false), { once: true }); if (t === "ok") say(false); }
  }

  function quietDrop(why) { const q = quiet; quiet = null; if (q) lineShut(q, why); }
  function quietLost(why) {
    const q = quiet; quietDrop(why);
    if (q && q.sent) post({ t: "qno", to: q.from, mid: me + "." + ++seq, oid: q.oid });
  }
  const quietMore = (from, m) => { if (quiet && quiet.from === from && quiet.oid === m.oid) lineMore(quiet, m.c); };
  const quietFits = (h) => quiet && quiet.from === ringer && quiet.pc && quiet.pc.localDescription
    && (!h || h.from !== ringer || (h.o && h.o.oid === quiet.oid) || (h.l && h.l[me] === quiet.oid))
    && (quiet.pc.connectionState === "connected" ? quiet.dc.readyState === "open" : /^(new|connecting)$/.test(quiet.pc.connectionState));
  async function quietGo(h) {
    if (!h || !quietOn() || mode !== "standby" || document.body.classList.contains("incall")) return;
    const o = h.o, q0 = quiet && quiet.from === h.from ? quiet : null, held = h.l && h.l[me];
    if (held) {
      if (!q0 || q0.oid !== held) { quietDrop("not held"); post({ t: "qno", to: h.from, mid: me + "." + ++seq, oid: held }); }
      return;
    }
    if (q0 && o && o.oid === q0.oid) { lineMore(q0, o.c); if (q0.sent && Date.now() - q0.sent > 4000 + slowBy) lineSay(q0, true); return; }
    if (!o) { if (h.l) post({ t: "qno", to: h.from, mid: me + "." + ++seq }); return; }
    if (!o.q) return;
    quietDrop("new offer");
    const q = quiet = { from: h.from, oid: o.oid, k: h.k, n: h.n || 0, at: Date.now(), heard: [], cands: [], all: [], tracks: [], puts: [], relay: 0, sent: 0, pc: null, dc: null };
    try {
      if (!turnLive().length && turnAsk) { await Promise.race([turnAsk, sleep(2000)]); if (q.off) return; }
      const p = q.pc = takeWarm() || new RTCPeerConnection(iceCfg());
      q.dc = p.createDataChannel("sig", { negotiated: true, id: 0 });
      lineWatch(q, quietLost);

      await setRemote({ type: o.d.type, sdp: o.d.sdp.replace(/\ba=setup:actpass\b/g, "a=setup:active") }, p);
      await lineMore(q, o.c);
      if (q.off) return;
      for (const t of p.getTransceivers()) if (t.receiver && t.receiver.track && t.receiver.track.kind === "audio") t.direction = "sendrecv";
      await p.setLocalDescription();
      if (q.off) return;
      dbg.quiet = (dbg.quiet || 0) + 1; L("quiet", "answer");
      if (!q.sent && !q.relay) q.t = setTimeout(() => lineSay(q), turnLive().length ? 3000 : 800);
    } catch (e) { if (!q.off) { L("err", "quiet " + (e && e.name) + " " + (e && e.message)); if (quiet === q) quietDrop(); } }
  }
  async function quietAnswer(q) {
    quiet = null;
    const p = q.pc, on = lineOn(q, q.k);
    qOid = answeredOid = q.oid; answeredN = q.n; qWait = 1;
    answered = { p, role: roleOf(p.localDescription), mid: "" };
    if (p.connectionState !== "connected") {
      const ans = { t: "desc", to: other, d: { type: "answer", sdp: p.localDescription.sdp }, oid: q.oid };
      ansWait(p, ans.d.sdp + q.all.map((c) => c.candidate).join(), true);
      asOne(() => { signal(ans); for (const c of q.all.slice(-20)) signal({ t: "cand", to: other, c }); });
      descAgain(ans, 0);
    } else onState();
    await on;
  }

  function linesDrop(why) { for (const q of lines.values()) { deadN.add(q.num); lineShut(q, why); } lines.clear(); }
  function lineLost(q, why) {
    if (q.off) return;
    if (lines.get(q.from) === q) lines.delete(q.from);
    deadN.add(q.num); lineShut(q, why); if (why !== "net") qFails++;
    lineAsk();
  }
  function lineAsk() {
    if (other || !local || mode !== "waiting") return;
    qWant = true; prePeer(); if (pc && preReady) preHello(0);
  }
  async function lineTake(from, m) {
    if (other || !local || gone.has(from)) return;
    const had = lines.get(from), p = pc;
    if (had && had.oid === m.oid) { await lineMore(had, m.c); return; }
    if (!m.d || m.d.type !== "answer" || !quietOn()) return;
    if (!p || m.oid !== preOid || makingOffer || p.signalingState !== "have-local-offer") { if (!had) lineAsk(); return; }
    if (had) { deadN.add(had.num); lineShut(had, "newer"); }
    const q = { from, oid: preOid, num: conN, at: Date.now(), pc: p, dc, heard: [], cands: preCands, all: preAll, tracks: [], puts: [], relay: localRelay, sent: 1 };
    lines.set(from, q); qWant = false;
    clearTimeout(preTimer); clearTimeout(preHelloT); clearTimeout(offerTimer); clearTimeout(stallTimer);
    preOid = preTo = null; preReady = false; preCands = []; preAll = []; pc = dc = vSender = null; localRelay = 0;
    p.onnegotiationneeded = p.onicegatheringstatechange = null;
    lineWatch(q, (why) => lineLost(q, why));
    q.dc.onmessage = (e) => { let x; try { x = JSON.parse(e.data); } catch (y) { return; } deliver(from, x, 0); };
    try {
      await Promise.all(p.getSenders().filter((x) => x.track).map((x) => x.replaceTrack(null)));
      if (q.off) return;
      L("quiet", "bound"); await setRemote(m.d, p); await lineMore(q, m.c);
    } catch (e) { L("err", "quiet " + (e && e.name) + " " + (e && e.message)); lineLost(q, "refused"); return; }
    if (q.off) return;
    if (q.cands.length) lineSay(q);

    if (p.connectionState !== "connected") q.t2 = setTimeout(() => { if (p.connectionState !== "connected") lineLost(q, "no path"); }, 20000 + 2 * slowBy);
  }
  async function lineMeet(from, m, oid) {
    if (qBusy) await qBusy;
    if (other || !local || !lines.size) return false;
    const q = lines.get(from), good = !!q && !!oid && q.oid === oid && !/failed|closed/.test(q.pc.connectionState) && !!q.pc.remoteDescription;
    if (good) lines.delete(from);
    linesDrop("other");
    if (!good) return false;
    if (pc) resetPeer();
    const on = lineOn(q, m.k); lastFromPeer = Date.now();
    lineTell("ok", oid);
    if (sess && sess.sig == null) sess.sig = 0;
    if (pc && pc.connectionState === "connected") onState();
    await on;
    return true;
  }

  let fbTimer = null;
  function watchPre() {
    clearTimeout(fbTimer);
    const p = pc, o = other;
    if (!p || !o) return;
    const t0 = Date.now(), ms = () => (TEST && Q.get("fbms") ? Number(Q.get("fbms")) : (C.FALLBACK_MS || 12000) + Math.max(2 * lateBy(), 5 * slowBy, 2 * farBy));
    const look = () => {
      if (pc !== p || other !== o || connectedAt) return;

      if (p.currentRemoteDescription || (p.remoteDescription && p.signalingState === "stable")) return;
      const left = t0 + ms() - Date.now();
      if (left > 50) fbTimer = setTimeout(look, left); else fallBack(true);
    };
    fbTimer = setTimeout(look, ms());
  }

  const KEYS_MS = 8000, pathUp = (p) => /^(connected|completed)$/.test(p.iceConnectionState);
  let keysTimer = null;
  function watchKeys(p) {
    clearTimeout(keysTimer);
    if (connectedAt || !pathUp(p)) return;
    keysTimer = setTimeout(() => {
      if (pc !== p || !other || connectedAt || preFail || !pathUp(p) || p.connectionState === "connected") return;
      dbg.keys = (dbg.keys || 0) + 1; L("keys", "stuck"); fallBack(true);
    }, KEYS_MS + Math.max(lateBy(), 2 * slowBy));
  }
  function fallBack(tell) {
    const o = other, s0 = sess;
    if (!o || connectedAt) return;
    preFail = true; preFailOf = o;
    dbg.fallback = (dbg.fallback || 0) + 1; L("fallback", tell ? "own" : "peer");
    if (tell) signal({ t: "redo", to: o });
    sess = null;
    resetPeer();
    startPeer(o, false, null);
    if (pc) offerFor(pc, "fallback");
    if (s0 && sess) sess.t0 = s0.t0;
  }

  function hangup() { if (room) store.del("ponte.resume." + room); leave(""); }
  const resumeFresh = () => { const t = Number(store.get("ponte.resume." + room)) || 0; return t > 0 && Date.now() - t < 90000; };
  function leave(why, quiet = false) {
    L("leave", quiet ? "quiet" : ""); setTimeout(logSend, 1500);
    if (!quiet) {
      if (other) { const a = heldK || peerK.get(other); signal({ t: "bye", to: other, end: 1, ...(a ? { a } : {}) }, true); }
      else if (local) post({ t: "bye", mid: me + "." + ++seq });
    }
    turnNo++;
    if (pushTimer || dbg.rings) ringStop();
    markOut(false); clearTimeout(byeTimer); doneSoon();
    linesDrop(); resetPeer(); stopHello(); endWait(); hideIncoming(); earlyHello = null; farBy = 0;
    clearTimeout(pushTimer); pushTimer = null;
    setMode("idle"); stopPolling();
    if (local) local.getTracks().forEach((t) => t.stop());
    local = null; camTrack = null; noMic = false;
    if (window.PV) PV.sleep();
    show("selfView", false); show("flip", false); show("videoPaused", false); show("micHelp", false); show("peerNoMic", false);
    $("cam").classList.remove("on"); $("mic").classList.add("on");
    keepAwake(false);
    backToLobby();
    note(why);
    dbg.left = why || "self";
  }
  function backToLobby() {
    setFull(false);
    show("call", false); document.body.classList.remove("incall", "chatopen");
    $("lobbyChat").appendChild($("chat")); show("chat", false); $("chatBtn").classList.remove("on");
    show("lobby"); bars(0); badge();
    listen();
  }
  function note(t) { $("note").textContent = t || ""; show("note", !!t); }

  const MIC_C = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  let micDeny = TEST ? Number(Q.get("nomic") || 0) : 0;
  async function getMic() {
    if (micDeny > 0) { micDeny--; const e = new Error("test: refused"); e.name = "NotAllowedError"; throw e; }
    if (TEST && Q.has("gumhang") && !dbg.gumGo) return new Promise((res) => { dbg.gumGo = () => res(fakeAudio()); });
    return TEST ? fakeAudio() : navigator.mediaDevices.getUserMedia({ audio: ovWay() === "ov" && /Android/.test(navigator.userAgent) ? { ...MIC_C, echoCancellation: "all" } : MIC_C, video: false });
  }
  function micHelp(e, ms) {
    const name = (e && e.name) || "Error", asked = ms > 900;
    dbg.micErr = { name, ms, asked };
    L("mic", name + " " + ms + (asked ? " asked" : "")); setTimeout(logSend, 2000);
    const busy = name === "NotReadableError" || name === "AbortError" || name === "TrackStartError";
    let title = asked ? "«Don't Allow» زده شد؛ صدای شما نمی‌رسد" : "گوشی اجازهٔ میکروفون نداد؛ صدای شما نمی‌رسد";
    let steps, fx = {};
    if (busy) {
      title = "میکروفون دست برنامهٔ دیگری است";
      steps = [["📞", "اگر تماس تلفنی یا واتس‌اپ باز است، آن را ببندید."], ["🎤", "بعد دکمهٔ سبز «روشن کردن میکروفون» را بزنید."]];
    } else if (name === "NotFoundError") {
      title = "میکروفونی پیدا نشد";
      steps = [["🎧", "اگر هدفون یا میکروفون جدا دارید، وصلش کنید و دکمهٔ سبز را بزنید."]];
    } else {
      fx = fixSteps("mic"); steps = fx.steps;
      if (fx.title) title = fx.title;
    }
    $("mhTitle").textContent = "🎙 " + title;
    $("mhSub").textContent = "تماس ادامه دارد و صدای طرف مقابل را می‌شنوید.";
    $("mhSteps").textContent = ""; $("mhSteps").appendChild(stepsList(steps));
    show("mhReload", !!fx.reload);
    const h = fx.open ? outHref() : null;
    if (h) { $("mhOpen").href = h; $("mhOpen").textContent = IOS ? "🧭 باز کردن در Safari" : "🌐 باز کردن در Chrome"; }
    show("mhOpen", !!h);
    show("mhCopy", !!fx.copy); show("mhLink", false);
    show("micHelp");
    const box = $("micHelp"); box.classList.remove("flash"); void box.offsetWidth; box.classList.add("flash");
  }
  async function fixMic() {
    const t0 = Date.now();
    let tr;
    try { tr = (await getMic()).getAudioTracks()[0]; } catch (e) { micHelp(e, Date.now() - t0); return false; }
    if (!tr) return false;
    if (!local) { tr.stop(); return false; }
    local.addTrack(tr);
    noMic = false; L("mic", "fixed"); permDone("mic");
    show("micHelp", false); $("mic").classList.add("on");
    if (pc) {
      const aud = pc.getTransceivers().filter((x) => x.receiver && x.receiver.track && x.receiver.track.kind === "audio" && !x.stopped);
      const x = aud.find((y) => y.mid !== null && y.direction === "sendrecv" && !y.sender.track)
        || aud.find((y) => y.mid !== null && !y.sender.track) || aud.find((y) => !y.sender.track);
      try {
        if (x) { if (x.direction !== "sendrecv") x.direction = "sendrecv"; await (V ? V.put(x.sender, tr) : x.sender.replaceTrack(tr)); }
        else { const s = pc.addTrack(tr, local); if (V) put(s, tr); }
      } catch (e) { pc.addTrack(tr, local); }
    }
    if (other) signal({ t: "nomic", to: other, off: 1 });
    dbg.micFixed = (dbg.micFixed || 0) + 1;
    return true;
  }
  function micReload() {
    store.del("ponte.guided.mic");
    history.replaceState(null, "", location.href.replace(/&again=\d+/, "") + "&again=" + Date.now());
    location.reload();
  }
  function copyLink(link, btn, out) {
    const shown = () => { $(out).value = link; show(out); $(out).select(); };
    try { navigator.clipboard.writeText(link).then(() => { $(btn).textContent = "✓ کپی شد"; }, shown); } catch (e) { shown(); }
  }
  function micCopy() { copyLink(location.href.replace(/&again=\d+/, ""), "mhCopy", "mhLink"); }

  function toggleMic() {
    if (noMic) { fixMic(); return; }
    const t = local && local.getAudioTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    $("mic").classList.toggle("on", t.enabled);
  }

  function remoteVideo(on) { show("remoteView", on); stageLayout(); }
  function remoteLive() {
    const s = $("remoteView").srcObject;
    return !!s && s.getVideoTracks().some((t) => t.readyState === "live");
  }

  function remoteFrames(n) {
    const t = Date.now();
    if (rvFrames >= 0 && n > rvFrames && rvAt > camOffAt + 1000 && $("remoteView").hidden && remoteLive()) remoteVideo(true);
    rvFrames = n; rvAt = t;
  }
  function stageLayout() {
    const rv = !$("remoteView").hidden;
    show("avatar", !rv);
    const n = named();
    $("avatarText").textContent = n ? n.trim().slice(0, 1) : "🙂";
    $("avatarHint").textContent = mode === "connected" ? "فقط صدا" : "";
    dbg.stage = { remote: rv, self: !$("selfView").hidden };
  }
  function setSelf() {
    $("selfView").srcObject = camTrack ? new MediaStream([camTrack]) : null;
    $("selfView").classList.toggle("mirror", facing === "user");
    show("selfView", !!camTrack); show("flip", !!camTrack);
    $("cam").classList.toggle("on", !!camTrack);
    stageLayout();
  }

  async function toggleCam() {
    if (!local) return;
    if (camTrack) {
      if (vSender) await put(vSender, null);
      camTrack.stop(); local.removeTrack(camTrack); camTrack = null;
      if (other) signal({ t: "cam", to: other, on: false });
      setSelf(); show("videoPaused", false);
      return;
    }
    await guide("cam");
    const t0 = Date.now(), still = pending("cam");
    try {
      const st = await getCam(facing);
      L("cam", "ok " + (Date.now() - t0)); still(true);
      camTrack = st.getVideoTracks()[0];
      local.addTrack(camTrack);
      setSelf();
      if (pc) {
        if (vSender) {
          await (V ? V.put(vSender, camTrack) : vSender.replaceTrack(camTrack));
          if (other) signal({ t: "cam", to: other, on: !camHeld() });
        }
        else { vSender = pc.addTrack(camTrack, local); if (V) put(vSender, camTrack); }
        setTimeout(() => applyLevel(level), 1500);
      }
    } catch (e) {
      const ms = Date.now() - t0, refused = /NotAllowed|Security|Permission/.test((e && e.name) || "");
      L("cam", ((e && e.name) || "Error") + " " + ms); still(); permDone("cam");
      setStatus(refused ? "دوربین در دسترس نیست — اجازهٔ دوربین این صفحه بسته است" : "دوربین در دسترس نیست؛ شاید برنامهٔ دیگری آن را گرفته است");
      if (refused) permHelp("cam", noAsk("cam", ms) ? "noask" : ms < 900 ? "blocked" : "denied");
    }
  }

  async function flipCam() {
    if (!camTrack) return;
    const want = facing === "user" ? "environment" : "user";
    const old = camTrack;
    old.stop();
    let st = null;
    try { st = await getCam(want); facing = want; } catch (e) { st = await getCam(facing).catch(() => null); }
    local.removeTrack(old);
    if (!st) { camTrack = null; if (vSender) put(vSender, null); setSelf(); return; }
    camTrack = st.getVideoTracks()[0];
    local.addTrack(camTrack);
    if (vSender) await put(vSender, camTrack);
    setSelf();
    dbg.facing = facing;
  }

  let full = false, fsUsed = false;
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  function setFull(on) {
    on = !!on && document.body.classList.contains("incall");
    if (on === full) return;
    full = on; dbg.full = on;
    if (on && !$("chat").hidden) chatOpen(false);
    document.body.classList.toggle("full", on);
    $("fullBtn").title = on ? "کوچک کردن" : "تمام صفحه";
    $("fullBtn").setAttribute("aria-label", $("fullBtn").title);
    const de = document.documentElement;
    if (on) {
      const req = de.requestFullscreen || de.webkitRequestFullscreen;
      if (req && !fsEl()) {
        fsUsed = true;
        try { const p = req.call(de); if (p && p.catch) p.catch(() => { fsUsed = false; }); } catch (e) { fsUsed = false; }
      }
    } else if (fsUsed) {
      fsUsed = false;
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (fsEl() && ex) { try { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) {   } }
    }
  }
  function onFsChange() { if (!fsEl() && fsUsed) { fsUsed = false; setFull(false); } }

  const CORNERS = ["bl", "br", "tl", "tr"];
  function selfCorner(c) {
    if (CORNERS.indexOf(c) < 0) c = "bl";
    const v = $("selfView");
    CORNERS.forEach((k) => v.classList.remove("c-" + k));
    if (c !== "bl") v.classList.add("c-" + c);
    dbg.selfCorner = c;
  }
  function selfDrag() {
    const v = $("selfView"), st = $("stage");
    let d = null;
    const pt = (e) => (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
    function down(e) {
      if (e.button > 0) return;
      const p = pt(e), r = v.getBoundingClientRect(), s = st.getBoundingClientRect();
      d = { x: p.clientX, y: p.clientY, l: r.left - s.left, t: r.top - s.top, moved: false };
      if (e.pointerId != null && v.setPointerCapture) { try { v.setPointerCapture(e.pointerId); } catch (x) {   } }
    }
    function move(e) {
      if (!d) return;
      const p = pt(e), dx = p.clientX - d.x, dy = p.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
      d.moved = true; v.classList.add("drag");
      if (e.cancelable) e.preventDefault();
      const s = st.getBoundingClientRect(), r = v.getBoundingClientRect();
      const l = Math.max(0, Math.min(s.width - r.width, d.l + dx)), t = Math.max(0, Math.min(s.height - r.height, d.t + dy));
      Object.assign(v.style, { left: l + "px", top: t + "px", right: "auto", bottom: "auto" });
    }
    function up() {
      if (!d) return;
      const was = d; d = null;
      v.classList.remove("drag");
      if (!was.moved) return;
      const s = st.getBoundingClientRect(), r = v.getBoundingClientRect();
      const c = (r.top + r.height / 2 < s.top + s.height / 2 ? "t" : "b") + (r.left + r.width / 2 < s.left + s.width / 2 ? "l" : "r");
      v.style.left = v.style.top = v.style.right = v.style.bottom = "";
      selfCorner(c); store.set("ponte.self", c);
    }
    if (window.PointerEvent) {
      v.addEventListener("pointerdown", down); v.addEventListener("pointermove", move);
      v.addEventListener("pointerup", up); v.addEventListener("pointercancel", up);
    } else {
      v.addEventListener("touchstart", down, { passive: true }); v.addEventListener("touchmove", move, { passive: false });
      v.addEventListener("touchend", up); v.addEventListener("touchcancel", up);
    }
  }

  function listen() {
    if (!room || mode !== "idle" || document.visibilityState !== "visible") return;
    setMode("standby");
    startPolling(); kick();
    warmUp();
  }
  function unlisten() { if (mode === "standby" && !inc) { setMode("idle"); stopPolling(); } }

  const AC = window.AudioContext || window.webkitAudioContext;
  function unlockAudio() { try { audioCtx = audioCtx || new AC(); audioCtx.resume(); } catch (e) {   } }
  function beep() {
    if (!audioCtx || audioCtx.state !== "running") return;
    const t0 = audioCtx.currentTime;
    for (const [f, at] of [[480, 0], [620, 0.45]]) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = f; g.gain.value = 0.25; o.connect(g); g.connect(audioCtx.destination);
      o.start(t0 + at); o.stop(t0 + at + 0.4);
    }
  }
  function ring(from, n = 0, h = null) {
    outHere().then((o) => {

      if (n < (quit.get(from) || 0)) return;
      if (o || mode !== "standby" || document.body.classList.contains("incall") || (declined.from === from && Date.now() - declined.at < 30000)) return;
      ringer = from;
      dbg.ringAt = Date.now();
      showIncoming({});
      if (inc && !inc.via && ringer === from) quietGo(h);
    });
  }
  async function outHere() {
    if (!rk || !window.caches) return false;
    try {
      const h = await (await caches.open("ponte-rooms")).match(new URL("out/" + rk, location.href).href);
      return !!h && Date.now() - Number(await h.text()) < 60000;
    } catch (e) { return false; }
  }
  function showIncoming({ via = "" } = {}) {
    inc = inc || { via, at: Date.now() };
    if (via) inc.via = via;
    inc.seen = Date.now();

    if (!inc.via && resumeFresh()) { store.del("ponte.resume." + room); dbg.resumed = true; answer(); return; }
    warmUp();
    const n = named();
    const who = n ? `«${n}»` : "";
    $("incTitle").textContent = inc.via === "meet" ? `${who || "طرف مقابل"} در Google Meet منتظر شماست`
      : inc.via === "jitsi" ? `${who || "طرف مقابل"} در Jitsi منتظر شماست` : who ? `${who} تماس می‌گیرد` : "📞 تماس دارید";
    $("incSub").textContent = inc.via ? "با «پاسخ»، همان تماس باز می‌شود." : "";
    show("incoming");
    if (dbg.ringing) return;
    dbg.ringing = true;
    keepAwake(true);
    let k = 0;
    const tick = () => {
      if (!inc || Date.now() - inc.seen > (inc.via ? 40000 : 25000)) { missed(); return; }
      beep();
      if (navigator.vibrate) { try { navigator.vibrate([700, 300, 700]); } catch (e) {   } }
      document.title = ++k % 2 ? "📞 تماس…" : pageTitle();
    };
    tick(); ringTimer = setInterval(tick, 2500);
  }
  function hideIncoming() {
    clearInterval(ringTimer); ringTimer = null; dbg.ringing = false; inc = null;
    show("incoming", false);
    if (!document.title.startsWith("TEST")) document.title = pageTitle();
    if (!local) keepAwake(false);
  }
  function missed() {
    hideIncoming(); ringer = null; quietDrop();
    note(`📵 یک تماس بی‌پاسخ ماند (ساعت ${new Date().toTimeString().slice(0, 5)}). برای زنگ زدن «تماس بگیر» را بزنید.`);
  }
  function answer() {
    const via = inc && inc.via;
    swTell({ t: "done" });
    if (via) {
      const u = via === "meet" ? meetUrl() : jitsiUrl();
      hideIncoming();
      if (u && !window.open(u, "_blank", "noopener")) location.href = u;
      return;
    }
    join(true);
  }
  const declined = { from: "", at: 0 };
  function decline() {
    const was = inc;
    declined.from = ringer || ""; declined.at = Date.now();
    hideIncoming(); ringer = null; quietDrop();
    swTell({ t: "done" });
    if (was && !was.via && room) post({ t: "decline", mid: me + "." + ++seq });
    dbg.declined = (dbg.declined || 0) + 1;
  }
  function onDecline() {
    if (mode !== "waiting" || other) return;
    clearTimeout(pushTimer); pushTimer = null;
    dbg.gotDecline = true;
    leave("طرف مقابل الان نمی‌تواند جواب بدهد. کمی بعد دوباره زنگ بزنید.");
  }

  let wantAwake = false;
  async function keepAwake(on) {
    wantAwake = on;
    if (!on) { if (wake) { wake.release().catch(() => {}); wake = null; } return; }
    if (wake || !navigator.wakeLock || document.visibilityState !== "visible") return;
    try {
      wake = await navigator.wakeLock.request("screen");
      wake.addEventListener("release", () => { wake = null; });
    } catch (e) {   }
  }
  function onVisible() {
    L("vis", document.visibilityState);
    if (document.visibilityState !== "visible") logSend(true);
    if (other && mode === "connected") signal({ t: document.visibilityState === "visible" ? "back" : "away", to: other });
    if (document.visibilityState !== "visible") { unlisten(); return; }
    noteSeen();
    if (wantAwake) keepAwake(true);
    if (mode === "idle") listen(); else if (mode !== "connected") kick();
    if (pc && (pc.connectionState === "disconnected" || pc.connectionState === "failed")) netChanged();
    pushRefresh();
  }

  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const STANDALONE = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const PUSH_OK = !!C.PUSH_KEY && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {   } },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) {   } },
    keys: () => { try { return Object.keys(localStorage); } catch (e) { return []; } },
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const T = {
    off: "با این کار، حتی وقتی این صفحه بسته است، تماس‌ها مثل تلفن چند بار پشت هم زنگ می‌زنند. فقط یک بار لازم است.",
    on: "",
    later: "",
    denied: "اجازهٔ زنگ این صفحه بسته است. «🔔 روشن کردن زنگ» را بزنید تا قدم‌به‌قدم نشان بدهم چطور بازش کنید.",
    error: "روشن نشد؛ کمی بعد دوباره بزنید. تا آن موقع، وقتی این صفحه باز است زنگ می‌زند.",
    ios: "برای این‌که آیفون با صفحهٔ بسته هم زنگ بزند، اول Ponte را روی صفحهٔ اصلی گوشی بگذارید. چهار قدم است و فقط یک بار.",
    old: "این گوشی زنگ با صفحهٔ بسته ندارد. وقتی منتظر تماس هستید، این صفحه را باز نگه دارید.",
  };

  const keys = new Map();
  function roomKey(r) { if (!keys.has(r)) keys.set(r, keyOf(r)); return keys.get(r); }
  async function keyOf(r) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("ponte-ring:" + r)));
    return Array.from(h.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  function devTok() {
    let t = store.get("ponte.tok." + rk);
    if (!t) { t = rnd(16); store.set("ponte.tok." + rk, t); }
    return t;
  }
  const ringIsOn = () => !!rk && store.get("ponte.ring." + rk) === "1";
  const roomCacheKey = () => new URL("ring/" + rk, location.href).href;

  function doneSoon() {
    if (!rk || !window.caches) return;
    const k = new URL("done/" + rk, location.href).href;
    caches.open("ponte-rooms").then((c) => c.match(k).then((h) => h && c.put(k, new Response(String(Date.now() - 90000))))).catch(() => {});
  }

  function markLive(on) {
    if (!on === !liveTimer || (on && (!rk || !window.caches))) return;
    if (on) liveKey = new URL("live/" + rk, location.href).href;
    const k = liveKey, put = () => caches.open("ponte-rooms").then((c) => c.put(k, new Response(String(liveTimer ? Date.now() : 0)))).catch(() => {});
    clearInterval(liveTimer); liveTimer = on ? setInterval(put, 5000) : null;
    put();
  }
  function markOut(on) {
    if (!rk || !window.caches) return;
    const k = new URL("out/" + rk, location.href).href;
    caches.open("ponte-rooms").then((c) => (on ? c.put(k, new Response(String(Date.now()))) : c.delete(k))).catch(() => {});
  }

  async function toServer(path, body) {
    const text = JSON.stringify(body);
    const cfUp = cfAnswered || (!cfDownLately() && await probeCf());
    for (const b of MB.filter((x) => x.kind === "cf" && x.ok !== false && cfUp && x.answered !== false)) {
      try {
        const r = await timed(`${once(b, text.length)}/api/${path}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: text }, 5000);
        return { via: "cf", status: r.status, ...(await r.json().catch(() => ({}))) };
      } catch (e) {   }
    }
    for (const b of MB.filter((x) => x.kind === "gas")) {
      try {
        for (let i = 0; i < 2; i++) {
          const r = await timed(b.url, { method: "POST", headers: { "Content-Type": "text/plain" },
            body: JSON.stringify(TEST ? { op: "fwd", path, body: text, test: 1 } : { op: "fwd", path, body: text }) }, 10000);
          if (await taken(r)) return { via: "gas", ok: true };
          await sleep(600);
        }
      } catch (e) {   }
    }
    return { error: "unreachable" };
  }

  async function subscription(reg) {
    let s = await reg.pushManager.getSubscription();
    const key = s && s.options && s.options.applicationServerKey;
    if (s && key && b64(key) !== C.PUSH_KEY) { await s.unsubscribe().catch(() => {}); s = null; }
    return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(C.PUSH_KEY) });
  }
  async function readyReg() {
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    return reg;
  }

  const remember = async () => {
    if (!rk) return;
    const mb = ALL.map((b) => ({ id: b.id, kind: b.kind, url: b.url, on: MB.includes(b) }));
    await (await caches.open("ponte-rooms")).put(roomCacheKey(), new Response(JSON.stringify({ url: roomUrl(), name: named(), mb })));
  };

  const iosText = (v) => Math.floor(v / 100) + "." + (v % 100);
  function pushUi(state) {
    if (state) L("push", state);
    if (!room || !rk) { show("pushBox", false); return; }
    show("homeBtn", false);
    if (!PUSH_OK) {
      show("pushBox", IOS); show("pushBtn", false);
      $("pushBox").className = "card ring-off";
      if (IOS && IOS_V && IOS_V < 1604) {
        $("pushTitle").textContent = "🔕 این آیفون با صفحهٔ بسته زنگ نمی‌زند";
        $("pushHint").textContent = `این آیفون iOS ${iosText(IOS_V)} دارد؛ زنگ با صفحهٔ بسته از iOS ۱۶٫۴ به بعد است. `
          + "آیفون ۶، ۶s و ۷ به آن نمی‌رسند؛ آیفون ۸ و تازه‌تر با به‌روزرسانی می‌رسند: در Settings، بخش General، گزینهٔ Software Update. "
          + "تا آن موقع: وقت قرار تماس، همین صفحه را باز و روشن نگه دارید (زنگ می‌زند)، یا FaceTime اگر طرف مقابل آیفون یا مک دارد، یا تلفن معمولی.";
        dbg.push = "old-ios";
        return;
      }
      $("pushTitle").textContent = "🔔 زنگ این گوشی هنوز روشن نیست";
      $("pushHint").textContent = STANDALONE ? T.old : T.ios;
      show("homeBtn", IOS && !STANDALONE);
      dbg.push = STANDALONE ? "none" : "ios-home";
      return;
    }
    const on = ringIsOn();
    show("pushBox"); show("pushBtn");
    $("pushBox").className = "card " + (on ? "ring-on" : "ring-off");
    $("pushTitle").textContent = on ? "🔔 زنگ این گوشی روشن است" : "🔔 زنگ این گوشی هنوز روشن نیست";
    $("pushBtn").textContent = on ? "خاموش کردن" : "🔔 روشن کردن زنگ";
    $("pushHint").textContent = state === "denied" || Notification.permission === "denied" ? T.denied
      : state === "error" ? T.error : on ? T.on : T.off;
    dbg.push = on ? "on" : "off";
  }
  async function pushToggle() {
    const btn = $("pushBtn");
    if (btn.disabled || !rk) return;
    if (ringIsOn() && !TEST && !confirm("زنگ این گوشی برای این تماس خاموش شود؟")) return;
    btn.disabled = true;
    try { await (ringIsOn() ? pushOff() : pushOn()); } finally { btn.disabled = false; }
  }
  async function pushOn(direct = false) {
    let perm = Notification.permission;
    L("perm", "notif " + perm);
    if (perm === "denied") { pushUi("denied"); permHelp("notif", "blocked"); return; }
    if (perm === "default") {
      let ms = 1e9;
      const ask = () => {
        const t = Date.now();
        const r = Notification.requestPermission();
        const still = pending("notif");
        const p = r && typeof r.then === "function" ? r : new Promise((res) => {
          const i = setInterval(() => { if (Notification.permission !== "default") { clearInterval(i); res(Notification.permission); } }, 300);
          setTimeout(() => { clearInterval(i); res(Notification.permission); }, 60000);
        });
        return Promise.resolve(p).then((x) => { ms = Date.now() - t; L("notif", x + " " + ms); still(x === "granted"); return x; },
          (e) => { still(); throw e; });
      };
      try { perm = direct ? await ask() : await guide("notif", ask); }
      catch (e) { L("notif", "err " + (e && e.name)); perm = Notification.permission; }
      if (perm !== "granted") { permDone("notif"); pushUi("denied"); permHelp("notif", ms < 900 ? "noask" : "denied"); return; }
    }
    permDone("notif");
    if (perm !== "granted") return pushUi("denied");
    try {
      const s = await subscription(await readyReg());
      await remember();
      const res = await toServer("sub", { rk, tok: devTok(), sub: s.toJSON() });
      dbg.sub = res;
      if (!res.ok) return pushUi("error");
      store.set("ponte.ring." + rk, "1"); store.set("ponte.last", roomUrl());
      store.set("ponte.subday." + rk, today() + " " + s.endpoint.slice(-24));
      pushUi(res.via);
    } catch (e) {
      dbg.sub = { error: String(e) };
      pushUi("error");
    }
  }
  async function pushOff() {
    const res = await toServer("sub", { rk, tok: devTok(), off: true });
    dbg.sub = res;
    store.del("ponte.ring." + rk); store.del("ponte.subday." + rk);
    try { await (await caches.open("ponte-rooms")).delete(roomCacheKey()); } catch (e) {   }
    if (!store.keys().some((k) => k.startsWith("ponte.ring."))) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const s = reg && await reg.pushManager.getSubscription();
        if (s) await s.unsubscribe();
      } catch (e) {   }
    }
    pushUi("off");
  }

  async function pushRefresh() {
    if (!PUSH_OK || !ringIsOn() || Notification.permission !== "granted") return;
    try {
      const s = await subscription(await readyReg());
      await remember();
      const mark = today() + " " + s.endpoint.slice(-24);
      if (store.get("ponte.subday." + rk) === mark) return;
      const res = await toServer("sub", { rk, tok: devTok(), sub: s.toJSON() });
      dbg.subRefresh = res;
      if (res.ok) store.set("ponte.subday." + rk, mark);
    } catch (e) {   }
  }

  function ringLater() {
    clearTimeout(pushTimer);
    let n = 0;
    const go = async () => {
      pushTimer = null;
      if (mode !== "waiting" || !rk) return;
      markOut(true);
      dbg.ringSent = await toServer("ring", { rk, tok: devTok() });
      L("ring", dbg.ringSent.via || dbg.ringSent.error || dbg.ringSent.status);
      dbg.rings = (dbg.rings || 0) + 1;
      if (mode !== "waiting") { ringStop(); return; }
      if (++n < (C.RING_TIMES || 3) && mode === "waiting") pushTimer = setTimeout(go, C.RING_AGAIN_MS || 25000);
      else if (mode === "waiting") pushTimer = setTimeout(() => {
        pushTimer = null;
        if (mode === "waiting") setStatus("جواب ندادند. می‌توانید منتظر بمانید، یا از «راه‌های دیگر» استفاده کنید.");
      }, C.RING_AGAIN_MS || 25000);
    };

    const after = TEST && Q.get("ringms") ? Number(Q.get("ringms")) : !cfAnswered && cfDownLately() ? 0 : C.RING_AFTER_MS || 1000;
    pushTimer = setTimeout(go, after);
  }

  let cfAnswered = false, cfProbe = null;
  const CF_DOWN = "ponte.cfdown";
  const cfDownLately = () => Date.now() - Number(store.get(CF_DOWN) || 0) < 86400000;
  function probeCf() {
    if (cfProbe) return cfProbe;
    const boxes = MB.filter((x) => x.kind === "cf");
    cfProbe = Promise.all(boxes.map((b) => over(b, "/api/ping", {}, 4000)
      .then((r) => { b.answered = r.ok; }).catch(() => { b.answered = false; })))
      .then(() => {
        cfAnswered = boxes.some((b) => b.answered);
        if (cfAnswered) store.del(CF_DOWN); else if (boxes.length) store.set(CF_DOWN, String(Date.now()));
        dbg.cf = cfAnswered;
        return cfAnswered;
      });
    return cfProbe;
  }
  function ringVia(via) {
    if (!rk) return;
    markOut(true);
    const text = JSON.stringify({ rk, tok: devTok(), via });
    const go = (u, body) => fetch(u, { method: "POST", headers: { "Content-Type": "text/plain" }, body, keepalive: true,
      credentials: "omit" }).then((r) => r.json()).catch(() => ({ error: "unreachable" }));
    const out = [];
    for (const b of MB.filter((x) => x.kind === "cf" && x.ok !== false)) out.push(go(`${once(b, text.length)}/api/ring`, text));
    if (!cfAnswered && !MB.some((x) => x.kind === "cf" && x.ok === true))
      for (const b of MB.filter((x) => x.kind === "gas"))
        out.push(go(b.url, JSON.stringify(TEST ? { op: "fwd", path: "ring", body: text, test: 1 } : { op: "fwd", path: "ring", body: text })));
    dbg.ringVia = null;
    Promise.all(out).then((r) => { dbg.ringVia = { via, n: out.length, r }; });
  }
  function ringStop() {
    if (!rk || !dbg.rings) return;
    dbg.rings = 0;
    const text = JSON.stringify({ rk, tok: devTok(), stop: true });
    const go = (u, body) => fetch(u, { method: "POST", headers: { "Content-Type": "text/plain" }, body, keepalive: true, credentials: "omit" });
    for (const b of MB.filter((x) => x.kind === "cf" && x.ok !== false)) go(`${once(b, text.length)}/api/ring`, text).catch(() => {});

    if ((dbg.ringSent || {}).via === "cf") return;
    const body = JSON.stringify(TEST ? { op: "fwd", path: "ring", body: text, test: 1 } : { op: "fwd", path: "ring", body: text });
    for (const b of MB.filter((x) => x.kind === "gas"))
      go(b.url, body).then(taken).then((ok) => { L("rstop", ok ? 1 : 0); return ok || sleep(600).then(() => go(b.url, body)); }).catch(() => {});
  }

  function pickFromHash() {
    const c = location.hash.match(/&chat=(\d{12,14})/);
    if (c) {
      history.replaceState(null, "", location.href.replace(/&chat=\d+/, ""));
      if (room && !local) { chatOpen(true); listen(); kick(); }
      return true;
    }
    const a = location.hash.match(/&again=(\d{12,14})/);
    if (a) {
      history.replaceState(null, "", location.href.replace(/&again=\d+/, ""));
      if (room && !local && Date.now() - Number(a[1]) < 120000) { join(false); return true; }
      return false;
    }
    const p = location.hash.match(/&(pick|inc)=(\d{12,14})(?:&via=(meet|jitsi))?/);
    if (!p) return false;
    history.replaceState(null, "", location.href.replace(/&(pick|inc)=\d+(&via=(meet|jitsi))?/, ""));
    if (!room || local || Date.now() - Number(p[2]) > 120000) return false;
    if (p[1] === "pick" && !p[3]) { join(true); return true; }
    showIncoming({ via: p[3] || "" });
    return true;
  }
  function swTell(m) {
    try { if (rk && navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ ...m, rk }); }
    catch (e) {   }
  }

  function startStats() { clearInterval(statsTimer); statsTimer = setInterval(stats, 2000); stats(); }

  async function stats() {
    if (!pc) return;
    let r;
    try { r = await pc.getStats(); } catch (e) { return; }
    if (!pc) return;
    let pair = null, outB = 0, inB = 0, lost = 0, got = 0, vid = false, lossOut = null, aSent = 0, aMiss = 0, aAt = 0, aNow = 0, vFrames = 0, jbd = 0, jbe = 0, rFrames = 0;
    r.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = r.get(s.selectedCandidatePairId); });
    if (!pair) r.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
    const lc = pair && r.get(pair.localCandidateId), rc = pair && r.get(pair.remoteCandidateId);
    r.forEach((s) => {
      if (s.type === "outbound-rtp") outB += s.bytesSent || 0;
      if (s.type === "outbound-rtp" && s.kind === "audio") { aSent += s.packetsSent || 0; aNow = s.timestamp || 0; }
      if (s.type === "remote-inbound-rtp" && s.kind === "audio") { aMiss += Math.max(0, s.packetsLost || 0); aAt = Math.max(aAt, s.timestamp || 0); }
      if (s.type === "outbound-rtp" && s.kind === "video") vFrames += s.framesEncoded || s.framesSent || 0;
      if (s.type === "inbound-rtp") { inB += s.bytesReceived || 0; lost += Math.max(0, s.packetsLost || 0); got += s.packetsReceived || 0; }
      if (s.type === "inbound-rtp" && s.kind === "audio") { jbd += s.jitterBufferDelay || 0; jbe += s.jitterBufferEmittedCount || 0; }
      if (s.type === "inbound-rtp" && s.kind === "video") rFrames += s.framesDecoded || 0;
      if (s.type === "remote-inbound-rtp" && s.fractionLost != null) lossOut = Math.max(lossOut || 0, s.fractionLost);
      if ((s.type === "outbound-rtp" || s.type === "inbound-rtp") && s.kind === "video" && (s.bytesSent || s.bytesReceived)) vid = true;
    });
    const cr = CAM && CAM.S.up ? await CAM.stats() : null, cv = cr && CAM && CAM.S.up ? camCount(cr) : null, inM = inB, mFrames = rFrames;
    if (!pc) return;
    if (camSum && camSum.base) for (const y of [camSum.base, camSum.now]) { outB += y.out; inB += y.inB; lost += y.lost; got += y.got; vFrames += y.sent; rFrames += y.seen; if (y.out || y.inB) vid = true; }
    if (cv && cv.loss != null) lossOut = Math.max(lossOut || 0, cv.loss);
    if (V) { outB += V.S.tx + (PIC ? PIC.S.tx : 0); if (V.S.voiceRx) inB += V.S.rx + (PIC ? PIC.S.rx : 0); }
    const t = Date.now();
    const inV = inM + (V ? V.S.rx : 0);
    if (!prev || inV !== prev.inV || pc.connectionState !== "connected") still = 0;
    else if (!still && inB) { still = t; kick(); }
    let up = 0, down = 0;
    if (prev) { const dt = (t - prev.t) / 1000; up = ((outB - prev.out) * 8) / dt / 1000; down = ((inB - prev.inB) * 8) / dt / 1000; }
    prev = { t, out: outB, inB, inV };
    const kind = (c) => (c ? `${{ host: "lan", srflx: "nat", prflx: "nat", relay: "relay" }[c.candidateType] || c.candidateType}/${
      (c.candidateType === "relay" && c.relayProtocol) || c.protocol}` : "?");
    const relayed = !!((lc && lc.candidateType === "relay") || (rc && rc.candidateType === "relay"));
    const rtt = pair && pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null;
    if (V && pc.connectionState === "connected") V.path(relayed || (TEST && Q.has("ovwide")), rtt, pair ? pair.responsesReceived : null);
    const loss = got + lost > 0 ? (100 * lost) / (got + lost) : 0;
    last = { path: `${kind(lc)} <-> ${kind(rc)}`, relayed, rtt, up: Math.round(up), down: Math.round(down),
             loss: loss.toFixed(1), secs: connectedAt ? Math.round((t - connectedAt) / 1000) : 0, inB };
    if (sess && sess.connAt) {
      if (last.path !== sess.path) L("path", last.path + (rtt != null ? " " + rtt : ""));

      qStep(sess.q, { t, out: outB, inB, lost, got, rtt, path: qPath(lc, rc) }, pc.connectionState === "connected", t - sess.connAt);
      Object.assign(sess, { path: last.path, relayed, video: sess.video || vid });
    }
    const own2 = V ? [V.S.lostMs, V.S.gotMs] : [0, 0];
    const heavy = pc.connectionState === "connected" && flagsNow().dp !== false && flagsNow().rd !== false ? heavyTick(pc, [lost, got, ...own2], tw && tw.p === pc ? tw.out : null) : 0;
    if (tw) tw.out = null;
    if (hv && hv.p === pc) deepWait(pc, hv.on);
    if (pc.connectionState === "connected") ruTick(r, lc, rtt, lost, got, lossOut, pair && pair.requestsSent, pair && pair.responsesReceived, own2,
      !!hv && hv.on && !!tw && tw.on && tw.k > 1 && hv.i < 0.7 && hv.o < 0.7);
    if (pc.connectionState === "connected" && connectedAt && flagsNow().rd !== false) {
      const wide = V && V.cap() ? V.cap() >= 120 : !!pair && pair.availableOutgoingBitrate >= 150000;
      const go = twTick(pc, aSent, aMiss, aAt, aNow, wide, !!V && V.S.mode !== "rtp", heavy);
      if (go) twSet(pc, go === "on");
      else if (tw.on && hv && hv.p === pc) deepTo(pc, heavy || wide ? deepK(Math.max(hv.i, hv.o)) : 1);
    }
    if (qc && pc.connectionState === "connected") {
      hear(jbd, jbe);
      camTick(cv, lc, mFrames > mfWas && mfWas >= 0, rFrames > rvFrames && rvFrames >= 0); mfWas = mFrames;
      const avail = cv ? cv.avail : pair && pair.availableOutgoingBitrate ? pair.availableOutgoingBitrate : 0;
      const peer = peerSlow && Date.now() - peerSlow.at < 5000 ? peerSlow.q : 0;
      const res = qc.step({ loss: lossOut, rtt: cv && cv.rtt > rtt ? cv.rtt : rtt, avail, video: !!camTrack && !camHeld(), peer });
      if (res.changed || levelDrift()) applyLevel(res.level);
    }
    heal(vFrames);
    remoteFrames(rFrames);
    if (++repTick % 10 === 0) relayReport();
    $("dPath").textContent = (relayed ? "رله · " : "مستقیم · ") + last.path;
    $("dRtt").textContent = rtt == null ? "—" : rtt + " ms";
    $("dRate").textContent = `${last.up} / ${last.down} kbps`;
    $("dLoss").textContent = last.loss + " %";
    $("dTime").textContent = last.secs + " s";
    $("dMb").textContent = mbText();
    bars(pc.connectionState !== "connected" ? 1 : rtt == null ? 3 : rtt < 250 && loss < 2 ? 4 : rtt < 500 && loss < 5 ? 3
      : rtt < 900 && loss < 12 ? 2 : 1);
    if (TEST && inB > 0 && last.secs >= 3) document.title = "TEST PASS " + last.path;
  }

  function hear(jbd, jbe) {
    if (!hearing) hearing = { watch: PQ.watch(), jbd, jbe };
    const dj = jbe - hearing.jbe, ms = dj > 0 ? ((jbd - hearing.jbd) / dj) * 1000 : NaN;
    hearing.jbd = jbd; hearing.jbe = jbe;
    const q = hearing.watch(ms);
    if (q > 0 && dc && dc.readyState === "open" && other) {
      try { dc.send(JSON.stringify({ t: "slow", to: other, q })); } catch (e) {   }
    }
    dbg.heardQ = q;
  }
  function bars(q) { $("bars").className = "bars q" + q; dbg.bars = q; }
  const mbText = () => MB.map((b) => `${b.kind} ${b.ok === true ? "✓" : b.ok === false ? "✗" : "?"}`).join(" · ");

  function family() {
    const ua = navigator.userAgent;
    return { dev: /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : "desktop",
             br: /CriOS|Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : /Firefox/.test(ua) ? "Firefox" : "other" };
  }

  function summary(s) {
    const ok = s.connAt > 0, n = qSum(s.q.all);
    return { v: C.VERSION, ...family(), test: TEST ? 1 : 0,
      outcome: ok ? "connected" : s.failed ? "failed" : "timeout",
      secs: Math.round((Date.now() - (ok ? s.connAt : s.t0)) / 1000),
      setup_ms: s.setup, sig_ms: s.sig, ice_ms: ok && s.sig != null ? Math.max(0, s.setup - s.sig) : null,
      path: s.path || null, relayed: s.relayed ? 1 : 0,
      rtt: ok ? n.rtt : null, up: ok ? n.up : null, down: ok ? n.down : null,
      loss: ok ? n.loss : null, drops: s.drops, video: s.video ? 1 : 0 };
  }
  const reportReachable = () => { const cf = MB.find((b) => b.kind === "cf"); return !!cf && cf.ok !== false; };
  function beacon(rec) {
    const body = JSON.stringify(rec);
    try { if (navigator.sendBeacon && navigator.sendBeacon(C.REPORT_URL, new Blob([body], { type: "text/plain" }))) return; }
    catch (e) {   }
    fetch(C.REPORT_URL, { method: "POST", body, keepalive: true }).catch(() => {});
  }
  function handOver(s) {
    if (!dc || dc.readyState !== "open" || !other) return;
    try { dc.send(JSON.stringify({ t: "rep", to: other, mid: me + "." + ++seq, r: summary(s) })); } catch (e) {   }
  }
  function relayReport() { if (sess && !reportReachable()) handOver(sess); }

  let logBusy = false;
  function pending(what) {
    const a = setTimeout(() => L(what, "pending 8s"), 8000), b = setTimeout(() => { L(what, "pending 30s"); logSend(); }, 30000);
    const c = setTimeout(() => permHelp(what, "pending"), HELP_MS);
    return (ok) => { clearTimeout(a); clearTimeout(b); clearTimeout(c); if (ok) permDone(what); };
  }
  async function logSend(beacon = false) {
    const via = TEST ? Q.get("logvia") || "" : "";
    if (!C.LOG_URL || (logBusy && !beacon) || via === "none") return;
    logSave(true);
    const due = logLoad().filter((x) => x && typeof x.pid === "string" && x.n > (x.s || 0));
    if (!due.length) return;
    const out = (x) => { const r = Object.assign({}, x); delete r.s; delete r.n; return r; };
    const gas = MB.filter((b) => b.kind === "gas" && b.ok !== false);
    let sent = [];
    logBusy = !beacon;
    try {
      if (cfReach() && !via) {
        const body = JSON.stringify({ logs: due.map(out) });
        if (beacon) { if (navigator.sendBeacon) navigator.sendBeacon(C.LOG_URL, new Blob([body], { type: "text/plain" })); return; }
        const r = await timed(C.LOG_URL, { method: "POST", headers: { "Content-Type": "text/plain" }, body }, 8000).catch(() => null);
        if (r && r.ok) sent = due;
      } else if (rk && gas.length && !via) {
        for (const x of due.slice(-2)) {
          const msg = JSON.stringify({ op: "fwd", path: "log", body: JSON.stringify({ rk, logs: [out(x)] }), ...(TEST ? { test: 1 } : {}) });
          if (beacon) { if (navigator.sendBeacon) navigator.sendBeacon(gas[0].url, new Blob([msg], { type: "text/plain" })); continue; }
          const r = await timed(gas[0].url, { method: "POST", headers: { "Content-Type": "text/plain" }, ...NOFOLLOW, body: msg }, 10000).catch(() => null);
          if (r && await taken(r)) sent.push(x);
        }
      } else if (!beacon && dc && dc.readyState === "open" && other) {
        dc.send(JSON.stringify({ t: "log", to: other, mid: me + "." + ++seq, logs: due.map(out) })); sent = due;
      }
    } catch (e) {   } finally { logBusy = false; }
    if (!sent.length) return;
    dbg.logSent = (dbg.logSent || 0) + sent.length;
    try {
      const done = new Map(sent.map((x) => [x.pid, x.n]));
      const all = logLoad().map((x) => (x && done.has(x.pid) ? Object.assign(x, { s: done.get(x.pid) }) : x))
        .filter((x) => x && (x.pid === plog.pid || x.n > (x.s || 0)));
      localStorage.setItem(LOG_KEY, JSON.stringify(all));
    } catch (e) {   }
  }
  function logTake(list) {
    if (!Array.isArray(list)) return;
    try {
      const all = logLoad();
      for (const x of list.slice(0, LOG_PAGES)) {
        if (!x || typeof x.pid !== "string" || x.pid === plog.pid || typeof x.ev !== "string" || x.ev.length > LOG_CHARS) continue;
        const i = all.findIndex((y) => y && y.pid === x.pid), rec = Object.assign({}, x, { n: 1, s: 0 });
        if (i >= 0) all[i] = rec; else all.push(rec);
      }
      localStorage.setItem(LOG_KEY, JSON.stringify(all.slice(-LOG_PAGES * 2)));
    } catch (e) { return; }
    dbg.logTaken = (dbg.logTaken || 0) + 1;
    logSend();
  }

  function endSession() {
    const s = sess;
    sess = null;
    if (s && s.connAt && s.st === "connected") qOut(s.q, Date.now() - s.connAt);
    if (s) L("end",(s.connAt ? "connected" : s.failed ? "failed" : "timeout") + " sig " + (s.sig == null ? "-" : s.sig) + " setup " + (s.setup == null ? "-" : s.setup));
    if (s) { if (reportReachable()) beacon(summary(s)); else handOver(s); }
    if (peerRep && reportReachable()) beacon(peerRep);
    peerRep = null;
  }

  function endWait() {
    if (joinedAt && !peered && Date.now() - joinedAt >= 15000 && reportReachable())
      beacon({ v: C.VERSION, ...family(), test: TEST ? 1 : 0, outcome: "nopeer", secs: Math.round((Date.now() - joinedAt) / 1000) });
    joinedAt = 0;
  }

  const dash = (x) => (x == null ? "-" : x);
  function report() {
    const { dev, br } = family();
    const l = last || {};
    return `Ponte ${C.VERSION} | ${new Date().toISOString().slice(0, 16)}Z | ${dev} ${br} | ` +
      `${l.relayed ? "relay" : "direct"} ${l.path || "-"} | rtt ${dash(l.rtt)}ms | up ${dash(l.up)} down ${dash(l.down)} kbps | ` +
      `loss ${dash(l.loss)}% | ${l.secs || 0}s | cam ${camTrack ? "on" : "off"} | level ${level} | mailbox ${mbText()} | ` +
      `state ${pc ? pc.connectionState : "none"}`;
  }

  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); btn.textContent = "کپی شد ✓"; }
    catch (e) { prompt("این متن را کپی کنید:", text); }
  }

  const CHUNK = 12000;
  const NOTE_CHUNK = 30000;
  const NOTE_PIC = 120000;
  const NOTE_KEEP = 6 * 3600 * 1000;
  let unread = 0, imgParts = {}, noteParts = {};
  const noteRows = [], gotNotes = new Set(), doneNotes = new Set(), mine = {};
  const chatLive = () => !!(dc && dc.readyState === "open" && other && pc && pc.connectionState === "connected");
  function chatOpen(on = $("chat").hidden) {
    if (on && full) setFull(false);
    show("chat", on); document.body.classList.toggle("chatopen", on && !!local);
    $("chatBtn").classList.toggle("on", on); $("msgBtn").classList.toggle("on", on);
    if (on) { unread = 0; badge(); $("chatList").scrollTop = 1e9; }
    $("chatHint").textContent = chatLive() ? "پیام و عکس مستقیم به طرف مقابل می‌رود و جایی ذخیره نمی‌شود."
      : "طرف مقابل هر وقت Ponte را باز کند پیام را می‌بیند. پیام تا دیده شود (حداکثر ۶ ساعت) در صندوق می‌ماند و بعد پاک می‌شود.";
    noteSeen();
  }
  function badge() {
    for (const id of ["chatBadge", "msgBadge"]) { $(id).textContent = String(unread); show(id, unread > 0); }
    $("msgBtn").classList.toggle("fresh", unread > 0);
    $("msgLabel").textContent = unread > 0 ? "پیام تازه دارید — باز کنید" : "پیام و عکس";
  }
  function chatAdd(mine0, text, img, st) {
    const d = document.createElement("div");
    d.className = "msg" + (mine0 ? " mine" : "");
    if (img) {
      const im = new Image();
      im.src = img; im.alt = "";
      im.onclick = () => { $("bigPicImg").src = img; show("bigPic"); };
      d.appendChild(im);
    }
    if (text) d.appendChild(document.createTextNode(text));
    const t = document.createElement("small");
    t.textContent = new Date().toTimeString().slice(0, 5);
    const s0 = document.createElement("span"); s0.className = "st"; s0.textContent = st ? " " + st : "";
    t.appendChild(s0);
    d.appendChild(t);
    $("chatList").appendChild(d); $("chatList").scrollTop = 1e9;
    if (!mine0 && ($("chat").hidden || document.visibilityState !== "visible")) {
      unread++; badge();
      if (navigator.vibrate) { try { navigator.vibrate(150); } catch (e) {   } }
    }
    dbg.chat = (dbg.chat || 0) + 1;
    return d;
  }
  const tick = (el, st) => { const x = el && el.querySelector(".st"); if (x) x.textContent = " " + st; };
  function sendChat(m) { m.to = other; m.mid = me + "." + ++seq; dc.send(JSON.stringify(m)); dbg.dcSends++; }

  const sentKey = () => "ponte.sent." + room;
  function sentList() { try { return JSON.parse(store.get(sentKey()) || "[]").filter((x) => Date.now() - x[1] < NOTE_KEEP); } catch (e) { return []; } }
  function sentAdd(mid) { const l = sentList(); l.push([mid, Date.now()]); store.set(sentKey(), JSON.stringify(l.slice(-200))); }
  const sentByMe = (mid) => mid.startsWith(me + ".") || sentList().some((x) => x[0] === mid);

  async function sendNote(body) {
    const text = JSON.stringify(body);
    const live = MB.filter((b) => b.ok !== false);
    const res = await Promise.all((live.length ? live : MB).map(async (b) => {
      for (let i = 0; i < 2; i++) {
        try {
          const r = await over(b, sendPath(b), { method: "POST", headers: { "Content-Type": "text/plain" }, body: payload(b, text) }, 15000);
          if (r.ok && !(await r.json().catch(() => ({ error: "json" }))).error) { mark(b, true); return true; }
        } catch (e) {   }
        await sleep(800);
      }
      mark(b, false);
      return false;
    }));
    dbg.noteSends = (dbg.noteSends || 0) + 1;
    return res.some(Boolean);
  }
  function notePush() {
    if (!rk) return;
    toServer("ring", { rk, tok: devTok(), msg: true }).then((r) => { dbg.msgPush = r; });
  }
  async function noteOut(parts, el) {
    let ok = true;
    for (const b of parts) {
      const mid = me + "." + ++seq;
      sentAdd(mid); mine[mid] = el;
      if (!(ok = await sendNote(Object.assign({ t: "note", mid }, b)))) break;
    }
    tick(el, ok ? "✓ فرستاده شد" : "✗ نرفت؛ دوباره بفرستید");
    if (ok) notePush();
  }

  function chatSend() {
    const t = $("chatText").value.trim();
    if (!t || !room) return;
    $("chatText").value = "";
    if (chatLive()) { sendChat({ t: "chat", text: t.slice(0, 2000) }); chatAdd(true, t); return; }
    noteOut([{ text: t.slice(0, 2000) }], chatAdd(true, t, null, "⏳"));
  }
  function shrink(file, px = 1280, max = 0) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        URL.revokeObjectURL(u);
        let k = Math.min(1, px / Math.max(im.naturalWidth, im.naturalHeight)), out = "";
        for (let i = 0; i < 8; i++) {
          const c = Object.assign(document.createElement("canvas"), { width: Math.round(im.naturalWidth * k), height: Math.round(im.naturalHeight * k) });
          c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
          out = c.toDataURL("image/jpeg", max ? Math.max(0.3, 0.62 - i * 0.06) : 0.72);
          if (!max || out.length <= max) break;
          k *= 0.8;
        }
        res(out);
      };
      im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("not an image")); };
      im.src = u;
    });
  }
  async function photoSend(file) {
    if (!file || !room) return;
    if (!chatLive()) {
      const url = await shrink(file, 1024, NOTE_PIC);
      const id = rnd(8), n = Math.ceil(url.length / NOTE_CHUNK), parts = [];
      for (let i = 0; i < n; i++) parts.push({ pic: id, i, n, d: url.slice(i * NOTE_CHUNK, (i + 1) * NOTE_CHUNK) });
      dbg.notePic = { n, len: url.length };
      return noteOut(parts, chatAdd(true, "", url, "⏳"));
    }
    const url = await shrink(file);
    const id = rnd(8), n = Math.ceil(url.length / CHUNK);
    chatAdd(true, "", url);
    for (let i = 0; i < n; i++) {
      while (dc && dc.bufferedAmount > 256 * 1024) await sleep(40);
      if (!chatLive()) return;
      sendChat({ t: "img", id, i, n, d: url.slice(i * CHUNK, (i + 1) * CHUNK) });
    }
  }
  const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  function onChat(m) {
    if (m.t === "chat") { if (typeof m.text === "string" && m.text.trim()) chatAdd(false, m.text.slice(0, 2000)); return; }
    if (typeof m.id !== "string" || !/^[a-z0-9]{8}$/.test(m.id) || !Number.isInteger(m.n) || m.n < 1 || m.n > 200
        || !Number.isInteger(m.i) || m.i < 0 || m.i >= m.n || typeof m.d !== "string") return;
    const p = imgParts[m.id] || (imgParts[m.id] = { n: m.n, got: 0, parts: [] });
    if (p.parts[m.i] == null) { p.parts[m.i] = m.d; p.got++; }
    if (p.got < p.n) return;
    delete imgParts[m.id];
    const url = p.parts.join("");
    if (IMG.test(url)) chatAdd(false, "", url);
  }

  function onNote(from, m) {
    if (typeof m.mid !== "string" || m.mid.length > 40) return;
    if (sentByMe(m.mid)) return;
    if (typeof m.text === "string") {
      if (!m.text.trim()) return;
      gotNotes.add(m.mid);
      chatAdd(false, m.text.slice(0, 2000));
    } else {
      if (typeof m.pic !== "string" || !/^[a-z0-9]{8}$/.test(m.pic) || !Number.isInteger(m.n) || m.n < 1 || m.n > 8
          || !Number.isInteger(m.i) || m.i < 0 || m.i >= m.n || typeof m.d !== "string") return;
      gotNotes.add(m.mid);
      const k = from + m.pic, p = noteParts[k] || (noteParts[k] = { n: m.n, got: 0, parts: [] });
      if (p.parts[m.i] == null) { p.parts[m.i] = m.d; p.got++; }
      if (p.got < p.n) return;
      delete noteParts[k];
      const url = p.parts.join("");
      if (IMG.test(url)) chatAdd(false, "", url);
    }
    dbg.notesIn = (dbg.notesIn || 0) + 1;
    noteSeen();
  }
  function noteRow(b, id, mid) {
    if (noteRows.some((r) => r.b === b && r.id === id)) return;
    noteRows.push({ b, id, mid, del: false });
    if (noteRows.length > 500) noteRows.splice(0, 100);
    if (doneNotes.has(mid)) delRows();
  }
  function noteSeen() {
    if (!$("chat").getClientRects().length || document.visibilityState !== "visible") return;
    const fresh = Array.from(gotNotes).filter((x) => !doneNotes.has(x));
    if (!fresh.length) return;
    fresh.forEach((x) => doneNotes.add(x));
    delRows();
    post({ t: "got", mids: fresh.slice(0, 100), mid: me + "." + ++seq });
  }
  function delRows() {
    const by = new Map();
    for (const r of noteRows) {
      if (r.del || !doneNotes.has(r.mid)) continue;
      r.del = true;
      if (!by.has(r.b)) by.set(r.b, []);
      by.get(r.b).push(r.id);
    }
    by.forEach((ids, b) => {
      const body = b.kind === "gas" ? { op: "del", room, peer: me, ids: ids.slice(0, 60) } : { room, peer: me, ids: ids.slice(0, 60) };
      timed(b.kind === "cf" ? b.url + "/api/del" : b.url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) }, 15000)
        .then((r) => r.json()).then((j) => { dbg.deleted = (dbg.deleted || 0) + (j.n || 0); }).catch(() => {});
    });
  }
  function onGot(m) {
    if (!Array.isArray(m.mids)) return;
    for (const x of m.mids) if (typeof x === "string" && mine[x]) tick(mine[x], "✓✓ دیده شد");
    dbg.seenByOther = (dbg.seenByOther || 0) + 1;
  }

  const UA = navigator.userAgent;
  const DEV = { ios: IOS, android: /Android/.test(UA), samsung: /SamsungBrowser/.test(UA) };
  const CHROME_V = Number((UA.match(/Chrome\/(\d+)/) || [])[1]) || 0;
  const ANDROID_V = Number((UA.match(/Android (\d+)/) || [])[1]) || 0;

  const PERM_FA = { mic: "میکروفون", cam: "دوربین", notif: "اعلان" };
  const PERM_EN = { mic: "Microphone", cam: "Camera", notif: "Notifications" };
  const HELP_MS = TEST && Q.get("helpms") ? Number(Q.get("helpms")) : 7000;
  let lastGuide = null, pfKind = null;
  function browserKind() {
    const ia = inAppKind(navigator.userAgent, { ios: IOS, standalone: STANDALONE, sw: "serviceWorker" in navigator, iosV: IOS_V });
    if (IOS) return ia ? "ios-app" : IOS_V && IOS_V < 1300 ? "ios-old" : STANDALONE ? "ios-home"
      : /CriOS|FxiOS|EdgiOS|OPiOS|OPT\//.test(UA) ? "ios-other" : "ios";
    if (!DEV.android) return "desktop";
    if (ia) return "android-app";
    if (DEV.samsung) return "samsung";
    return /EdgA\/|OPR\/|Firefox\/|YaBrowser|UCBrowser|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|Vivaldi|DuckDuckGo/.test(UA) ? "android-other" : "chrome";
  }
  function fixSteps(kind) {
    const k = browserKind(), fa = PERM_FA[kind], X = LTR(PERM_EN[kind]), n = named() || "Ponte";
    const notif = kind === "notif", on = notif ? "روشن کنید" : `روی ${LTR("Allow")} بگذارید`;
    const again = ["🔄", "به همین صفحه برگردید و «دوباره امتحان کنید» را بزنید."];
    if (k === "android-app" || k === "ios-app") {
      const br = k === "ios-app" ? "Safari" : "Chrome";
      return { title: `این صفحه باید در ${br} باز شود`, open: true, copy: true, steps: [
        ["💬", `این صفحه داخل یک برنامهٔ دیگر (مثل تلگرام یا واتس‌اپ) باز شده و آن برنامه اجازهٔ ${fa} نمی‌دهد.`],
        k === "ios-app" ? ["🧭", "دکمهٔ «باز کردن در Safari» را بزنید. اگر نبود: در همین برنامه «⋯» یا نماد قطب‌نما را بزنید و «Open in Safari» (باز کردن در Safari) را بزنید."]
          : ["🌐", "دکمهٔ «باز کردن در Chrome» را بزنید. اگر نشد: بالای همین صفحه «⋮» و بعد «Open in Chrome» یا «Open in...» را بزنید."],
        ["📋", `اگر نبود: «کپی لینک» را بزنید، ${br} را باز کنید، بالای صفحه روی جای نشانی انگشت را نگه دارید و «Paste and Go» را بزنید.`]] };
    }
    if (k === "android-other") return { title: "این تماس را در Chrome باز کنید", open: true, copy: true, steps: [
      ["🌐", `این مرورگر ${X} را جای دیگری نگه می‌دارد. دکمهٔ «باز کردن در Chrome» را بزنید و آن‌جا ${LTR("Allow")} را بزنید.`],
      ["⚙️", `اگر Chrome ندارید: منوی همین مرورگر ⇐ ${LTR("Settings")} (تنظیمات) ⇐ ${LTR("Site settings")} یا ${LTR("Permissions")} ⇐ ${X} ⇐ ${LTR("Allow")}.`], again] };
    if (k === "samsung") return { steps: [
      ["☰", `پایین صفحه «≡» را بزنید، بعد ${LTR("Settings")} (تنظیمات).`],
      ["🌐", `${LTR("Sites and downloads")} (سایت‌ها و دانلودها) را بزنید، بعد ${LTR("Site permissions")} (اجازه‌های سایت)، بعد ${X}.`],
      ["✅", `این صفحه را پیدا کنید و ${on}.`],
      ["📱", `اگر نبود: تنظیمات گوشی ⇐ ${LTR("Apps")} (برنامه‌ها) ⇐ ${LTR("Samsung Internet")} ⇐ ${LTR(notif ? "Notifications" : "Permissions")} ⇐ ${notif ? "روشن" : X + " ⇐ " + LTR("Allow")}.`], again] };
    if (k === "chrome") return { steps: [
      notif ? ["🔕", `اگر پیام یا زنگِ خط‌خوردهٔ «${LTR("Notifications blocked")}» دیدید، همان را بزنید و بعد ${LTR("Allow")}؛ تمام است.`] : null,
      ["⚙️", `بالای صفحه، کنار نشانی، نماد کوچک ⚙ یا 🔒 را بزنید، بعد ${LTR("Permissions")} (اجازه‌ها)، و ${X} را ${on}.`],
      ["⋮", `اگر ${LTR("Permissions")} نبود: سه نقطهٔ «⋮» ⇐ ${LTR("Settings")} ⇐ ${LTR("Site settings")} (تنظیمات سایت) ⇐ ${X} ⇐ نشانی همین صفحه ⇐ ${LTR("Allow")}.`],
      ["📱", `اگر باز نشد: تنظیمات گوشی ⇐ ${LTR("Apps")} (برنامه‌ها) ⇐ ${LTR("Chrome")} ⇐ ${LTR(notif ? "Notifications" : "Permissions")} ⇐ ${notif ? "روشن" : X + " ⇐ " + LTR("Allow")}.`], again].filter(Boolean) };
    if (k === "ios-old") return { reload: !notif, steps: [
      ["⚙️", "برنامهٔ Settings (تنظیمات) را باز کنید، بعد Safari، و «Camera & Microphone Access» را روشن کنید."],
      ["🔄", "به این‌جا برگردید و دکمهٔ آبی «دوباره بپرس» را بزنید؛ وقتی گوشی پرسید، «Allow» را بزنید."]] };
    if (k === "ios-other") return { steps: [
      ["⚙️", `برنامهٔ Settings (تنظیمات) آیفون را باز کنید، پایین بروید تا نام همین مرورگر (مثل Chrome)، و ${X} را روشن کنید.`], again] };
    if (IOS && notif) return { steps: [
      ["⚙️", `برنامهٔ Settings (تنظیمات) را باز کنید، بعد ${LTR("Notifications")} (اعلان‌ها)، بعد «${n}»، و ${LTR("Allow Notifications")} را روشن کنید.`], again] };
    if (IOS) return { reload: true, steps: [["🔄", "دکمهٔ آبی «دوباره بپرس» را بزنید. صفحه یک لحظه بسته و باز می‌شود و گوشی دوباره می‌پرسد؛ این بار «Allow» (اجازه دادن) را بزنید."]]
      .concat(STANDALONE ? [] : [["aA", `اگر نپرسید: بالای صفحه، کنار نشانی، «aA» را بزنید، بعد «Website Settings» (تنظیمات وب‌سایت)، بعد ${X}، و آن را روی «Allow» (اجازه دادن) بگذارید.`]])
      .concat([["⚙️", `اگر باز هم نشد: برنامهٔ Settings (تنظیمات) را باز کنید، بعد Safari، پایین صفحه ${X}، و آن را روی «Ask» (پرسیدن) یا «Allow» بگذارید.`]]) };
    return { steps: [["🔒", `کنار نشانی، نماد قفل یا تنظیمات را بزنید و ${X} را روی ${LTR("Allow")} بگذارید.`], again] };
  }
  function permHelp(kind, how) {
    const f = fixSteps(kind), fa = PERM_FA[kind];
    pfKind = kind; dbg.permHelp = { kind, how, browser: browserKind() };
    L("fix", kind + " " + how + " " + dbg.permHelp.browser); setTimeout(logSend, 2000);
    $("pfTitle").textContent = f.title || (how === "pending" ? "پنجرهٔ اجازه را نمی‌بینید؟" : how === "blocked" ? `اجازهٔ ${fa} این صفحه بسته است`
      : how === "denied" ? `اجازهٔ ${fa} داده نشد` : `گوشی اجازهٔ ${fa} را نپرسید`);
    $("pfText").textContent = how === "pending" ? "اگر روی صفحه سؤالی می‌بینید، دکمهٔ «Allow» (اجازه دادن) را بزنید. اگر نیست، با این قدم‌ها روشنش کنید:"
      : `با این قدم‌ها روشنش کنید تا ${kind === "mic" ? "صدای شما برسد" : kind === "cam" ? "تصویر شما برسد" : "تماس‌ها زنگ بزنند"}:`;
    $("pfSteps").textContent = ""; $("pfSteps").appendChild(stepsList(f.steps));
    const h = f.open ? outHref() : null;
    if (h) { $("pfOpen").href = h; $("pfOpen").textContent = IOS ? "🧭 باز کردن در Safari" : "🌐 باز کردن در Chrome"; }
    show("pfOpen", !!h); show("pfCopy", !!f.copy); show("pfLink", false);
    $("pfRetry").className = h ? "big secondary" : "big";
    show("permfix"); setTimeout(moreCheck, 50);
  }
  function permDone(kind) { if (pfKind === kind) { pfKind = null; show("permfix", false); } }
  const noAsk = (kind, ms) => !!lastGuide && lastGuide.kind === kind && ms < 900 && Date.now() - lastGuide.at < 120000;
  $("pfRetry").onclick = () => {
    const k = pfKind; pfKind = null; show("permfix", false); L("fix.retry", k);
    if (k === "notif") pushOn(true);
    else if (k === "mic") { if (IOS && browserKind() !== "ios-app") micReload(); else fixMic().then((ok) => { if (!ok) permHelp("mic", "denied"); }); }
    else if (k === "cam") { if (!camTrack) toggleCam(); }
  };
  $("pfClose").onclick = () => { L("fix.close", pfKind); pfKind = null; show("permfix", false); };
  $("pfCopy").onclick = () => copyLink(iaBare(location.href), "pfCopy", "pfLink");
  const GUIDE = {
    notif: { title: "اجازهٔ زنگ", en: "send notifications",
      text: "الان گوشی می‌پرسد که این صفحه می‌تواند خبر بدهد یا نه. دکمهٔ سبز («Allow» یا «اجازه دادن») را بزنید تا تماس‌ها زنگ بزنند." },
    mic: { title: "اجازهٔ میکروفون", en: "use your microphone",
      text: "الان گوشی اجازهٔ میکروفون را می‌پرسد تا صدای شما برسد. دکمهٔ سبز («Allow» یا «اجازه دادن») را بزنید." },
    cam: { title: "اجازهٔ دوربین", en: "use your camera",
      text: "الان گوشی اجازهٔ دوربین را می‌پرسد تا تصویر شما برسد. دکمهٔ سبز («Allow» یا «اجازه دادن») را بزنید." },
  };
  async function permState(kind) {
    if (kind === "notif") return !("Notification" in window) ? "denied" : Notification.permission === "default" ? "prompt" : Notification.permission;
    try { return (await navigator.permissions.query({ name: kind === "mic" ? "microphone" : "camera" })).state; }
    catch (e) { return store.get("ponte.guided." + kind) ? "unknown" : "prompt"; }
  }
  function promptLook(kind) {
    const host = location.host, g = GUIDE[kind];
    if (DEV.ios) return { q: kind === "notif" ? `“${named() || "Ponte"}” Would Like to Send You Notifications`
      : `“${host}” Would Like to Access the ${kind === "mic" ? "Microphone" : "Camera"}`, b: ["Don’t Allow", "Allow"] };

    if (DEV.android && kind !== "notif" && CHROME_V >= 115) return { q: `${host} wants to ${g.en}`, stack: true, yes: 0, no: 1,
      b: ["Allow while visiting the site  ·  هر بار که این سایت باز است", "Allow this time  ·  فقط همین یک بار", "Don’t allow  ·  نه"],
      os: ANDROID_V >= 11 ? ["While using the app  ·  هنگام استفاده از برنامه", "Only this time  ·  فقط همین یک بار", "Don’t allow  ·  نه"] : null };
    if (DEV.android && kind !== "notif") return { q: `${host} wants to ${g.en}`, b: ["Block", "Allow"],
      os: ANDROID_V >= 11 ? ["While using the app  ·  هنگام استفاده از برنامه", "Only this time  ·  فقط همین یک بار", "Don’t allow  ·  نه"] : null };
    if (DEV.android) return { q: `${host} wants to ${g.en}`, b: ["Don’t allow", "Allow"] };
    return { q: `${host} wants to ${g.en}`, b: ["Block", "Allow"] };
  }

  const LTR = (s) => "⁦" + s + "⁩";
  async function guide(kind, act, force = false) {
    const st = kind === "notif" || force ? "prompt" : await permState(kind);
    if (kind !== "notif") L("perm", kind + " " + st);
    if ((TEST && !force && !Q.has("guides")) || st !== "prompt") return act ? act() : undefined;
    L("guide", kind); const tg = Date.now();
    const g = GUIDE[kind], look = promptLook(kind);
    $("gTitle").textContent = "یک لحظه: " + g.title;
    const box = $("gMock");
    box.textContent = "";
    const q = document.createElement("div"); q.className = "q"; q.textContent = look.q; box.appendChild(q);
    const mock = (labels, yes, no, stack) => {
      const btns = document.createElement("div"); btns.className = "btns" + (stack ? " stack" : "");
      labels.forEach((t, i) => { const s = document.createElement("span"); s.textContent = t; s.className = i === yes ? "yes" : i === no ? "no" : ""; btns.appendChild(s); });
      box.appendChild(btns);
      const arrow = document.createElement("div"); arrow.className = "g-arrow"; arrow.textContent = "☝️ فقط این دکمهٔ سبز را بزنید"; box.appendChild(arrow);
    };
    mock(look.b, look.yes == null ? look.b.length - 1 : look.yes, look.no, look.stack);
    if (look.os) {
      const l = document.createElement("div"); l.className = "layer"; l.textContent = "ممکن است بعدش خود گوشی هم بپرسد:"; box.appendChild(l);
      mock(look.os, 0, 1, true);
    }
    $("gText").textContent = g.text + (DEV.android && kind === "notif" ? " اگر گوشی دو بار پرسید، هر دو بار «Allow» را بزنید." : "")
      + (DEV.android && kind !== "notif" ? " گزینه‌ای را بزنید که معنی «هر بار» دارد (Allow while visiting the site یا While using the app)."
        + " «فقط همین یک بار» (Allow this time یا Only this time) را نزنید: آن‌وقت هر تماس دوباره می‌پرسد و دیرتر وصل می‌شود." : "");
    show("guide");
    return new Promise((res, rej) => {
      $("gOk").onclick = () => {
        show("guide", false); L("guide.ok", kind + " " + (Date.now() - tg)); lastGuide = { kind, at: Date.now() };
        store.set("ponte.guided." + kind, "1");
        try { res(act ? act() : undefined); } catch (e) { rej(e); }
      };
    });
  }

  const SHARE_SVG = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="#2a6fdb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" fill="none" stroke="#2a6fdb" stroke-width="2"/></svg>';
  const ADD_SVG = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="#1d2228" stroke-width="2"/><path d="M12 8v8M8 12h8" stroke="#1d2228" stroke-width="2" stroke-linecap="round"/></svg>';
  function homeGuide() {
    const n = named() || "Ponte";
    let steps;
    if (DEV.ios && STANDALONE) steps = ["این تماس همین حالا نماد خودش را روی صفحهٔ گوشی دارد."];
    else if (DEV.ios && IOS_V && IOS_V < 1304) steps = [
      [SHARE_SVG, "در Safari، پایین صفحه دکمهٔ اشتراک‌گذاری را بزنید (مربع با فلش رو به بالا)."],
      ["⭐", "«Add to Favorites» (افزودن به علاقه‌مندی‌ها) را بزنید و بعد «Save»."],
      ["🧭", "از این به بعد Safari را باز کنید؛ Ponte در صفحهٔ اول Safari است. (روی این آیفون، نماد صفحهٔ اصلی میکروفون ندارد.)"]];
    else if (DEV.ios) steps = [
      [SHARE_SVG, "پایین صفحه در Safari (در Chrome بالای صفحه)، دکمهٔ اشتراک‌گذاری را بزنید: مربع با فلش رو به بالا."],
      [ADD_SVG, "در فهرستی که باز می‌شود کمی پایین بروید و «Add to Home Screen» (افزودن به صفحهٔ اصلی) را بزنید."],
      ["✏️", `نام را «${n}» بگذارید و بالا، «Add» را بزنید.`],
      ["🔔", IOS_V && IOS_V < 1604 ? "از این به بعد تماس را از همان نماد باز کنید. (زنگ با صفحهٔ بسته روی این آیفون نیست.)"
        : "گوشی به صفحهٔ اصلی می‌رود. نماد تازهٔ Ponte را بزنید و آن‌جا یک بار «روشن کردن زنگ» را بزنید."]];
    else if (DEV.samsung) steps = ["پایین صفحه، منوی «≡» را بزنید.", "«Add page to» و بعد «Home screen» را بزنید.", `نام را «${n}» بگذارید و «Add» را بزنید.`];
    else if (DEV.android) steps = ["بالای صفحه، سه نقطهٔ «⋮» را بزنید.", "«Add to Home screen» (افزودن به صفحهٔ اصلی) را بزنید.",
      "اگر پرسید، «Create shortcut» (ساختن میان‌بر) را بزنید، نه Install؛ این‌طور هر لینک تماس نماد جدای خودش را دارد.",
      `نام را «${n}» بگذارید و «Add» را بزنید.`];
    else steps = ["روی کامپیوتر لازم نیست؛ این صفحه را نشانه‌گذاری (Bookmark) کنید."];
    $("homeGuide").textContent = ""; $("homeGuide").appendChild(stepsList(steps));
  }
  function stepsList(steps) {
    const ol = document.createElement("ol");
    ol.className = "steps";
    for (const st of steps) {
      const li = document.createElement("li");
      if (Array.isArray(st)) {
        li.className = "step";
        const i = document.createElement("span"); i.className = "step-icon";
        if (st[0].startsWith("<svg")) i.innerHTML = st[0]; else i.textContent = st[0];
        const t = document.createElement("span"); t.textContent = st[1];
        li.appendChild(i); li.appendChild(t);
      } else li.textContent = st;
      ol.appendChild(li);
    }
    return ol;
  }
  function showHomeGuide() {
    $("homeGuideBox").open = true;
    $("homeGuideBox").scrollIntoView({ behavior: "smooth", block: "start" });
    $("more").classList.remove("flash"); void $("more").offsetWidth; $("more").classList.add("flash");
  }

  function inAppKind(ua, f) {
    const app = /WhatsApp/i.test(ua) ? "whatsapp" : /Telegram/i.test(ua) ? "telegram" : "";
    if (f.ios) {
      if (f.standalone || /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo/.test(ua)) return null;
      if (!/Safari\//.test(ua)) return { os: "ios", app };
      if (!f.sw && f.iosV >= 1103) return { os: "ios", app };
      return null;
    }
    if (!/Android/.test(ua) || /SamsungBrowser|EdgA\/|OPR\/|Firefox\/|YaBrowser|UCBrowser|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|Vivaldi|DuckDuckGo/.test(ua)) return null;
    if (/; wv\)/.test(ua) || /Version\/4\.0 Chrome\//.test(ua)) return { os: "android", app };
    const k = ua.match(/\(Linux; Android ([\d.]+); K\)/);
    if (k && /Chrome\/\d/.test(ua) && (k[1] !== "10" || !/Chrome\/\d+\.0\.0\.0 /.test(ua))) return { os: "android", app };
    return null;
  }

  function iaBare(h) { return h.replace(/[#&](?:nochrome|nobrowser)=1/g, ""); }
  function iaStage() { return /[#&]nobrowser=1/.test(location.hash) ? 2 : /[#&]nochrome=1/.test(location.hash) ? 1 : 0; }
  function outHref(stage = iaStage() ? 2 : 0) {
    const here = iaBare(location.href), u = new URL(here);
    if (!IOS && stage < 2) {
      const fb = here + (u.hash ? "&" : "#") + (stage ? "nobrowser=1" : "nochrome=1");
      return "intent://" + u.host + u.pathname + u.search + u.hash + "#Intent;scheme=" + u.protocol.replace(":", "")
        + (stage ? "" : ";package=com.android.chrome") + ";S.browser_fallback_url=" + encodeURIComponent(fb) + ";end";
    }
    if (IOS && (IOS_V >= 1700 || (IOS_V >= 1500 && IOS_V < 1600))) return "x-safari-" + here;
    return null;
  }
  let iaK = null, iaTimer = 0, iaLeft = false;
  function inAppGate() {
    const k = inAppKind(navigator.userAgent, { ios: IOS, standalone: STANDALONE, sw: "serviceWorker" in navigator, iosV: IOS_V });
    dbg.inapp = k ? k.os + "/" + (k.app || "?") : "";
    if (k) L("inapp", dbg.inapp);
    let stay = false;
    try { stay = !!sessionStorage.getItem("ponte.iastay"); } catch (e) {   }
    if (!k || stay) return;
    iaK = k;
    window.addEventListener("blur", () => { iaLeft = true; });
    $("iaStay").onclick = () => {
      try { sessionStorage.setItem("ponte.iastay", "1"); } catch (e) {   }
      clearTimeout(iaTimer);
      show("inapp", false);
    };
    iaShow(iaStage());
    show("inapp");
  }
  function iaShow(stage) {
    const k = iaK, ios = k.os === "ios", br = ios ? "Safari" : "Chrome";
    const where = k.app === "telegram" ? "داخل تلگرام" : k.app === "whatsapp" ? "داخل واتس‌اپ" : "داخل این برنامه";
    const here = iaBare(location.href);
    const a = $("iaOpen"), en = LTR, st = ios ? 0 : stage;
    clearTimeout(iaTimer);
    dbg.iastage = st;
    $("iaTitle").textContent = `این صفحه را در ${st ? "مرورگر گوشی" : br} باز کنید`;
    $("iaSub").textContent = `${where} زنگ تماس کار نمی‌کند؛ در ${st ? "مرورگر گوشی" : br} کار می‌کند.`;
    const out = outHref(st);
    if (out) a.href = out;
    const one = !!out;
    a.textContent = ios ? "🧭 باز کردن در Safari" : st ? "🌐 باز کردن در مرورگر گوشی" : "🌐 باز کردن در Chrome";
    show("iaOpen", one); show("iaOr", one);
    $("iaNote").textContent = st === 1 ? "Chrome باز نشد. این دکمه صفحه را در مرورگر دیگرِ گوشی باز می‌کند:"
      : st === 2 ? "مرورگر از این‌جا باز نشد. با این گام‌ها باز کنید:" : "";
    show("iaNote", st > 0);
    a.onclick = () => {
      L("ia.tap", ios ? "safari" : st ? "any" : "chrome");
      if (ios) { try { navigator.clipboard.writeText(here).catch(() => {}); } catch (e) {   } }
      iaLeft = false;
      clearTimeout(iaTimer);
      iaTimer = setTimeout(() => {
        if (iaLeft || document.visibilityState !== "visible" || $("inapp").hidden) return;
        L("ia.stuck", String(st));
        if (!ios && st < 2) { iaShow(st + 1); return; }
        $("iaNote").textContent = `اگر ${br} باز نشد، گام‌های پایین را بزنید.`; show("iaNote");
      }, 2500);
    };
    $("iaSteps").textContent = "";
    $("iaSteps").appendChild(stepsList(ios
      ? [["🧭", "پایین یا بالای صفحه، نماد قطب‌نما یا «⋯» (سه نقطه) را بزنید."],
        ["↗️", `«${en("Open in Safari")}» (باز کردن در Safari) را بزنید.`]]
      : [["⋮", "بالای صفحه، سه نقطهٔ «⋮» را بزنید."],
        ["↗️", `«${en("Open in...")}» یا «${en("Open in Chrome")}» (باز کردن در...) را بزنید.`],
        ["🌐", st ? `اگر پرسید با کدام برنامه، یک مرورگر را بزنید، مثلاً «${en("Chrome")}» یا «${en("Samsung Internet")}».`
          : `اگر پرسید با کدام برنامه، «${en("Chrome")}» را بزنید.`]]));
    $("iaPaste").textContent = ios
      ? `یا: «کپی لینک» را بزنید، Safari را باز کنید، بالای صفحه روی جای نشانی انگشت را نگه دارید و «${en("Paste and Go")}» را بزنید.`
      : `یا: «کپی لینک» را بزنید، ${st ? "یک مرورگر (مثلاً Chrome)" : "Chrome"} را باز کنید، بالای صفحه روی جای نشانی انگشت را نگه دارید، «${en("Paste")}» (چسباندن) را بزنید و بعد ➜ (رفتن) را.`;
    $("iaCopy").onclick = () => copyLink(here, "iaCopy", "iaLink");
    if (st === 2) { try { $("iaNote").scrollIntoView({ block: "start" }); } catch (e) {   } }
  }

  let linkName = "";
  const dec = (x) => { try { return decodeURIComponent(x); } catch (e) { return ""; } };
  const cleanName = (x) => String(x || "").replace(/[\u0000-\u001f<>"]/g, "").trim().slice(0, 40);
  function readHash() {
    const h = location.hash;
    const r = h.match(/r=([a-z0-9]{12,40})/);
    const m = h.match(/m=([a-z]{3}-[a-z]{4}-[a-z]{3})/);
    const n = h.match(/[#&]n=([^&]{1,240})/);
    room = r ? r[1] : TEST && ROOM_RE.test(Q.get("r") || "") ? Q.get("r") : null;
    meet = m ? m[1] : null;
    linkName = n ? cleanName(dec(n[1])) : "";
  }

  const named = () => (room && (cleanName(store.get("ponte.name." + room)) || linkName)) || "";
  const pageTitle = () => named() || "Ponte";
  const base = () => location.origin + location.pathname + "#r=" + room + (meet ? "&m=" + meet : "");
  const roomUrl = () => base() + (named() ? "&n=" + encodeURIComponent(named()) : "");
  const shareUrl = () => { const p = cleanName(store.get("ponte.peer." + room)); return base() + (p ? "&n=" + encodeURIComponent(p) : ""); };
  const meetUrl = () => (meet ? "https://meet.google.com/" + meet : C.MEET_URL || "");
  const jitsiUrl = () => (room ? "https://meet.jit.si/p" + room : "");

  function names() {
    const n = named();
    $("roomName").textContent = n ? `تماس با «${n}»` : "تماس خصوصی";
    if (!document.title.startsWith("TEST")) document.title = pageTitle();
    $("appTitle").setAttribute("content", n || "Ponte");
  }
  function saveName() {
    const n = cleanName($("nameInput").value);
    if (n) store.set("ponte.name." + room, n); else store.del("ponte.name." + room);
    names(); homeGuide(); stageLayout();
    if (ringIsOn()) remember().catch(() => {});
    $("nameSave").textContent = "ذخیره شد ✓";
    setTimeout(() => { $("nameSave").textContent = "ذخیره"; }, 2000);
  }

  function render() {
    readHash();
    if (room && linkName && !store.get("ponte.name." + room)) store.set("ponte.name." + room, linkName);
    show("home", !room); show("lobby", !!room); show("more", !!room); show("call", false);
    show("pasteBox", !room);
    rk = null; pushUi();
    useBoxes();
    if (room) {
      const r = room;
      roomKey(r).then((k) => { if (room !== r) return; rk = k; pushUi(); setTimeout(pushRefresh, 3000); }).catch(() => {});
      if (r !== turnRoom) { turnRoom = r; turn = null; turnTry = 0; turnReady = askTurn(); }
      probeCf();
      $("roomLink").value = shareUrl();
      $("peerName").value = store.get("ponte.peer." + room) || "";
      $("nameInput").value = named();
    }
    names();
    $("jitsiLink").href = jitsiUrl() || "https://meet.jit.si/p" + rnd(16);
    const mu = meetUrl();
    if (mu) $("meetLink").href = mu;
    show("meetItem", !!mu);
    show("meetOld", !!mu && IOS && IOS_V > 0 && IOS_V < 1700);
    homeGuide();
    listen();
  }

  $("ver").textContent = "v" + C.VERSION;
  if (window.CSS && CSS.supports && !CSS.supports("inset", "0")) document.documentElement.classList.add("old");
  window.addEventListener("hashchange", () => {
    if (iaK && !$("inapp").hidden && iaStage() > (dbg.iastage || 0)) {
      L("ia.back", String(iaStage())); iaShow(iaStage());
    }
    if (pc || local) return;
    const was = room;
    readHash();
    if (room !== was) { hideIncoming(); ringer = null; if (mode === "standby") { setMode("idle"); stopPolling(); } render(); }
    pickFromHash();
  });
  $("pushBtn").onclick = pushToggle;
  $("homeBtn").onclick = showHomeGuide;
  $("lobbyChat").appendChild($("chat"));
  $("msgBtn").onclick = () => chatOpen();
  $("meetLink").addEventListener("click", () => ringVia("meet"));
  $("jitsiLink").addEventListener("click", () => ringVia("jitsi"));
  $("pasteGo").onclick = () => {
    const v = $("pasteLink").value, r = v.match(/r=([a-z0-9]{12,40})/), m = v.match(/m=([a-z]{3}-[a-z]{4}-[a-z]{3})/), n = v.match(/[#&]n=([^&]{1,240})/);
    if (r) location.hash = "r=" + r[1] + (m ? "&m=" + m[1] : "") + (n ? "&n=" + n[1] : "");
  };
  if (PUSH_OK) navigator.serviceWorker.addEventListener("message", (e) => {
    const d = e.data || {};
    if (d.t === "pick" && typeof d.url === "string" && d.url.startsWith(location.origin + "/")) { location.href = d.url; return; }
    if (d.t === "ring" && rk && d.rk === rk && !local) showIncoming({ via: d.via === "meet" || d.via === "jitsi" ? d.via : "" });
    if (d.t === "msg" && rk && d.rk === rk) { listen(); kick(); }
  });
  if (STANDALONE && !/r=/.test(location.hash)) {
    const last = store.get("ponte.last");
    if (last && last.startsWith(location.origin + location.pathname + "#")) history.replaceState(null, "", last);
  }
  $("copyLink").onclick = (e) => copy(shareUrl(), e.target);
  $("peerName").oninput = () => { store.set("ponte.peer." + room, cleanName($("peerName").value)); $("roomLink").value = shareUrl(); };
  $("nameSave").onclick = saveName;
  $("join").onclick = () => join(false);
  $("answer").onclick = answer;
  $("decline").onclick = decline;
  $("mic").onclick = toggleMic;
  $("mhRetry").onclick = fixMic; $("mhReload").onclick = micReload; $("mhCopy").onclick = micCopy;
  dbg.fixMic = fixMic; dbg.noMic = () => noMic;
  $("cam").onclick = toggleCam;
  $("flip").onclick = flipCam;
  $("fullBtn").onclick = () => setFull(!full);
  document.addEventListener("fullscreenchange", onFsChange); document.addEventListener("webkitfullscreenchange", onFsChange);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && full) setFull(false); });
  selfDrag(); selfCorner(store.get("ponte.self"));
  $("hang").onclick = hangup;
  $("chatBtn").onclick = () => chatOpen();
  $("chatSend").onclick = chatSend;
  $("chatText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); chatSend(); } });
  $("chatPhoto").onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; photoSend(f).catch(() => {}); };
  $("bigPic").onclick = () => show("bigPic", false);
  $("copyReport").onclick = (e) => copy(report() + "\n" + plog.ev.join("\n"), e.target);

  function scroller() {
    const ov = Array.from(document.querySelectorAll(".overlay")).filter((o) => !o.hidden && o.getClientRects().length);
    if (ov.length) return ov[ov.length - 1];
    return document.body.classList.contains("full") ? $("call") : null;
  }
  function moreCheck() {
    const o = scroller();
    const rest = o ? o.scrollHeight - o.clientHeight - o.scrollTop
      : Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) - window.innerHeight - (window.pageYOffset || 0);
    const on = rest > 60 && document.visibilityState === "visible";
    if ($("moreBelow").hidden === on) show("moreBelow", on);
    dbg.moreBelow = on;
  }
  $("moreBelow").onclick = () => {
    const o = scroller(), h = Math.round((o ? o.clientHeight : window.innerHeight) * 0.7);
    try { (o || window).scrollBy({ top: h, behavior: "smooth" }); } catch (e) { if (o) o.scrollTop += h; else window.scrollBy(0, h); }
    setTimeout(moreCheck, 450);
  };
  window.addEventListener("scroll", moreCheck, { passive: true, capture: true });
  window.addEventListener("resize", moreCheck);
  setInterval(moreCheck, 800);
  document.addEventListener("pointerdown", unlockAudio, { once: true });
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", netChanged);

  const conn = navigator.connection;
  if (conn && conn.addEventListener) {
    let kind = conn.type;
    conn.addEventListener("change", () => {
      const now = conn.type, moved = now !== kind;
      if (now !== "none") kind = now;
      if (now !== "none" && (moved || (pc && (pc.connectionState === "disconnected" || pc.connectionState === "failed")))) netChanged();
    });
  }
  window.addEventListener("pagehide", () => {
    if (local && other && room) store.set("ponte.resume." + room, String(Date.now()));
    endSession(); endWait();
    L("hide"); logSend(true);
    if (!other || !navigator.sendBeacon) return;
    const bye = JSON.stringify({ t: "bye", to: other, mid: me + "." + ++seq });
    if (dc && dc.readyState === "open") { try { dc.send(bye); } catch (e) {   } }
    for (const b of MB) navigator.sendBeacon(once(b, bye.length) + sendPath(b), new Blob([payload(b, bye)], { type: "text/plain" }));
  });
  if (TEST) {
    dbg.peer = () => ({ me, other, gone: Array.from(gone) });
    dbg.split = () => (sess && sess.connAt ? { setup: sess.setup, sig: sess.sig } : null);
    dbg.killCam = () => { if (camTrack) camTrack.stop(); return !!camTrack; };
    dbg.killMic = () => { const t = local && local.getAudioTracks()[0]; if (t) t.stop(); return !!t; };
    dbg.away = (on) => { if (other) signal({ t: on ? "away" : "back", to: other }); return !!other; };
    dbg.guide = (k) => { guide(k, null, true); return true; };
    dbg.forceLevel = (L) => { if (qc) qc.state.level = L; return applyLevel(L); };
    dbg.params = () => (pc ? pc.getSenders().filter((x) => x.track).map((x) => ({ kind: x.track.kind, e: (x.getParameters().encodings || [])[0] || null })) : []);
    dbg.state = () => ({ mode, level, facing, dc: dc ? dc.readyState : null, pc: pc ? pc.connectionState : null, mb: MB.map((b) => b.ok) });
    dbg.rk = () => rk;
    dbg.flags = () => ({ ...flagsNow(), on: preOn(), boxes: MB.map((b) => b.id), read: Array.from(fsrc.keys()).filter((k) => fsrc.get(k)) });
    dbg.rf = () => ({ now: relayFirst(), pc: !!pc && rfOf(pc), off: rfOff });
    dbg.ru = () => ({ urls: relays().map((s) => s.urls).flat(), bad: ruBad, tls: ruTls, tried: ruTried });
    dbg.turn = () => (turn ? turn[0].urls : null);
    dbg.audioIn = async () => {
      let n = 0; if (pc) (await pc.getStats()).forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "audio") n += x.bytesReceived || 0; });
      return n;
    };
    dbg.chatSend = (t) => { $("chatText").value = t; chatSend(); };
    dbg.chatText = () => Array.from($("chatList").querySelectorAll(".msg")).map((x) => x.firstChild.textContent || (x.querySelector("img") ? "[img]" : ""));
    dbg.chatMarks = () => Array.from($("chatList").querySelectorAll(".msg.mine .st")).map((x) => x.textContent.trim());
    dbg.mode = () => mode;
    dbg.photo = async (w, h, noise) => {
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const g = c.getContext("2d"); g.fillStyle = "#2a6fdb"; g.fillRect(0, 0, w, h); g.fillStyle = "#fc3"; g.fillRect(w / 4, h / 4, w / 2, h / 2);
      if (noise) {
        const d = g.getImageData(0, 0, w, h);
        for (let i = 0; i < d.data.length; i += 4) { const v = (Math.random() * 255) | 0; d.data[i] = v; d.data[i + 1] = 255 - v; d.data[i + 2] = (v * 7) & 255; }
        g.putImageData(d, 0, 0);
      }
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      return photoSend(new File([blob], "t.png", { type: "image/png" }));
    };
  }

  const UPD_ON = !TEST || Q.has("upd");
  const UPD_EVERY_MS = 15 * 60000, UPD_QUIET_MS = TEST && Q.get("updms") ? Number(Q.get("updms")) : 20000;
  const VER_RE = /^\d{1,3}(\.\d{1,3}){2,3}$/;
  const tab = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {   } },
  };
  let updNew = null, updAt = 0, updTick = null, touchAt = 0, busyAt = 0, updMiss = false;
  function updBusy() {
    const f = document.activeElement;
    return !!(local || pc || inc || (mode !== "idle" && mode !== "standby") || document.body.classList.contains("incall") ||
      !$("incoming").hidden || !$("chat").hidden || !$("bigPic").hidden || !$("guide").hidden || !$("permfix").hidden ||
      $("chatText").value || (f && /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)));
  }
  async function updCheck(why) {
    if (!UPD_ON || (why !== "test" && updAt && Date.now() - updAt < 30000)) return;
    updAt = Date.now();
    let v;
    try {
      const r = await timed(new URL("config.js?u=" + Date.now().toString(36) + rnd(4), location.href).href, { cache: "no-store" }, 8000);
      const m = r.ok ? (await r.text()).match(/\bVERSION\s*:\s*"([^"\n]{0,24})"/) : null;
      v = m ? m[1] : "http " + r.status;
    } catch (e) {
      if (!updMiss) L("upd.miss", e && e.name);
      updMiss = true; dbg.upd = "miss"; return;
    }
    if (!VER_RE.test(v)) { if (dbg.upd !== "bad") L("upd.bad", scrub(v)); dbg.upd = "bad"; return; }
    if (v === C.VERSION || Q.get("v") === v || tab.get("ponte.upd") === v) {
      updNew = null; clearTimeout(updTick);
      if (v !== C.VERSION && dbg.upd !== "stuck") L("upd.stuck", v);
      dbg.upd = v === C.VERSION ? "same" : "stuck"; return;
    }
    if (updNew !== v) L("upd.new", v + " " + why);
    updNew = v; dbg.upd = "pending"; dbg.updNew = v;
    updTry();
  }

  const SH_ON = "serviceWorker" in navigator && !!window.caches && (!TEST || Q.has("sh"));
  let shFor = "", shAt = 0;
  function shKeep(done) {
    try {
      const w = navigator.serviceWorker.controller || shKeep.w, ch = new MessageChannel();
      if (!w) return false;
      ch.port1.onmessage = (e) => { dbg.kept = (e.data && e.data.v) || ""; if (done) done(dbg.kept); };
      w.postMessage({ t: "keep" }, [ch.port2]);
      return true;
    } catch (e) { return false; }
  }
  if (SH_ON) readyReg().then((reg) => {
    shKeep.w = reg.active;
    setTimeout(function calmly() { if (updBusy() || (mode !== "idle" && mode !== "standby")) setTimeout(calmly, 20000); else shKeep((v) => L("kept", v || "none")); },
      TEST ? 500 : 8000);
  }).catch((e) => L("kept.err", e && e.name));
  function updTry() {
    clearTimeout(updTick); updTick = null;
    if (!updNew) return;
    if (SH_ON && shFor !== updNew) { shFor = updNew; if (shKeep(() => { shAt = 0; updTry(); })) shAt = Date.now(); }
    if (shAt && Date.now() - shAt < 90000) { updTick = setTimeout(updTry, 2000); return; }
    const now = Date.now();
    if (updBusy()) busyAt = now;
    const calm = Math.max(touchAt, busyAt);
    if (document.visibilityState !== "visible" || (calm && now - calm < UPD_QUIET_MS)) { updTick = setTimeout(updTry, 2000); return; }
    dbg.upd = "go"; tab.set("ponte.upd", updNew); L("upd.go", updNew);
    const s = location.search.replace(/([?&])v=[^&]*(&|$)/, "$1").replace(/[?&]$/, "");
    location.replace(location.pathname + s + (s ? "&" : "?") + "v=" + updNew + location.hash);
  }
  for (const k of ["pointerdown", "touchstart", "mousedown", "keydown", "input"]) {
    document.addEventListener(k, () => { touchAt = Date.now(); }, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - updAt > 60000) updCheck("vis"); else if (updNew) updTry();
  });
  window.addEventListener("pageshow", (e) => { if (e.persisted) updCheck("back"); });
  setInterval(() => { if (document.visibilityState === "visible") updCheck("every"); }, UPD_EVERY_MS);
  dbg.updCheck = () => updCheck("test");
  const flagsIn = loadFlags();
  L("open", [document.visibilityState, STANDALONE ? "home" : "", navigator.onLine === false ? "offline" : "",
    (navigator.connection && navigator.connection.effectiveType) || ""].filter(Boolean).join(" "));
  flagsIn.then(() => L("flags", "rf " + (flagsNow().rf !== false ? "on" : "off") + " pre " + (preOn() ? "on" : "off"))).catch(() => {});
  setTimeout(logSend, TEST && Q.get("logms") ? Number(Q.get("logms")) : 25000);
  setTimeout(logSend, 120000);
  setInterval(logSend, 300000);
  render();
  inAppGate();
  if (!TEST || Q.has("idle") || Q.has("standby")) pickFromHash();
  if (TEST && room) {
    $("diagBox").open = true;
    if (!Q.has("standby") && !Q.has("idle")) {
      setTimeout(() => (RELAY ? turnReady.then(() => join(false)) : join(false)), 300);

      if (Q.has("cam")) setTimeout(function camWhenReady() { if (local) toggleCam(); else setTimeout(camWhenReady, 300); }, 1500);
    }
  }
  updCheck("open");
})();
