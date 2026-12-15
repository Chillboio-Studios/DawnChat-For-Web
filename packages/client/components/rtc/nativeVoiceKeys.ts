import type {
  VoiceKeybindAction,
  VoiceKeybindMap,
} from "@revolt/state/stores/Voice";

import {
  isMacPlatform,
  resolveVoiceKeybind,
  voiceKeybindToNativeKeys,
} from "./voiceKeybinds";

/**
 * Global voice keybinds exposed by the desktop app when available.
 */
export type NativeVoiceKeys = {
  setBindings(
    bindings: Partial<Record<VoiceKeybindAction, string[]>> | null,
  ): Promise<NativeVoiceKeyStatus>;
  getStatus(): Promise<NativeVoiceKeyStatus>;
  requestPermission(): Promise<boolean>;
  onEvent(
    callback: (event: { action: VoiceKeybindAction; pressed: boolean }) => void,
  ): () => void;
  onStatus(callback: (status: NativeVoiceKeyStatus) => void): () => void;
};

export type NativeVoiceKeyStatus = {
  backend: "uiohook" | "portal" | "shortcuts" | "off";
  active: VoiceKeybindAction[];
  permission?: "granted" | "denied";
  error?: string;
};

export const nativeVoiceKeys = (): NativeVoiceKeys | undefined =>
  typeof window === "undefined" ? undefined : window.native?.voiceKeys;

/**
 * Bindings handed to the desktop app. Only the hold key for the active input
 * mode is sent because push to talk and push to mute may share a key.
 */
export function desktopVoiceBindings(
  keybinds: VoiceKeybindMap,
  pushToTalk: boolean,
  mac = isMacPlatform(),
): Partial<Record<VoiceKeybindAction, string[]>> {
  const actions: VoiceKeybindAction[] = [
    "voice_toggle_mute",
    "voice_toggle_deafen",
    pushToTalk ? "voice_push_to_talk" : "voice_push_to_mute",
  ];

  const bindings: Partial<Record<VoiceKeybindAction, string[]>> = {};
  for (const action of actions) {
    const keybind = resolveVoiceKeybind(keybinds, action, mac);
    if (keybind) bindings[action] = voiceKeybindToNativeKeys(keybind);
  }

  return bindings;
}
