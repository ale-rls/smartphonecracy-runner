import { expect, it } from "vitest";
import { parseDemoPool } from "./demo-pool.js";

it("replays only version-matched sample arrays with local identifiers", () => {
  const sample = { t: 10, x: 0.1, y: 0.2 };
  const data = { scenarioVersion: "venue", tracks: [[sample, { ...sample, t: 0 }]] };
  const { tracks } = parseDemoPool(data, "venue");
  expect(tracks[0]?.recordingId).toBe("demo-0");
  expect(tracks[0]?.samples[0]?.t).toBe(0);
  expect(() => parseDemoPool(data, "other")).toThrow();
  expect(() => parseDemoPool({ ...data, tracks: [] }, "venue")).toThrow();
  expect(() => parseDemoPool({ ...data, tracks: [[{ ...sample, name: "person" }]] }, "venue")).toThrow();
});
