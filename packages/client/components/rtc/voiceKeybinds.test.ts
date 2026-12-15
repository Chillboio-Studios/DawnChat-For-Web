import { describe, expect, test } from "vitest";

import type { VoiceKeybind } from "@revolt/state/stores/Voice";

import {
  defaultVoiceKeybind,
  formatVoiceKeybind,
  formatVoiceKeybindText,
  matchesVoiceKeybind,
  modifierOnlyVoiceKeybind,
  resolveVoiceKeybind,
  sameVoiceKeybind,
  voiceKeybindCanFireInTyping,
  voiceKeybindLength,
  voiceKeybindReleaseMatches,
  voiceKeybindsConflict,
  voiceKeybindToNativeKeys,
} from "./voiceKeybinds";

const keybind = (
  key: string,
  modifiers: Partial<
    Pick<VoiceKeybind, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  > = {},
  code?: string,
): VoiceKeybind => ({
  key,
  code,
  ctrlKey: modifiers.ctrlKey ?? false,
  metaKey: modifiers.metaKey ?? false,
  altKey: modifiers.altKey ?? false,
  shiftKey: modifiers.shiftKey ?? false,
});

const event = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({
  key,
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("voice keybinds", () => {
  test("has the upstream default mute and deafen keybinds", () => {
    expect(defaultVoiceKeybind("voice_toggle_mute", false)).toEqual(
      keybind("m", { altKey: true, shiftKey: true }, "KeyM"),
    );
    expect(defaultVoiceKeybind("voice_toggle_deafen", false)).toEqual(
      keybind("d", { altKey: true, shiftKey: true }, "KeyD"),
    );
    expect(defaultVoiceKeybind("voice_toggle_mute", true)).toEqual(
      keybind("m", { ctrlKey: true, shiftKey: true }, "KeyM"),
    );
    expect(defaultVoiceKeybind("voice_push_to_talk", false)).toBeUndefined();
    expect(defaultVoiceKeybind("voice_push_to_mute", false)).toBeUndefined();
  });

  test("resolves overrides and treats null as deliberately unbound", () => {
    const override = keybind("`");
    expect(
      resolveVoiceKeybind(
        { voice_push_to_talk: override },
        "voice_push_to_talk",
        false,
      ),
    ).toEqual(override);
    expect(
      resolveVoiceKeybind(
        { voice_toggle_mute: null },
        "voice_toggle_mute",
        false,
      ),
    ).toBeUndefined();
  });

  test("shifted letters still match their lower case key", () => {
    expect(
      matchesVoiceKeybind(
        event("M", { altKey: true, shiftKey: true }),
        keybind("m", { altKey: true, shiftKey: true }),
      ),
    ).toBe(true);
  });

  test("modifiers missing from the binding must be down, extras may be down", () => {
    const binding = keybind("m", { altKey: true });
    expect(matchesVoiceKeybind(event("m", { altKey: true }), binding)).toBe(
      true,
    );
    expect(
      matchesVoiceKeybind(
        event("m", { altKey: true, shiftKey: true }),
        binding,
      ),
    ).toBe(true);
    expect(matchesVoiceKeybind(event("m"), binding)).toBe(false);
  });

  test("counts simultaneous keys for hold priority", () => {
    expect(voiceKeybindLength(keybind("m"))).toBe(1);
    expect(voiceKeybindLength(keybind("m", { shiftKey: true }))).toBe(2);
    expect(
      voiceKeybindLength(
        keybind("m", { ctrlKey: true, altKey: true, shiftKey: true }),
      ),
    ).toBe(4);
    expect(voiceKeybindLength(modifierOnlyVoiceKeybind("Control"))).toBe(1);
  });

  test("modifier-only hold bindings match and release", () => {
    const binding = modifierOnlyVoiceKeybind("Control");
    expect(
      matchesVoiceKeybind(event("Control", { ctrlKey: true }), binding),
    ).toBe(true);
    expect(voiceKeybindReleaseMatches(event("Control"), binding)).toBe(true);
    expect(voiceKeybindToNativeKeys(binding)).toEqual(["Control"]);
  });

  test("releases on the main key or a recorded modifier", () => {
    const binding = keybind("m", { altKey: true, shiftKey: true }, "KeyM");
    expect(voiceKeybindReleaseMatches(event("m"), binding)).toBe(true);
    expect(voiceKeybindReleaseMatches(event("Alt"), binding)).toBe(true);
    expect(voiceKeybindReleaseMatches(event("Shift"), binding)).toBe(true);
    expect(voiceKeybindReleaseMatches(event("Control"), binding)).toBe(false);
    expect(
      voiceKeybindReleaseMatches({ ...event("x"), code: "KeyM" }, binding),
    ).toBe(true);
  });

  test("only modified or non-character toggles fire while typing", () => {
    expect(voiceKeybindCanFireInTyping(keybind("m"))).toBe(false);
    expect(voiceKeybindCanFireInTyping(keybind("m", { shiftKey: true }))).toBe(
      false,
    );
    expect(voiceKeybindCanFireInTyping(keybind("m", { altKey: true }))).toBe(
      true,
    );
    expect(voiceKeybindCanFireInTyping(keybind("Enter"))).toBe(true);
  });

  test("compares complete combinations and allows the hold modes to share", () => {
    const a = keybind("m", { altKey: true });
    expect(sameVoiceKeybind(a, keybind("m", { altKey: true }))).toBe(true);
    expect(sameVoiceKeybind(a, keybind("m", { shiftKey: true }))).toBe(false);
    expect(
      voiceKeybindsConflict("voice_push_to_talk", "voice_push_to_mute"),
    ).toBe(false);
    expect(
      voiceKeybindsConflict("voice_push_to_talk", "voice_toggle_mute"),
    ).toBe(true);
  });

  test("passes modifiers and the physical key to the desktop bridge", () => {
    expect(
      voiceKeybindToNativeKeys(
        keybind("∂", { ctrlKey: true, altKey: true }, "KeyD"),
      ),
    ).toEqual(["Control", "Alt", "KeyD"]);
  });

  test("formats keycaps for display", () => {
    expect(
      formatVoiceKeybindText(
        keybind("m", { altKey: true, shiftKey: true }, "KeyM"),
        false,
      ),
    ).toBe("Alt + Shift + M");
    expect(
      formatVoiceKeybind(
        keybind("∂", { ctrlKey: true, altKey: true }, "KeyD"),
        true,
      ),
    ).toEqual(["⌃", "⌥", "D"]);
    expect(formatVoiceKeybind(keybind(" "), false)).toEqual(["Space"]);
  });
});
