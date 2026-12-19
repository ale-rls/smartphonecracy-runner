import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { GhostPool } from "./ghost-cursor-player.js";

const sample = z.object({
  t: z.number().finite().nonnegative(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
}).strict();

export function parseDemoPool(data: unknown, version: string): GhostPool {
  const snapshot = z.object({
    scenarioVersion: z.literal(version),
    tracks: z.array(z.array(sample).nonempty()).nonempty(),
  }).strict().parse(data);
  return {
    tracks: snapshot.tracks.map((samples, i) => ({
      recordingId: `demo-${i}`,
      samples: samples.sort((a, b) => a.t - b.t),
    })),
  };
}

export async function loadDemoPool(path: string, version: string): Promise<GhostPool> {
  return parseDemoPool(JSON.parse(await readFile(path, "utf8")), version);
}
