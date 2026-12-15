import { createSignal, onCleanup, Show } from "solid-js";

import { Trans } from "@lingui/solid/macro";

import { nativeVoiceKeys } from "@revolt/rtc";
import { resolveVoiceKeybind } from "@revolt/rtc/voiceKeybinds";
import { useState } from "@revolt/state";
import { CategoryButton, Column, Slider, Text } from "@revolt/ui";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { VoiceKeybindRow } from "./VoiceKeybindRow";

/**
 * Voice activity / push to talk, including the keybinds. Capture lives here
 * because the shared keybinds system is not enabled in this fork yet.
 */
export function InputModeOptions() {
  const { voice } = useState();
  const needsPermission = useNeedsKeyPermission();

  return (
    <Column>
      <Text class="title">
        <Trans>Input Mode</Trans>
      </Text>
      <CategoryButton.Group>
        <CategoryButton.Select
          icon={<Symbol>settings_voice</Symbol>}
          title={<Trans>Select input mode</Trans>}
          options={{
            voice_activity: { title: <Trans>Voice Activity</Trans> },
            push_to_talk: {
              title: <Trans>Push to Talk</Trans>,
              description: (
                <Trans>Only send audio while you hold a key down</Trans>
              ),
              shortDesc: <Trans>Push to Talk</Trans>,
            },
          }}
          value={voice.inputMode}
          onUpdate={(mode) => (voice.inputMode = mode)}
        />
        <Show
          when={voice.inputMode === "push_to_talk"}
          fallback={
            <VoiceKeybindRow
              action="voice_push_to_mute"
              icon="voice_over_off"
              unsetDescription={<Trans>Not set, click to pick a key</Trans>}
            />
          }
        >
          <VoiceKeybindRow
            action="voice_push_to_talk"
            icon="record_voice_over"
            unsetDescription={
              <Trans>Not set, your mic stays off until you pick a key</Trans>
            }
          />
        </Show>
        <VoiceKeybindRow action="voice_toggle_mute" icon="mic_off" />
        <VoiceKeybindRow action="voice_toggle_deafen" icon="headset_off" />
        <Show when={needsPermission()}>
          <CategoryButton
            icon={<Symbol>keyboard</Symbol>}
            action="chevron"
            onClick={() => void nativeVoiceKeys()?.requestPermission()}
            description={
              <Trans>
                Push to talk only works while DawnChat is focused until you
                allow Accessibility access
              </Trans>
            }
          >
            <Trans>Allow keybinds in other apps</Trans>
          </CategoryButton>
        </Show>
      </CategoryButton.Group>
      <Show when={voice.inputMode === "push_to_talk"}>
        <Text class="label">
          <Trans>Push to Talk Release Delay</Trans>
        </Text>
        <Slider
          min={0}
          max={1000}
          step={20}
          value={voice.pushToTalkReleaseDelay}
          onInput={(event) =>
            (voice.pushToTalkReleaseDelay = event.currentTarget.value)
          }
          labelFormatter={(label) => `${label}ms`}
        />
      </Show>
    </Column>
  );
}

/**
 * macOS desktop needs Accessibility access to see held keys in other apps
 */
function useNeedsKeyPermission() {
  const { voice } = useState();
  const voiceKeys = nativeVoiceKeys();
  const [denied, setDenied] = createSignal(false);

  if (voiceKeys) {
    const refresh = () =>
      voiceKeys
        .getStatus()
        .then((status) => setDenied(status.permission === "denied"))
        .catch(() => setDenied(false));

    void refresh();
    // recheck when they come back from System Settings
    window.addEventListener("focus", refresh);
    const off = voiceKeys.onStatus((status) =>
      setDenied(status.permission === "denied"),
    );
    onCleanup(() => {
      window.removeEventListener("focus", refresh);
      off();
    });
  }

  // it's an accessor, tracked where it's read
  return () =>
    denied() &&
    resolveVoiceKeybind(
      voice.voiceKeybinds,
      voice.inputMode === "push_to_talk"
        ? "voice_push_to_talk"
        : "voice_push_to_mute",
    ) !== undefined;
}
