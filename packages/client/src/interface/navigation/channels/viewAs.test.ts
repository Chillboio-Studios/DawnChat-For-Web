import { afterEach, describe, expect, test, vi } from "vitest";
import { Client, Permission } from "stoat.js";

const VIEW = Permission.ViewChannel;
const READ = Permission.ReadMessageHistory;
const SEND = Permission.SendMessage;

/**
 * Client holding one server we own, with three roles and gated channels
 */
function setup() {
  const client = new Client();
  client.user = client.users.getOrCreate("me", {
    _id: "me",
    username: "me",
    discriminator: "0001",
    relationship: "User",
    online: true,
  } as never);

  client.servers.getOrCreate("server", {
    _id: "server",
    owner: "me",
    name: "Server",
    channels: ["general", "memes", "staff"],
    categories: [
      { id: "main", title: "Main", channels: ["general", "memes"] },
      { id: "team", title: "Team", channels: ["staff"] },
    ],
    default_permissions: {
      [VIEW]: true,
      [READ]: true,
      [SEND]: true,
    },
    roles: {
      mod: { name: "Mod", permissions: {}, rank: 1 },
      member: { name: "Member", permissions: {}, rank: 5 },
      helper: { name: "Helper", permissions: {}, rank: 6 },
    },
  } as never);

  const channel = (id: string, extra = {}) =>
    client.channels.getOrCreate(id, {
      _id: id,
      channel_type: "TextChannel",
      server: "server",
      name: id,
      ...extra,
    } as never);

  channel("general");
  channel("memes", {
    default_permissions: { [VIEW]: false },
    role_permissions: { helper: { [VIEW]: true } },
  });
  channel("staff", {
    default_permissions: { [VIEW]: false },
    role_permissions: { mod: { [VIEW]: true } },
  });

  client.serverMembers.getOrCreate({ server: "server", user: "me" }, {
    _id: { server: "server", user: "me" },
    joined_at: "2024-01-01T00:00:00Z",
    roles: [],
  } as never);

  const visible = () =>
    ["general", "memes", "staff"].filter(
      (id) => client.channels.get(id)!.isVisible,
    );

  return { client, server: client.servers.get("server")!, visible };
}

describe("view server as role", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("the owner sees everything when not previewing", () => {
    const { visible } = setup();
    expect(visible()).toEqual(["general", "memes", "staff"]);
  });

  test("previewing no roles hides gated channels", () => {
    const { client, server, visible } = setup();
    client.setViewAs("server");
    expect(visible()).toEqual(["general"]);
    expect(server.readOnly).toBe(true);
    expect(server.hasOwnerPrivileges).toBe(false);
  });

  test("previewing several roles combines them", () => {
    const { client, visible } = setup();
    client.setViewAs("server", ["member", "helper"]);
    expect(visible()).toEqual(["general", "memes"]);

    client.setViewAs("server", ["helper", "mod"]);
    expect(visible()).toEqual(["general", "memes", "staff"]);
  });

  test("stopping the preview restores real permissions", () => {
    const { client, visible } = setup();
    client.setViewAs("server", ["member"]);
    client.setViewAs();
    expect(visible()).toEqual(["general", "memes", "staff"]);
  });

  test("our rank follows the preview but the real rank does not", () => {
    const { client, server } = setup();
    client.setViewAs("server", ["member", "mod"]);
    expect(server.member!.ranking).toBe(1);
    expect(server.member!.realRanking).toBe(-Infinity);
  });

  test("owner privileges are suspended while previewing", () => {
    const { client, server } = setup();
    expect(server.hasOwnerPrivileges).toBe(true);

    client.setViewAs("server", ["mod"]);
    expect(server.hasOwnerPrivileges).toBe(false);

    client.setViewAs();
    expect(server.hasOwnerPrivileges).toBe(true);
  });

  test("previewing is judged by our real roles", () => {
    const { client, server } = setup();
    client.setViewAs("server", ["helper"]);
    expect(server.canPreviewRole("mod")).toBe(true);
    expect(server.canPreviewRole()).toBe(true);
  });

  test("the channel list follows the preview", () => {
    const { client, server } = setup();
    client.setViewAs("server", ["member"]);
    expect(server.channels.map((channel) => channel.id)).toEqual(["general"]);

    // Members still see empty category headers, so the preview does too
    expect(server.categories).toHaveLength(2);

    client.setViewAs();
    expect(server.channels).toHaveLength(3);
  });

  test("the server is read only while previewing", () => {
    const { client, server } = setup();
    expect(server.readOnly).toBe(false);

    client.setViewAs("server", ["mod"]);
    expect(server.readOnly).toBe(true);
  });

  test("the default channel skips channels the role cannot see", () => {
    const { client, server } = setup();
    client.setViewAs("server", ["mod"]);
    expect(server.defaultChannel?.id).toBe("general");
  });

  test("role denies and allows use sparse key maps", () => {
    const { client } = setup();
    client.setViewAs("server", ["helper"]);
    expect(client.channels.get("memes")!.havePermission("ViewChannel")).toBe(
      true,
    );
    expect(client.channels.get("staff")!.havePermission("ViewChannel")).toBe(
      false,
    );
  });

  test("higher priority role overrides win in sparse key maps", () => {
    const { client } = setup();
    client.channels.getOrCreate("lounge", {
      _id: "lounge",
      channel_type: "TextChannel",
      server: "server",
      name: "lounge",
      default_permissions: { [VIEW]: false },
      role_permissions: {
        helper: { [VIEW]: true },
        member: { [VIEW]: false },
      },
    } as never);

    // member (rank 5) outranks helper (rank 6), so its deny is applied last
    client.setViewAs("server", ["helper", "member"]);
    expect(client.channels.get("lounge")!.isVisible).toBe(false);

    client.setViewAs("server", ["helper"]);
    expect(client.channels.get("lounge")!.isVisible).toBe(true);
  });

  test("changes to the previewed server are blocked", async () => {
    const { client } = setup();
    const fetch = vi.fn(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetch);

    // Logging in replaces the API object, so the block must survive it
    client.useExistingSession({
      _id: "session",
      token: "token",
      user_id: "me",
    });
    client.setViewAs("server", ["mod"]);

    await expect(
      client.api.post("/channels/general/messages", { content: "hi" }),
    ).rejects.toEqual({ type: "ViewingAsRole" });
    await expect(client.api.delete("/servers/server")).rejects.toEqual({
      type: "ViewingAsRole",
    });
    await expect(client.api.delete("/invites/code")).rejects.toEqual({
      type: "ViewingAsRole",
    });
    expect(fetch).not.toHaveBeenCalled();

    // Marking as read is still allowed
    await client.api.put("/channels/general/ack/message");
    expect(fetch).toHaveBeenCalledOnce();

    // Stopping the preview restores write permissions
    client.setViewAs();
    await client.api.post("/channels/general/messages", { content: "hi" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
