import { createSignal } from "solid-js";

import type {
  VoiceKeybind,
  VoiceKeybindAction,
  VoiceKeybindMap,
} from "@revolt/state/stores/Voice";

const [recordingVoiceKeybind, setRecordingVoiceKeybind] = createSignal<
  VoiceKeybindAction | undefined
>();

export { recordingVoiceKeybind, setRecordingVoiceKeybind };

export const isRecordingVoiceKeybind = () =>
  recordingVoiceKeybind() !== undefined;

export const VOICE_HOLD_KEYBINDS: VoiceKeybindAction[] = [
  "voice_push_to_talk",
  "voice_push_to_mute",
];

const MODIFIER_KEYS = ["Control", "Meta", "Alt", "Shift"] as const;
type ModifierKey = (typeof MODIFIER_KEYS)[number];

const MODIFIER_FLAGS: Record<
  ModifierKey,
  keyof Pick<VoiceKeybind, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
> = {
  Control: "ctrlKey",
  Meta: "metaKey",
  Alt: "altKey",
  Shift: "shiftKey",
};

export function normalizeVoiceKey(key: string) {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function isModifierKey(key: string): key is ModifierKey {
  return (MODIFIER_KEYS as readonly string[]).includes(key);
}

export function isMacPlatform() {
  return (
    typeof navigator !== "undefined" && navigator.platform.startsWith("Mac")
  );
}

function keybind(
  key: string,
  code: string | undefined,
  modifiers: Partial<
    Pick<VoiceKeybind, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  >,
): VoiceKeybind {
  return {
    key,
    code,
    ctrlKey: modifiers.ctrlKey ?? false,
    metaKey: modifiers.metaKey ?? false,
    altKey: modifiers.altKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
  };
}

/**
 * Default voice keybinds. Push to talk and push to mute start unbound.
 */
export function defaultVoiceKeybind(
  action: VoiceKeybindAction,
  mac = isMacPlatform(),
): VoiceKeybind | undefined {
  switch (action) {
    case "voice_toggle_mute":
      return mac
        ? keybind("m", "KeyM", { ctrlKey: true, shiftKey: true })
        : keybind("m", "KeyM", { altKey: true, shiftKey: true });
    case "voice_toggle_deafen":
      return mac
        ? keybind("d", "KeyD", { ctrlKey: true, shiftKey: true })
        : keybind("d", "KeyD", { altKey: true, shiftKey: true });
    default:
      return undefined;
  }
}

/**
 * Resolve a user's override, where null means deliberately unbound.
 */
export function resolveVoiceKeybind(
  keybinds: VoiceKeybindMap,
  action: VoiceKeybindAction,
  mac = isMacPlatform(),
): VoiceKeybind | undefined {
  const override = keybinds[action];
  if (override === null) return undefined;
  return override ?? defaultVoiceKeybind(action, mac);
}

/**
 * Create a keybind from a keydown event.
 */
export function voiceKeybindFromEvent(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
  >,
): VoiceKeybind {
  return {
    key: normalizeVoiceKey(event.key),
    code: event.code || undefined,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
  };
}

/**
 * Create a keybind for a hold action bound to a modifier on its own.
 */
export function modifierOnlyVoiceKeybind(key: ModifierKey): VoiceKeybind {
  return keybind(key, undefined, {
    ctrlKey: key === "Control",
    metaKey: key === "Meta",
    altKey: key === "Alt",
    shiftKey: key === "Shift",
  });
}

/**
 * Number of simultaneous keys in a binding, used to let longer combos win.
 */
export function voiceKeybindLength(keybind: VoiceKeybind) {
  const modifiers = MODIFIER_KEYS.filter(
    (modifier) => keybind[MODIFIER_FLAGS[modifier]],
  ).length;

  // A modifier used as the main key is already counted by its modifier flag.
  return Math.max(1, modifiers + (isModifierKey(keybind.key) ? 0 : 1));
}

export function sameVoiceKeybind(a: VoiceKeybind, b: VoiceKeybind) {
  return (
    a.key === b.key &&
    a.ctrlKey === b.ctrlKey &&
    a.metaKey === b.metaKey &&
    a.altKey === b.altKey &&
    a.shiftKey === b.shiftKey
  );
}

/**
 * Whether two voice actions conflict. Push to talk and push to mute are
 * mutually exclusive input modes, so they may share a key.
 */
export function voiceKeybindsConflict(
  a: VoiceKeybindAction,
  b: VoiceKeybindAction,
) {
  if (a === b) return false;
  return !(
    (a === "voice_push_to_talk" && b === "voice_push_to_mute") ||
    (a === "voice_push_to_mute" && b === "voice_push_to_talk")
  );
}

function matchesPrimaryKey(
  event: Pick<KeyboardEvent, "key" | "code">,
  keybind: VoiceKeybind,
) {
  return normalizeVoiceKey(event.key) === keybind.key;
}

/**
 * Match a binding against a keyboard event. Like the shared keybinds,
 * modifiers not in the binding may also be down; only the recorded modifiers
 * are required.
 */
export function matchesVoiceKeybind(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
  >,
  keybind: VoiceKeybind,
) {
  return (
    matchesPrimaryKey(event, keybind) &&
    (!keybind.ctrlKey || event.ctrlKey) &&
    (!keybind.metaKey || event.metaKey) &&
    (!keybind.altKey || event.altKey) &&
    (!keybind.shiftKey || event.shiftKey)
  );
}

/**
 * Whether releasing this key should end a currently held binding.
 */
export function voiceKeybindReleaseMatches(
  event: Pick<KeyboardEvent, "key" | "code">,
  keybind: VoiceKeybind,
) {
  const key = normalizeVoiceKey(event.key);
  if (key === keybind.key) return true;
  if (
    !isModifierKey(keybind.key) &&
    keybind.code &&
    event.code === keybind.code
  )
    return true;

  return MODIFIER_KEYS.some(
    (modifier) =>
      key === modifier && keybind[MODIFIER_FLAGS[modifier]] === true,
  );
}

/**
 * Whether a toggle binding may fire while the user is typing. Unmodified
 * character keys stay reserved for text input, matching the shared keybinds.
 */
export function voiceKeybindCanFireInTyping(keybind: VoiceKeybind) {
  return (
    keybind.ctrlKey ||
    keybind.metaKey ||
    keybind.altKey ||
    keybind.key === "Escape" ||
    keybind.key === "Enter"
  );
}

/**
 * Keys passed to the desktop bridge. Modifiers stay generic there so either
 * side of the keyboard works; the main key uses its physical code.
 */
export function voiceKeybindToNativeKeys(keybind: VoiceKeybind): string[] {
  if (isModifierKey(keybind.key)) return [keybind.key];

  const keys: string[] = [];
  if (keybind.ctrlKey) keys.push("Control");
  if (keybind.metaKey) keys.push("Meta");
  if (keybind.altKey) keys.push("Alt");
  if (keybind.shiftKey) keys.push("Shift");
  keys.push(keybind.code ?? keybind.key);
  return keys;
}

const MAC_MODIFIER_ORDER: ModifierKey[] = ["Control", "Alt", "Shift", "Meta"];

function keyLabel(key: string, code: string | undefined, mac: boolean) {
  const physical = code?.match(/^(?:Key([A-Z])|Digit([0-9]))$/);
  if (mac && physical) return physical[1] ?? physical[2];

  switch (key) {
    case " ":
      return "Space";
    case "ArrowUp":
      return "↑";
    case "ArrowDown":
      return "↓";
    case "ArrowLeft":
      return "←";
    case "ArrowRight":
      return "→";
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

function modifierLabel(modifier: ModifierKey, mac: boolean) {
  if (!mac) {
    return modifier === "Control" ? "Ctrl" : modifier;
  }

  switch (modifier) {
    case "Control":
      return "⌃";
    case "Meta":
      return "⌘";
    case "Alt":
      return "⌥";
    case "Shift":
      return "⇧";
  }
}

/**
 * Human-readable keycap labels for a binding.
 */
export function formatVoiceKeybind(
  keybind: VoiceKeybind,
  mac = isMacPlatform(),
): string[] {
  if (isModifierKey(keybind.key)) {
    return [modifierLabel(keybind.key, mac)];
  }

  const modifiers = MODIFIER_KEYS.filter(
    (modifier) => keybind[MODIFIER_FLAGS[modifier]],
  );

  if (mac) {
    modifiers.sort(
      (a, b) => MAC_MODIFIER_ORDER.indexOf(a) - MAC_MODIFIER_ORDER.indexOf(b),
    );
  }

  return [
    ...modifiers.map((modifier) => modifierLabel(modifier, mac)),
    keyLabel(keybind.key, keybind.code, mac && keybind.altKey),
  ];
}

export function formatVoiceKeybindText(
  keybind: VoiceKeybind,
  mac = isMacPlatform(),
) {
  return formatVoiceKeybind(keybind, mac).join(mac ? "" : " + ");
}

export function isTypingContext(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement))
    return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable ||
    target.nodeName === "MDUI-TEXT-FIELD"
  );
}
