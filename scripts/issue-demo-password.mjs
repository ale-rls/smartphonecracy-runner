import { createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const issued = new Date();
const expires = new Date(issued.getTime() + 14 * 86400000);
const password = randomBytes(16).toString("base64url");
const hash = createHash("sha256").update(password).digest("hex");
const directory = "demo-private/" + issued.toISOString().replaceAll(":", "-");
await mkdir(directory, { recursive: true, mode: 0o700 });
await writeFile(directory + "/access.env", `DEMO_PASSWORD_HASH=${hash}\nDEMO_ISSUED_AT=${issued.toISOString()}\n`, { mode: 0o600 });
await writeFile(directory + "/invitation.txt", `Demo password: ${password}\nExpires: ${expires.toISOString()}\n`, { mode: 0o600 });
console.log(`Created ${directory}/access.env for Coolify and invitation.txt for the client. Expires ${expires.toISOString()}.`);
