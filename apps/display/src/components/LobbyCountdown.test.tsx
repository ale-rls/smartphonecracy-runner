import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PhaseSnapshotMessage } from "@smartphonecracy/protocol";
import { ServerClock } from "../lib/serverClock.js";
import { formatLobbyCountdown, LobbyCountdown } from "./LobbyCountdown.js";

const idlePhase = (deadlineAt: number | null): PhaseSnapshotMessage => ({
  kind: "idle",
  id: "idle",
  scenarioVersion: "test",
  startedAt: 0,
  deadlineAt,
});

describe("LobbyCountdown", () => {
  it("renders the lobby heading with a minutes/seconds countdown and instructions", () => {
    const clock = new ServerClock();
    const lobby = renderToStaticMarkup(
      <LobbyCountdown
        sessionId="lobby"
        phase={idlePhase(Date.now() + 3_661_000)}
        clock={clock}
        joinUrl="https://join.example/phone/"
      />,
    );
    expect(lobby).toContain("61:01");
    expect(lobby).toContain("Show starts in 61:01");
    expect(lobby).not.toContain("Join the show");
    expect(lobby).toContain("Besucher-WLAN Staedel_WiFi");
    expect(lobby).toContain("https://join.example/phone/");
    expect(lobby).not.toContain("Show starts at");
    expect(lobby.indexOf("lobby-heading")).toBeLessThan(lobby.indexOf("lobby-instructions"));

    expect(renderToStaticMarkup(
      <LobbyCountdown sessionId="session-1" phase={idlePhase(null)} clock={clock} joinUrl={null} />,
    )).toBe("");
  });

  it("shows joining instructions before the first visitor and before a QR grant", () => {
    const lobby = renderToStaticMarkup(
      <LobbyCountdown sessionId="idle" phase={idlePhase(null)} clock={new ServerClock()} joinUrl={null} />,
    );
    expect(lobby).toContain("Join the show");
    expect(lobby).toContain("Besucher-WLAN Staedel_WiFi");
    expect(lobby).toContain("Scanne den QR-Code");
    expect(lobby).not.toContain("Show starts in");
  });

  it.each(["idle", "lobby"])("keeps only the QR instructions in the demo during %s", (sessionId) => {
    const phase = { ...idlePhase(sessionId === "idle" ? null : Date.now() + 45_000), hideLobbyWifi: true };
    const lobby = renderToStaticMarkup(
      <LobbyCountdown sessionId={sessionId} phase={phase} clock={new ServerClock()} joinUrl={null} />,
    );
    expect(lobby).not.toContain("Besucher-WLAN");
    expect(lobby).not.toContain("Staedel_WiFi");
    expect(lobby).toContain("Scanne den QR-Code");
  });

  it("formats zero-padded durations and floors expired deadlines at zero", () => {
    expect(formatLobbyCountdown(10_000)).toBe("00:10");
    expect(formatLobbyCountdown(3_661_000)).toBe("61:01");
    expect(formatLobbyCountdown(-1)).toBe("00:00");
  });

  it("keeps the join URL visible in a manual lobby without a deadline", () => {
    const lobby = renderToStaticMarkup(
      <LobbyCountdown
        sessionId="lobby"
        phase={idlePhase(null)}
        clock={new ServerClock()}
        joinUrl="https://join.example/phone/"
      />,
    );
    expect(lobby).toContain("https://join.example/phone/");
    expect(lobby).not.toContain("lobby-countdown");
  });
});
