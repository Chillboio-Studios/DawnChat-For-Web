import { describe, expect, test } from "vitest";

import type { State } from "..";

import { Voice, VoiceKeybind } from "./Voice";

const store = new Voice({} as State);

describe("Voice store: joinOnDoubleClick", () => {
  test("is on by default", () => {
    expect(store.default().joinOnDoubleClick).toBe(true);
    expect(store.clean({}).joinOnDoubleClick).toBe(true);
  });

  test("keeps a stored boolean", () => {
    expect(store.clean({ joinOnDoubleClick: false }).joinOnDoubleClick).toBe(
      false,
    );
  });

  test("ignores values that are not booleans", () => {
    expect(
      store.clean({ joinOnDoubleClick: "false" as unknown as boolean })
        .joinOnDoubleClick,
    ).toBe(true);
  });
});

describe("Voice store: push to talk", () => {
  test("defaults to voice activity with a short release delay", () => {
    expect(store.clean({}).inputMode).toBe("voice_activity");
    expect(store.clean({}).pushToTalkReleaseDelay).toBe(200);
  });

  test("keeps valid values and drops bad ones", () => {
    expect(store.clean({ inputMode: "push_to_talk" }).inputMode).toBe(
      "push_to_talk",
    );
    expect(store.clean({ inputMode: "always" as never }).inputMode).toBe(
      "voice_activity",
    );
    expect(
      store.clean({ pushToTalkReleaseDelay: -5 }).pushToTalkReleaseDelay,
    ).toBe(200);
  });
});

describe("Voice store: voice keybinds", () => {
  const binding: VoiceKeybind = {
    key: "m",
    code: "KeyM",
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: true,
  };

  test("keeps valid overrides and deliberate unbinds", () => {
    const cleaned = store.clean({
      voiceKeybinds: {
        voice_push_to_talk: binding,
        voice_toggle_mute: null,
      },
    });

    expect(cleaned.voiceKeybinds.voice_push_to_talk).toEqual(binding);
    expect(cleaned.voiceKeybinds.voice_toggle_mute).toBeNull();
  });

  test("drops malformed overrides and unknown actions", () => {
    const cleaned = store.clean({
      voiceKeybinds: {
        voice_push_to_talk: { key: "m" } as never,
        unknown_action: binding,
      } as never,
    });

    expect(cleaned.voiceKeybinds.voice_push_to_talk).toBeUndefined();
    expect(
      (cleaned.voiceKeybinds as Record<string, unknown>).unknown_action,
    ).toBeUndefined();
  });
});
