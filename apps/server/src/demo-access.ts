import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { WebSocketServer } from "ws";
import { InMemoryIpRateLimiter, requestIp } from "./admission/index.js";
import type { ServerConfig } from "./config.js";

export const DEMO_DURATION = 14 * 24 * 60 * 60 * 1000;
const token = () => randomBytes(24).toString("base64url");
const cookieName = "__Host-demo";

function page(message: string, login = false) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Smartphonocracy · Private demo</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#100e18;color:#faf8ff;font:17px/1.5 system-ui,sans-serif}
main{width:min(90vw,26rem);padding:2rem 0}small{color:#d7ff63;letter-spacing:.16em;font-weight:650}
h1{font-size:clamp(1.7rem,7vw,2.4rem);letter-spacing:-.05em;margin:.4rem 0}
p{color:#d5cfdf;margin:1rem 0 2rem}input,button{display:block;width:100%;padding:.85rem 1rem;margin:.5rem 0 1rem;border-radius:.45rem;font:inherit}
input{background:#211e2c;border:1px solid #827c91;color:white}button{background:#d7ff63;color:#15131b;border:none;font-weight:650;cursor:pointer}
</style><main><small>PRIVATE DEMO</small><h1>Smartphonocracy</h1><p role="status">${message}</p>
${login ? `<form action="/unlock" method="post"><label>Demo password<input type="password" name="password" autocomplete="current-password" required></label><button>Open demo →</button></form>` : ""}</main></html>`;
}

export function registerDemoAccess(app: FastifyInstance, config: ServerConfig, sockets: WebSocketServer) {
  if (!config.demoAccess) throw new Error("Missing demo credentials");
  const { issuedAt, passwordHash } = config.demoAccess;
  const expires = issuedAt + DEMO_DURATION;
  const origin = new URL(config.phoneJoinBaseUrl).origin;
  const active = () => Date.now() >= issuedAt && Date.now() < expires;
  const display = token();
  let phone = token();
  const invitations = new Map<string, number>();
  const streams = new Set<ServerResponse>();
  const limiter = new InMemoryIpRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
  function role(request: IncomingMessage) {
    if (!active()) return null;
    const cookies = request.headers.cookie?.split(/;\s*/) ?? [];
    if (cookies.includes(`${cookieName}=${display}`)) return "display";
    if (cookies.includes(`${cookieName}=${phone}`)) return "phone";
    return null;
  }
  function enter(reply: FastifyReply, value: string, path: string) {
    return reply.header("set-cookie", `${cookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Expires=${new Date(expires).toUTCString()}`)
      .redirect(path, 303);
  }
  const timer = setInterval(() => {
    if (Date.now() < expires) return;
    clearInterval(timer);
    for (const socket of sockets.clients) socket.terminate();
    for (const response of streams) response.destroy();
  }, 500);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); });
  app.addHook("onSend", async (_request, reply, payload) => {
    // A native form POST needs its Origin. Never send the QR path in Referer.
    reply.header("cache-control", "private, no-store").header("referrer-policy", "strict-origin")
      .header("x-frame-options", "DENY").header("x-robots-tag", "noindex, nofollow");
    return payload;
  });
  app.addHook("onRequest", async (request, reply) => {
    const path = request.routeOptions.url;
    if (path === "/healthz" || path === "/readyz") return;
    if (!active()) return reply.code(410).type("text/html").send(page(Date.now() < issuedAt
      ? "This demo is not available yet." : "This demo has expired. Please contact Interrobang for a new invitation."));
    if (path === "/unlock" || path === "/join/:code") return;
    const access = role(request.raw);
    if (access === "display") {
      if (path === "/media/*") {
        streams.add(reply.raw);
        reply.raw.once("close", () => streams.delete(reply.raw));
      }
      return;
    }
    if (access === "phone" && (path === "/phone" || path === "/phone/*" || path === "/api/join-config")) return;
    if (path === "/" || path === "/display/" || path === "/display" || path === "/display/*") {
      return reply.type("text/html").send(page("Open this page on a computer with sound. Then scan the on-screen QR code with one or two phones.", true));
    }
    return reply.code(401).type("text/html").send(page("Scan the current QR code on the demo screen to join."));
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 1024 },
    (_request, body, done) => done(null, new URLSearchParams(String(body)).get("password")));
  app.post("/unlock", { bodyLimit: 1024 }, async (request, reply) => {
    if (request.headers.origin !== origin) return reply.code(403).send();
    if (!limiter.consume(requestIp(request.raw, config.trustProxy)).allowed) {
      return reply.code(429).type("text/html").send(page("Too many attempts. Try again in a minute.", true));
    }
    const hash = createHash("sha256").update(typeof request.body === "string" ? request.body : "").digest();
    if (!timingSafeEqual(hash, Buffer.from(passwordHash, "hex"))) {
      return reply.code(401).type("text/html").send(page("Incorrect password. Please try again.", true));
    }
    return enter(reply, display, "/display/");
  });
  app.get<{ Params: { code: string } }>("/join/:code", async (request, reply) => {
    if ((invitations.get(request.params.code) ?? 0) <= Date.now()) {
      return reply.code(410).type("text/html").send(page("This QR code has expired. Scan the current code on the demo screen."));
    }
    return enter(reply, phone, "/phone/");
  });
  return {
    role,
    canUpgrade: (request: IncomingMessage) => request.headers.origin === origin && role(request) !== null,
    invite: (until: number) => {
      for (const [key, deadline] of invitations) if (deadline <= Date.now()) invitations.delete(key);
      const code = token();
      invitations.set(code, Math.min(until, expires));
      return `${origin}/join/${code}`;
    },
    endVisit: () => { invitations.clear(); phone = token(); },
  };
}
