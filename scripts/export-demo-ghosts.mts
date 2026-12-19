// Run only against an approved list of exhibition recording IDs.
import { readFile, writeFile } from "node:fs/promises";
import { loadConfig } from "../apps/server/src/config.ts";
import { PocketBaseClient } from "../apps/server/src/persistence/pocketbase-client.ts";
import { parseDemoPool } from "../apps/server/src/ghosts/demo-pool.ts";
import type { GhostSample } from "../apps/server/src/ghosts/index.ts";

const directory = "demo-private";
const ids = [...new Set((await readFile(`${directory}/approved-ids.txt`, "utf8"))
  .split(/\s+/).filter(Boolean))];
if (!ids.length) throw new Error("Provide approved recording IDs, one per line.");
const { version } = JSON.parse(await readFile("content/scenarios/venue.json", "utf8"));
const client = new PocketBaseClient(loadConfig());
await client.ensureAuth();
const tracks: GhostSample[][] = [];
for (const recordingId of ids) {
  const filter = client.pb.filter(
    'recordingId = {:recordingId} && showId = {:showId} && scenarioVersion = {:version} && status = "completed"',
    { recordingId, showId: "smartphonocracy-venue-2026-09-24", version },
  );
  await client.pb.collection("movement_recordings").getFirstListItem(filter, { fields: "id" });
  const batches = await client.pb.collection<{ samples: GhostSample[] }>("movement_recording_batches")
    .getFullList({ filter: client.pb.filter("recordingId = {:recordingId}", { recordingId }), sort: "batchIndex", fields: "samples" });
  tracks.push(batches.flatMap(({ samples }) => samples.map(({ t, x, y }) => ({ t, x, y }))));
}
const snapshot = { scenarioVersion: version, tracks };
parseDemoPool(snapshot, version);
await writeFile(`${directory}/ghosts.json`, JSON.stringify(snapshot), { mode: 0o600, flag: "wx" });
console.log(`Exported ${tracks.length} demo tracks.`);
