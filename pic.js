(function (root) {
  "use strict";

  const START = 11, SIZES = [[7, 128, 1], [10, 160, 2], [14, 160, 4], [28, 240, 6], [50, 320, 8]];
  const HEAD = 12, PART_MS = 50, KEY_GAP = 4000, STALE = 3000, LATE = 1000, HIDE = 15000, UP = 6000;
  const CODECS = ["vp09.00.10.08", "vp8"];
  const now = () => performance.now();
  const wall = () => performance.timeOrigin + performance.now();
  const can = () => !!(root.VideoEncoder && root.VideoDecoder && root.VideoFrame && root.HTMLCanvasElement && HTMLCanvasElement.prototype.captureStream);

  function open(pc, voice, ui) {
    const S = { peer: false, live: false, room: 0, size: -1, tx: 0, rx: 0, out: 0, cut: 0, rests: 0, keys: 0, got: 0, drawn: 0, old: 0, asked: 0, codec: "", state: "", late: [], sizes: [], err: [] };
    let ch = null, dead = false, track = null, eye = null, enc = null, codec = -1, cv = null, busy = 0, whole = true, keyAt = -1e9, shotAt = 0, upAt = 0;
    let queue = [], n = 0, bits = 0, bitsAt = 0, short = 0, calmAt = 0, rate = 0, hurt = 0, rest = 8000, restTo = 0, hurtAt = 0, told = 9, toldAt = 0, sentAt = 0;
    let dec = null, decOf = -1, hi = 0, sheet = null, parts = null, last = 0, need = true, needAt = 0, seenAt = 0, showing = false, kept = false, keptAt = 0;
    const err = (w, e) => { const t = w + (e && e.name ? " " + e.name : ""); if (S.err.length < 20) S.err.push(t); if (S.err.length === 1) ui.tell("err " + t); };
    const send = (b) => { try { ch.send(b); S.tx += b.byteLength; return true; } catch (e) { err("send", e); return false; } };
    const up = () => !dead && !!ch && ch.readyState === "open";
    const live = (on) => { if (S.live !== on) { S.live = on; ui.live(on); ui.tell(on ? "on" : "off"); } };

    async function pick() {
      for (let k = 0; k < CODECS.length; k++) {
        try { if ((await VideoEncoder.isConfigSupported(cfg(k, 160, 120, 15, 4))).supported) return k; } catch (e) {   }
      }
      return -1;
    }
    const cfg = (k, w, h, kbps, fps) => ({ codec: CODECS[k], width: w, height: h, bitrate: Math.round(kbps * 1000), framerate: fps, latencyMode: "realtime" });
    function drop() { if (queue.length) { queue = []; S.cut++; whole = true; } }
    function stop(state) {
      if (!S.live && S.state === String(state)) return;
      drop(); whole = true; S.state = String(state); live(false);
      told = 0; tell();
    }
    function tell() {
      told++; toldAt = now(); if (!up() || !S.peer) return;
      const b = new Uint8Array(6); b[0] = 4; b[1] = +S.state; new DataView(b.buffer).setUint32(2, sentAt); send(b);
    }
    function shape() {
      let k = -1; for (let i = 0; i < SIZES.length; i++) if (S.room >= SIZES[i][0]) k = i;
      if (k > S.size && S.size >= 0) { upAt = upAt || now(); if (now() - upAt < UP) k = S.size; } else upAt = 0;
      if (k === S.size && enc) return k;
      if (S.sizes.length < 40) S.sizes.push([Math.round(now()), k, S.room]);
      S.size = k; upAt = 0; if (k < 0) return k;
      const a = eye.videoWidth || 4, b = eye.videoHeight || 3, f = SIZES[k][1] / Math.max(a, b);
      cv.width = Math.max(16, Math.round(a * f / 16) * 16); cv.height = Math.max(16, Math.round(b * f / 16) * 16);
      if (!enc || enc.state === "closed") enc = new VideoEncoder({ output: coded, error: (e) => { err("enc", e); enc = null; } });
      enc.configure(cfg(codec, cv.width, cv.height, Math.max(SIZES[k][0], S.room * 0.8), SIZES[k][2]));
      drop(); whole = true; busy = 0;
      return k;
    }
    function coded(c) {
      busy = 0; if (dead || !track) return;
      const d = new Uint8Array(c.byteLength); c.copyTo(d);
      const size = Math.round(Math.min(1000, Math.max(140, voice.cap() * PART_MS / 8))), count = Math.ceil(d.length / size);
      if (count > 255) { S.cut++; whole = true; return; }
      n = (n + 1) & 0xffff || 1; const key = c.type === "key"; if (key) S.keys++;
      for (let i = 0; i < count; i++) {
        const p = d.subarray(i * size, (i + 1) * size), b = new Uint8Array(HEAD + p.length), v = new DataView(b.buffer);
        b[0] = 2; v.setUint16(1, n); b[3] = i; b[4] = count; b[5] = (key ? 1 : 0) | (codec === 1 ? 2 : 0);
        v.setUint32(6, Math.round(c.timestamp / 1000) >>> 0); b[10] = cv.width >> 3; b[11] = cv.height >> 3; b.set(p, HEAD); queue.push(b);
      }
    }
    function shoot() {
      if (busy && now() - busy < 1000) return;
      if (!eye || eye.readyState < 2 || !eye.videoWidth) return;
      const k = shape(); if (k < 0 || now() - shotAt < 1000 / SIZES[k][2] - 15) return;
      shotAt = busy = now();
      try {
        cv.getContext("2d").drawImage(eye, 0, 0, cv.width, cv.height);
        const f = new VideoFrame(cv, { timestamp: Math.round(wall() % 4294967296) * 1000 });
        const key = whole && now() - keyAt > (S.keys ? KEY_GAP : 0); if (whole && !key) { f.close(); busy = 0; return; }
        if (key) { keyAt = now(); whole = false; }
        enc.encode(f, { keyFrame: key }); f.close();
      } catch (e) { busy = 0; err("shoot", e); enc = null; S.size = -1; }
    }

    function slot() {
      if (!up() || !S.peer || !track || codec < 0) return;
      const t = now(); S.room = voice.room(rate); rate *= Math.exp(-Math.max(0, t - bitsAt) / 3000);

      const h = voice.hurt(); if (h > hurt) { if (t > restTo) { if (t - hurtAt > 60000) rest = 8000; restTo = t + rest; rest = Math.min(64000, rest * 2); S.rests++; } hurtAt = t; }
      hurt = h; if (t < restTo) { bitsAt = t; stop(1); return; }
      if (!S.live && !queue.length && !busy && S.room < START) { bitsAt = t; return; }
      bits = Math.min(S.room * 1000, bits + S.room * (t - bitsAt)); bitsAt = t;
      if (S.room < SIZES[0][0]) { short = short || t; if (t - short > 1500) stop(1); return; }
      short = 0;
      if (!voice.calm()) { if (t - calmAt > STALE) drop(); return; }
      calmAt = t;
      if (queue.length) {
        if (bits < queue[0].length * 8 || ch.bufferedAmount > 0) return;
        const b = queue.shift(); sentAt = new DataView(b.buffer).getUint32(6); bits -= (b.length + 100) * 8; rate += (b.length + 100) * 8 / 3000; send(b); S.state = "2"; live(true);
        if (!queue.length) S.out++;
        return;
      }
      if (bits > 0) shoot();
    }

    function ask() { if (now() - needAt > 1000 && up()) { needAt = now(); S.asked++; send(new Uint8Array([3])); } }
    function gone() { if (showing) { showing = false; ui.shown(null); ui.still(false); } parts = null; need = true; kept = false; }
    function draw(f) {
      if (dead) { f.close(); return; }
      if (!sheet) sheet = document.createElement("canvas");
      if (sheet.width !== f.displayWidth || sheet.height !== f.displayHeight) { sheet.width = f.displayWidth; sheet.height = f.displayHeight; }
      const shownAt = Math.round(f.timestamp / 1000); sheet.getContext("2d").drawImage(f, 0, 0); f.close(); S.drawn++; seenAt = now(); if (kept && ((shownAt - keptAt) | 0) > 0) { kept = false; ui.still(false); }
      if (!showing) { showing = true; ui.shown(sheet.captureStream()); ui.tell("shown"); }
    }
    function take(a) {
      const k = a.how & 2 ? 1 : 0, key = !!(a.how & 1);
      if (!key && (need || a.no !== ((last + 1) & 0xffff || 1))) { need = true; ask(); return; }
      try {
        if (!dec || dec.state === "closed" || decOf !== k) {
          if (!key) { need = true; ask(); return; }
          if (dec && dec.state !== "closed") dec.close();
          dec = new VideoDecoder({ error: (e) => { err("dec", e); need = true; }, output: (f) => {

            const wait = ((Math.round(f.timestamp / 1000) + voice.sync() - Math.round(wall() % 4294967296)) | 0);
            if (S.late.length < 600) S.late.push(-wait);

            if (wait < -LATE && showing && now() - seenAt < STALE) { S.old++; f.close(); } else if (wait > 5 && wait < 3000) setTimeout(() => draw(f), wait); else draw(f); } });
          dec.configure({ codec: CODECS[k], optimizeForLatency: true }); decOf = k; S.codec = CODECS[k];
        }
        const all = new Uint8Array(a.list.reduce((s, x) => s + x.length, 0)); let at = 0; for (const x of a.list) { all.set(x, at); at += x.length; }
        dec.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: a.at * 1000, data: all }));
        last = a.no; need = false; S.got++;
      } catch (e) { err("take", e); need = true; ask(); }
    }
    function heard({ data }) {
      if (!(data instanceof ArrayBuffer) || !data.byteLength) return;
      const b = new Uint8Array(data), v = new DataView(data); S.rx += b.length;
      if (b[0] === 1) { if (!S.peer) { S.peer = true; if (can()) send(new Uint8Array([1])); } return; }
      if (b[0] === 3) { whole = true; return; }
      if (b[0] === 4 && b.length > 5) { kept = b[1] === 1; keptAt = v.getUint32(2); if (!kept) gone(); else if (showing) ui.still(true); return; }
      if (b[0] !== 2 || b.length <= HEAD) return;
      const no = v.getUint16(1);
      if (!parts || parts.no !== no) { if (parts && ((no - parts.no) & 0xffff) >= 0x8000) return; parts = { no, how: b[5], at: v.getUint32(6), list: new Array(b[4]), left: b[4] }; }
      if (!parts.list[b[3]] && b[3] < parts.list.length) { parts.list[b[3]] = b.subarray(HEAD); if (!--parts.left) take(parts); }
    }

    try {
      ch = pc.createDataChannel("pic", { negotiated: true, id: 8, ordered: false, maxRetransmits: 0 });
      ch.binaryType = "arraybuffer"; ch.onmessage = heard; ch.onopen = () => { if (can()) send(new Uint8Array([1])); };
    } catch (e) { err("channel", e); }
    const timer = setInterval(() => {
      if (showing && now() - seenAt > HIDE) gone();
      if (!S.live && told > 0 && told < 3 && now() - toldAt > 700) tell();
      if (S.live && now() - bitsAt > 2000) stop(1);
      if (up() && !S.peer && can() && hi++ < 40 && ch.bufferedAmount === 0 && now() - needAt > 3000) { needAt = now(); send(new Uint8Array([1])); }
    }, 500);

    return {
      S, slot, gone,
      put(t) {
        if (dead || t === track) return;
        track = t; S.size = -1; whole = true;
        if (eye) { eye.srcObject = null; eye = null; }
        if (!t) { if (enc && enc.state !== "closed") enc.close(); enc = null; stop(0); return; }
        cv = cv || document.createElement("canvas");
        eye = document.createElement("video"); eye.muted = true; eye.playsInline = true; eye.srcObject = new MediaStream([t]); eye.play().catch(() => {});
        if (codec < 0) pick().then((k) => { codec = k; if (k < 0) err("no codec"); });
      },
      away() { stop(0); },
      stop() {
        if (dead) return; dead = true; clearInterval(timer);
        for (const c of [enc, dec]) { try { if (c && c.state !== "closed") c.close(); } catch (e) {   } }
        if (eye) eye.srcObject = null;
        if (ch) { ch.onmessage = ch.onopen = null; try { ch.close(); } catch (e) {   } }
        if (showing) ui.shown(null); showing = false;
      },
    };
  }
  root.PC = { can, open };
})(self);
