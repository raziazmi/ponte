"use strict";
















(function (root) {
  const LEVELS = [
    
    
    { name: "فقط صدا", a: 32, v: null, min: 0 },
    
    
    
    { name: "کم", a: 32, v: { kbps: 100, h: 180, fps: 15 }, min: 60e3 },
    { name: "ضعیف", a: 32, v: { kbps: 400, h: 360, fps: 24 }, min: 90e3 },
    
    
    
    { name: "خوب", a: 32, v: { kbps: 1300, h: 720, fps: 30 }, min: 220e3 },
  ];
  
  
  
  const START = 1;            
  const EARLY_N = 15;         
  const BASE_HOLD = 3;        
  const MAX_HOLD = 80;        
  const PROBE_WINDOW = 10;    
  const CALM_RESET = 30;      
  const GRACE = 8;            
  const MAX_HOLD_NOVIDEO = 20; 
  const CAP_H = 720;          
  
  
  
  
  const FLOOR_N = 30, Q_BAD = 300, Q_OK = 100;
  
  
  
  
  const PEER_TERRIBLE = 1000, PEER_BAD = 200, PEER_OK = 100;

  function classify(s, L, video, noAvail, floor) {   
    const loss = s.loss == null ? 0 : s.loss;      
    const rtt = s.rtt == null ? 0 : s.rtt;         
    const avail = noAvail ? 0 : s.avail || 0;     
    const lv = LEVELS[L];
    const q = floor > 0 && rtt > 0 ? rtt - floor : 0;   
    const pq = s.peer || 0;                        
    if (loss > 0.25 || rtt > 2500 || pq > PEER_TERRIBLE) return "terrible";
    if (loss > 0.10 || rtt > 1200 || q > Q_BAD || pq > PEER_BAD || (video && avail && avail < lv.min)) return "bad";
    if (L >= LEVELS.length - 1 || loss >= 0.02 || rtt >= 450 || q > Q_OK || pq > PEER_OK) return "ok";
    
    
    if (video && !lv.v) return "good";
    if (noAvail) return "ok";                      
    
    if (!avail || !lv.v || avail >= 0.75 * (lv.a + lv.v.kbps) * 1000) return "good";
    return "ok";
  }

  function create(opts = {}) {
    const st = {
      level: opts.start == null ? START : opts.start, max: opts.max == null ? LEVELS.length - 1 : opts.max,
      hold: BASE_HOLD, good: 0, bad: 0, sinceUp: 1e9, calm: 0, n: 0, changes: [], rtts: [],
      early: opts.early == null ? EARLY_N : opts.early,
    };
    function step(s) {
      st.n++; st.sinceUp++;
      if (s.rtt > 0) { st.rtts.push(s.rtt); if (st.rtts.length > FLOOR_N) st.rtts.shift(); }
      const c = classify(s, st.level, !!s.video, st.sinceUp < GRACE && st.blindUp, st.rtts.length ? Math.min(...st.rtts) : 0);
      const from = st.level;
      if (c === "terrible") { st.level = Math.max(0, st.level - 2); st.bad = 0; st.good = 0; }
      else if (c === "bad") {
        st.good = 0;
        if (++st.bad >= 2) { st.level = Math.max(0, st.level - 1); st.bad = 0; }
      } else {
        st.bad = 0;
        if (c === "good") st.good++; else st.good = 0;
        if (st.good >= st.hold && st.level < st.max && (st.level < START || st.n >= st.early)) {
          st.blindUp = !!s.video && !LEVELS[st.level].v;   
          st.level++; st.good = 0; st.sinceUp = 0;
        }
      }
      if (st.level < from) {
        if (st.sinceUp <= PROBE_WINDOW) st.hold = Math.min(LEVELS[st.level].v ? MAX_HOLD : MAX_HOLD_NOVIDEO, st.hold * 2);   
        st.calm = 0;
      } else if (++st.calm >= CALM_RESET) { st.hold = BASE_HOLD; st.calm = 0; }
      if (st.level !== from) st.changes.push({ n: st.n, from, to: st.level, why: c });
      return { level: st.level, changed: st.level !== from, cls: c, hold: st.hold };
    }
    
    function held() {
      if (st.level <= START) return st.level;
      if (st.sinceUp <= PROBE_WINDOW) st.hold = Math.min(MAX_HOLD, st.hold * 2);
      st.changes.push({ n: st.n, from: st.level, to: START, why: "held" });
      st.level = START; st.good = st.bad = st.calm = 0;
      return st.level;
    }
    
    
    
    function apart() { st.good = st.bad = 0; st.rtts = []; return st.level; }
    return { step, held, apart, state: st, setMax(m) { st.max = m; if (st.level > m) st.level = m; } };
  }

  
  
  function encodings(L, kind, capH) {
    const lv = LEVELS[L];
    if (kind === "audio") return { active: true, maxBitrate: lv.a * 1000, priority: "high", networkPriority: "high" };
    if (!lv.v) return { active: false };
    const h = capH > 0 ? capH : CAP_H;
    return { active: true, maxBitrate: lv.v.kbps * 1000, scaleResolutionDownBy: Math.max(1, h / lv.v.h),
             maxFramerate: lv.v.fps, priority: "low", networkPriority: "low" };
  }

  
  
  
  
  
  
  const REPORT_MS = 100, RISE_MS = 50, RISE_N = 4, WARM = 3, FALLING_MS = 10;
  function watch() {
    const seen = []; let n = 0;
    return function (ms) {
      if (!(ms >= 0) || ++n <= WARM) return 0;
      const prev = seen.length ? seen[seen.length - 1] : ms;
      seen.push(ms); if (seen.length > FLOOR_N) seen.shift();
      const ex = ms - Math.min(...seen), rise = ms - Math.min(...seen.slice(-RISE_N));
      return ex > REPORT_MS && rise > RISE_MS && ms >= prev - FALLING_MS ? Math.round(ex) : 0;
    };
  }

  const api = { LEVELS, START, create, classify, encodings, watch };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PonteQuality = api;
})(typeof window !== "undefined" ? window : globalThis);
