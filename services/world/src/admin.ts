import { listGuests, renameGuest, type Db } from "@oddsville/db";
import { checkName } from "@oddsville/shared";
import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { visitorOf } from "./ask/demo";
import { createRateLimit } from "./ask/limit";
import type { Town } from "./town";

/** Anything shorter is too easy to guess, so the admin routes stay off. */
export const MIN_TOKEN = 16;
const HOUR_MS = 60 * 60 * 1000;

const SendAway = z.object({ residentId: z.string().min(1).max(40) });
const Cancel = z.object({ marketId: z.string().min(1).max(40) });
const Rename = z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), name: z.string() });

type Options = {
  token: string;
  db: Db;
  town: Pick<Town, "view" | "newcomers" | "sendAway" | "cancelMarket" | "renameVisitor">;
  log: (message: string) => void;
  now?: () => number;
};

const digest = (text: string) => createHash("sha256").update(text).digest();

/** The town's few moderation tools, behind one secret: `/admin/*`. */
export function adminRoutes({ token, db, town, log, now = Date.now }: Options) {
  const wrong = createRateLimit({ perVisitor: 10, overall: 200, windowMs: HOUR_MS, now });
  const expected = digest(token);
  const app = new Hono();

  app.use("/admin/*", async (c, next) => {
    // The pattern also matches the page itself, which anyone may load: it holds nothing until given the token.
    if (/\/admin\/?$/.test(c.req.path)) return next();
    const given = c.req.header("x-admin-token") ?? "";
    if (timingSafeEqual(digest(given), expected)) return next();
    if (!wrong(visitorOf(c))) return c.json({ error: "Too many wrong tries. Wait an hour." }, 429);
    return c.json({ error: "Wrong admin token." }, 401);
  });

  app.get("/admin/state", async (c) =>
    c.json({
      newcomers: town.newcomers(),
      markets: town
        .view()
        .markets.filter((m) => m.status === "open" && m.suggestedBy)
        .map((m) => ({ id: m.id, question: m.question, by: m.suggestedBy?.name ?? "" })),
      visitors: (await listGuests(db)).map(({ address, name }) => ({ address, name })),
    }),
  );

  const body = async <T>(request: { json: () => Promise<unknown> }, schema: z.ZodType<T>) =>
    schema.safeParse(await request.json().catch(() => null));

  app.post("/admin/send-away", async (c) => {
    const input = await body(c.req, SendAway);
    if (!input.success) return c.json({ error: "Send a residentId." }, 400);
    const done = await town.sendAway(input.data.residentId);
    if (!done.ok) return c.json({ error: done.reason }, 409);
    log(`admin: sent ${input.data.residentId} away`);
    return c.json({ ok: true });
  });

  app.post("/admin/cancel-market", async (c) => {
    const input = await body(c.req, Cancel);
    if (!input.success) return c.json({ error: "Send a marketId." }, 400);
    const done = await town.cancelMarket(input.data.marketId);
    if (!done.ok) return c.json({ error: done.reason }, 409);
    log(`admin: cancelled ${input.data.marketId}`);
    return c.json({ ok: true });
  });

  app.post("/admin/rename", async (c) => {
    const input = await body(c.req, Rename);
    if (!input.success) return c.json({ error: "Send an address and a name." }, 400);
    const checked = checkName(input.data.name);
    if (!checked.ok) return c.json({ error: checked.reason }, 400);
    const address = input.data.address.toLowerCase();
    if (!(await listGuests(db)).some((g) => g.address === address)) return c.json({ error: "No such visitor." }, 404);
    await renameGuest(db, address, checked.name);
    const done = await town.renameVisitor(address, checked.name);
    if (!done.ok) return c.json({ error: done.reason }, 409);
    log(`admin: renamed ${address} to ${checked.name}`);
    return c.json({ ok: true });
  });

  return app;
}
