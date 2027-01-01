window.PONTE_CONFIG = {
  VERSION: "0.8.55",
  MAILBOXES: [
    { id: "cf", kind: "cf", url: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin : "https://pt-303d8c.pages.dev" },
    { id: "gas", kind: "gas", url: "https://script.google.com/macros/s/AKfycbyjCRGp_W0OOkfX0XLjhrZVG9KuV4YEM5F-VH7eVt23hbVSrmZuJoWLnJb0P0zH24od/exec" },

    { id: "vx", kind: "cf", on: false, url: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? "" : "https://api.vistair.xyz", ways: ["", ":8443", ":2053", ":2083", ":2087", ":2096"] },
  ],

  FLAGS_URL: "flags.json",
  FLAGS: { pre: true, rf: true, ru: true, ov: false, qt: true, wy: true },
  FLAGS_WAIT_MS: 1000,

  FALLBACK_MS: 12000,

  REPORT_URL: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin + "/api/report" : "https://pt-303d8c.pages.dev/api/report",

  LOG_URL: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin + "/api/log" : "https://pt-303d8c.pages.dev/api/log",

  POLL_MS: { negotiating: 300, waiting: 1000, standby: 3000, connected: 5000 },

  LONG_POLL_MS: 8000,

  HOLD_MS: { waiting: 6000, standby: 6000, negotiating: 2000 },
  GATHER_MS: 800,

  OFFER_WAIT_MS: 4000,

  PRE_MS: 0,
  PRE_WAIT_MS: 4000,

  RELAY_WAIT_MS: 1500,

  ONE_MS: 300,

  ICE: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }],

  MEET_URL: "",

  PUSH_KEY: "BOXGMcaXljkHhD09QvhyuhLFC-J99IaAXsf21peiRxWyVaNDyPnHAw-YH5aaDw3nPZii1o5PjSBbyH6c69Ll9WI",
  RING_AFTER_MS: 1000,
  RING_AGAIN_MS: 25000,
  RING_TIMES: 3,
};
