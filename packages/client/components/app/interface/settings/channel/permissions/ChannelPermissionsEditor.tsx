import { For, Match, Show, Switch, createSignal } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import {
  API,
  Channel,
  DEFAULT_PERMISSION_DIRECT_MESSAGE,
  Permission,
  Server,
} from "stoat.js";
import { css } from "styled-system/css";
import { styled } from "styled-system/jsx";

import { Button, Checkbox2, Text, Switch as UiSwitch } from "@revolt/ui";
import { typography } from "@revolt/ui/components/design/Text";

type Props = (
  | { type: "server_default"; context: Server }
  | { type: "server_role"; context: Server; roleId: string }
  | { type: "channel_default"; context: Channel }
  | { type: "channel_role"; context: Channel; roleId: string }
  | { type: "group"; context: Channel }
) & {
  additionalActions?: {
    isDirty: () => boolean;
    isPending: () => boolean;
    canSave: () => boolean;
    save: () => Promise<boolean>;
    reset: () => void;
  };
  saveLabel?: string;

  /**
   * Show the permissions without allowing any changes
   */
  readOnly?: boolean;
};

type Context = API.Channel["channel_type"] | "Server";

/**
 * Generic editor for any channel permissions
 */
export function ChannelPermissionsEditor(props: Props) {
  const { t } = useLingui();

  const context: Context =
    // eslint-disable-next-line solid/reactivity
    props.context instanceof Server ? "Server" : props.context.type;

  /**
   * Current permission value, normalised to [grants, overrides]
   * - grants: set of granted wire keys (server_default / group contexts)
   * - overrides: sparse wire map, true = allow / false = deny / absent = inherit
   *   (server_role / channel_default / channel_role contexts)
   * @returns [grants, overrides] tuple; the irrelevant half is empty
   */
  function currentValue(): [Set<string>, Record<string, boolean>] {
    switch (props.type) {
      case "server_default":
        return [
          new Set(
            Object.entries(props.context.defaultPermissions ?? {})
              .filter(([, v]) => v)
              .map(([k]) => k),
          ),
          {},
        ];
      case "server_role":
        return [
          new Set<string>(),
          { ...(props.context.roles?.get(props.roleId)?.permissions ?? {}) },
        ];
      case "channel_default":
        return [
          new Set<string>(),
          { ...(props.context.defaultPermissions ?? {}) },
        ];
      case "channel_role":
        return [
          new Set<string>(),
          { ...(props.context.rolePermissions?.[props.roleId] ?? {}) },
        ];
      case "group": {
        const grants =
          props.context.permissions ??
          Object.fromEntries(
            DEFAULT_PERMISSION_DIRECT_MESSAGE.map((key) => [key, true]),
          );
        return [
          new Set(
            Object.entries(grants)
              .filter(([, v]) => v)
              .map(([k]) => k),
          ),
          {},
        ];
      }
    }
  }

  /**
   * Current edited values
   */
  const [value, setValue] = createSignal(currentValue());
  const [isPending, setPending] = createSignal(false);

  /**
   * Whether there is a pending save
   */
  function unsavedChanges() {
    const [aGrants, aOverrides] = currentValue(),
      [bGrants, bOverrides] = value();

    if (aGrants.size !== bGrants.size) return true;
    for (const key of aGrants) if (!bGrants.has(key)) return true;

    const keys = new Set([
      ...Object.keys(aOverrides),
      ...Object.keys(bOverrides),
    ]);
    for (const key of keys) {
      if ((aOverrides[key] ?? undefined) !== (bOverrides[key] ?? undefined))
        return true;
    }
    return false;
  }

  function hasChanges() {
    return unsavedChanges() || !!props.additionalActions?.isDirty();
  }

  function savePending() {
    return isPending() || !!props.additionalActions?.isPending();
  }

  /**
   * Reset to the current value
   */
  function resetPermissions() {
    setValue(currentValue());
  }

  function reset() {
    resetPermissions();
    props.additionalActions?.reset();
  }

  /**
   * Commit changes
   * @todo mutator
   */
  function savePermissions() {
    const [grants, overrides] = value();

    switch (props.type) {
      case "server_default":
        return props.context.setPermissions(
          undefined,
          Object.fromEntries([...grants].map((key) => [key, true])),
        );
      case "server_role":
        return props.context.setPermissions(props.roleId, { ...overrides });
      case "channel_default":
        return props.context.setPermissions(undefined, { ...overrides });
      case "channel_role":
        return props.context.setPermissions(props.roleId, { ...overrides });
      case "group":
        return props.context.setPermissions(
          undefined,
          Object.fromEntries([...grants].map((key) => [key, true])),
        );
    }
  }

  async function save() {
    if (savePending()) return;

    setPending(true);
    try {
      if (
        props.additionalActions?.isDirty() &&
        !(await props.additionalActions.save())
      ) {
        return;
      }

      if (unsavedChanges()) await savePermissions();
    } finally {
      setPending(false);
    }
  }

  const Permissions: {
    heading?: string;
    key: keyof typeof Permission;
    title: string;
    description: Partial<Record<Context | "Any", string>>;
  }[] = [
    {
      heading: t`Admin`,
      key: "ManageChannel",
        title: t`Manage Channel`,
      description: {
        Group: t`Edit group name and description`,
        Any: t`Edit and delete channel`,
      },
    },
    {
      key: "ManageServer",
        title: t`Manage Server`,
      description: {
        Server: t`Edit the server's information and settings`,
      },
    },
    {
      key: "ManagePermissions",
        title: t`Manage Permissions`,
      description: {
        Group: t`Whether other users can edit these settings`,
        TextChannel: t`Edit channel-specific role and default permissions`,
        Server: t`Edit any permissions on the server`,
      },
    },
    {
      key: "ManageRole",
        title: t`Manage Roles`,
      description: {
        Server: t`Create and edit server roles`,
      },
    },
    {
      key: "ManageCustomisation",
        title: t`Manage Customisation`,
      description: {
        Server: t`Create server emoji`,
      },
    },
    {
      heading: t`Members`,
      key: "KickMembers",
        title: t`Kick Members`,
      description: {
        Server: t`Kick lower-ranking members from the server`,
      },
    },
    {
      key: "BanMembers",
        title: t`Ban Members`,
      description: {
        Server: t`Ban lower-ranking members from the server`,
      },
    },
    {
      key: "TimeoutMembers",
        title: t`Timeout Members`,
      description: {
        Server: t`Temporarily prevent lower-ranking members from interacting`,
      },
    },
    {
      key: "AssignRoles",
        title: t`Assign Roles`,
      description: {
        Server: t`Assign lower-ranked roles to lower-ranking members`,
      },
    },
    {
      key: "ChangeNickname",
        title: t`Change Nickname`,
      description: {
        Server: t`Change own nickname`,
      },
    },
    {
      key: "ManageNicknames",
        title: t`Manage Nicknames`,
      description: {
        Server: t`Change other members' nicknames`,
      },
    },
    {
      key: "ChangeAvatar",
        title: t`Change Avatar`,
      description: {
        Server: t`Change own avatar`,
      },
    },
    {
      key: "RemoveAvatars",
        title: t`Remove Avatars`,
      description: {
        Server: t`Remove other members' avatars`,
      },
    },
    {
      heading: t`Channels`,
      key: "ViewChannel",
        title: t`View Channel`,
      description: {
        TextChannel: t`Able to access this channel`,
        Server: t`Able to access channels on this server`,
      },
    },
    {
      key: "ReadMessageHistory",
        title: t`Read Message History`,
      description: {
        TextChannel: t`Read past messages sent in channel`,
        Server: t`Read past messages sent in channels`,
      },
    },
    {
      key: "SendMessage",
        title: t`Send Messages`,
      description: {
        Group: t`Send messages in channel`,
        TextChannel: t`Send messages in channel`,
        Server: t`Send messages in channels`,
      },
    },
    {
      key: "ManageMessages",
        title: t`Manage Messages`,
      description: {
        Group: t`Delete and pin messages sent by other members`,
        TextChannel: t`Delete and pin messages sent by other members`,
        Server: t`Delete and pin messages sent by other members`,
      },
    },
    {
      key: "ManageWebhooks",
        title: t`Manage Webhooks`,
      description: {
        Group: t`Create and edit webhooks`,
        TextChannel: t`Create and edit webhooks`,
        Server: t`Create and edit webhooks`,
      },
    },
    {
      key: "InviteOthers",
        title: t`Invite Others`,
      description: {
        Group: t`Add new members to the group`,
        Any: t`Create invites for others to use`,
      },
    },
    {
      heading: t`Messaging`,
      key: "SendEmbeds",
        title: t`Send Embeds`,
      description: {
        Any: t`Send embedded content such as link embeds or custom embeds`,
      },
    },
    {
      key: "UploadFiles",
        title: t`Upload Files`,
      description: {
        Any: t`Send attachments to chat`,
      },
    },
    {
      key: "Masquerade",
        title: t`Masquerade`,
      description: {
        Any: t`Allow members to change name and avatar per-message`,
      },
    },
    {
      key: "React",
        title: t`React`,
      description: {
        Any: t`React to messages with emoji`,
      },
    },
    {
      key: "UseExternalEmojis",
        title: t`Use External Emojis`,
      description: {
        Server: t`Use emoji from other servers`,
        TextChannel: t`Use emoji from other servers`,
      },
    },

    {
      key: "BypassSlowmode",
        title: t`Bypass Slowmode`,
      description: {
        Server: t`Bypasses slowmode in channels`,
        TextChannel: t`Bypasses slowmode in channels`,
      },
    },
    {
      heading: t`Voice`,
      key: "Connect",
        title: t`Connect`,
      description: {
        TextChannel: t`Connect to voice channel`,
        Server: t`Connect to voice channel`,
      },
    },
    {
      key: "Speak",
        title: t`Speak`,
      description: {
        TextChannel: t`Able to speak in voice call`,
        Server: t`Able to speak in voice call`,
      },
    },
    {
      key: "Video",
        title: t`Video`,
      description: {
        TextChannel: t`Share camera or screen in voice call`,
        Server: t`Share camera or screen in voice call`,
      },
    },
    {
      key: "MuteMembers",
        title: t`Mute Members`,
      description: {
        TextChannel: t`Mute lower-ranking members in voice call`,
        Server: t`Mute lower-ranking members in voice call`,
      },
    },
    {
      key: "DeafenMembers",
        title: t`Deafen Members`,
      description: {
        TextChannel: t`Deafen lower-ranking members in voice call`,
        Server: t`Deafen lower-ranking members in voice call`,
      },
    },
    {
      key: "MoveMembers",
        title: t`Move Members`,
      description: {
        TextChannel: t`Move members between voice channels`,
        Server: t`Move members between voice channels`,
      },
    },
    {
      key: "Listen",
        title: t`Listen`,
      description: {
        TextChannel: t`Hear other people and see their video`,
        Server: t`Hear other people and see their video`,
      },
    },
    {
      heading: t`Mentions`,
      key: "MentionEveryone",
        title: t`Mention Everyone`,
      description: {
        Any: t`Mention everyone and online members inside the server`,
      },
    },
    {
      key: "MentionRoles",
        title: t`Mention Roles`,
      description: {
        Any: t`Mention specific roles`,
      },
    },
  ];

  /**
   * Find description for this permission in context
   * If null, don't show this permission entry
   * @param entry Entry
   * @returns Description or null
   */
  function description(entry: (typeof Permissions)[number]) {
    const desc = entry.description;
    return desc[context] ?? desc.Any;
  }

  return (
    <div
      class={css({
        display: "flex",
        flexDirection: "column",
        gap: "var(--gap-lg)",
      })}
    >
      <For each={Permissions}>
        {(entry) => (
          <Show when={description(entry)}>
            <Show when={entry.heading}>
              <span
                class={css({
                  marginTop: "var(--gap-lg)",
                  marginBottom: "var(--gap-sm)",
                })}
              >
                <Text class="label">{entry.heading}</Text>
              </span>
            </Show>

            <Switch
              fallback={
                <ChannelPermissionToggle
                  key={entry.key}
                  title={entry.title}
                  description={description(entry) as string}
                  value={value()[0].has(Permission[entry.key])}
                  onChange={() =>
                    setValue((v) => {
                      const grants = new Set(v[0]);
                      if (grants.has(Permission[entry.key])) {
                        grants.delete(Permission[entry.key]);
                      } else {
                        grants.add(Permission[entry.key]);
                      }
                      return [grants, v[1]];
                    })
                  }
                  havePermission={
                    !props.readOnly &&
                    props.context.permission.has(Permission[entry.key])
                  }
                />
              }
            >
              <Match
                when={[
                  "channel_default",
                  "channel_role",
                  "server_role",
                ].includes(props.type)}
              >
                <ChannelPermissionOverride
                  key={entry.key}
                  title={entry.title}
                  description={description(entry) as string}
                  value={
                    value()[1][Permission[entry.key]] === true
                      ? "allow"
                      : value()[1][Permission[entry.key]] === false
                        ? "deny"
                        : "neutral"
                  }
                  onChange={(target) => {
                    const overrides = { ...value()[1] };

                    if (target === "allow")
                      overrides[Permission[entry.key]] = true;
                    else if (target === "deny")
                      overrides[Permission[entry.key]] = false;
                    else delete overrides[Permission[entry.key]];

                    setValue([value()[0], overrides]);
                  }}
                  havePermission={
                    !props.readOnly &&
                    props.context.permission.has(Permission[entry.key])
                  }
                />
              </Match>
            </Switch>
          </Show>
        )}
      </For>

      <Show when={!props.readOnly}>
        <StickyPanel>
          <ActionRow>
            <Button
              isDisabled={!hasChanges() || savePending()}
              variant="text"
              size="sm"
              onPress={reset}
            >
              Reset
            </Button>
            <Button
              isDisabled={
                !hasChanges() ||
                savePending() ||
                (props.additionalActions?.isDirty() &&
                  !props.additionalActions.canSave())
              }
              size="sm"
              onPress={save}
            >
              {savePending()
                ? t`Saving…`
                : (props.saveLabel ?? t`Save permissions`)}
            </Button>
          </ActionRow>
        </StickyPanel>
      </Show>
    </div>
  );
}

const StickyPanel = styled("div", {
  base: {
    position: "sticky",
    width: "100%",
    padding: "var(--gap-md)",
    bottom: "var(--gap-lg)",
    borderRadius: "var(--borderRadius-xl)",
    background: "var(--md-sys-color-surface-container)",
  },
});

const ActionRow = styled("div", {
  base: {
    width: "100%",
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "var(--gap-md)",
  },
});

const PermissionDescription = styled("span", {
  base: {
    ...typography.raw({ class: "label", size: "large" }),
    color: "var(--md-sys-color-on-surface-variant)",
  },
});

function ChannelPermissionToggle(props: {
  key: string;
  title: string;
  description: string;

  value: boolean;
  onChange: (value: boolean) => void;

  havePermission: boolean;
}) {
  return (
    <Checkbox2
      name={props.key}
      checked={props.value}
      onChange={(event) => props.onChange(event.currentTarget.checked)}
      disabled={!props.havePermission}
    >
      <div
        class={css({
          marginStart: "var(--gap-md)",
          display: "flex",
          flexDirection: "column",
        })}
      >
        <Text class="title" size="medium">
          {props.title}
        </Text>
        <PermissionDescription>{props.description}</PermissionDescription>
      </div>
    </Checkbox2>
  );
}

function ChannelPermissionOverride(props: {
  key: string;
  title: string;
  description: string;

  value: "allow" | "deny" | "neutral";
  onChange: (value: "allow" | "deny" | "neutral") => void;

  havePermission: boolean;
}) {
  return (
    <div
      class={css({
        gap: "var(--gap-md)",
        display: "flex",
      })}
    >
      <div
        class={css({
          flexGrow: 1,
          display: "flex",
          flexDirection: "column",
        })}
      >
        <Text class="title" size="medium">
          {props.title}
        </Text>
        <PermissionDescription>{props.description}</PermissionDescription>
      </div>
      <UiSwitch.Override
        disabled={!props.havePermission}
        value={props.value}
        onChange={props.onChange}
      />
    </div>
  );
}
