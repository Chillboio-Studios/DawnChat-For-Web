import { Accessor, createMemo } from "solid-js";

import { API, Channel, Server } from "stoat.js";

import { AbstractStore } from ".";
import { State } from "..";

/**
 * Possible notification states
 */
export type NotificationState = "all" | "mention" | "none";

/**
 * Possible notification states
 */
const NotificationStates: NotificationState[] = ["all", "mention", "none"];

function stateForPreference(
  preference: API.NotificationSettingPreference,
): NotificationState {
  switch (preference) {
    case "AllMessages":
      return "all";
    case "Mentions":
      return "mention";
    case "None":
      return "none";
  }
}

function preferenceForState(
  state: NotificationState | undefined,
): API.NotificationSettingPreference {
  switch (state) {
    case "all":
      return "AllMessages";
    case "none":
      return "None";
    default:
      return "Mentions";
  }
}

function equalStateRecords(
  first: Record<string, NotificationState | undefined>,
  second: Record<string, NotificationState | undefined>,
) {
  const firstKeys = Object.keys(first).filter(
    (key) => typeof first[key] !== "undefined",
  );
  const secondKeys = Object.keys(second).filter(
    (key) => typeof second[key] !== "undefined",
  );

  return (
    firstKeys.length === secondKeys.length &&
    firstKeys.every((key) => first[key] === second[key])
  );
}

function equalMuteRecords(
  first: Record<string, MuteState | undefined>,
  second: Record<string, MuteState | undefined>,
) {
  const firstKeys = Object.keys(first).filter(
    (key) => typeof first[key] !== "undefined",
  );
  const secondKeys = Object.keys(second).filter(
    (key) => typeof second[key] !== "undefined",
  );

  return (
    firstKeys.length === secondKeys.length &&
    firstKeys.every((key) => first[key]?.until === second[key]?.until)
  );
}

function muteStateForTimestamp(mutedUntil?: string): MuteState | undefined {
  if (!mutedUntil) return undefined;

  const until = Date.parse(mutedUntil);
  return Number.isNaN(until) ? undefined : { until };
}

function muteIsActive(mute: MuteState | undefined, now: number) {
  return !!mute && mute.until > now;
}

function storedStateForRow(
  state: NotificationState,
  mute: MuteState | undefined,
): NotificationState | undefined {
  // The backend deletes rows whose only contents are the default Mentions
  // preference, so such rows represent inheritance rather than an override.
  return state === "mention" && !mute ? undefined : state;
}

/**
 * Whether a channel row should currently override the server row.
 * Expired mute-only rows are treated as absent before the backend sweep.
 */
function hasEffectiveChannelRow(
  state: NotificationState | undefined,
  mute: MuteState | undefined,
  now: number,
) {
  return (
    muteIsActive(mute, now) ||
    (typeof state !== "undefined" && state !== "mention")
  );
}

function writeRecord<T>(
  record: Record<string, T | undefined>,
  key: string,
  value: T | undefined,
) {
  if (typeof value === "undefined") delete record[key];
  else record[key] = value;
}

/**
 * Default notification states for various types of channels
 */
export const DEFAULT_STATES: {
  [key in Channel["type"]]: NotificationState;
} = {
  SavedMessages: "all",
  DirectMessage: "all",
  Group: "all",
  TextChannel: undefined!,
};

/**
 * Default state for servers
 */
export const DEFAULT_SERVER_STATE: NotificationState = "mention";

export interface MuteState {
  /**
   * Timed mute expiry as a Unix timestamp in milliseconds
   */
  until: number;
}

export interface TypeNotificationOptions {
  /**
   * Per-server settings
   */
  server: Record<string, NotificationState | undefined>;

  /**
   * Per-channel settings
   */
  channel: Record<string, NotificationState | undefined>;

  /**
   * Server mute settings
   */
  server_mutes: Record<string, MuteState | undefined>;

  /**
   * Channel mute settings
   */
  channel_mutes: Record<string, MuteState | undefined>;
}

/**
 * Manages the user's notification preferences.
 */
export class NotificationOptions extends AbstractStore<
  "notifications",
  TypeNotificationOptions
> {
  #now: Accessor<number>;

  /**
   * Construct new Experiments store.
   */
  constructor(state: State) {
    super(state, "notifications");

    // update every minute
    this.#now = createMemo(() => +state.datePerMinute());
  }

  /**
   * Get this store's value
   *
   * Reexported to allow equals checking for syncing
   */
  get() {
    return super.get();
  }

  /**
   * Hydrate external context
   */
  hydrate(): void {
    /** nothing needs to be done */
  }

  /**
   * Hydrate notification settings from the Ready payload
   * @param settings Notification setting overrides
   */
  hydrateNotificationSettings(settings: API.NotificationSetting[]) {
    const server: TypeNotificationOptions["server"] = {};
    const channel: TypeNotificationOptions["channel"] = {};
    const server_mutes: TypeNotificationOptions["server_mutes"] = {};
    const channel_mutes: TypeNotificationOptions["channel_mutes"] = {};

    for (const setting of settings) {
      const mute = muteStateForTimestamp(setting.muted_until);
      const state = storedStateForRow(
        stateForPreference(setting.preference),
        mute,
      );

      if (setting.channel) {
        writeRecord(channel, setting.channel, state);
        writeRecord(channel_mutes, setting.channel, mute);
      } else if (setting.server) {
        writeRecord(server, setting.server, state);
        writeRecord(server_mutes, setting.server, mute);
      }
    }

    const current = this.get();
    if (
      equalStateRecords(current.server, server) &&
      equalStateRecords(current.channel, channel) &&
      equalMuteRecords(current.server_mutes, server_mutes) &&
      equalMuteRecords(current.channel_mutes, channel_mutes)
    )
      return;

    this.state.set("notifications", false, {
      ...current,
      server,
      channel,
      server_mutes,
      channel_mutes,
    });
  }

  /**
   * Generate default values
   */
  default(): TypeNotificationOptions {
    return {
      server: {},
      channel: {},
      server_mutes: {},
      channel_mutes: {},
    };
  }

  /**
   * Validate the given data to see if it is compliant and return a compliant object
   */
  clean(input: Partial<TypeNotificationOptions>): TypeNotificationOptions {
    const server: TypeNotificationOptions["server"] = {};
    const channel: TypeNotificationOptions["channel"] = {};
    const server_mutes: TypeNotificationOptions["server_mutes"] = {};
    const channel_mutes: TypeNotificationOptions["channel_mutes"] = {};

    if (typeof input.server === "object") {
      for (const serverId of Object.keys(input.server)) {
        const entry = input.server[serverId];
        if (entry && NotificationStates.includes(entry)) {
          server[serverId] = entry;
        }
      }
    }

    if (typeof input.channel === "object") {
      for (const channelId of Object.keys(input.channel)) {
        const entry = input.channel[channelId];
        if (entry && NotificationStates.includes(entry)) {
          channel[channelId] = entry;
        }
      }
    }

    const now = +new Date();

    if (typeof input.server_mutes === "object") {
      for (const serverId of Object.keys(input.server_mutes)) {
        const entry = input.server_mutes[serverId];
        const until = entry && (entry as { until?: unknown }).until;
        if (
          typeof until === "number" &&
          Number.isFinite(until) &&
          until > now
        ) {
          server_mutes[serverId] = { until };
        }
      }
    }

    if (typeof input.channel_mutes === "object") {
      for (const channelId of Object.keys(input.channel_mutes)) {
        const entry = input.channel_mutes[channelId];
        const until = entry && (entry as { until?: unknown }).until;
        if (
          typeof until === "number" &&
          Number.isFinite(until) &&
          until > now
        ) {
          channel_mutes[channelId] = { until };
        }
      }
    }

    for (const serverId of Object.keys(server)) {
      if (server[serverId] === "mention" && !server_mutes[serverId]) {
        delete server[serverId];
      }
    }

    for (const channelId of Object.keys(channel)) {
      if (channel[channelId] === "mention" && !channel_mutes[channelId]) {
        delete channel[channelId];
      }
    }

    return {
      server,
      channel,
      server_mutes,
      channel_mutes,
    };
  }

  #writeServerRow(
    serverId: string,
    state: NotificationState | undefined,
    mute: MuteState | undefined,
  ) {
    const current = this.get();
    if (
      current.server[serverId] === state &&
      current.server_mutes[serverId]?.until === mute?.until
    )
      return;

    const server = { ...current.server };
    const server_mutes = { ...current.server_mutes };
    writeRecord(server, serverId, state);
    writeRecord(server_mutes, serverId, mute);

    this.state.set("notifications", false, {
      ...current,
      server,
      server_mutes,
    });
  }

  #writeChannelRow(
    channelId: string,
    state: NotificationState | undefined,
    mute: MuteState | undefined,
  ) {
    const current = this.get();
    if (
      current.channel[channelId] === state &&
      current.channel_mutes[channelId]?.until === mute?.until
    )
      return;

    const channel = { ...current.channel };
    const channel_mutes = { ...current.channel_mutes };
    writeRecord(channel, channelId, state);
    writeRecord(channel_mutes, channelId, mute);

    this.state.set("notifications", false, {
      ...current,
      channel,
      channel_mutes,
    });
  }

  /**
   * Apply a backend notification settings row without writing back to the API
   * @param setting Notification setting
   */
  applyNotificationSetting(setting: API.NotificationSetting) {
    const mute = muteStateForTimestamp(setting.muted_until);
    const state = storedStateForRow(
      stateForPreference(setting.preference),
      mute,
    );

    if (setting.channel) {
      this.#writeChannelRow(setting.channel, state, mute);
    } else if (setting.server) {
      this.#writeServerRow(setting.server, state, mute);
    }
  }

  /**
   * Compute the notification state for a given Server
   * @param server Server
   * @returns Notification state
   */
  computeForServer(server?: Server) {
    return server
      ? (this.get().server[server.id] ?? DEFAULT_SERVER_STATE)
      : undefined;
  }

  /**
   * Compute the actual notification state for a given Channel
   * @param channel Channel
   * @returns Notification state
   */
  computeForChannel(channel: Channel) {
    const state = this.get().channel[channel.id];
    const mute = this.get().channel_mutes[channel.id];

    if (hasEffectiveChannelRow(state, mute, this.#now())) {
      return state ?? "mention";
    }

    return (
      this.computeForServer(channel.server) ?? DEFAULT_STATES[channel.type]
    );
  }

  /**
   * Set notification state for a server
   * @param server Server
   * @param state State
   */
  setServer(server: Server, state: NotificationState | undefined) {
    const preference = preferenceForState(state);
    const mute = this.get().server_mutes[server.id];
    this.#writeServerRow(
      server.id,
      storedStateForRow(stateForPreference(preference), mute),
      mute,
    );

    void server.setNotificationPreference(preference).catch((error) =>
      console.error("Failed to update server notification preference", error),
    );
  }

  /**
   * Set mute state for a server
   * @param server Server
   * @param state State
   */
  setServerMute(server: Server, state: MuteState | undefined) {
    const preference = this.get().server[server.id];
    this.#writeServerRow(
      server.id,
      state
        ? (preference ?? "mention")
        : preference === "mention"
          ? undefined
          : preference,
      state,
    );

    void server
      .setNotificationMute(state ? new Date(state.until) : null)
      .catch((error) =>
        console.error("Failed to update server notification mute", error),
      );
  }

  /**
   * Get muted state for a server
   * @param server Server
   * @returns Current state
   */
  getServerMute(server: Server) {
    return this.get().server_mutes[server.id];
  }

  /**
   * Set notification state for a channel
   * @param channel Channel
   * @param state State
   */
  setChannel(channel: Channel, state: NotificationState | undefined) {
    const preference = preferenceForState(state);
    const mute = this.get().channel_mutes[channel.id];
    this.#writeChannelRow(
      channel.id,
      storedStateForRow(stateForPreference(preference), mute),
      mute,
    );

    void channel.setNotificationPreference(preference).catch((error) =>
      console.error(
        "Failed to update channel notification preference",
        error,
      ),
    );
  }

  /**
   * Set mute state for a channel
   * @param channel Channel
   * @param state State
   */
  setChannelMute(channel: Channel, state: MuteState | undefined) {
    const preference = this.get().channel[channel.id];
    this.#writeChannelRow(
      channel.id,
      state
        ? (preference ?? "mention")
        : preference === "mention"
          ? undefined
          : preference,
      state,
    );

    void channel
      .setNotificationMute(state ? new Date(state.until) : null)
      .catch((error) =>
        console.error("Failed to update channel notification mute", error),
      );
  }

  /**
   * Get notification state for a channel
   * @param channel Channel
   * @returns Current state
   */
  getChannel(channel: Channel) {
    const state = this.get().channel[channel.id];
    const mute = this.get().channel_mutes[channel.id];
    return hasEffectiveChannelRow(state, mute, this.#now())
      ? state
      : undefined;
  }

  /**
   * Get muted state for a channel
   * @param channel Channel
   * @returns Current state
   */
  getChannelMute(channel: Channel) {
    return this.get().channel_mutes[channel.id];
  }

  /**
   * Check whether a Channel or Server is muted; channel rows take precedence over server rows
   * @param target Channel or Server
   * @returns Whether this object is muted
   */
  isMuted(target?: Channel | Server): boolean {
    const now = this.#now();

    if (target instanceof Channel) {
      const state = this.get().channel[target.id];
      const mute = this.get().channel_mutes[target.id];

      if (hasEffectiveChannelRow(state, mute, now)) {
        return muteIsActive(mute, now);
      }

      return this.isMuted(target.server);
    }

    if (target instanceof Server) {
      return muteIsActive(this.get().server_mutes[target.id], now);
    }

    return false;
  }

  /**
   * Check whether a Channel is muted (ignoring server)
   * @param channel Channel
   * @returns Whether this channel is muted
   */
  isChannelMuted(channel: Channel): boolean {
    return muteIsActive(this.get().channel_mutes[channel.id], this.#now());
  }
}
