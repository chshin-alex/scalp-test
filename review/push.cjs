"use strict";

const webPush = require("web-push");
const { createECDH } = require("node:crypto");

function sanitizeSubscription(value) {
  try {
    const url = new URL(value.endpoint);
    const host = url.hostname;
    const allowed = host === "fcm.googleapis.com" ||
      host === "updates.push.services.mozilla.com" ||
      host === "web.push.apple.com" || host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com");
    if (!allowed || url.protocol !== "https:" || url.port || url.username || url.password ||
        url.hash || url.href.length > 2048) return null;

    const { p256dh, auth } = value.keys;
    if (!/^[\w-]{87}$/.test(p256dh) || !/^[\w-]{22}$/.test(auth)) return null;
    const key = createECDH("prime256v1");
    key.generateKeys();
    key.computeSecret(Buffer.from(p256dh, "base64url"));
    return { endpoint: url.href, keys: { p256dh, auth } };
  } catch {
    return null;
  }
}

function sendPush(subscription, payload, vapidDetails) {
  return webPush.sendNotification(subscription, JSON.stringify(payload), {
    TTL: 600,
    urgency: "high",
    timeout: 5000,
    vapidDetails
  });
}

module.exports = { sanitizeSubscription, sendPush, generateKeys: webPush.generateVAPIDKeys };
