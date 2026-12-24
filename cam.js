"use strict";

(function (root) {
  const OPEN_MS = 12000, AGAIN_MS = 5000, SILENT_MS = 4000, TRIES = 3, OPENS = 8, WELL_MS = 15000;
  const can = () => !!root.RTCPeerConnection && "addTransceiver" in RTCPeerConnection.prototype;

  function open(o) {
    let pc = null, n = 0, early = [], ahead = 0, timer = null, dead = false, asked = false, upAt = 0;
    const S = { up: false, gone: false, n: 0, tries: 0, opens: 0, lost: [] };
    function drop() {
      clearTimeout(timer); early = [];
      if (pc) { pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = null; try { pc.close(); } catch (e) {   } }
      pc = null;
    }
    function off(why) { if (!S.up) return; S.up = false; o.down(why); }
    function lost(why) {
      if (dead || (!pc && !S.up)) return;
      const was = S.up;
      if (was && Date.now() - upAt > WELL_MS) S.tries = 0;
      S.lost.push(why); o.tell("lost " + why);
      drop(); off(why);
      if (++S.tries < TRIES && S.opens < OPENS) timer = setTimeout(ask, was ? 500 : AGAIN_MS * S.tries); else { S.gone = true; o.tell("given up"); }
    }
    function make() {
      drop();
      const p = pc = new RTCPeerConnection(o.cfg());
      timer = setTimeout(() => { if (pc === p && !S.up) lost("time"); }, OPEN_MS);
      p.onicecandidate = (e) => { if (e.candidate && pc === p) o.send({ k: "c", n, c: e.candidate }); };
      p.ontrack = (e) => { if (pc === p) o.track(e.track); };
      p.onconnectionstatechange = () => {
        if (pc !== p) return;
        const s = p.connectionState;
        if (s === "connected") {
          clearTimeout(timer); if (S.up) return;
          S.up = true; S.n = n; S.opens++; upAt = Date.now(); o.tell("up " + n); o.up(p.getTransceivers()[0].sender);
        } else if (s === "failed") lost("failed");
        else if (s === "disconnected") { clearTimeout(timer); timer = setTimeout(() => { if (pc === p && p.connectionState !== "connected") lost("silent"); }, SILENT_MS); }
      };
      return p;
    }
    async function offer() {
      n++; asked = false;
      const p = make(); p.addTransceiver("video", { direction: "sendrecv" });
      await p.setLocalDescription(await p.createOffer());
      if (pc === p) o.send({ k: "o", n, d: p.localDescription });
    }
    async function flush(p) { const l = early; early = []; for (const c of l) await p.addIceCandidate(c).catch(() => {}); }
    function ask() {
      if (dead || pc) return;
      clearTimeout(timer); o.send({ k: "w" });
      if (o.first && asked) offer().catch((e) => lost("offer " + e.name));
    }
    async function take(m) {
      if (dead || !m) return;
      try {
        if (m.k === "w") {
          if (S.up) { drop(); off("asked"); }
          if (pc) return;
          clearTimeout(timer);
          if (o.first) { asked = true; await offer(); } else o.send({ k: "w" });
        } else if (m.k === "o" && !o.first && m.n > n) {
          off("anew");
          const got = m.n === ahead ? early : [];
          n = m.n;
          const p = make(); early = got;
          await p.setRemoteDescription(m.d); p.getTransceivers()[0].direction = "sendrecv";
          await p.setLocalDescription(await p.createAnswer());
          if (pc !== p) return;
          o.send({ k: "a", n, d: p.localDescription }); await flush(p);
        } else if (m.k === "a" && o.first && m.n === n && pc && pc.signalingState === "have-local-offer") {
          const p = pc; await p.setRemoteDescription(m.d); await flush(p);
        } else if (m.k === "c" && pc && m.n === n) {
          if (pc.remoteDescription) await pc.addIceCandidate(m.c).catch(() => {}); else early.push(m.c);
        } else if (m.k === "c" && !o.first && m.n > n) { if (m.n !== ahead) { ahead = m.n; early = []; } early.push(m.c); }
      } catch (e) { lost(m.k + " " + (e && e.name)); }
    }
    return { S, ask, take, lost, down: () => off("stopped"), stats: () => (S.up && pc ? pc.getStats().catch(() => null) : Promise.resolve(null)),
      stop() { dead = true; S.up = false; drop(); } };
  }
  root.CV = { can, open };
})(self);
