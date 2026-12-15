import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Stand-in for a LiveKit room. `connect()` only settles when the test says
 * so, which lets the test switch channels while a connection is still being
 * set up. Like the real thing, a connect that is already under way can
 * still complete after `disconnect()` was called.
 */
class FakeRoom {
  static instances: FakeRoom[] = [];

  connected = false;
  localParticipant = {
    isMicrophoneEnabled: false,
    setMicrophoneEnabled: vi.fn(async (enabled: boolean) => {
      this.localParticipant.isMicrophoneEnabled = enabled;
      // like LiveKit, hand back the track only when the mic was turned on
      return enabled ? {} : undefined;
    }),
  };
  remoteParticipants = new Map();

  private finishConnect?: () => void;
  private listeners = new Map<string, () => void>();

  /**
   * Construct a room and remember it for the assertions
   */
  constructor() {
    FakeRoom.instances.push(this);
  }

  /**
   * Start connecting; finishes once `completeConnect()` is called
   */
  connect = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        this.finishConnect = () => {
          this.connected = true;
          resolve();
          this.listeners.get("connected")?.();
        };
      }),
  );

  /**
   * Let a pending `connect()` finish and tell the listeners
   */
  completeConnect() {
    this.finishConnect?.();
  }

  /**
   * Leave the room
   */
  disconnect() {
    this.connected = false;
    return Promise.resolve();
  }

  /**
   * Register a listener, only "connected" is ever called
   */
  addListener(event: string, listener: () => void) {
    this.listeners.set(event, listener);
    return this;
  }

  /**
   * Forget all listeners
   */
  removeAllListeners() {
    this.listeners.clear();
    return this;
  }
}

vi.mock("livekit-client", () => ({
  Room: FakeRoom,
  Track: {
    Source: {
      Camera: "camera",
      Microphone: "microphone",
      ScreenShare: "screen_share",
      ScreenShareAudio: "screen_share_audio",
    },
  },
  VideoPresets: { h720: { resolution: {}, encoding: {} } },
  ScreenSharePresets: {
    h720fps30: { resolution: {}, encoding: {} },
    h1080fps30: { resolution: {}, encoding: {} },
    original: { resolution: {}, encoding: {} },
  },
}));

vi.mock("solid-livekit-components", () => ({
  RoomContext: {},
  useTracks: () => () => [],
}));

vi.mock("@revolt/client", () => ({
  useClient: vi.fn(),
  useSound: vi.fn(),
}));
vi.mock("@revolt/common", () => ({ useDevice: vi.fn() }));
vi.mock("@revolt/modal", () => ({ useModals: vi.fn() }));
vi.mock("@revolt/state", () => ({ useState: vi.fn() }));
vi.mock("@revolt/markdown/users", () => ({ userInformation: vi.fn() }));
vi.mock("@revolt/instance", () => ({
  useInstance: () => ({
    config: {
      services: {
        voice: { nodes: [{ name: "node", url: "wss://node" }] },
      },
    },
    limits: () => ({}),
  }),
}));
vi.mock("@revolt/ui/components/features/voice/callCard/VoiceCallCard", () => ({
  VoiceCallCardContext: () => null,
}));
vi.mock("./components/AndroidNativeMedia", () => ({
  AndroidNativeAudioManager: () => null,
}));
vi.mock("./components/InRoom", () => ({ InRoom: () => null }));
vi.mock("./components/RoomAudioManager", () => ({
  RoomAudioManager: () => null,
}));
vi.mock("./components/VoiceKeybinds", () => ({ VoiceKeybinds: () => null }));
vi.mock("./VoiceProcessor", () => ({ VoiceProcessor: class {} }));

const { Voice } = await import("./state");

type VoiceState = InstanceType<typeof Voice>;

/**
 * Rooms still connected to the server that the client no longer tracks,
 * so nothing will ever disconnect them
 */
const zombies = (voice: VoiceState) =>
  FakeRoom.instances.filter(
    (room) => room.connected && room !== (voice.room() as unknown),
  );

/**
 * Channel whose `joinCall()` only settles when `finishJoin()` is called
 */
const channel = (id: string) => {
  let finishJoin = () => {};
  const joined = new Promise<{ url: string; token: string }>((resolve) => {
    finishJoin = () => resolve({ url: `wss://${id}`, token: id });
  });

  return {
    id,
    havePermission: () => true,
    joinCall: vi.fn(() => joined),
    finishJoin: () => finishJoin(),
  };
};

type TestChannel = ReturnType<typeof channel>;

/**
 * Let pending promise callbacks run
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Voice state with stubbed settings, modals, sounds and device
 */
const createVoice = (settings: Record<string, unknown> = {}) =>
  createRoot(
    () =>
      new Voice(
        {
          echoCancellation: true,
          autoGainControl: true,
          noiseSupression: "browser",
          micOn: true,
          deafen: false,
          ...settings,
        } as never,
        { openModal: vi.fn() } as never,
        { playSound: vi.fn() } as never,
        { setWakeLocked: vi.fn(), releaseWakeLock: vi.fn() } as never,
        (() => null) as never,
      ),
  );

/**
 * Check that the client ended up in `target`'s call: its room connected with
 * that channel's credentials, the microphone is on, and nothing else is
 * connected or has its microphone turned on
 */
const expectOnlyIn = (voice: VoiceState, target: TestChannel) => {
  const room = voice.room() as unknown as FakeRoom;

  expect(voice.channel()?.id).toBe(target.id);
  expect(voice.state()).toBe("CONNECTED");
  expect(target.joinCall).toHaveBeenCalledTimes(1);
  expect(room.connect).toHaveBeenCalledWith(
    `wss://${target.id}`,
    target.id,
    expect.anything(),
  );
  expect(room.connected).toBe(true);
  expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalled();

  expect(zombies(voice)).toEqual([]);
  FakeRoom.instances
    .filter((other) => other !== room)
    .forEach((other) =>
      expect(
        other.localParticipant.setMicrophoneEnabled,
      ).not.toHaveBeenCalled(),
    );
};

/**
 * Start joining the given channel
 */
const join = (voice: VoiceState, target: TestChannel) =>
  voice.connect(target as never);

const stubBrowserGlobals = () => {
  vi.stubGlobal("window", { native: undefined });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response())),
  );
};

describe("Voice: switching channels quickly", () => {
  beforeEach(() => {
    FakeRoom.instances = [];
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("joining a single channel connects to it", async () => {
    const voice = createVoice();
    const a = channel("a");

    const joining = join(voice, a);
    a.finishJoin();
    await settle();
    FakeRoom.instances.forEach((room) => room.completeConnect());
    await joining;

    expect(FakeRoom.instances).toHaveLength(1);
    expectOnlyIn(voice, a);
  });

  test("a channel left before its call was joined never connects", async () => {
    const voice = createVoice();
    const a = channel("a");
    const b = channel("b");

    const joiningA = join(voice, a);
    await settle(); // A is now waiting for joinCall()

    const joiningB = join(voice, b);
    await settle();

    a.finishJoin(); // A's join completes after the user already moved on
    b.finishJoin();
    await settle();
    FakeRoom.instances.forEach((room) => room.completeConnect());
    await Promise.allSettled([joiningA, joiningB]);

    const [roomA, roomB] = FakeRoom.instances;
    expect(voice.room()).toBe(roomB);
    expect(roomA.connect).not.toHaveBeenCalled();
    expectOnlyIn(voice, b);
  });

  test("a channel left while its room was connecting does not stay connected", async () => {
    const voice = createVoice();
    const a = channel("a");
    const b = channel("b");

    const joiningA = join(voice, a);
    a.finishJoin();
    await settle(); // A's room.connect() is now under way

    const joiningB = join(voice, b);
    b.finishJoin();
    await settle();

    FakeRoom.instances.forEach((room) => room.completeConnect());
    await Promise.allSettled([joiningA, joiningB]);
    await settle();

    const [, roomB] = FakeRoom.instances;
    expect(voice.room()).toBe(roomB);
    expectOnlyIn(voice, b);
  });

  test("many quick switches leave only the last channel connected", async () => {
    const voice = createVoice();
    const channels = ["a", "b", "c", "d", "e"].map(channel);

    const joins = channels.map((target) => join(voice, target));
    await settle();

    // complete everything in reverse order, the worst case for stale joins
    [...channels].reverse().forEach((target) => target.finishJoin());
    await settle();
    [...FakeRoom.instances].reverse().forEach((room) => room.completeConnect());
    await Promise.allSettled(joins);
    await settle();

    const connected = FakeRoom.instances.filter((room) => room.connected);
    expect(connected).toEqual([FakeRoom.instances.at(-1)]);
    expect(voice.room()).toBe(FakeRoom.instances.at(-1));
    expectOnlyIn(voice, channels[4]);
  });
});

describe("Voice: push to talk", () => {
  beforeEach(() => {
    FakeRoom.instances = [];
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /**
   * Join a call with push to talk on and return the room
   */
  const joinPushToTalk = async (settings: Record<string, unknown> = {}) => {
    const voice = createVoice({
      inputMode: "push_to_talk",
      pushToTalkReleaseDelay: 200,
      ...settings,
    });
    const a = channel("a");
    const joining = join(voice, a);
    a.finishJoin();
    await settle();
    FakeRoom.instances[0].completeConnect();
    await joining;
    await settle();
    return { voice, room: FakeRoom.instances[0] };
  };

  test("joining doesn't turn the mic on or change the saved mic state", async () => {
    const { voice, room } = await joinPushToTalk();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(true);
    expect(voice.transmitting()).toBe(false);
  });

  test("holding the key sends audio and letting go stops after the delay", async () => {
    const { voice, room } = await joinPushToTalk();
    vi.useFakeTimers();

    voice.setPushToTalk(true);
    await vi.runAllTimersAsync();
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
    expect(voice.transmitting()).toBe(true);

    voice.setPushToTalk(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.transmitting()).toBe(false);
  });

  test("pressing again during the delay keeps the mic on", async () => {
    const { voice, room } = await joinPushToTalk();
    vi.useFakeTimers();

    voice.setPushToTalk(true);
    voice.setPushToTalk(false);
    await vi.advanceTimersByTimeAsync(150);
    voice.setPushToTalk(true);
    await vi.advanceTimersByTimeAsync(500);

    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
  });

  test("the key does nothing while muted or deafened", async () => {
    for (const settings of [{ micOn: false }, { deafen: true }]) {
      FakeRoom.instances = [];
      const { voice, room } = await joinPushToTalk(settings);

      voice.setPushToTalk(true);
      await settle();
      expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    }
  });

  test("muting while holding the key cuts the mic", async () => {
    const { voice, room } = await joinPushToTalk();

    voice.setPushToTalk(true);
    await settle();
    await voice.toggleMute();
    await settle();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(false);
  });

  test("the key is ignored in voice activity mode", () => {
    const voice = createVoice({ inputMode: "voice_activity" });
    voice.setPushToTalk(true);
    expect(voice.pushToTalkActive()).toBe(false);
  });
});

describe("Voice: push to mute", () => {
  beforeEach(() => {
    FakeRoom.instances = [];
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * Join a call in voice activity mode and return the room
   */
  const joinVoiceActivity = async (settings: Record<string, unknown> = {}) => {
    const voice = createVoice({ inputMode: "voice_activity", ...settings });
    const a = channel("a");
    const joining = join(voice, a);
    a.finishJoin();
    await settle();
    FakeRoom.instances[0].completeConnect();
    await joining;
    await settle();
    return { voice, room: FakeRoom.instances[0] };
  };

  test("holding mutes and letting go unmutes, without touching saved state", async () => {
    const { voice, room } = await joinVoiceActivity();
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);

    voice.setPushToMute(true);
    await settle();
    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(true);
    expect(voice.transmitting()).toBe(false);

    voice.setPushToMute(false);
    await settle();
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
  });

  test("muting while held stays muted after letting go", async () => {
    const { voice, room } = await joinVoiceActivity();

    voice.setPushToMute(true);
    await settle();
    await voice.toggleMute();
    voice.setPushToMute(false);
    await settle();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(false);
  });

  test("muting right after letting go stays muted", async () => {
    const { voice, room } = await joinVoiceActivity();

    voice.setPushToMute(true);
    await settle();
    // the mic is still turning back on when mute is pressed
    voice.setPushToMute(false);
    await voice.toggleMute();
    await settle();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(false);
  });

  test("muting while the mic is still starting stays muted", async () => {
    const voice = createVoice({ inputMode: "voice_activity" });
    const a = channel("a");
    const joining = join(voice, a);
    a.finishJoin();
    await settle();

    // the mic doesn't start until the test says so, like a permission prompt
    const room = FakeRoom.instances[0];
    let finish!: () => void;
    room.localParticipant.setMicrophoneEnabled.mockImplementationOnce(
      (enabled) =>
        new Promise((resolve) => {
          finish = () => {
            room.localParticipant.isMicrophoneEnabled = enabled;
            resolve({});
          };
        }),
    );
    room.completeConnect();
    await joining;
    await settle();

    const muting = voice.toggleMute();
    finish();
    await muting;
    await settle();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(voice.microphone()).toBe(false);
  });

  test("unmuting without mic permission stays muted and retries next time", async () => {
    const { voice, room } = await joinVoiceActivity({ micOn: false });
    const denied = Object.assign(new Error("denied"), {
      name: "NotAllowedError",
    });
    room.localParticipant.setMicrophoneEnabled.mockRejectedValueOnce(denied);

    await voice.toggleMute();
    expect(voice.microphone()).toBe(false);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);

    await voice.toggleMute();
    expect(voice.microphone()).toBe(true);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
  });

  test("letting go while muted doesn't turn the mic on", async () => {
    const { voice, room } = await joinVoiceActivity({ micOn: false });

    voice.setPushToMute(true);
    voice.setPushToMute(false);
    await settle();

    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
  });

  test("is ignored in push to talk mode", () => {
    const voice = createVoice({ inputMode: "push_to_talk" });
    voice.setPushToMute(true);
    expect(voice.pushToMuteActive()).toBe(false);
  });
});

describe("Voice: Android native microphone", () => {
  const listeners = new Map<string, (payload: unknown) => void>();

  const nativeVoice = {
    requestCallPermissions: vi.fn(async () => ({
      microphone: true,
      camera: false,
    })),
    connect: vi.fn(async () => true),
    disconnect: vi.fn(async () => true),
    setMicrophoneEnabled: vi.fn(async () => true),
    setCameraEnabled: vi.fn(async () => true),
    updateAudioSettings: vi.fn(async () => true),
    switchCamera: vi.fn(async () => true),
    setDeafened: vi.fn(async () => true),
    setOutputVolume: vi.fn(async () => true),
    setParticipantAudioSettings: vi.fn(async () => true),
    setOutputRoute: vi.fn(async () => true),
    setScreenShareEnabled: vi.fn(async () => true),
  };

  const android = {
    on: vi.fn((event: string, callback: (payload: unknown) => void) => {
      listeners.set(event, callback);
      return () => listeners.delete(event);
    }),
    voice: nativeVoice,
  };

  beforeEach(() => {
    FakeRoom.instances = [];
    listeners.clear();
    vi.clearAllMocks();
    nativeVoice.requestCallPermissions.mockResolvedValue({
      microphone: true,
      camera: false,
    });
    nativeVoice.connect.mockResolvedValue(true);
    nativeVoice.setMicrophoneEnabled.mockResolvedValue(true);
    nativeVoice.setDeafened.mockResolvedValue(true);

    vi.stubGlobal("window", {
      native: { platform: "android", android },
    });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: vi.fn(async () => []),
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response())),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const connectAndroid = async (settings: Record<string, unknown> = {}) => {
    const voice = createVoice(settings);
    const target = channel("android");
    const joining = voice.connect(target as never);
    target.finishJoin();
    await joining;
    return { voice, target };
  };

  const emitConnected = () => {
    listeners.get("voice.state")?.({
      state: "connected",
      localIdentity: "me",
      localTracks: [],
      participants: [],
    });
  };

  test("a stale native connection can't join after switching channels", async () => {
    const voice = createVoice();
    const first = channel("first");
    const second = channel("second");

    const firstJoin = voice.connect(first as never);
    await vi.waitFor(() => expect(first.joinCall).toHaveBeenCalled());

    const secondJoin = voice.connect(second as never);
    await vi.waitFor(() => expect(second.joinCall).toHaveBeenCalled());

    first.finishJoin();
    second.finishJoin();
    await Promise.all([firstJoin, secondJoin]);

    expect(nativeVoice.connect).toHaveBeenCalledTimes(1);
    expect(nativeVoice.connect).toHaveBeenCalledWith(
      "wss://second",
      "second",
      expect.objectContaining({ micOn: true }),
    );
    expect(voice.channel()?.id).toBe("second");
  });

  test("a native connection finished after disconnect is torn down", async () => {
    let finishNativeConnect!: (connected: boolean) => void;
    nativeVoice.connect.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishNativeConnect = resolve;
        }),
    );

    const voice = createVoice();
    const target = channel("left");
    const joining = voice.connect(target as never);
    target.finishJoin();
    await vi.waitFor(() => expect(nativeVoice.connect).toHaveBeenCalled());

    voice.disconnect();
    expect(nativeVoice.disconnect).toHaveBeenCalledTimes(1);

    finishNativeConnect(true);
    await joining;
    await settle();

    expect(nativeVoice.disconnect).toHaveBeenCalledTimes(2);
    expect(voice.state()).toBe("READY");
  });

  test("push to talk connects with the microphone physically off", async () => {
    await connectAndroid({ inputMode: "push_to_talk", micOn: true });

    expect(nativeVoice.connect).toHaveBeenCalledWith(
      "wss://android",
      "android",
      expect.objectContaining({ micOn: false }),
    );
  });

  test("voice activity connects with the microphone on", async () => {
    await connectAndroid({ inputMode: "voice_activity", micOn: true });

    expect(nativeVoice.connect).toHaveBeenCalledWith(
      "wss://android",
      "android",
      expect.objectContaining({ micOn: true }),
    );
  });

  test("native track state does not overwrite the saved microphone preference", async () => {
    const { voice } = await connectAndroid({
      inputMode: "push_to_talk",
      micOn: true,
    });

    emitConnected();
    await settle();

    expect(voice.microphone()).toBe(true);
    expect(voice.transmitting()).toBe(false);
  });

  test("push to talk toggles the native microphone while held", async () => {
    const { voice } = await connectAndroid({
      inputMode: "push_to_talk",
      pushToTalkReleaseDelay: 0,
      micOn: true,
    });
    emitConnected();
    await settle();
    // connecting synchronizes the physical mic once the native room is ready
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    nativeVoice.setMicrophoneEnabled.mockClear();

    voice.setPushToTalk(true);
    await settle();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);

    voice.setPushToTalk(false);
    await settle();
    await settle();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(voice.microphone()).toBe(true);
  });

  test("push to mute toggles the native microphone without changing the saved preference", async () => {
    const { voice } = await connectAndroid({
      inputMode: "voice_activity",
      micOn: true,
    });
    emitConnected();
    await settle();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    nativeVoice.setMicrophoneEnabled.mockClear();

    voice.setPushToMute(true);
    await settle();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(voice.microphone()).toBe(true);

    voice.setPushToMute(false);
    await settle();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    expect(voice.microphone()).toBe(true);
  });

  test("mute and deafen are applied through the shared microphone state", async () => {
    const { voice } = await connectAndroid({
      inputMode: "voice_activity",
      micOn: true,
    });
    emitConnected();
    await settle();
    nativeVoice.setMicrophoneEnabled.mockClear();

    await voice.toggleMute();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(voice.microphone()).toBe(false);

    await voice.toggleMute();
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    expect(voice.microphone()).toBe(true);

    await voice.toggleDeafen();
    expect(nativeVoice.setDeafened).toHaveBeenLastCalledWith(true);
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);

    await voice.toggleDeafen();
    expect(nativeVoice.setDeafened).toHaveBeenLastCalledWith(false);
    expect(nativeVoice.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });
});
