import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { SHOW_ENDED_CLOSE_CODE } from "@smartphonecracy/protocol";
import { buildServer } from "./server.js";
import { loadConfig } from "./config.js";

const wait = (socket: WebSocket, type: string) => new Promise<any>((resolve, reject) => {
  const timer = setTimeout(() => { socket.off("message", receive); reject(new Error(`Waiting for ${type}`)); }, 5000);
  function receive(raw: WebSocket.RawData) {
    const message = JSON.parse(raw.toString());
    if (message.t !== type) return;
    clearTimeout(timer); socket.off("message", receive); resolve(message);
  }
  socket.on("message", receive);
});
const origin = "https://demo.example.org";
const open = (url: string, cookie = "") => new Promise<WebSocket>((resolve, reject) => {
  const socket = new WebSocket(url, { headers: { origin, cookie } });
  socket.once("open", () => resolve(socket)); socket.once("error", reject);
});
const send = (socket: WebSocket, message: object) => socket.send(JSON.stringify({ v: 2, ...message }));

describe("venue session stress", () => {
  it.each([
    { demo: false, capacity: 100 },
    { demo: true, capacity: 2 },
  ])("admits $capacity humans, rejects overflow and resets across three sessions (demo=$demo)", async ({ demo, capacity }) => {
    const config = loadConfig({ NODE_ENV: "test", RUN_MODE: "venue", VENUE_MEDIA_LOCATION: "display",
      SCENARIO_PATH: "content/scenarios/venue.json", MEDIA_MANIFEST_PATH: "content/media-manifests/venue.json",
      DEMO_PASSWORD_HASH: createHash("sha256").update("test-password").digest("hex"),
      DEMO_ISSUED_AT: new Date().toISOString(), PHONE_JOIN_BASE_URL: origin + "/phone/",
      DEMO_MODE: String(demo), MAX_PARTICIPANTS: "30", JOIN_RATE_LIMIT_MAX_ATTEMPTS: "1000" });
    const ghostPool = { tracks: Array.from({ length: 15 }, (_, i) => ({
      recordingId: String(i), samples: [{ t: 0, x: 0.5, y: 0.5 }],
    })) };
    const runtime = await buildServer({ config, ghostPool });
    const sockets: WebSocket[] = [];
    try {
      expect(runtime.readiness.ready).toBe(true);
      await runtime.app.listen({ host: "127.0.0.1", port: 0 });
      let displayCookie = "";
      if (demo) {
        const login = await runtime.app.inject({ method: "POST", url: "/unlock", headers: {
          origin, "content-type": "application/x-www-form-urlencoded",
        }, payload: "password=test-password" });
        expect(login.statusCode).toBe(303);
        displayCookie = String(login.headers["set-cookie"]).split(";")[0]!;
        await expect(open(`ws://127.0.0.1:${(runtime.app.server.address() as { port: number }).port}/ws`)).rejects.toThrow();
      }
      const address = runtime.app.server.address();
      if (!address || typeof address === "string") throw new Error("No listening port");
      const url = `ws://127.0.0.1:${address.port}/ws`;
      const display = await open(url, displayCookie); sockets.push(display);
      let qr = demo ? wait(display, "qr_grant") : null;
      const snapshot = wait(display, "snapshot");
      send(display, { t: "display_join", clientVersion: "dev", installationId: config.installationId, roomId: config.roomId, displayToken: config.displayToken });
      expect((await snapshot).phase.hideLobbyWifi).toBe(demo ? true : undefined);
      for (let cycle = 0; cycle < 3; cycle++) {
        let cookie = "";
        if (qr) {
          const invite = new URL((await qr).url);
          const scan = await runtime.app.inject({ method: "GET", url: invite.pathname });
          expect(scan.statusCode).toBe(303);
          cookie = String(scan.headers["set-cookie"]).split(";")[0]!;
        }
        const joinConfig = await runtime.app.inject({ method: "GET", url: "/api/join-config", headers: { cookie } });
        expect(joinConfig.json().demoParticipantLimit).toBe(demo ? 2 : undefined);
        const phones = await Promise.all(Array.from({ length: capacity }, async (_, i) => {
          const phone = await open(url, cookie); sockets.push(phone);
          const joined = wait(phone, "identity");
          send(phone, { t: "join", clientVersion: "dev", installationId: config.installationId, roomId: config.roomId, name: `Stress ${cycle}-${i}` });
          await joined; return phone;
        }));
        expect(runtime.admission.registry.connectedCount).toBe(capacity);
        expect(runtime.engine!.lifecycleState).toBe("lobby");
        expect(runtime.engine!.getSnapshot().deadlineAt! - Date.now()).toBeGreaterThan(40_000);
        const extra = await open(url, cookie); sockets.push(extra);
        const rejected = wait(extra, "join_rejected");
        send(extra, { t: "join", clientVersion: "dev", installationId: config.installationId, roomId: config.roomId, name: "Overflow" });
        expect((await rejected).reason).toBe("room_full"); extra.close();
        // Reconnect up to twenty admitted phones during the same lobby. Their slots
        // and the original deadline must survive transport interruptions.
        const deadline = runtime.engine!.getSnapshot().deadlineAt;
        const records = runtime.admission.registry.values().slice(0, 20);
        for (let i = 0; i < records.length; i++) {
          const old = phones[i]!;
          const closed = new Promise<void>((resolve) => old.once("close", () => resolve()));
          old.close(); await closed;
          const phone = await open(url, cookie); sockets.push(phone);
          const joined = wait(phone, "identity");
          send(phone, { t: "join", clientVersion: "dev", installationId: config.installationId,
            roomId: config.roomId, name: records[i]!.name, participantLease: records[i]!.participantLease });
          await joined; phones[i] = phone;
        }
        expect(runtime.admission.registry.connectedCount).toBe(capacity);
        expect(runtime.engine!.getSnapshot().deadlineAt).toBe(deadline);
        expect(runtime.engine!.lifecycleState).toBe("lobby");
        const frame = demo ? wait(display, "cursors") : null;
        runtime.engine!.adminStart();
        if (frame) expect((await frame).cursors.filter((cursor: { ghost?: boolean }) => cursor.ghost)).toHaveLength(13);
        const state = runtime.engine!.getSnapshotMessage();
        for (let frame = 0; frame < 100; frame++) {
          for (const phone of phones) send(phone, { t: "input", sessionId: state.sessionId, phaseEpoch: state.phaseEpoch, seq: frame, x: frame / 100, y: .5 });
        }
        await Promise.all(phones.map(async (phone) => {
          const pong = wait(phone, "pong"); send(phone, { t: "ping", clientTime: Date.now() }); await pong;
        }));
        expect(runtime.engine!.lifecycleState).toBe("active");
        runtime.engine!.adminJump("credits");
        const oldLeases = runtime.admission.registry.values().map((record) => record.participantLease);
        const closed = phones.map((phone) => new Promise<number>((resolve) => phone.once("close", resolve)));
        qr = demo && cycle < 2 ? wait(display, "qr_grant") : null;
        runtime.engine!.adminSkip(); // Exercise actual server/admission end-of-show cleanup.
        await Promise.all(closed);
        expect(runtime.admission.registry.connectedCount).toBe(0);
        expect(runtime.admission.registry.leaseCount).toBe(0);
        runtime.engine!.tick();
        expect(runtime.engine!.lifecycleState).toBe("idle");
        // Sleeping phones may miss the original close packet and reconnect later.
        if (demo) {
          await expect(open(url, cookie)).rejects.toThrow();
          continue;
        }
        await Promise.all(oldLeases.map(async (participantLease) => {
          const retry = await open(url, cookie); sockets.push(retry);
          const closed = new Promise<number>((resolve) => retry.once("close", resolve));
          send(retry, { t: "join", clientVersion: "dev", installationId: config.installationId,
            roomId: config.roomId, name: "Old phone", participantLease });
          expect(await closed).toBe(SHOW_ENDED_CLOSE_CODE);
        }));
        runtime.engine!.tick();
        expect(runtime.admission.registry.connectedCount).toBe(0);
        expect(runtime.engine!.lifecycleState).toBe("idle");
      }
    } finally {
      for (const socket of sockets) socket.terminate();
      await runtime.app.close();
    }
  }, 30_000);
});
