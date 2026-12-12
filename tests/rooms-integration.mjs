import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const origin = "http://localhost";
const root = resolve("dist/server");
const files = readdirSync(root, { recursive: true }).filter(file => file !== "index.js" && /\.(js|mjs)$/.test(file));
const testOwnerToken = "a".repeat(64);
const mf = new Miniflare({
  modulesRoot: root,
  modules: ["index.js", ...files].map(path => ({ type: "ESModule", path: resolve(root, path) })),
  compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"], d1Databases: ["DB"],
  bindings: { ROOMS_ENABLED: "1", ROOMS_ACCOUNT_IDENTITY: "sites", DEVELOPER_OWNER_USERNAME: "qa-owner", SITE_BUILD_VERSION: "qa-test" },
});

function client(cookie = "", identity = "") {
  return async (query = "", body, status = 200) => {
    const headers = { cookie };
    // Dispatch directly to the Worker to model headers inserted by trusted Sites ingress.
    if (identity) Object.assign(headers, {
      "oai-authenticated-user-id": identity,
      "oai-authenticated-user-email": "verified-fixture@sites.test",
    });
    if (body) Object.assign(headers, { origin, "content-type": "application/json" });
    const res = await mf.dispatchFetch(origin + "/api/rooms" + query, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
    const payload = await res.json();
    assert.equal(res.status, status, JSON.stringify({ op: body?.op, query, payload }));
    const issued = res.headers.get("set-cookie");
    if (issued) {
      assert.match(issued, /HttpOnly.*Secure.*SameSite=Strict/);
      cookie = [cookie, issued.split(";")[0]].filter(Boolean).join("; ");
    }
    return payload;
  };
}

const create = (send, title, requestId = randomUUID(), status = 201) => send("", { op: "create", title, stack: 300, sb: 1, bb: 2, requestId }, status);
const get = (send, id, status) => send("?table=" + id, undefined, status);
const action = (send, room, op, args, status) => send("", { table: room.id, revision: room.revision, op, ...args }, status);
const join = (send, room, name, status) => send("", { op: "join", invite: room.invite, name, role: "Host" }, status);

try {
  const db = await mf.getD1Database("DB");
  const sql = readdirSync("drizzle").filter(name => name.endsWith(".sql")).sort().flatMap(name =>
    readFileSync("drizzle/" + name, "utf8").split(";").map(part => part.replaceAll("--> statement-breakpoint", "").trim()).filter(Boolean)
  );
  await db.batch(sql.map(statement => db.prepare(statement)));
  await db.prepare("INSERT INTO ledger VALUES(1,1,?,?,?,?)").bind('{"players":[],"rounds":[],"step":500}', "qa-owner", "fixture", "b".repeat(64)).run();
  await db.prepare("INSERT INTO admin_sessions VALUES(?,?)").bind(createHash("sha256").update(testOwnerToken).digest("hex"), 4102444800).run();
  const [hostA, hostB] = [client("", "owner-A"), client("", "owner-B")];
  const [p1, p2, p3, p4, p5, stranger] = Array.from({ length: 6 }, () => client());
  await create(stranger, "Anonymous", randomUUID(), 401);
  await Promise.all([hostA, hostB, p1, p2, p3, p4, p5, stranger].map(c => c("", { op: "session" })));
  const nonce = randomUUID();
  const [{ id: aId }, { id: bId }] = await Promise.all([create(hostA, "QA Table A", nonce), create(hostB, "QA Table B")]);
  assert.equal((await create(hostA, "QA Table A", nonce, 200)).id, aId);
  let a = await get(hostA, aId), b = await get(hostB, bId);
  assert.equal(a.role, "Host");
  assert.equal(b.role, "Host");
  const device2A = client("", "owner-A");
  const device2B = client("", "owner-B");
  assert.deepEqual((await device2A("?owned=1&owner=owner-B")).tables, [{ id: aId, title: "QA Table A" }]);
  assert.deepEqual((await device2B("?owned=1")).tables, [{ id: bId, title: "QA Table B" }]);
  assert.deepEqual((await client()("?owned=1")).tables, []);
  assert.equal((await get(device2A, aId)).role, "Host");
  assert.equal((await get(device2B, bId)).role, "Host");
  await get(device2A, bId, 404);
  await get(device2B, aId, 404);
  await action(device2A, b, "resetStats", { invite: b.invite, owner: "owner-B" }, 404);
  await action(device2A, b, "linkOwner", { invite: b.invite }, 404);
  await action(p1, b, "linkOwner", { invite: b.invite, account: "owner-B" }, 404);
  a = await action(device2A, a, "configure", { stack: 300, sb: 1, bb: 2 });
  assert.equal(a.role, "Host");
  await get(hostA, bId, 404);
  await get(hostB, aId, 404);
  await get(stranger, aId, 404);
  for (const op of ["configure","start","settle","resetStats","deleteReceipt","removePlayer"]) {
    await action(hostA, b, op, { role: "Host", host: true, name: "B1", receipt: "arbitrary" }, 404);
  }
  await join(p1, a, "A1");
  await join(p4, b, "B1");
  await join(p2, a, "A2");
  await join(p5, b, "B2");
  await join(p3, a, "A3");
  await join(stranger, a, "A1", 409);
  a = await get(hostA, aId);
  b = await get(hostB, bId);
  assert.deepEqual(a.members, ["A1", "A2", "A3"]);
  assert.deepEqual(b.members, ["B1", "B2"]);
  const playerRead = await get(p1, aId);
  assert.equal(playerRead.role, "Player");
  assert.equal(playerRead.invite, undefined);
  for (const op of ["configure","start","pause","settle","archive","resetStats","removePlayer"]) {
    await action(p1, a, op, { role: "Host", admin: true }, 404);
  }
  assert.equal((await get(hostB, bId)).revision, b.revision);
  await hostA("?system=1", undefined, 404);
  await p1("?system=1", undefined, 404);
  await stranger("", { table: aId, op: "grantDeveloper", role: "Developer" }, 404);

  const dev = client("__Host-circle-admin=" + testOwnerToken);
  const metrics = await dev("?system=1");
  assert.equal(metrics.tables, 2);
  assert.equal(metrics.version, "qa-test");
  assert.deepEqual(Object.keys(metrics).sort(), ["errors", "roles", "status", "tables", "version"]);
  assert.deepEqual(metrics.roles.map(row => [row.event, row.count]), [["developer_session_verified", 1], ["host_created", 2], ["player_joined", 5]]);
  await dev("?system=1");
  await get(dev, aId, 404);
  await action(dev, b, "resetStats", {}, 404);

  b = await action(hostB, b, "start");
  a = await action(device2A, a, "start");
  assert.equal(a.game.phase, "playing");
  assert.equal(b.game.phase, "playing");
  assert.equal(Object.hasOwn(a.game.seats[0], "code"), false);
  const bTurn = b.game.turn === 0 ? p4 : p5;
  b = await action(bTurn, b, "act", { move: "fold" });
  b = await action(hostB, b, "archive");
  assert.equal(b.receipts.length, 1);
  assert.equal(b.balances.reduce((sum, row) => sum + row.cents, 0), 0);
  const bBefore = await get(hostB, bId);

  // Advance A with a deliberately uneven, conserved local fixture.
  const row = await db.prepare("SELECT snapshot FROM game_rooms WHERE id=?").bind(aId).first();
  const state = JSON.parse(row.snapshot);
  Object.assign(state.game, { turn: 0, target: 300, increment: 300 });
  for (const [index, seat] of state.game.seats.entries()) {
    Object.assign(seat, { total: index === 2 ? 300 : 0, bet: index === 2 ? 300 : 0,
      bought: [100,200,300][index], initialBuy: [100,200,300][index],
      stack: [100,200,0][index], acted: index === 2 ? 300 : null });
  }
  await db.prepare("UPDATE game_rooms SET snapshot=?,revision=revision+1 WHERE id=?").bind(JSON.stringify(state), aId).run();

  const x = await get(p1, aId), y = await get(p2, aId);
  assert.equal(x.actions.due, 100);
  assert.equal(y.actions, null);
  assert.equal((await get(p1, aId)).game.hand, x.game.hand);
  await action(p2, y, "act", { move: "match", code: state.game.seats[0].code, seat: 0 }, 400);
  a = await action(p1, x, "act", { move: "match" });
  await action(p1, x, "act", { move: "match" }, 409);
  const yAfter = await get(p2, aId);
  assert.equal(yAfter.actions.due, 200);
  a = await action(p2, a, "act", { move: "match" });
  assert.equal(a.game.phase, "showdown");
  assert.deepEqual(a.pots.map(pot => [pot.amount, pot.refund]), [[300, null], [200, null], [100, 2]]);
  a = await action(hostA, a, "settle", { winnerNames: [["A1"], ["A2"]] });
  assert.deepEqual(a.game.seats.map(seat => seat.stack), [300, 200, 100]);
  assert.equal(a.balances.reduce((sum, row) => sum + row.cents, 0), 0);
  let after = await action(p1, a, "sitOut");
  assert.equal(after.game.seats[0].sittingOut, true);
  after = await action(p1, after, "resumeSeat");
  assert.equal(after.game.seats[0].sittingOut, false);
  after = await action(p1, after, "adjustChips", { chips: -50 });
  after = await action(p2, after, "adjustChips", { chips: 80 });
  assert.deepEqual(after.game.seats.map(seat => seat.stack), [300, 200, 100]);
  a = await action(hostA, after, "start");
  assert.deepEqual(a.game.seats.map(seat => seat.stack + seat.total), [250, 280, 100]);
  assert.deepEqual(a.balances, after.balances);
  await action(hostA, a, "resetStats", {}, 409);
  a = await action(hostA, a, "cancelHand");
  a = await action(hostA, a, "archive");
  assert.equal(a.receipts.length, 1);
  a = await action(hostA, a, "resetStats");
  assert.deepEqual([a.history, a.balances, a.receipts], [[], [], []]);
  assert.deepEqual(await get(hostB, bId), bBefore);
  a = await action(hostA, a, "removePlayer", { name: "A1" });
  await get(p1, aId, 404);
  const finalMetrics = await dev("?system=1");
  assert.equal(finalMetrics.roles.find(row => row.event === "developer_session_verified").count, 1);
  assert.equal(finalMetrics.roles.find(row => row.event === "player_removed").count, 1);
  assert.doesNotMatch(JSON.stringify(finalMetrics), /QA Table|A1|B1|cents|stack|receipt|invite/);
  await db.prepare("UPDATE ledger SET username=? WHERE id=1").bind("qa-other").run();
  await dev("?system=1", undefined, 404);
  await db.prepare("UPDATE ledger SET username=? WHERE id=1").bind("qa-owner").run();

  await db.prepare("ALTER TABLE game_rooms RENAME TO temporarily_unavailable").run();
  await get(hostA, aId, 500);
  await db.prepare("ALTER TABLE temporarily_unavailable RENAME TO game_rooms").run();
  const withError = await dev("?system=1");
  assert.equal(withError.errors.length, 1);
  assert.deepEqual(Object.keys(withError.errors[0]).sort(), ["at", "kind"]);
  assert.equal(withError.errors[0].kind, "room_read");
  assert.doesNotMatch(JSON.stringify(withError), /temporarily_unavailable|QA Table|A1|B1|cents|stack|receipt|invite/);
  const oldToken = "d".repeat(64), oldId = "e".repeat(32), oldInvite = "f".repeat(32);
  const oldHash = createHash("sha256").update(oldToken).digest("hex");
  const oldSnapshot = JSON.stringify({ title: "Legacy QA", members: {}, game: null, balances: [], receipts: [], options: { stack: 300, sb: 1, bb: 2 } });
  await db.prepare("INSERT INTO game_rooms(id,invite,host,revision,snapshot,mutation) VALUES(?,?,?,1,?,?)")
    .bind(oldId, oldInvite, oldHash, oldSnapshot, "legacy-fixture").run();
  const oldCookie = "__Host-circle-room=" + oldToken;
  const legacy = await get(client(oldCookie), oldId);
  assert.equal(legacy.needsOwnerLink, true);
  await action(client(oldCookie), legacy, "linkOwner", {}, 404);
  await action(device2B, legacy, "linkOwner", {}, 404);
  await action(client(oldCookie, "owner-A"), legacy, "linkOwner", { owner: "owner-B" });
  await get(client(oldCookie), oldId, 404);
  await get(device2B, oldId, 404);
  assert.equal((await get(device2A, oldId)).needsOwnerLink, false);
  assert.equal((await dev("?system=1")).roles.find(row => row.event === "host_account_linked").count, 1);
  console.log("PASS: account Host recovery on a fresh client, owned-room lists, cross-room denial, legacy linking and old-cookie revocation");
  console.log("PASS: scoped role matrix, two rooms, simulated unequal all-in and settlement, duplicate submit, Sit Out, next-hand virtual chips, scoped reset and audit redaction");
} finally {
  await mf.dispose();
}
