import { insertGuest, listGuests } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminRoutes } from "./admin";

let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});
beforeEach(async () => {
  await scratch.reset();
});

const TOKEN = "a-test-token-of-enough-length";
const address = `0x${"b".repeat(40)}`;
const calls: string[] = [];
const app = () =>
  adminRoutes({
    token: TOKEN,
    db: scratch.db,
    town: {
      view: () => ({ clock: { tick: 1, day: 1, minute: 400 }, residents: [], businesses: [], markets: [] }) as never,
      newcomers: () => [{ id: "ada", name: "Ada", job: "Barista", by: "Sid", leaving: false }],
      sendAway: async (id) => (calls.push(`away ${id}`), id === "ada" ? { ok: true } : { ok: false, reason: "only a newcomer" }),
      cancelMarket: async (id) => (calls.push(`cancel ${id}`), { ok: true }),
      renameVisitor: async (a, name) => (calls.push(`rename ${name}`), { ok: true }),
    },
    log: () => {},
  });

const post = (routes: ReturnType<typeof app>, path: string, body: unknown, token = TOKEN) =>
  routes.request(path, { method: "POST", headers: { "x-admin-token": token, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("admin routes", () => {
  it("answer only to the token, and slow down someone guessing", async () => {
    const routes = app();
    // The page's own address is not guarded here: the server serves it to anyone.
    expect((await routes.request("/admin")).status).toBe(404);
    expect((await routes.request("/admin/state")).status).toBe(401);
    expect((await post(routes, "/admin/send-away", { residentId: "ada" }, "nope")).status).toBe(401);
    for (let i = 0; i < 12; i++) await routes.request("/admin/state", { headers: { "x-admin-token": "guess" } });
    expect((await routes.request("/admin/state", { headers: { "x-admin-token": "guess" } })).status).toBe(429);
    expect((await routes.request("/admin/state", { headers: { "x-admin-token": TOKEN } })).status).toBe(200);
  });

  it("send newcomers away, call off markets and rename visitors", async () => {
    calls.length = 0;
    const routes = app();
    await insertGuest(scratch.db, { address, name: "Rude", ip: "1.1.1.1" });
    expect((await post(routes, "/admin/send-away", { residentId: "ada" })).status).toBe(200);
    expect((await post(routes, "/admin/send-away", { residentId: "mara" })).status).toBe(409);
    expect((await post(routes, "/admin/cancel-market", { marketId: "m-3" })).status).toBe(200);
    expect((await post(routes, "/admin/rename", { address, name: "x" })).status).toBe(400);
    expect((await post(routes, "/admin/rename", { address: `0x${"c".repeat(40)}`, name: "Kind" })).status).toBe(404);
    expect((await post(routes, "/admin/rename", { address, name: "Kind" })).status).toBe(200);
    expect((await listGuests(scratch.db))[0]?.name).toBe("Kind");
    expect(calls).toEqual(["away ada", "away mara", "cancel m-3", "rename Kind"]);
  });
});
