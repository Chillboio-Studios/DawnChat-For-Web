import { createEffect, on, onCleanup } from "solid-js";

import { ProtocolV1 } from "stoat.js";

import { useClient, useClientLifecycle } from "@revolt/client";

import { State } from "@revolt/client/Controller";
import { useState } from ".";

/**
 * Manage synchronisation of settings to-from API
 */
export function SyncWorker() {
  const state = useState();
  const client = useClient();
  const { lifecycle } = useClientLifecycle();

  /**
   * Handle incoming events
   * @param event Event
   */
  function handleEvent(event: ProtocolV1["server"]) {
    if (event.type === "UserSettingsUpdate") {
      state.sync.consumeEvent(event.update);
    }
  }

  // sync REMOTE->LOCAL settings
  createEffect(
    on(
      () => lifecycle.state(),
      (newState) => {
        if (newState === State.Connected) {
          const c = client();
          state.sync.initialSync(c);

          c.events.addListener("event", handleEvent);
          onCleanup(() => c.events.removeListener("event", handleEvent));
        }
      },
    ),
  );

  // sync LOCAL->REMOTE settings, coalescing bursts of local changes into one
  // trailing save (matching upstream's throttled sync worker)
  let saveTimeout: ReturnType<typeof setTimeout> | undefined;

  const flushSave = () => {
    saveTimeout = undefined;
    if (state.sync.shouldSync && lifecycle.state() === State.Connected) {
      state.sync.save(client());
    }
  };

  createEffect(
    on(
      [() => state.sync.shouldSync, lifecycle.state],
      ([shouldSync, newState]) => {
        if (
          shouldSync &&
          newState === State.Connected &&
          saveTimeout === undefined
        ) {
          saveTimeout = setTimeout(flushSave, 250);
        }
        if (newState !== State.Connected && saveTimeout !== undefined) {
          clearTimeout(saveTimeout);
          saveTimeout = undefined;
        }
      },
    ),
  );

  onCleanup(() => {
    if (saveTimeout !== undefined) clearTimeout(saveTimeout);
  });

  return null;
}
