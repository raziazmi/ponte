(function (root) {
  "use strict";

  function dupes() {
    const past = [], held = []; let all = 0, m0 = 0, kept = 0;
    const lostAt = (n) => { let l = past.length ? past[0][1] : 0; for (const [k, x] of past) if (k <= n) l = x; return l; };
    return {
      held(n) { held.push(n); },
      said(n, m) {
        if (past.length && n <= past[past.length - 1][0]) return;
        all += past.length ? (m - m0) & 0xffff : m; m0 = m;
        while (held.length && held[0] <= n) { held.shift(); kept++; }
        if (!past.length) past.push([n - 1, all - kept - 1]);
        past.push([n, all - kept]);
        while (past.length > 2 && past[1][0] < n - 400) past.shift();
      },
      lost: (n, w) => (past.length ? past[past.length - 1][1] - lostAt(n - w) : 0),
    };
  }

  const STEPS = [[8000, 120], [12000, 120], [16000, 120], [24000, 60], [32000, 40]];
  const PAD = [250, 600, 1100], OVER = 1140, USE = 0.75, ROOM = 0.7, WIDE = 120, SLOW = 400, STUCK = 1000, EVERY = 3000, RISE = 150, AGAIN = 15000, SOFT = 5000, VOICE = 45, OPENS = 3000, DRAIN = 12000, EMPTY = 5000, QUICK = 200, HOLD = 200, SMALL = 500, MISS = 2000, QUEUE = 1500, LOOKS = 15;
  const WIN = 500, BASE_MAX = 700, BUF = 60, BUF_MAX = 700, DEAF = 8000;
  const now = () => performance.now();
  const stamp = () => Math.floor(performance.timeOrigin + performance.now()) >>> 0;
  const WORKLET = `
  class OvIn extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(960); this.n = 0; }
    process(i) { const x = i[0][0]; if (x) for (let k = 0; k < x.length; k++) { this.b[this.n++] = x[k];
      if (this.n === 960) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(960); this.n = 0; } } return true; }
  }
  registerProcessor("ov-in", OvIn);
  class OvOut extends AudioWorkletProcessor {
    constructor(o) { super(); const p = o.processorOptions; this.q = []; this.have = 0; this.run = false; this.off = true; this.tgt = this.min = p.buf * 48; this.max = p.max * 48;
      this.tot = this.conc = this.skip = 0; this.last = 0; this.calm = 0; this.k = 0; this.t = 0; this.dry = 0; this.peak = 0; this.low = 1e9; this.cut = 0; this.win = 0;
      this.port.onmessage = ({ data: e }) => { if (e.off) { this.off = true; return; } if (e.min) { this.min = e.min * 48; this.tgt = Math.max(this.tgt, this.min); return; } this.q.push({ d: e.d, cap: e.cap, i: 0 }); this.have += e.d.length; }; }
    process(_, out) {
      const o = out[0][0], n = o.length;
      if (!this.run && this.have >= this.tgt && this.have > 0) { this.run = true; this.off = false; }
      // what was still waiting at the emptiest moment of the last 4 s is delay for nothing: all but the margin goes, bit by bit
      if (this.run && (this.have > this.tgt + 48 * 180 || this.cut > 0) && this.k++ % 8 === 0) { this.drop(n); this.skip += n; this.cut -= n; }
      let w = 0;
      while (this.run && w < n && this.q.length) {
        const s = this.q[0]; if (s.i === 0) this.port.postMessage({ cap: s.cap, at: currentTime + w / 48000 });
        const c = Math.min(n - w, s.d.length - s.i); o.set(s.d.subarray(s.i, s.i + c), w); w += c; s.i += c; this.have -= c;
        if (s.i >= s.d.length) this.q.shift();
      }
      this.low = Math.min(this.low, this.have);
      if (!this.run) { this.low = 1e9; this.cut = this.win = 0; }
      else if ((this.win += n) > 192000) { this.cut = this.low - Math.max(48 * 40, this.tgt - 48 * 40); if (this.cut < 48 * 20) this.cut = 0; this.low = 1e9; this.win = 0; }
      if (w) { this.last = o[w - 1]; this.dry = 0; } else if ((this.dry += n) > 144000) this.off = true;
      if (this.run && w < n) { this.run = false; this.calm = 0; if (!this.off) this.tgt = Math.min(this.max, this.tgt + 48 * 60); }
      if (!this.off) { this.tot += n; this.conc += n - w; }
      for (let k = 0; k < w; k += 16) this.peak = Math.max(this.peak, Math.abs(o[k]));
      for (; w < n; w++) { this.last *= 0.99; o[w] = this.last; }
      if (this.run && (this.calm += n) > 48000 * 6) { this.calm = 0; this.tgt = Math.max(this.min, this.tgt - 48 * 30); }
      if ((this.t += n) >= 48000) { this.t = 0; this.port.postMessage({ tot: this.tot, conc: this.conc, skip: this.skip, tgt: this.tgt / 48, peak: this.peak }); this.peak = 0; }
      return true;
    }
    drop(n) { while (n > 0 && this.q.length > 1) { const s = this.q[0], c = Math.min(n, s.d.length - s.i); s.i += c; n -= c; this.have -= c; if (s.i >= s.d.length) this.q.shift(); } }
  }
  registerProcessor("ov-out", OvOut);`;
  const can = () => !!(root.AudioEncoder && root.AudioDecoder && root.AudioData && root.AudioWorkletNode && root.AudioContext);
  const encCfg = (k) => ({ codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: STEPS[k][0], bitrateMode: "constant",
    opus: { frameDuration: STEPS[k][1] * 1000, application: "voip", signal: "voice", complexity: 10 } });
  let ctx = null, loaded = null;
  async function audio() {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: 48000 });
      const u = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      loaded = ctx.audioWorklet.addModule(u).finally(() => URL.revokeObjectURL(u));
    }
    await loaded;
    if (ctx.state !== "running") await ctx.resume();
    const s = await AudioEncoder.isConfigSupported(encCfg(0));
    if (!s.supported) throw new Error("no opus");
    return ctx;
  }

  async function around(ac, node, heard) {
    const a = new RTCPeerConnection(), b = new RTCPeerConnection(), d = ac.createMediaStreamDestination(), el = new Audio();
    let timer = 0; const stop = () => { clearInterval(timer); el.srcObject = null; a.close(); b.close(); };
    try {
      a.onicecandidate = (e) => { if (e.candidate) b.addIceCandidate(e.candidate).catch(() => {}); };
      b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
      const on = new Promise((ok, no) => {
        setTimeout(() => no(new Error("late")), 3000);
        b.ontrack = ({ track, receiver }) => {
          try { receiver.jitterBufferTarget = 0; } catch (e) {   }
          el.srcObject = new MediaStream([track]); el.play().then(() => { if (b.connectionState === "connected") ok(); else b.onconnectionstatechange = () => { if (b.connectionState === "connected") ok(); }; }, no);
        };
      });
      a.addTrack(d.stream.getAudioTracks()[0], d.stream);
      await a.setLocalDescription(); await b.setRemoteDescription(a.localDescription);
      await b.setLocalDescription(); await a.setRemoteDescription(b.localDescription);
      await on;
      node.connect(d);
      let d0 = 0, n0 = 0;
      timer = setInterval(async () => {
        try { (await b.getStats()).forEach((s) => { if (s.type === "inbound-rtp" && s.jitterBufferEmittedCount > n0) {
          heard(Math.round(1000 * (s.jitterBufferDelay - d0) / (s.jitterBufferEmittedCount - n0)) + 30); d0 = s.jitterBufferDelay; n0 = s.jitterBufferEmittedCount; } }); } catch (e) {   }
      }, 2000);
      return stop;
    } catch (e) { stop(); throw e; }
  }

  function open(pc, o) {
    const held = new Map(), timers = [], flying = new Map();
    const soft = !!o.soft;
    const stands = soft && !(o.narrow && o.narrow());
    const S = { mode: stands ? "rtp" : "wait", why: stands ? "soft" : soft ? "narrow" : "", pw: stands, up: false, tx: 0, rx: 0, voiceTx: 0, voiceRx: 0, held: 0, lostMs: 0, gotMs: 0, tot: 0, conc: 0, skip: 0, tgt: 0, rtt: 0, base: 1e9,
      ert: 0, still: false, stills: [], flow: 0, cap: 0, caps: [], step: 0, moves: [], modes: soft && !stands ? [[0, "wait", "narrow"]] : [], m2e: [], err: [], at: 0, loop: 0, peak: 0, wide: o.wide || WIDE, tw: false, tws: [], gone: 0, back: 0 };
    let ch = null, ac = null, out = null, inp = null, src = null, dec = null, enc = null, dead = false;
    let seq = 0, peerSeq = 0, peerAt = 0, acked = 0, told = 0, lastTx = 0, lastRx = 0, lastVoice = 0, clock = 0; const caps = [];
    let top = [], small = [], est = [], good = [], clear = [], sync = 0, ebase = 0, unloop = null, echoAt = 0, big = false, late = 0, wideAt = 0, falls = 0, picAt = 0, holds = 0, answerBy = 0, firstOut = 0, conAt = 0, routed = false, prtt = -1, pfloor = 1e9, pn = -1, pAt = 0, mute = 0, light = 0;
    let quicks = [], quickAt = 0, stillAt = 0, wakeAt = 0, wakes = 0, calmN = 0;
    let step = 0, on = 0, fed = 0, asked = true, downAt = 0; const bar = [], tries = [];
    const dup = dupes(), may = () => !!o.twice && o.twice(); let count = 0, last = null, twAt = 0, twFalls = 0, owe = false, saidAt = 0, floor2 = 0, twoAt = 0, full = [], calmAt = 0, freeAt = 0; const aheads = new Map();
    const err = (w, e) => { const t = w + (e && e.name ? " " + e.name : ""); if (S.err.length < 20) S.err.push(t); if (S.err.length === 1) o.tell("err " + t); };
    const send = (b) => { try { ch.send(b); S.tx += b.byteLength; return true; } catch (e) { err("send", e); return false; } };
    const playing = () => !!out && ac.state === "running";
    const live = () => !dead && !!ch && ch.readyState === "open";

    const lossy = () => !!o.lossy && o.lossy();
    function mode(m, why) {
      if (dead || S.mode === m || (m !== "rtp" && lossy())) return;
      const was = S.mode, pic = was === "rtp" && m === "ov" && pictured();
      if (pic) { picAt = now() + AGAIN * 2 ** Math.min(4, holds++); }
      if (S.still) wake(true);
      S.mode = m; S.why = why; S.pw = m === "rtp" && soft && why !== "direct"; light = 0;
      if (S.modes.length < 40) S.modes.push([Math.round(now() - (S.at || now())), m, why]);
      if (m === "ov") { est = []; top = []; good = []; clear = []; late = 0; asked = true; fed = 0; if (was === "rtp") wideAt = now() + (pic ? EMPTY : AGAIN * 2 ** Math.min(4, falls++)); }
      else if (was === "ov" && live()) { const b = head(13); b[1].setUint8(11, 9); send(b[0]); }
      for (const [x, t] of held) x.replaceTrack(goes(t) ? t : null).catch(() => {});
      if (soft) mic(m === "ov" ? voiceTrack() : null);
      o.tell(m + " " + why); o.moved(m, why);
    }
    const goes = (t) => S.mode === "rtp" && !(t.kind === "video" && (S.pw || S.still));

    function quick() {
      const t = now(), on = S.mode === "rtp" && S.why !== "direct" && !S.pw && S.up && pictured() && !!o.flow && o.flow();
      if (!on || !live() || !playing()) { if (S.still) wake(); quicks = []; return; }
      const late1 = quicks.length ? t - quicks[0] : 0, floor = ebase || BASE_MAX, hold = (S.flow = o.flow()) > 150 ? HOLD : SMALL;
      if (!S.still && late1 > floor + hold) {
        S.still = true; stillAt = t; calmN = 0; wakes = t - wakeAt < 3000 ? Math.min(4, wakes + 1) : 0;
        for (const [x, k] of held) if (k.kind === "video") x.replaceTrack(null).catch(() => {});
        if (o.still) o.still(true);
      } else if (S.still && late1 > floor + STUCK) { quicks = []; firstOut = 0; mode("ov", "stuck"); return; }
      if (t - quickAt >= QUICK && ch.bufferedAmount === 0) { quickAt = t; quicks.push(t); quicks = quicks.slice(-40); echo(5, stamp()); }
    }
    function wake(gone) {
      const ms = Math.round(now() - stillAt); S.still = false; wakeAt = now(); calmN = 0;
      if (S.stills.length < 40) S.stills.push([Math.round(stillAt - S.at), ms, gone ? 1 : 0]);
      if (S.stills.length < 6) o.tell("still " + ms);
      if (gone) return;
      if (o.still) o.still(false, ms);
      for (const [x, k] of held) if (goes(k)) x.replaceTrack(k).catch(() => {});
    }
    const twice = (l) => l.reduce((x, y) => x + y, 0) > 1;
    function free(why) {
      if (dead || !S.pw || lossy()) return;
      S.pw = false; if (S.modes.length < 40) S.modes.push([Math.round(now() - (S.at || now())), "pic", why]);
      for (const [x, t] of held) if (t.kind === "video") x.replaceTrack(t).catch(() => {});
      o.tell("pic " + why); o.moved(S.mode, why);
    }
    const pictured = () => soft && !S.pw && [...held.values()].some((x) => x.kind === "video");

    const heavy = () => prtt < 0 || prtt > BASE_MAX + SLOW || mute > SOFT;
    const easy = () => light > 2 && mute < SOFT;
    const oldest = () => { for (const [, t] of flying) return now() - t; return 0; };
    function head(n) {
      const b = new Uint8Array(n), v = new DataView(b.buffer);
      v.setUint16(2, peerSeq); v.setUint16(4, peerAt ? Math.min(65535, now() - peerAt) : 0); told = peerSeq; lastTx = now();
      return [b, v];
    }
    function echo(kind, at, to) {
      const [b, v] = head(kind > 1 && kind < 5 ? PAD[kind - 2] : 13);
      v.setUint32(6, at); v.setUint8(11, kind); v.setUint8(12, to || 0); send(b);
    }
    function next(before = 0) {

      const e = est.length ? (soft ? Math.max(...top) : S.cap) : 0;
      echoAt = now(); big = (S.mode !== "rtp" || S.pw) && small.length > 1 && (!big || (soft && e >= 90 && S.caps.length < LOOKS));
      if (!big) firstOut = firstOut || echoAt;
      const at = stamp(); if (big) { aheads.set(at, before); if (aheads.size > 9) aheads.delete(aheads.keys().next().value); }
      echo(!big ? 1 : e >= 90 ? 4 : e >= 35 ? 3 : 2, at);
    }
    function answered(at, to) {
      const t = (stamp() - at) >>> 0; if (t > 120000) return;
      if (to === 1) firstOut = 0;
      if (to === 5) {
        const sent = now() - t; quicks = quicks.filter((q) => q > sent + 2); ebase = Math.min(ebase || BASE_MAX, t);
        calmN = t < ebase + HOLD / 2 ? calmN + 1 : 0;
        if (S.still && calmN > 1 && now() - stillAt > 500 * 2 ** wakes) wake();
        return;
      }
      if (!S.up) { S.up = true; if (S.mode === "wait" || S.why === "no answer") mode("ov", "answer " + t); }
      if (to === 1) {
        small.push(t); small = small.slice(-12); S.ert = t; ebase = Math.min(ebase || BASE_MAX, t);
        late = t > ebase + SLOW ? late + (t > ebase + STUCK ? 3 : 1) : 0;
        if (S.mode === "rtp" && S.why !== "direct" && late > 4) mode("ov", "late " + (t - ebase));
      } else if (small.length && to > 1 && to < 5) {

        const kbps = Math.min(2000, PAD[to - 2] * 8 / Math.max(1, t - Math.min(...small, S.base, ebase)));

        const all = kbps * (1 + (aheads.get(at) || 0) / PAD[to - 2]); aheads.delete(at); full.push(all); full = full.slice(-6);
        est.push(kbps); est = est.slice(-3); top.push(kbps); top = top.slice(-6); S.cap = mid();
        if (S.caps.length < 60) S.caps.push([Math.round(now() - S.at), Math.round(kbps)]);

        clear.push(to === 4 && kbps >= S.wide ? 1 : 0); clear = clear.slice(-5);
        good.push(soft ? (to > 2 && kbps >= Math.min(VOICE, S.wide) ? 1 : 0) : clear[clear.length - 1]); good = good.slice(-5);
        if (S.pw && twice(clear) && now() > picAt) free("line " + S.cap);
        if (S.mode === "ov") { if (good[good.length - 1] && twice(good) && now() > wideAt) mode("rtp", "line " + S.cap); else fit(); }
      }
      if ((S.mode === "ov" || S.pw) && (S.caps.length < (soft && Math.max(...top) >= 90 ? LOOKS : 5) || (S.mode === "ov" && (est.length < 3 || (good[good.length - 1] && now() > wideAt))))) next();
    }
    const looks = () => (S.tw ? full.slice(-3) : est), mid = () => { const l = [...looks()].sort((x, y) => x - y); return Math.round(l[(l.length - 1) >> 1] || 0); };
    const wire = (k, tw = S.tw) => (tw ? 2 : 1) * STEPS[k][0] / 1000 + OVER / STEPS[k][1];
    function dupe(on2, why) {
      if (S.tw === on2) return;
      S.tw = on2; S.cap = mid(); calmAt = now(); if (S.tws.length < 20) S.tws.push([Math.round(now() - S.at), on2, why]);
      if (on2) { let k = step; while (k && wire(k) > S.cap * USE) k--; if (k !== step) move(k - step, "loss"); }
      else if (why !== "well") { twAt = now() + AGAIN * 2 ** Math.min(4, twFalls++); downAt = now(); }
      if (S.tws.length < 8) o.tell((on2 ? "twice " : "once ") + why);
    }
    function fit() {
      if (est.length < 2) return;
      const low = Math.min(...looks());
      let k = 0; while (k + 1 < STEPS.length && wire(k + 1) <= (k < step ? S.cap : low) * USE && now() > (bar[k + 1] || 0)) k++;
      if (k !== step && (k < step || S.rtt < S.base + RISE / 2)) move(k - step, "line " + S.cap);
    }
    function move(d, why) {
      if (d < 0 && !step) return;
      if (d < 0 && why[0] !== "l" && now() - downAt > 3000) { tries[step] = (tries[step] || 0) + 1; bar[step] = now() + AGAIN * 2 ** Math.min(4, tries[step] - 1); }
      if (d < 0) downAt = now();
      step += d; S.step = step; asked = true; if (S.moves.length < 60) S.moves.push([Math.round(now() - S.at), STEPS[step][0] / 1000, why]);
    }

    function heard({ data }) {
      if (!(data instanceof ArrayBuffer) || data.byteLength < 6) return;
      const v = new DataView(data), a = v.getUint16(2), n = data.byteLength; S.rx += n;
      if (!playing()) return;
      lastRx = now();
      if (a !== acked && ((a - acked) & 0xffff) < 0x8000) {
        const t = flying.get(a); if (t) { S.rtt = now() - t - v.getUint16(4); S.base = Math.min(S.base, S.rtt); }
        acked = a; for (const k of flying.keys()) { if (((a - k) & 0xffff) < 0x8000) flying.delete(k); else break; }
      }
      if (n < 13) return;
      const s = v.getUint16(0), cap = v.getUint32(6), two = v.getUint8(10) > 127, ms = v.getUint8(10) & 127;
      if (!ms) {
        const kind = v.getUint8(11);
        if (kind === 9) out.port.postMessage({ off: 1 }); else if (kind) echo(0, cap, kind);
        else if (v.getUint8(12) !== 8) answered(cap, v.getUint8(12)); else if (n > 14) dup.said(count - ((seq - a) & 0xffff), v.getUint16(13));
        return;
      }
      S.voiceRx++;
      if (((s - peerSeq) & 0xffff) >= 0x8000 || s === peerSeq) return;
      const gap = peerSeq ? ((s - peerSeq) & 0xffff) - 1 : 0, len = two ? v.getUint16(11) : 0, pms = two ? v.getUint8(13) : 0; peerSeq = s; peerAt = now();
      if (two && n <= 14 + len) return;
      const back = two && gap > 0 ? 1 : 0;
      S.lostMs += gap * ms; S.gotMs += ms; S.back += back;
      if (gap) { S.gone += gap; owe = true; }

      if (two) { twoAt = now(); if (pms > floor2) out.port.postMessage({ min: BUF + (floor2 = pms) }); }
      else if (floor2 && now() - twoAt > 3000) { floor2 = 0; out.port.postMessage({ min: BUF }); }
      clock += gap * ms * 1000; if (back) play(cap - pms, new Uint8Array(data, 14, len));
      clock += ms * 1000; play(cap, new Uint8Array(data, two ? 14 + len : 11));
    }
    function play(cap, d) {
      caps.push(cap >>> 0);
      try { dec.decode(new EncodedAudioChunk({ type: "key", timestamp: clock, data: d })); } catch (e) { err("dec", e); redec(); }
    }
    function redec() {
      caps.length = 0;
      dec = new AudioDecoder({ error: (e) => { err("dec", e); redec(); }, output: (f) => {
        const pcm = new Float32Array(f.numberOfFrames); f.copyTo(pcm, { planeIndex: 0, format: "f32-planar" }); f.close();
        if (out) { route(); out.port.postMessage({ d: pcm, cap: caps.shift() || 0 }, [pcm.buffer]); } } });
      dec.configure({ codec: "opus", sampleRate: 48000, numberOfChannels: 1 });
    }

    function coded(c) {
      if (!live() || S.mode !== "ov") return;
      seq = (seq + 1) & 0xffff || 1; count++;

      const stuck = oldest() > Math.min(S.base, BASE_MAX) + WIN || ch.bufferedAmount > 0; if (!stuck) freeAt = now();
      if (stuck && now() - lastVoice < 2000) {
        S.held++; dup.held(count);

        if (!S.tw || step) move(-1, "held"); else if (now() - freeAt > QUEUE) dupe(false, "held");
        return;
      }
      const p = S.tw && last && last.n === count - 1 ? last : null, at = p ? 14 + p.d.length : 11;
      const [b, v] = head(c.byteLength + at); lastVoice = now();
      v.setUint16(0, seq); v.setUint32(6, Math.round(c.timestamp / 1000) >>> 0);
      const ms = Math.round((c.duration || STEPS[step][1] * 1000) / 1000); v.setUint8(10, p ? ms | 128 : ms); c.copyTo(b.subarray(at));
      if (p) { v.setUint16(11, p.d.length); v.setUint8(13, p.ms); b.set(p.d, 14); }
      last = { n: count, d: b.slice(at), ms };
      if (send(b)) { flying.set(seq, now()); S.voiceTx++; }
      if (S.rtt && S.rtt < S.base + RISE / 2 && S.caps.length > 4 && now() - echoAt > EVERY) next(b.byteLength + 90); else if (o.slot) setTimeout(o.slot, 15);
    }

    function fresh() {
      const old = enc, me = new AudioEncoder({ error: (e) => { err("enc", e); if (enc === me) mode("rtp", "enc"); }, output: (c) => { me.n = (me.n || 0) + 1; if (!(me.n > me.want)) coded(c); } });
      asked = false; on = step; enc = me; me.len = STEPS[step][1] * 48;
      if (old) { old.want = fed / old.len; old.flush().then(() => old.close()).catch(() => {}); }
      fed = 0; me.configure(encCfg(step));
    }
    function voice({ data }) {
      if (S.mode !== "ov" || dead) return;
      try {
        if (asked && fed % (STEPS[on][1] * 48) === 0) fresh();
        fed += 960;
        const f = new AudioData({ format: "f32", sampleRate: 48000, numberOfFrames: 960, numberOfChannels: 1, timestamp: Math.round((performance.timeOrigin + now() - 20) % 4294967296 * 1000), data });
        enc.encode(f); f.close();
      } catch (e) { err("voice", e); mode("rtp", "enc"); }
    }
    function mic(track) {
      if (!ac || !inp) return;
      if (src) { try { src.disconnect(); } catch (e) {   } src = null; }
      if (track) { src = ac.createMediaStreamSource(new MediaStream([track])); src.connect(inp); }
    }
    const voiceTrack = () => { for (const [, t] of held) if (t.kind === "audio") return t; return null; };

    async function route(node = out) {
      if (routed) return; routed = true;
      if (!(o.loop && o.loop())) { node.connect(ac.destination); return; }
      unloop = await around(ac, node, (ms) => { S.loop = ms; }).catch((e) => { err("loop", e); node.connect(ac.destination); return null; });
      if (dead && unloop) { unloop(); unloop = null; }
    }
    async function start() {
      const a = await audio(); if (dead) return;
      ac = a; redec();
      const node = new AudioWorkletNode(ac, "ov-out", { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { buf: BUF, max: BUF_MAX } });
      node.port.onmessage = ({ data: d }) => {
        if (!("cap" in d)) { S.tot = d.tot; S.conc = d.conc; S.skip = d.skip; S.tgt = d.tgt; S.peak = d.peak; return; }
        const at = performance.timeOrigin + now() + (d.at - ac.currentTime + (ac.outputLatency || ac.baseLatency || 0)) * 1000 + S.loop;
        if (d.cap) sync = (Math.floor(at) - d.cap) | 0;
        if (d.cap) { S.m2e.push((Math.floor(at) - d.cap) | 0); if (S.m2e.length > 600) S.m2e.shift(); }
      };
      if (!soft) await route(node);
      if (dead) return;
      out = node;
      inp = new AudioWorkletNode(ac, "ov-in", { numberOfOutputs: 0 }); inp.port.onmessage = voice;
      if (!soft || S.mode === "ov") mic(voiceTrack());
      if (live() && !S.up) next();
    }
    function tick() {
      if (S.mode !== "rtp" && lossy()) mode("rtp", "lossy");
      if (S.mode === "wait" && answerBy && now() > answerBy) mode("rtp", "no answer");
      const t = now();
      if (S.why === "soft" && !conAt && o.narrow && o.narrow()) mode("wait", "narrow");
      if (pc.connectionState === "connected") conAt = conAt || t;

      const shut = !!ch && ch.readyState === "connecting";
      if (S.why === "soft" && conAt && t - conAt > OPENS && (shut ? t - conAt < 4 * OPENS : live() && !S.rx) && heavy()) { answerBy = t + DRAIN; mode("wait", "stuck"); }
      else if (S.pw && S.why.slice(0, 4) !== "line" && easy() && now() > picAt && (shut ? t - conAt > 2 * OPENS : (S.why !== "soft" || est.length < 2) && t - S.at > (S.up || S.rx ? SOFT : 2000))) free(shut ? "no channel" : "time");
      if (!live()) return;

      if (told !== peerSeq && t - lastTx > STEPS[step][1] * 1.5 && ch.bufferedAmount < 64) send(head(6)[0]);
      if (!playing()) return;
      if (owe && t - saidAt > MISS && ch.bufferedAmount === 0 && may()) { owe = false; saidAt = t; const [b, v] = head(15); v.setUint32(6, (stamp() - 1e6) >>> 0); v.setUint8(12, 8);
        v.setUint16(13, S.gone & 0xffff); send(b); }

      if (S.mode === "rtp" && S.why !== "direct" && soft && S.rx && firstOut && t - firstOut > BASE_MAX + STUCK && t - lastRx < 3000) { firstOut = 0; if (S.up) mode("ov", "stuck"); else { answerBy = t + DRAIN; mode("wait", "stuck"); } }
      const wait = !S.up ? (S.mode === "wait" || S.pw ? 400 : 5000) : S.mode === "rtp" ? (S.pw && S.caps.length < 5 ? 800 + S.ert : 1000) : S.caps.length < 5 ? 800 + S.ert : EVERY * 2;

      const due = S.mode === "rtp" && !S.pw && S.up && firstOut && t - firstOut > (ebase || BASE_MAX) + SLOW / 2;
      if (t - echoAt > (due ? QUICK - 20 : wait) && !(S.why === "direct") && ch.bufferedAmount === 0) next();
      if (S.mode === "ov") {

        const queue = S.rtt > S.base + RISE; if (!queue) calmAt = t;
        if (queue && S.tw && !step) { if (t - calmAt > QUEUE) dupe(false, "rtt"); }
        else if (queue && t - downAt > 250) move(-1, "rtt " + Math.round(S.rtt - S.base));
        else if (S.tw) { if (!may() || dup.lost(count, 300) < 2) dupe(false, "well"); }
        else if (dup.lost(count, 100) > 2 && t > twAt && full.length && Math.max(...full) >= wire(0, true) && may()) dupe(true, String(dup.lost(count, 100)));
        if (t - lastRx > DEAF) { S.up = false; mode("rtp", "deaf"); }
      }
    }

    try {
      ch = pc.createDataChannel("ov", { negotiated: true, id: 7, ordered: false, maxRetransmits: 0 });
      ch.binaryType = "arraybuffer"; ch.onmessage = heard; ch.onopen = () => { S.at = S.at || now(); lastRx = now(); if (out && !S.up) next(); };
    } catch (e) { err("channel", e); }
    timers.push(setInterval(tick, 200), setInterval(quick, 100));
    S.ready = start().catch((e) => { err("start", e); mode("rtp", "start"); free("start"); });

    return {
      S,
      holds: () => !dead && (S.mode !== "rtp" || S.pw),
      put(x, track) {
        if (!track) { const t = held.get(x); held.delete(x); if (t && t.kind === "audio") mic(null); else if (t && o.picture) o.picture(null); return x.replaceTrack(null); }
        held.set(x, track); if (track.kind === "audio") { if (!soft || S.mode === "ov") mic(track); } else if (o.picture) o.picture(track);
        return x.replaceTrack(dead || goes(track) ? track : null);
      },

      room: (pic) => (S.mode === "ov" && S.caps.length > 4 && est.length > 2 ? Math.max(0, (Math.min(...est) + pic + wire(step)) * ROOM - wire(step)) : 0),
      hurt: () => S.held + (S.rtt > S.base + RISE ? 0.5 : 0),
      cap: () => S.cap, sync: () => sync,
      calm: () => live() && ch.bufferedAmount === 0 && S.rtt > 0 && S.rtt < S.base + RISE / 2 && now() - echoAt > 200,
      voiceSender() { for (const [x, t] of held) if (t.kind === "audio") return x; return null; },
      path(relayed, rtt, n) {
        if (dead) return;
        if (!S.at) S.at = now();
        if (rtt != null && (n == null || n !== pn)) { pn = n; pAt = 0; prtt = rtt; pfloor = Math.min(pfloor, rtt); light = rtt < pfloor + RISE ? light + 1 : 0; }
        pAt = pAt || now(); mute = now() - pAt;
        if (!relayed) { if (S.why !== "direct") { S.why = "direct"; if (S.mode !== "rtp") mode("rtp", "direct"); else free("direct"); } return; }
        if (S.why === "direct") { S.why = ""; if (!soft) mode("ov", "relay"); return; }
        answerBy = answerBy || S.at + 1500 + 4 * Math.min(1000, rtt || 250);
      },
      again() { pfloor = 1e9; light = 0; S.base = 1e9; S.rtt = 0; ebase = 0; small = []; est = []; top = []; good = []; clear = []; late = 0; flying.clear(); quicks = []; lastRx = now(); },
      stop() {
        if (dead) return; dead = true; timers.forEach(clearInterval);
        for (const n of [src, inp, out]) { try { if (n) n.disconnect(); } catch (e) {   } }
        for (const c of [enc, dec]) { try { if (c && c.state !== "closed") c.close(); } catch (e) {   } }
        if (ch) { ch.onmessage = ch.onopen = null; try { ch.close(); } catch (e) {   } }
        if (unloop) unloop();
        out = inp = src = unloop = null; held.clear();
      },
    };
  }
  root.PV = { can, open, sleep() { if (ctx && ctx.state === "running") ctx.suspend().catch(() => {}); } };
})(self);
