window.PONTE_CONFIG = {
  VERSION: "0.8.1",
  MAILBOXES: [
    { kind: "cf", url: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin : "https://pt-303d8c.pages.dev" },
    { kind: "gas", url: "https://script.google.com/macros/s/AKfycbyjCRGp_W0OOkfX0XLjhrZVG9KuV4YEM5F-VH7eVt23hbVSrmZuJoWLnJb0P0zH24od/exec" },
  ],

  REPORT_URL: /\.pages\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin + "/api/report" : "https://pt-303d8c.pages.dev/api/report",

  POLL_MS: { negotiating: 300, waiting: 1000, standby: 3000, connected: 5000 },

  LONG_POLL_MS: 8000,
  GATHER_MS: 800,

  ICE: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }],

  MEET_URL: "",

  PUSH_KEY: "BOXGMcaXljkHhD09QvhyuhLFC-J99IaAXsf21peiRxWyVaNDyPnHAw-YH5aaDw3nPZii1o5PjSBbyH6c69Ll9WI",
  RING_AFTER_MS: 1000,
  RING_AGAIN_MS: 25000,
  RING_TIMES: 3,
};
