/// <reference lib="webworker" />

import { decodeTime } from "ulid";

declare let self: ServiceWorkerGlobalScope;

interface ChannelPartial {
  _id: string;
  channel_type: string;
  name?: string;
}

interface MessagePartial {
  _id: string;
}

interface DawnChatPushNotification {
  title?: string;
  author?: string;
  body: string;
  icon?: string;
  channel?: ChannelPartial;
  message?: MessagePartial;
  url?: string;
}

const scope = new URL(self.registration.scope),
  badgePath = new URL("../assets/web/monochrome.svg", scope).pathname,
  root = scope.origin,
  basePath = scope.pathname.slice(
    0,
    scope.pathname.lastIndexOf("pushWorker.js"),
  ),
  userId = scope.pathname.slice(scope.pathname.lastIndexOf("@") + 1, -1);

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (typeof event.notification.data === "string") {
    event.waitUntil(self.clients.openWindow(event.notification.data));
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  const notification: DawnChatPushNotification = JSON.parse(event.data.text());
  event.waitUntil(showNotification(notification));
});

/** Show push notification */
async function showNotification(notification: DawnChatPushNotification) {
  notification.title ||= notification.channel
    ? notification.channel.channel_type === "DirectMessage"
      ? notification.author || "DawnChat"
      : `${notification.author} in ${notification.channel.name}`
    : "DawnChat";

  // Redirect instance URL and include the account that received the push
  const url = notification.url && new URL(notification.url);
  const path = url ? `i/${url.host}${url.pathname}/` : "app";
  notification.url = `${root}${basePath}${path}#uid=${userId}`;

  await self.registration.showNotification(notification.title, {
    icon: notification.icon,
    body: notification.body,
    data: notification.url,
    timestamp: notification.message
      ? decodeTime(notification.message._id)
      : Date.now(),
    badge: badgePath,
  } as never);
}
