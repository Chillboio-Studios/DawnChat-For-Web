import {
  createEffect,
  createSignal,
  For,
  JSX,
  onCleanup,
  Show,
} from "solid-js";

import { Trans, useLingui } from "@lingui/solid/macro";
import { styled } from "styled-system/jsx";

import {
  defaultVoiceKeybind,
  formatVoiceKeybind,
  formatVoiceKeybindText,
  isMacPlatform,
  isModifierKey,
  modifierOnlyVoiceKeybind,
  normalizeVoiceKey,
  recordingVoiceKeybind,
  resolveVoiceKeybind,
  sameVoiceKeybind,
  setRecordingVoiceKeybind,
  VOICE_HOLD_KEYBINDS,
  voiceKeybindFromEvent,
  voiceKeybindsConflict,
} from "@revolt/rtc/voiceKeybinds";
import { useState } from "@revolt/state";
import {
  VoiceKeybind,
  VoiceKeybindAction,
  VoiceKeybindActions,
} from "@revolt/state/stores/Voice";
import { CategoryButton, IconButton, Row, Text } from "@revolt/ui";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

/**
 * Click, then press the keys to use for a voice action
 */
export function VoiceKeybindRow(props: {
  action: VoiceKeybindAction;
  icon: string;
  unsetDescription?: JSX.Element;
}) {
  const { t } = useLingui();
  const { voice } = useState();
  const mac = isMacPlatform();
  const [recording, setRecording] = createSignal(false);

  // a modifier on its own only counts once it's let go without another key
  let lastModifier: string | undefined;

  const allowModifierOnly = () => VOICE_HOLD_KEYBINDS.includes(props.action);
  const binding = () =>
    resolveVoiceKeybind(voice.voiceKeybinds, props.action, mac);
  const isOverridden = () =>
    voice.getVoiceKeybindOverride(props.action) !== undefined;
  const showReset = () => isOverridden() && !recording();
  const defaultBinding = () => defaultVoiceKeybind(props.action, mac);

  const label = (action: VoiceKeybindAction): string => {
    switch (action) {
      case "voice_push_to_talk":
        return t`Push to talk`;
      case "voice_push_to_mute":
        return t`Push to mute`;
      case "voice_toggle_mute":
        return t`Toggle mute`;
      case "voice_toggle_deafen":
        return t`Toggle deafen`;
    }
  };

  const conflicts = () =>
    VoiceKeybindActions.filter((other) => {
      if (!voiceKeybindsConflict(props.action, other)) return false;
      const otherBinding = resolveVoiceKeybind(voice.voiceKeybinds, other, mac);
      const current = binding();
      return !!(
        current &&
        otherBinding &&
        sameVoiceKeybind(current, otherBinding)
      );
    });

  function save(keybind: VoiceKeybind | null) {
    voice.setVoiceKeybind(props.action, keybind);
    finish();
  }

  function onKeyDown(event: KeyboardEvent) {
    // keep the key away from other keybinds and the browser
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || !event.key) return;
    if (event.key === "Dead" || event.key === "Unidentified") return;

    const key = normalizeVoiceKey(event.key);

    if (key === "Escape") {
      finish();
      return;
    }

    if (key === "Backspace" || key === "Delete") {
      save(null);
      return;
    }

    if (isModifierKey(key)) {
      lastModifier = key;
      return;
    }

    lastModifier = undefined;
    save(voiceKeybindFromEvent(event));
  }

  function onKeyUp(event: KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (
      allowModifierOnly() &&
      lastModifier &&
      isModifierKey(lastModifier) &&
      normalizeVoiceKey(event.key) === lastModifier
    ) {
      save(modifierOnlyVoiceKeybind(lastModifier));
    }
  }

  function start() {
    lastModifier = undefined;
    // claim it first so any other row that's recording stops
    setRecordingVoiceKeybind(props.action);
    setRecording(true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
  }

  function finish() {
    setRecording(false);
    if (recordingVoiceKeybind() === props.action) {
      setRecordingVoiceKeybind(undefined);
    }
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
  }

  // only one row records at a time
  createEffect(() => {
    if (recording() && recordingVoiceKeybind() !== props.action) finish();
  });

  onCleanup(finish);

  return (
    <CategoryButton
      icon={<Symbol>{props.icon}</Symbol>}
      onClick={() => (recording() ? finish() : start())}
      description={
        recording() ? (
          <Trans>
            Press a key combination, Escape to cancel or Backspace to clear
          </Trans>
        ) : conflicts().length ? (
          t`Also used by ${conflicts()
            .map((action) => label(action))
            .join(", ")}`
        ) : !binding() && props.unsetDescription ? (
          props.unsetDescription
        ) : undefined
      }
      action={
        <Row align gap="sm">
          <Text>
            <Show when={!recording()} fallback={<Trans>Press a key…</Trans>}>
              <Show when={binding()} fallback={<Trans>Not set</Trans>}>
                <VoiceKeyCaps keybind={binding()!} mac={mac} />
              </Show>
            </Show>
          </Text>
          {/* always takes up space so keys line up across rows, and stops the
              row from also starting a recording */}
          <span
            onClick={(event) => event.stopPropagation()}
            aria-hidden={!showReset()}
            style={{ visibility: showReset() ? "visible" : "hidden" }}
          >
            <IconButton
              size="xs"
              variant="standard"
              aria-label={t`Reset keybind`}
              onPress={() => voice.setVoiceKeybind(props.action, undefined)}
              use:floating={{
                tooltip: {
                  placement: "top",
                  content: t`Reset to ${
                    defaultBinding()
                      ? formatVoiceKeybindText(defaultBinding()!, mac)
                      : t`not set`
                  }`,
                },
              }}
            >
              <Symbol size={16}>restart_alt</Symbol>
            </IconButton>
          </span>
        </Row>
      }
    >
      {label(props.action)}
    </CategoryButton>
  );
}

/**
 * A voice keybind drawn as keycaps
 */
function VoiceKeyCaps(props: { keybind: VoiceKeybind; mac: boolean }) {
  return (
    <Keys>
      <For each={formatVoiceKeybind(props.keybind, props.mac)}>
        {(key) => <Kbd symbol={SYMBOLS.has(key)}>{key}</Kbd>}
      </For>
    </Keys>
  );
}

// these render small next to letters in most fonts
const SYMBOLS = new Set(["⌃", "⌥", "⇧", "⌘", "↑", "↓", "←", "→"]);

const Keys = styled("span", {
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
  },
});

const Kbd = styled("kbd", {
  base: {
    fontFamily: "inherit",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    height: "24px",
    minWidth: "24px",
    padding: "0 6px",
    borderRadius: "var(--borderRadius-sm)",
    background: "var(--md-sys-color-surface-container-highest)",
    color: "var(--md-sys-color-on-surface)",
    boxShadow: "inset 0 -1px 0 var(--md-sys-color-outline-variant)",
  },
  variants: {
    symbol: {
      true: { fontSize: "1.2em", lineHeight: 1, fontWeight: 600 },
    },
  },
});
