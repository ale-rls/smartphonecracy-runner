import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { DEMO_DURATION } from "./demo-access.js";
import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const origin = "https://demo.example.org";
const issuedAt = Date.now();
const env = {
  NODE_ENV: "test", RUN_MODE: "venue", DEMO_MODE: "true",
  PHONE_JOIN_BASE_URL: origin + "/phone/",
  DEMO_PASSWORD_HASH: createHash("sha256").update("test password").digest("hex"),
  DEMO_ISSUED_AT: new Date(issuedAt).toISOString(),
};

it("requires a password hash, start timestamp and HTTPS origin", () => {
  for (const key of ["DEMO_PASSWORD_HASH", "DEMO_ISSUED_AT", "PHONE_JOIN_BASE_URL"]) {
    expect(() => loadConfig({ ...env, [key]: undefined })).toThrow();
  }
});

it("protects the display and videos and expires even existing sessions after 14 days", async () => {
  const { app } = await buildServer({ config: loadConfig(env) });
  const now = vi.spyOn(Date, "now").mockReturnValue(issuedAt);
  const unlock = (password: string) => app.inject({ method: "POST", url: "/unlock", payload: "password=" + password,
    headers: { origin, "content-type": "application/x-www-form-urlencoded" } });
  try {
    const form = await app.inject("/");
    expect(form.body).toContain("Demo password");
    expect(form.headers["referrer-policy"]).toBe("strict-origin");
    for (const otherOrigin of ["null", "https://other.example.org"]) {
      const denied = await app.inject({ method: "POST", url: "/unlock", payload: "password=test+password",
        headers: { origin: otherOrigin, "content-type": "application/x-www-form-urlencoded" } });
      expect(denied.statusCode).toBe(403);
    }
    for (const path of ["/media/intro.mp4", "/api/status", "/phone/", "/media-manifest.json"]) {
      expect((await app.inject(path)).statusCode).toBe(401);
    }
    expect((await unlock("incorrect")).statusCode).toBe(401);
    const login = await unlock("test+password");
    expect(login.statusCode).toBe(303);
    expect(login.headers["set-cookie"]).toContain("Secure; HttpOnly");
    const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0]! };
    expect((await app.inject({ url: "/api/status", headers })).statusCode).toBe(200);
    expect((await app.inject({ url: "/admin/", headers })).statusCode).toBe(404);
    now.mockReturnValue(issuedAt + DEMO_DURATION - 1);
    expect((await app.inject({ url: "/api/status", headers })).statusCode).toBe(200);
    now.mockReturnValue(issuedAt + 14 * 86400000);
    expect((await app.inject({ url: "/api/status", headers })).statusCode).toBe(410);
    expect((await unlock("test+password")).statusCode).toBe(410);
    expect((await app.inject("/healthz")).statusCode).toBe(200);
  } finally {
    now.mockRestore();
    await app.close();
  }
});
