import { createEffect, createSignal, on, onCleanup } from "solid-js";

import { useState } from "@revolt/state";
import type {
  VoiceKeybind,
  VoiceKeybindAction,
} from "@revolt/state/stores/Voice";

import { useVoice } from "..";
import { desktopVoiceBindings, nativeVoiceKeys } from "../nativeVoiceKeys";
import {
  isMacPlatform,
  isRecordingVoiceKeybind,
  isTypingContext,
  matchesVoiceKeybind,
  resolveVoiceKeybind,
  VOICE_HOLD_KEYBINDS,
  voiceKeybindCanFireInTyping,
  voiceKeybindLength,
  voiceKeybindReleaseMatches,
} from "../voiceKeybinds";

const TOGGLE_ACTIONS = ["voice_toggle_mute", "voice_toggle_deafen"] as const;

/**
 * Voice mute, deafen, push to talk and push to mute keybinds.
 * Mounted only while connected to a call.
 */
export function VoiceKeybinds() {
  const voice = useVoice();
  const { voice: settings } = useState();
  const mac = isMacPlatform();
  const keys = nativeVoiceKeys();
  const [nativeActive, setNativeActive] = createSignal<VoiceKeybindAction[]>(
    [],
  );

  const held = new Map<VoiceKeybindAction, VoiceKeybind>();

  const bindingFor = (action: VoiceKeybindAction) =>
    resolveVoiceKeybind(settings.voiceKeybinds, action, mac);

  const nativeHandles = (action: VoiceKeybindAction) =>
    nativeActive().includes(action);

  function setHeld(
    action: VoiceKeybindAction,
    pressed: boolean,
    keybind?: VoiceKeybind,
  ) {
    if (pressed) {
      if (held.has(action) || !keybind) return;
      held.set(action, keybind);
    } else if (!held.delete(action)) {
      return;
    }

    if (action === "voice_push_to_talk") {
      voice.setPushToTalk(pressed);
    } else {
      voice.setPushToMute(pressed);
    }
  }

  function releaseHold(action: VoiceKeybindAction) {
    setHeld(action, false);
  }

  function releaseAll() {
    for (const action of [...held.keys()]) releaseHold(action);
  }

  function matchingToggle(event: KeyboardEvent) {
    for (const action of TOGGLE_ACTIONS) {
      const keybind = bindingFor(action);
      if (!keybind || nativeHandles(action)) continue;
      if (!matchesVoiceKeybind(event, keybind)) continue;
      if (
        isTypingContext(event.target) &&
        !voiceKeybindCanFireInTyping(keybind)
      ) {
        continue;
      }

      return { action, keybind };
    }
  }

  /**
   * Handle key down for hold actions
   * @returns Whether a hold action took the event
   */
  function onHoldKeyDown(event: KeyboardEvent, pressLength: number) {
    let matched = false;

    for (const action of VOICE_HOLD_KEYBINDS) {
      // only the hold action for the current input mode is live; push to talk
      // and push to mute are allowed to share a key precisely because the
      // other one must not swallow it here
      if ((action === "voice_push_to_talk") !== voice.pushToTalk()) continue;

      const keybind = bindingFor(action);
      if (!keybind || nativeHandles(action)) continue;
      if (!matchesVoiceKeybind(event, keybind)) continue;

      // a longer combo wins, so M for push to mute doesn't swallow Shift+M
      if (pressLength > voiceKeybindLength(keybind)) continue;

      matched = true;
      setHeld(action, true, keybind);
    }

    // still let the key type in text boxes, but stop e.g. Space pressing a focused button
    if (matched && !isTypingContext(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }

    return matched;
  }

  function onKeyDown(event: KeyboardEvent) {
    if (isRecordingVoiceKeybind()) return;

    const toggle = matchingToggle(event);
    const pressLength = toggle ? voiceKeybindLength(toggle.keybind) : 0;

    if (onHoldKeyDown(event, pressLength)) return;
    if (event.repeat || !toggle) return;

    event.preventDefault();
    event.stopPropagation();

    if (toggle.action === "voice_toggle_mute") {
      if (voice.speakingPermission) void voice.toggleMute();
    } else if (voice.listenPermission) {
      void voice.toggleDeafen();
    }
  }

  function onKeyUp(event: KeyboardEvent) {
    for (const [action, keybind] of [...held]) {
      if (!voiceKeybindReleaseMatches(event, keybind)) continue;
      releaseHold(action);
      event.stopPropagation();
    }
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", releaseAll);

  function onVisibilityChange() {
    if (document.hidden) releaseAll();
  }

  document.addEventListener("visibilitychange", onVisibilityChange);

  createEffect(
    on(
      () => voice.pushToTalk(),
      (pushToTalk) => {
        if (pushToTalk) {
          releaseHold("voice_push_to_mute");
          voice.setPushToMute(false);
        } else {
          releaseHold("voice_push_to_talk");
          voice.setPushToTalk(false);
        }
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      isRecordingVoiceKeybind,
      (recording) => {
        if (!recording) return;
        releaseAll();
        voice.setPushToTalk(false);
        voice.setPushToMute(false);
      },
      { defer: true },
    ),
  );

  if (keys) {
    const bindingsJson = () =>
      isRecordingVoiceKeybind()
        ? "null"
        : JSON.stringify(
            desktopVoiceBindings(
              settings.voiceKeybinds,
              voice.pushToTalk(),
              mac,
            ),
          );

    createEffect(
      on(bindingsJson, (json) => {
        keys
          .setBindings(JSON.parse(json))
          .then((status) => setNativeActive(status.active))
          .catch(() => setNativeActive([]));
      }),
    );

    const offStatus = keys.onStatus((status) => setNativeActive(status.active));
    const offEvent = keys.onEvent(({ action, pressed }) => {
      // recording a new key shouldn't also trigger the old one, but always let go
      if (pressed && isRecordingVoiceKeybind()) return;

      switch (action) {
        case "voice_toggle_mute":
          if (pressed && voice.speakingPermission) void voice.toggleMute();
          break;
        case "voice_toggle_deafen":
          if (pressed && voice.listenPermission) void voice.toggleDeafen();
          break;
        case "voice_push_to_talk":
          voice.setPushToTalk(pressed);
          break;
        case "voice_push_to_mute":
          voice.setPushToMute(pressed);
          break;
      }
    });

    onCleanup(() => {
      offStatus();
      offEvent();
      void keys.setBindings(null);
    });
  }

  onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", releaseAll);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    releaseAll();
    voice.setPushToTalk(false);
    voice.setPushToMute(false);
  });

  return null;
}
