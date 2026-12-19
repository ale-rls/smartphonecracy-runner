# Self-guided client demo

Use a separate host, one server replica and a dedicated HTTPS origin. Keep the existing show and venue deployments on their own releases. This demo uses the exhibition timeline, subtitles, QR lobby, 45-second countdown and automatic reset. Two people can join per session. A disconnected phone keeps its place for reconnection. Up to 15 cursors appear in total, depending on available recordings.

## Private ghost snapshot

Use only recordings cleared for demo use. The museum keeps consent decisions in process memory, so a completed database record alone does not establish permission. Put approved recording IDs, one per line, in local `demo-private/approved-ids.txt`. From the repository root, with the exhibition PocketBase connection settings in a local .env, run:

```sh
node --env-file=.env --import tsx scripts/export-demo-ghosts.mts
```

This reads matching completed records for the exhibition version and writes only timing and coordinates to `demo-private/ghosts.json`. It refuses to overwrite an existing export. Aim for at least 14 tracks. Mount only that JSON file read-only at `/app/demo-private/ghosts.json` outside the media directory. Never upload the ID list or database credentials. Restart the demo to replace the pool.

## Deployment settings

Build the existing `apps/server/Dockerfile` from the repository root. Set a new DISPLAY_TOKEN at build time and runtime and a new runtime JOIN_GRANT_SECRET. Set REALTIME_WS_URL=disabled at build time. Demo cursors travel over the authenticated server WebSocket. Keep both identifiers unique to this deployment. Mount the six exhibition MP4s read-only at `/app/venue-media`. Use the exact HTTPS origin below for the Coolify domain, with port 3000 inside the container.

```dotenv
RUN_MODE=venue
DEMO_MODE=true
INSTALLATION_ID=smartphonocracy-client-demo
ROOM_ID=client-demo
SHOW_ID=smartphonocracy-venue-2026-09-24
SCENARIO_PATH=content/scenarios/venue.json
MEDIA_MANIFEST_PATH=content/media-manifests/venue.json
VENUE_MEDIA_LOCATION=server
MEDIA_DIR=venue-media
PHONE_JOIN_BASE_URL=https://smartphonocracy-demo.enabler.space/phone/
```

## Issue access

Run `node scripts/issue-demo-password.mjs` when the deployment is ready for the client. Copy the two runtime settings from the generated access.env to the demo app only. Redeploy it. Keep invitation.txt private. Only the random password's hash and UTC issue time go to Coolify. Never reuse these values for another client. The password expires 336 hours after issuance, including downtime. Restarting clears browser sessions without extending access. To rotate, issue a new pair and replace both settings.

The root asks for the password and opens the display. Start sound on the laptop, then scan the QR with a phone. The demo skips PocketBase, admin, Studio and the donation prompt. It will not start with a missing, empty or mismatched ghost snapshot.

Require HTTPS. The password unlocks the display. Each rotating QR link grants phone-only access for the current visit. End of show revokes phone access. Keep reverse proxy logs private because they may include temporary QR URLs. Verify that media, WebSockets and phone access work through the chosen gateway. Check /readyz, join with two phones, verify a third sees the limit, reconnect a participant, and confirm a fresh join after credits.
