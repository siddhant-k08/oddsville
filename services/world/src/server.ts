import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import type { ServerMessage, Snapshot } from "@oddsville/shared";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";

const PING_MS = 30_000;
const MAX_BACKLOG = 1_000_000;

/** Hosts end TLS at their proxy; links we hand out should still say https. */
function asSeenByCaller(request: Request): Request {
  if (request.headers.get("x-forwarded-proto") !== "https") return request;
  return new Request(request.url.replace(/^http:/, "https:"), request);
}

type Options = {
  port: number;
  snapshot: () => Promise<Snapshot>;
  health: () => Promise<{ ok: boolean }>;
  /** Adds further routes, such as the paid ones. */
  mount?: (app: Hono) => void;
  /** A folder with the built web app, served at the root. */
  web?: string;
};

const YEAR = "public, max-age=31536000, immutable";
const HOUR = "public, max-age=3600";

/** HTTP for the snapshot and health, plus a websocket at /ws that pushes every change. */
export async function startServer({ port, snapshot, health, mount, web }: Options) {
  const app = new Hono();
  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST"],
      allowHeaders: ["content-type", "payment-signature", "x-payment", "x-guest-token"],
      // A paying page has to read the price and the receipt of payment.
      exposeHeaders: ["payment-required", "payment-response"],
    }),
  );
  app.use("*", compress());
  if (!web) app.get("/", (c) => c.json({ name: "oddsville world", health: "/health", snapshot: "/snapshot" }));
  app.get("/health", async (c) => {
    const report = await health();
    return c.json(report, report.ok ? 200 : 503);
  });
  app.get("/snapshot", async (c) => c.json(await snapshot()));
  mount?.(app);
  if (web) {
    // The moderation page is the same web app; it picks its screen from the address.
    app.get("/admin", serveStatic({ root: web, path: "index.html", onFound: (_path, c) => c.header("cache-control", "no-cache") }));
    app.use(
      "/*",
      serveStatic({
        root: web,
        // Built files carry a hash in their name, so they never change; the page itself does.
        onFound: (path, c) => c.header("cache-control", /[\\/]assets[\\/]/.test(path) ? YEAR : path.endsWith(".html") ? "no-cache" : HOUR),
      }),
    );
  }

  const { server, boundPort } = await new Promise<{ server: Server; boundPort: number }>((done, fail) => {
    const handle = (request: Request, env: unknown) => app.fetch(asSeenByCaller(request), env as object);
    const listening = serve({ fetch: handle, port }, (info) =>
      done({ server: listening as Server, boundPort: info.port }),
    );
    listening.on("error", fail);
  });

  const sockets = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });
  const listeners = new Set<WebSocket>();
  const answered = new WeakSet<WebSocket>();
  const send = (socket: WebSocket, message: ServerMessage) => socket.send(JSON.stringify(message));

  sockets.on("connection", (socket) => {
    answered.add(socket);
    socket.on("pong", () => answered.add(socket));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => listeners.delete(socket));
    snapshot()
      .then((current) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        send(socket, { type: "snapshot", snapshot: current });
        // Joins the broadcast only now, so the snapshot always arrives first.
        listeners.add(socket);
      })
      .catch(() => socket.terminate());
  });

  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!answered.has(socket)) {
        socket.terminate();
        continue;
      }
      answered.delete(socket);
      socket.ping();
    }
  }, PING_MS);

  return {
    port: boundPort,
    broadcast(message: ServerMessage) {
      for (const socket of listeners) {
        if (socket.bufferedAmount > MAX_BACKLOG) socket.terminate();
        else if (socket.readyState === WebSocket.OPEN) send(socket, message);
      }
    },
    async close() {
      clearInterval(heartbeat);
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
