// @vitest-environment jsdom

import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  VoiceKeybind,
  VoiceKeybindAction,
} from "@revolt/state/stores/Voice";

import type { NativeVoiceKeys } from "../nativeVoiceKeys";
import { setRecordingVoiceKeybind } from "../voiceKeybinds";

const mocks = vi.hoisted(() => ({
  pushToTalkMode: false,
  voice: {
    speakingPermission: true,
    listenPermission: true,
    pushToTalk: vi.fn(() => mocks.pushToTalkMode),
    setPushToTalk: vi.fn(),
    setPushToMute: vi.fn(),
    toggleMute: vi.fn(),
    toggleDeafen: vi.fn(),
  },
  settings: {
    voiceKeybinds: {} as Record<string, VoiceKeybind | null | undefined>,
  },
}));

vi.mock("..", () => ({ useVoice: () => mocks.voice }));
vi.mock("@revolt/state", () => ({
  useState: () => ({ voice: mocks.settings }),
}));

const { VoiceKeybinds } = await import("./VoiceKeybinds");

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

function keydown(
  init: KeyboardEventInit,
  target: EventTarget = window,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function keyup(
  init: KeyboardEventInit,
  target: EventTarget = window,
): KeyboardEvent {
  const event = new KeyboardEvent("keyup", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("VoiceKeybinds", () => {
  let dispose: (() => void) | undefined;

  const mount = () => {
    dispose?.();
    createRoot((rootDispose) => {
      dispose = rootDispose;
      VoiceKeybinds();
    });
  };

  const installNativeBridge = () => {
    let emitEvent: Parameters<NativeVoiceKeys["onEvent"]>[0] | undefined;

    const setBindings = vi.fn(
      async (bindings: Parameters<NativeVoiceKeys["setBindings"]>[0]) => ({
        backend: "uiohook" as const,
        active: Object.keys(bindings ?? {}) as VoiceKeybindAction[],
      }),
    );

    const bridge: NativeVoiceKeys = {
      setBindings,
      getStatus: vi.fn(async () => ({
        backend: "uiohook" as const,
        active: [],
      })),
      requestPermission: vi.fn(async () => true),
      onEvent: vi.fn((callback) => {
        emitEvent = callback;
        return () => undefined;
      }),
      onStatus: vi.fn(() => () => undefined),
    };

    (window as unknown as { native?: { voiceKeys?: NativeVoiceKeys } }).native =
      { voiceKeys: bridge };
    mount();

    return {
      bridge,
      setBindings,
      emit: (action: VoiceKeybindAction, pressed: boolean) =>
        emitEvent?.({ action, pressed }),
    };
  };

  beforeEach(() => {
    mocks.pushToTalkMode = false;
    mocks.settings.voiceKeybinds = {};
    vi.clearAllMocks();
    // vi.clearAllMocks() also clears the implementation of this accessor
    mocks.voice.pushToTalk.mockImplementation(() => mocks.pushToTalkMode);
    mount();
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    delete (window as unknown as { native?: unknown }).native;
    setRecordingVoiceKeybind(undefined);
  });

  test("the default mute key toggles mute once, ignoring key repeat", () => {
    keydown({ key: "M", altKey: true, shiftKey: true });
    keydown({ key: "M", altKey: true, shiftKey: true, repeat: true });

    expect(mocks.voice.toggleMute).toHaveBeenCalledTimes(1);
    expect(mocks.voice.toggleDeafen).not.toHaveBeenCalled();
  });

  test("the default deafen key toggles deafen", () => {
    keydown({ key: "D", altKey: true, shiftKey: true });

    expect(mocks.voice.toggleDeafen).toHaveBeenCalledTimes(1);
    expect(mocks.voice.toggleMute).not.toHaveBeenCalled();
  });

  test("push to talk and push to mute may share a key because only the active mode handles it", () => {
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("`"),
      voice_push_to_mute: keybind("`"),
    };

    mocks.pushToTalkMode = false;
    keydown({ key: "`" });
    expect(mocks.voice.setPushToMute).toHaveBeenCalledWith(true);
    expect(mocks.voice.setPushToTalk).not.toHaveBeenCalled();
    keyup({ key: "`" });
    expect(mocks.voice.setPushToMute).toHaveBeenCalledWith(false);

    vi.clearAllMocks();
    mocks.voice.pushToTalk.mockImplementation(() => mocks.pushToTalkMode);
    mocks.pushToTalkMode = true;
    keydown({ key: "`" });
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledWith(true);
    expect(mocks.voice.setPushToMute).not.toHaveBeenCalled();
    keyup({ key: "`" });
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledWith(false);
  });

  test("a shorter hold binding does not swallow a longer toggle combination", () => {
    mocks.settings.voiceKeybinds = {
      voice_push_to_mute: keybind("m"),
    };

    keydown({ key: "M", altKey: true, shiftKey: true });

    expect(mocks.voice.toggleMute).toHaveBeenCalledTimes(1);
    expect(mocks.voice.setPushToMute).not.toHaveBeenCalled();
  });

  test("a hold binding wins over a shorter overlapping toggle combination", () => {
    mocks.settings.voiceKeybinds = {
      voice_push_to_mute: keybind("m", { shiftKey: true }),
      voice_toggle_mute: keybind("m"),
    };

    keydown({ key: "M", shiftKey: true });

    expect(mocks.voice.setPushToMute).toHaveBeenCalledWith(true);
    expect(mocks.voice.toggleMute).not.toHaveBeenCalled();
  });

  test("an unmodified toggle does not fire while typing, but a modified one does", () => {
    mocks.settings.voiceKeybinds = {
      voice_toggle_mute: keybind("m"),
      voice_toggle_deafen: keybind("d", { altKey: true }),
    };
    const input = document.createElement("input");
    document.body.append(input);

    keydown({ key: "m" }, input);
    expect(mocks.voice.toggleMute).not.toHaveBeenCalled();

    keydown({ key: "d", altKey: true }, input);
    expect(mocks.voice.toggleDeafen).toHaveBeenCalledTimes(1);

    input.remove();
  });

  test("holds release on key up and remember a rebind mid-hold", () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("a"),
    };

    keydown({ key: "a" });
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledWith(true);

    mocks.settings.voiceKeybinds.voice_push_to_talk = keybind("b");
    keyup({ key: "b" });
    expect(mocks.voice.setPushToTalk).not.toHaveBeenCalledWith(false);

    keyup({ key: "a" });
    expect(mocks.voice.setPushToTalk).toHaveBeenLastCalledWith(false);
  });

  test("losing focus releases held keys", () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("a"),
    };

    keydown({ key: "a" });
    window.dispatchEvent(new Event("blur"));

    expect(mocks.voice.setPushToTalk).toHaveBeenLastCalledWith(false);
  });

  test("recording a new keybind suppresses presses but still lets go", () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("a"),
    };

    setRecordingVoiceKeybind("voice_push_to_talk");
    // entering recording mode itself makes sure nothing stays held
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledWith(false);

    keydown({ key: "a" });
    expect(mocks.voice.setPushToTalk).not.toHaveBeenCalledWith(true);
    keyup({ key: "a" });
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledTimes(1);
  });

  test("hands the active mode's bindings to the desktop bridge", async () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("`"),
      voice_push_to_mute: keybind("`"),
    };
    const native = installNativeBridge();
    expect(
      (window as unknown as { native?: { voiceKeys?: unknown } }).native
        ?.voiceKeys,
    ).toBe(native.bridge);
    await settle();

    expect(native.bridge.onEvent).toHaveBeenCalled();
    expect(native.setBindings).toHaveBeenCalled();
    const sent = native.setBindings.mock.calls.at(-1)?.[0];
    expect(sent).toMatchObject({
      voice_toggle_mute: ["Alt", "Shift", "KeyM"],
      voice_toggle_deafen: ["Alt", "Shift", "KeyD"],
      voice_push_to_talk: ["`"],
    });
    expect(sent && "voice_push_to_mute" in sent).toBe(false);
  });

  test("desktop events fire once and suppress the matching window handler", async () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("`"),
    };
    const native = installNativeBridge();
    await settle();
    // replacing the initial non-native test component resets the key state
    mocks.voice.setPushToTalk.mockClear();

    keydown({ key: "`" });
    expect(mocks.voice.setPushToTalk).not.toHaveBeenCalled();

    native.emit("voice_push_to_talk", true);
    native.emit("voice_push_to_talk", false);
    expect(mocks.voice.setPushToTalk).toHaveBeenNthCalledWith(1, true);
    expect(mocks.voice.setPushToTalk).toHaveBeenNthCalledWith(2, false);
  });

  test("recording pauses desktop bindings; native releases still go through", async () => {
    mocks.pushToTalkMode = true;
    mocks.settings.voiceKeybinds = {
      voice_push_to_talk: keybind("`"),
    };
    const native = installNativeBridge();
    await settle();

    setRecordingVoiceKeybind("voice_push_to_talk");
    await settle();
    expect(native.setBindings).toHaveBeenLastCalledWith(null);

    native.emit("voice_push_to_talk", true);
    expect(mocks.voice.setPushToTalk).not.toHaveBeenCalledWith(true);
    native.emit("voice_push_to_talk", false);
    expect(mocks.voice.setPushToTalk).toHaveBeenCalledWith(false);

    setRecordingVoiceKeybind(undefined);
    await settle();
    expect(native.setBindings).toHaveBeenLastCalledWith(
      expect.objectContaining({ voice_push_to_talk: ["`"] }),
    );
  });

  test("leaving the call clears desktop bindings", async () => {
    const native = installNativeBridge();
    await settle();
    native.setBindings.mockClear();

    dispose?.();
    expect(native.setBindings).toHaveBeenLastCalledWith(null);
  });
});
