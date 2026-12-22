"use strict";

const casePattern = /^[0-9a-f-]{36}$/;
const testPattern = /^[A-Za-z0-9_-]{43}$/;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));

self.addEventListener("push", (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  const { caseId, mobileTest } = payload || {};
  if (testPattern.test(mobileTest)) {
    event.waitUntil(self.registration.showNotification("르샤인 CRM · 테스트 알림", {
      body: "알림을 열고 수신을 확인해주세요.",
      icon: "/assets/crm-192.png",
      lang: "ko",
      tag: "scalp-mobile-test",
      data: { mobileTest }
    }));
    return;
  }
  if (!casePattern.test(caseId)) return;
  const actions = [
    { action: "diagnosis", title: "진단 확인" },
    { action: "patient", title: "환자 확인" }
  ].slice(0, Number.isInteger(Notification.maxActions) ? Notification.maxActions : 2);
  event.waitUntil(self.registration.showNotification("르샤인 CRM", {
    body: "새 두피 진단 확인 요청이 있습니다.",
    icon: "/assets/crm-192.png",
    lang: "ko",
    tag: `scalp-review-${caseId}`,
    data: { caseId },
    actions
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { caseId, mobileTest } = event.notification.data || {};
  if (testPattern.test(mobileTest)) {
    event.waitUntil(self.clients.openWindow(`/doctor/mobile-settings?${new URLSearchParams({ mobileTest })}`));
    return;
  }
  if (!casePattern.test(caseId)) return;
  const search = new URLSearchParams({ case: caseId });
  if (["diagnosis", "patient"].includes(event.action)) search.set("path", event.action);
  event.waitUntil(self.clients.openWindow(`/doctor?${search}`));
});
