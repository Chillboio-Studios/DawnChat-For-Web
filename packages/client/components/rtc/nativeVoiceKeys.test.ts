import { describe, expect, test } from "vitest";

import type { VoiceKeybind } from "@revolt/state/stores/Voice";

import { desktopVoiceBindings } from "./nativeVoiceKeys";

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

describe("desktopVoiceBindings", () => {
  test("passes bound keys to the desktop app using physical codes", () => {
    expect(
      desktopVoiceBindings(
        {
          voice_toggle_mute: keybind(
            "µ",
            { altKey: true, shiftKey: true },
            "KeyM",
          ),
          voice_toggle_deafen: keybind(
            "d",
            { altKey: true, shiftKey: true },
            "KeyD",
          ),
        },
        false,
        false,
      ),
    ).toEqual({
      voice_toggle_mute: ["Alt", "Shift", "KeyM"],
      voice_toggle_deafen: ["Alt", "Shift", "KeyD"],
    });
  });

  test("only sends the hold action for the current input mode", () => {
    const holds = {
      voice_push_to_talk: keybind("`"),
      voice_push_to_mute: keybind("`"),
    };

    expect(desktopVoiceBindings(holds, true, false).voice_push_to_talk).toEqual(
      ["`"],
    );
    expect(
      desktopVoiceBindings(holds, true, false).voice_push_to_mute,
    ).toBeUndefined();
    expect(
      desktopVoiceBindings(holds, false, false).voice_push_to_mute,
    ).toEqual(["`"]);
    expect(
      desktopVoiceBindings(holds, false, false).voice_push_to_talk,
    ).toBeUndefined();
  });

  test("skips deliberately unbound actions", () => {
    const bindings = desktopVoiceBindings(
      {
        voice_toggle_mute: null,
        voice_toggle_deafen: null,
        voice_push_to_talk: null,
      },
      true,
      false,
    );

    expect(bindings.voice_toggle_mute).toBeUndefined();
    expect(bindings.voice_toggle_deafen).toBeUndefined();
    expect(bindings.voice_push_to_talk).toBeUndefined();
  });
});
