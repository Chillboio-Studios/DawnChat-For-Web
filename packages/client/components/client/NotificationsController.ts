import { useLingui } from "@lingui/solid/macro";

import { Client } from "stoat.js";

import { CONFIGURATION } from "@revolt/common";
import { useModals } from "@revolt/modal";
import { useState } from "@revolt/state";
import { useSnackbar } from "@revolt/ui";

import { IS_DEV, useClient } from ".";
import { androidNative, isAndroidShell } from "../native/android";

// The push worker is built to a stable, unhashed URL so that
// registration.update() can actually pick up new code after deployments.
// Scope goes in the path because Safari drops the query from saved registrations.
const pwURL = `${CONFIGURATION.BASE_URL}pushWorker.js`;
const pushScope = (userId: string) => `${pwURL}@${userId}/`;

let unsubscribeFcmToken: (() => void) | undefined;

async function registerFcmToken(client: Client, token?: string | null) {
  if (IS_DEV) {
    console.log("Skipping FCM registration in dev.");
    return;
  }

  token ??= await androidNative.fcm.getToken();
  if (!token) throw "No FCM token available";

  await client.api.post("/push/subscribe", {
    endpoint: "fcm",
    p256dh: "",
    auth: token,
  });
}

export function useNotifications() {
  const { settings, auth } = useState();
  const { t } = useLingui();
  const getClient = useClient();
  const snackbar = useSnackbar();
  const { showError } = useModals();

  const isAndroid = isAndroidShell();
  const supportsNotification = !isAndroid && "Notification" in window;

  const onDeny = async (showModal?: boolean) => {
    settings.resetNotificationsState("denied");
    if (showModal) {
      showError(
        t`Failed to enable notifications. DawnChat does not have notification permission.`,
      );
    }
    await killServiceWorkerSubscription(getClient());
  };

  const notificationStateMismatch = () => {
    const areNotificationsAllowed =
      settings.desktopNotificationsState === "allowed" ||
      settings.pushNotificationsState === "allowed";

    const notificationPermissionGranted =
      !supportsNotification || Notification.permission === "granted";

    return areNotificationsAllowed && !notificationPermissionGranted;
  };

  const initNotifications = async () => {
    if (navigator.serviceWorker) await clearOldWorkers();

    if (isAndroid) {
      settings.desktopNotificationsState = "unsupported";

      unsubscribeFcmToken?.();
      unsubscribeFcmToken = androidNative.fcm.onToken((token) => {
        if (settings.pushNotificationsState !== "allowed") return;
        registerFcmToken(getClient(), token).catch(console.error);
      });

      if (
        settings.pushNotificationsState === "default" ||
        settings.pushNotificationsState === "allowed"
      ) {
        await togglePushPermission(false, true);
      }
      return;
    }

    if (
      settings.desktopNotificationsState === "default" ||
      notificationStateMismatch()
    ) {
      // We do this before permission checking because the constructor will still work fine if we don't have permission.
      if (supportsNotification) {
        try {
          const noti = new Notification(
            "This is what notifications will look like. You shouldn't see this for long.",
            { silent: true },
          );
          // Close the notification just after showing
          // On very slow desktop systems, 100 ms just isn't long enough. Skill issue I guess.
          noti.addEventListener("show", () =>
            setTimeout(() => noti.close(), 100),
          );
        } catch {
          // An error means not supported.
          settings.desktopNotificationsState = "unsupported";
        }
      } else {
        settings.desktopNotificationsState = "unsupported";
      }

      if (supportsNotification) {
        if ((await Notification.requestPermission()) === "granted") {
          settings.desktopNotificationsState = "allowed";
          await enablePushSubscription();
        } else {
          await onDeny();
        }
      } else {
        await enablePushSubscription();
      }
    } else if (
      settings.pushNotificationsState === "allowed" &&
      !(await getPushWorker(getClient()))
    ) {
      // Push is on but the worker is gone, so quietly subscribe again
      await enablePushSubscription(true);
    }
  };

  /**
   * Update live workers, unregister dead workers, and migrate legacy scopes.
   *
   * Unproductive workers will not be tolerated in Soviet Russia.
   */
  async function clearOldWorkers() {
    const scopes = auth
      .getSessions()
      .map((session) => pushScope(session.userId));
    let migratedLegacyScope = false;

    for (const worker of await navigator.serviceWorker.getRegistrations()) {
      if (!worker.scope.includes("@")) continue;

      const workerUrl = new URL(worker.scope);
      if (scopes.includes(workerUrl.pathname)) {
        // A failed update must not prevent the rest of notification setup.
        worker.update().catch(() => {});
      } else if (workerUrl.search) {
        // Unregister legacy ?@ workers. They are re-created with path scopes
        // the next time each saved account is used.
        await worker.unregister();
        migratedLegacyScope = true;
      } else {
        console.warn(`[push] Unregistered dead worker at ${worker.scope}`);
        await worker.unregister();
      }
    }

    if (migratedLegacyScope && auth.hasMultiSession()) {
      snackbar.show({
        message: t`Push worker updated! Be sure to quick-switch to each of your saved accounts at least once to automatically re-enable push notifications.`,
        closeable: true,
        autoCloseDelay: 0,
      });
    }
  }

  const toggleNotificationPermission = async (modalOnDeny?: boolean) => {
    if (settings.desktopNotificationsState !== "allowed") {
      if ((await Notification.requestPermission()) === "granted") {
        settings.desktopNotificationsState = "allowed";
      } else {
        await onDeny(modalOnDeny);
      }
    } else {
      settings.desktopNotificationsState = "denied";
    }
  };

  const enablePushSubscription = async (repair = false) => {
    settings.pushNotificationsState = "allowed";
    try {
      if (isAndroid) {
        await registerFcmToken(getClient());
      } else {
        await setUpServiceWorkerSubscription(getClient());
      }
    } catch (e) {
      console.error(e);
      snackbar.show({
        message: t`Failed to enable push notifications. Please try again later.`,
      });
      // Leave it on after a failed repair so the next launch tries again
      if (!repair) settings.pushNotificationsState = "default";
    }
  };

  const togglePushPermission = async (
    modalOnDeny?: boolean,
    refresh?: boolean,
  ) => {
    if (isAndroid) {
      if (settings.pushNotificationsState !== "allowed" || refresh) {
        if (await androidNative.notifications.requestPermission()) {
          await enablePushSubscription();
        } else {
          await onDeny(modalOnDeny);
        }
      } else {
        settings.pushNotificationsState = "denied";
        await killServiceWorkerSubscription(getClient());
      }
      return;
    }

    if (settings.pushNotificationsState !== "allowed") {
      if (supportsNotification) {
        if ((await Notification.requestPermission()) === "granted") {
          await enablePushSubscription();
        } else {
          await onDeny(modalOnDeny);
        }
      } else {
        // On safari mobile, just enable push notifications.
        await enablePushSubscription();
      }
    } else {
      settings.pushNotificationsState = "denied";
      await killServiceWorkerSubscription(getClient());
    }
  };

  return {
    toggleNotificationPermission,
    togglePushPermission,
    initNotifications,
  };
}

async function setUpServiceWorkerSubscription(client: Client) {
  if (IS_DEV) {
    console.log("Skipping push worker in dev.");
    return;
  }

  if (!client.ready() || !client.user) {
    throw "Client not configured";
  }

  const worker = await navigator.serviceWorker.register(pwURL, {
    scope: pushScope(client.user.id),
    // The bundled worker is a classic IIFE script. Keeping this classic
    // preserves support in browsers without module-service-worker support.
    type: "classic",
  });

  if (!worker) {
    throw "Failed to add push worker";
  }

  if (!worker.active)
    await new Promise<void>((resolve, reject) => {
      const serviceWorker = (worker.installing || worker.waiting)!;
      serviceWorker.addEventListener("statechange", () => {
        if (serviceWorker.state === "activated") resolve();
        if (serviceWorker.state === "redundant")
          reject("Failed to activate push worker");
      });
    });

  // DawnChat previously subscribed through the application service worker.
  // Drop that browser-side subscription when migrating to the per-user worker;
  // subscribing below replaces the server-side session subscription regardless.
  const applicationWorker = await navigator.serviceWorker.getRegistration(
    import.meta.env.BASE_URL ?? undefined,
  );
  if (applicationWorker && applicationWorker.scope !== worker.scope) {
    await (
      await applicationWorker.pushManager.getSubscription()
    )?.unsubscribe();
  }

  let subscription = await worker.pushManager.getSubscription();
  if (subscription) {
    const applicationServerKey = subscription.options.applicationServerKey;
    const savedKey =
      typeof applicationServerKey === "string"
        ? applicationServerKey
        : applicationServerKey
          ? arrayBufferToBase64URL(applicationServerKey)
          : undefined;
    if (
      !savedKey ||
      savedKey !==
        arrayBufferToBase64URL(
          base64URLToArrayBuffer(client.configuration!.push.vapid_public_key),
        )
    ) {
      await subscription.unsubscribe();
      subscription = null;
    }
  }

  subscription ??= await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64URLToArrayBuffer(
      client.configuration!.push.vapid_public_key,
    ),
  });

  await client.api.post("/push/subscribe", {
    endpoint: subscription.endpoint,
    p256dh: arrayBufferToBase64URL(
      subscription.getKey("p256dh") || new ArrayBuffer(),
    ),
    auth: arrayBufferToBase64URL(
      subscription.getKey("auth") || new ArrayBuffer(),
    ),
  });
}

function arrayBufferToBase64URL(buffer: BufferSource): string {
  const intArray =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return intArray.toBase64({ alphabet: "base64url" });
}

function base64URLToArrayBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);

  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }

  return buffer;
}

async function getPushWorker(client: Client) {
  const scope = client.user && pushScope(client.user.id);
  if (!scope) return;
  const worker = await navigator.serviceWorker.getRegistration(scope);
  if (!worker) return;
  const url = new URL(worker.scope);
  // Check if scope *actually* matches, because root worker may be returned
  if (url.pathname + url.search === scope) return worker;
}

/** Exported for the client controller. Don't use this unless you have to. */
export async function killServiceWorkerSubscription(
  client: Client,
  loggingOut?: boolean,
) {
  if (IS_DEV) {
    console.log("Skipping killing push worker in dev.");
    return;
  }

  if (isAndroidShell()) {
    if (!loggingOut) await client.api.post("/push/unsubscribe");
    return;
  }

  const worker = await getPushWorker(client);
  if (!worker) return;

  const subscription = await worker.pushManager.getSubscription();
  const unsubscribed = await subscription?.unsubscribe();
  await worker.unregister();
  if (unsubscribed && !loggingOut) await client.api.post("/push/unsubscribe");
}
