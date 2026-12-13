import assert from "node:assert/strict";
import { createHash, randomUUID, generateKeyPairSync, sign, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import { encodeCBOR } from "@levischuck/tiny-cbor";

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

function authenticator() {
  const hostName = new URL(origin).hostname;
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(32);
  const coded = id.toString('base64url');
  let counter = 0;
  const hash = data => createHash('sha256').update(data).digest();
  const client = (type, challenge, actualOrigin) => Buffer.from(JSON.stringify({ type, challenge, origin: actualOrigin }));
  const authData = flags => {
    const bytes = Buffer.alloc(37);
    hash(hostName).copy(bytes);
    bytes[32] = flags;
    bytes.writeUInt32BE(counter, 33);
    return bytes;
  };
  return {
    registration(options) {
      const key = encodeCBOR(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const size = Buffer.alloc(2);
      size.writeUInt16BE(id.length);
      const attestation = encodeCBOR(new Map([
        ['fmt', 'none'], ['attStmt', new Map()],
        ['authData', Buffer.concat([authData(0x45), Buffer.alloc(16), size, id, key])],
      ]));
      return { id: coded, rawId: coded, type: 'public-key', clientExtensionResults: {},
        response: {
          clientDataJSON: client('webauthn.create', options.challenge, origin).toString('base64url'),
          attestationObject: Buffer.from(attestation).toString('base64url'), transports: ['internal'],
        } };
    },
    assertion(options, actualOrigin = origin) {
      counter += 1;
      const data = authData(0x05);
      const clientData = client('webauthn.get', options.challenge, actualOrigin);
      const signature = sign('sha256', Buffer.concat([data, hash(clientData)]), privateKey);
      return { id: coded, rawId: coded, type: 'public-key', clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString('base64url'),
          authenticatorData: data.toString('base64url'), signature: signature.toString('base64url'),
        } };
    },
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
  const [{ id: aId }, { id: bId }] = await Promise.all([hostA("", { op: "create", title: "QA Table A", requestId: nonce, stack: 300, sb: 1, bb: 2, blindMinutes: 5 }, 201), create(hostB, "QA Table B")]);
  assert.equal((await create(hostA, "QA Table A", nonce, 200)).id, aId);
  let a = await get(hostA, aId), b = await get(hostB, bId);
  assert.match(a.invite, /^[A-Z][0-9][A-Z][0-9][A-Z][0-9]$/);
  assert.notEqual(a.invite, b.invite);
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
  a = await action(hostA, a, "pause");
  assert.equal(a.clock.startedAt, undefined);
  assert.equal((await get(hostA, aId)).clock.elapsed, a.clock.elapsed);
  a = await action(hostA, a, "resume");
  assert.ok(a.clock.startedAt <= Date.now());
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
  await action(p2, y, "sitOut");
  a = await action(p1, x, "act", { move: "match", turnToken: x.turnToken });
  await action(p1, x, "act", { move: "match", turnToken: x.turnToken }, 409);
  const yAfter = await get(p2, aId);
  assert.equal(yAfter.actions.due, 200);
  a = await action(p2, a, "act", { move: "match" });
  assert.equal(a.game.phase, "showdown");
  assert.deepEqual(a.pots.map(pot => [pot.amount, pot.refund]), [[300, null], [200, null], [100, 2]]);
  a = await action(hostA, a, "settle", { winnerNames: [["A1"], ["A2"]] });
  assert.deepEqual(a.game.seats.map(seat => seat.stack), [300, 200, 100]);
  assert.equal(a.balances.reduce((sum, row) => sum + row.cents, 0), 0);
  assert.equal(a.canUndo, true);
  assert.equal((await get(p1, aId)).canUndo, false);
  await action(p1, a, "undoResult", {}, 404);
  a = await action(hostA, a, "undoResult");
  assert.equal(a.game.phase, "showdown");
  a = await action(hostA, a, "settle", { winnerNames: [["A1"], ["A2"]] });
  assert.deepEqual(a.game.seats.map(seat => seat.stack), [300, 200, 100]);
  assert.equal(a.clock.minutes, 5);
  assert.equal(a.clock.startedAt, undefined);
  assert.ok(a.clock.elapsed >= 0);
  assert.deepEqual(a.history.at(-1).participants.sort(), ["A1", "A2", "A3"]);
  let after = await action(p1, a, "sitOut");
  assert.equal(after.game.seats[0].sittingOut, true);
  after = await action(p1, after, "resumeSeat");
  assert.equal(after.game.seats[0].sittingOut, false);
  after = await action(p1, after, "adjustChips", { chips: -50 });
  after = await action(p2, after, "adjustChips", { chips: 80 });
  assert.deepEqual(after.game.seats.map(seat => seat.stack), [300, 200, 100]);
  const currentSnapshot = await db.prepare("SELECT snapshot FROM game_rooms WHERE id=?").bind(aId).first();
  const advanced = JSON.parse(currentSnapshot.snapshot);
  advanced.clock.elapsed = 301_000;
  await db.prepare("UPDATE game_rooms SET snapshot=? WHERE id=?").bind(JSON.stringify(advanced), aId).run();
  a = await action(hostA, after, "start");
  assert.deepEqual([a.game.sb, a.game.bb], [2, 4]);
  assert.deepEqual(a.game.seats.map(seat => seat.stack + seat.total), [250, 280, 100]);
  assert.equal(after.canViewStats, false);
  assert.deepEqual(after.balances, []);
  assert.equal(a.canViewStats, true);
  await action(hostA, a, "resetStats", {}, 409);
  a = await action(hostA, a, "cancelHand");
  a = await action(hostA, a, "archive");
  assert.equal(a.receipts.length, 1);
  assert.equal(a.clock.startedAt, undefined);
  const closed = a.receipts[0].receipt;
  assert.equal(closed.history[0].pots.filter(pot => pot.winners).reduce((sum, pot) => sum + pot.amount, 0), 500);
  assert.equal(closed.players.reduce((sum, seat) => sum + seat.stack + seat.cashedOut - seat.bought, 0), 0);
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
  const legacyPlayer = client();
  await legacyPlayer("", { op: "session" });
  assert.equal((await join(legacyPlayer, { invite: oldInvite.toUpperCase() }, "Legacy Player")).id, oldId);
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
  function passkeyClient(identity) {
    const cookies = new Map();
    return async (op, credential, status = 200, query = "") => {
      const headers = new Headers({ origin, "content-type": "application/json", cookie: [...cookies].map(([name, value]) => name + "=" + value).join("; ") });
      if (identity) {
        headers.set("oai-authenticated-user-id", identity);
        headers.set("oai-authenticated-user-email", "verified-fixture@sites.test");
      }
      const res = await mf.dispatchFetch(origin + "/api/rooms" + query, {
        method: op ? "POST" : "GET", headers, body: op && JSON.stringify({ op, credential }),
      });
      for (const line of res.headers.getSetCookie()) {
        const [name, value] = line.split(";")[0].split("=");
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
      const result = await res.json();
      assert.equal(res.status, status, JSON.stringify(result));
      return result;
    };
  }
  const device = authenticator();
  const currentHost = passkeyClient("owner-A");
  const register = await currentHost("passkey/register-options");
  await currentHost("passkey/register-finish", device.registration(register));
  const passkeyHost = passkeyClient();
  const wrong = await passkeyHost("passkey/login-options");
  await passkeyHost("passkey/login-finish", device.assertion(wrong, "https://other.example"), 400);
  const login = await passkeyHost("passkey/login-options");
  const assertion = device.assertion(login);
  await passkeyHost("passkey/login-finish", assertion);
  await passkeyHost("passkey/login-finish", assertion, 400);
  assert.ok((await passkeyHost(undefined, undefined, 200, "?owned=1")).tables.some(table => table.id === aId));
  await passkeyHost(undefined, undefined, 404, "?table=" + bId);
  await passkeyHost("passkey/signout");
  assert.equal((await passkeyHost(undefined, undefined, 200, "?owned=1")).signedIn, false);
  const savedProfile = { sound: false, table: "midnight", chips: "contrast", avatar: "heart" };
  await hostA("", { op: "saveProfile", profile: { ...savedProfile, chipsBalance: 500 } });
  assert.deepEqual((await device2A("?owned=1")).profile, savedProfile);
  assert.notDeepEqual((await device2B("?owned=1")).profile, savedProfile);
  await stranger("", { op: "saveProfile", profile: savedProfile }, 401);
  await hostA("", { op: "saveProfile", profile: { ...savedProfile, table: "unknown" } }, 400);
  const googleUnavailable = await mf.dispatchFetch(origin + "/api/rooms/google");
  assert.equal(googleUnavailable.status, 503);
  const standalone = passkeyClient();
  const ownDevice = authenticator();
  const standaloneOptions = await standalone("passkey/register-options");
  await standalone("passkey/register-finish", ownDevice.registration(standaloneOptions));
  assert.deepEqual((await standalone(undefined, undefined, 200, "?owned=1")).tables, []);
  const { id: gateId } = await hostA("", {
    op: "create", title: "Gate", stack: 300, sb: 1, bb: 2,
    requestId: randomUUID(), blindMinutes: 5, blindGrowth: 50,
  }, 201);
  let gate = await get(hostA, gateId);
  gate = await action(hostA, gate, "setEntry", { entry: "approval" });
  const applicant = client(), newDevice = client(), third = client(), fourth = client();
  await Promise.all([applicant, newDevice, third, fourth].map(send => send("", { op: "session" })));
  const initialRequest = (await join(applicant, gate, "Guest QA", 202)).pending;
  const status = (send, pending) => send("", { op: "joinStatus", ...pending });
  assert.deepEqual(await status(applicant, initialRequest), { status: "pending" });
  assert.deepEqual(await status(third, initialRequest), { status: "unavailable" });
  await get(applicant, gateId, 404);
  gate = await get(hostA, gateId);
  gate = await action(hostA, gate, "rejectJoin", { id: initialRequest.id });
  assert.deepEqual(await status(applicant, initialRequest), { status: "rejected" });
  assert.deepEqual(await status(applicant, initialRequest), { status: "rejected" });
  assert.deepEqual((await get(hostA, gateId)).pending, []);
  const beforeRotate = (await join(applicant, gate, "Guest QA", 202)).pending;
  gate = await action(hostA, await get(hostA, gateId), "rotateInvite");
  assert.deepEqual(await status(applicant, beforeRotate), { status: "unavailable" });
  const finalRequest = (await join(applicant, gate, "Guest QA", 202)).pending;
  gate = await action(hostA, await get(hostA, gateId), "approveJoin", { id: finalRequest.id });
  gate = await action(hostA, gate, "rotateInvite");
  assert.deepEqual(await status(applicant, finalRequest), { status: "approved", id: gateId });
  assert.equal((await join(applicant, gate, "Guest QA")).id, gateId);
  const seat = await get(applicant, gateId);
  assert.deepEqual(await applicant(`?table=${gateId}&since=${seat.revision}&role=Player&stats=false`), { unchanged: true, revision: seat.revision });
  await action(applicant, seat, "issueRecovery", { name: "Guest QA" }, 404);
  gate = await action(hostA, gate, "issueRecovery", { name: "Guest QA" });
  const recovery = gate.recoveryCode;
  assert.match(recovery, /^[a-f0-9]{32}\.[a-f0-9]{48}$/);
  assert.equal((await get(hostA, gateId)).recoveryCode, undefined);
  assert.equal((await newDevice("", { op: "recoverMember", recovery })).id, gateId);
  assert.equal((await get(newDevice, gateId)).seat, "Guest QA");
  await applicant(`?table=${gateId}&since=${seat.revision}&role=Player`, undefined, 404);
  await applicant("", { op: "recoverMember", recovery }, 404);
  gate = await get(hostA, gateId);
  gate = await action(hostA, gate, "setEntry", { entry: "locked" });
  await join(third, gate, "Third", 409);
  const oldCode = gate.invite;
  gate = await action(hostA, gate, "rotateInvite");
  assert.notEqual(gate.invite, oldCode);
  await join(third, { invite: oldCode }, "Third", 404);
  gate = await action(hostA, gate, "setEntry", { entry: "open" });
  await Promise.all([join(third, gate, "Third"), join(fourth, gate, "Fourth")]);
  assert.deepEqual((await get(hostA, gateId)).members.sort(), ["Fourth", "Guest QA", "Third"]);
  gate = await action(hostA, await get(hostA, gateId), "start");
  gate = await action(hostA, gate, "pause");
  const clockFixture = await db.prepare("SELECT snapshot FROM game_rooms WHERE id=?").bind(gateId).first();
  const clockState = JSON.parse(clockFixture.snapshot);
  clockState.clock.elapsed = 301_000;
  await db.prepare("UPDATE game_rooms SET snapshot=? WHERE id=?").bind(JSON.stringify(clockState), gateId).run();
  gate = await get(hostA, gateId);
  assert.equal(gate.clock.startedAt, undefined);
  assert.deepEqual([gate.game.sb, gate.game.bb], [1, 2]);
  gate = await action(hostA, gate, "cancelHand");
  gate = await action(hostA, gate, "start");
  assert.deepEqual([gate.game.sb, gate.game.bb], [2, 3]);
  const guestProjection = await get(newDevice, gateId);
  assert.equal(guestProjection.canViewStats, false);
  assert.deepEqual([guestProjection.history, guestProjection.balances, guestProjection.receipts], [[], [], []]);
  const memberToken = "c".repeat(64);
  const rowForStats = await db.prepare("SELECT snapshot FROM game_rooms WHERE id=?").bind(gateId).first();
  const statsState = JSON.parse(rowForStats.snapshot);
  const memberHash = Object.keys(statsState.members)[0];
  statsState.members[createHash("sha256").update(memberToken).digest("hex")] = statsState.members[memberHash];
  delete statsState.members[memberHash];
  await db.prepare("UPDATE game_rooms SET snapshot=?,revision=revision+1 WHERE id=?").bind(JSON.stringify(statsState), gateId).run();
  const signedPlayer = client("__Host-circle-room=" + memberToken, "qa-stats-player");
  assert.equal((await get(signedPlayer, gateId)).canViewStats, true);
  assert.ok((await signedPlayer("?owned=1&statsRooms=1")).tables.some(table => table.id === gateId));
  assert.deepEqual((await client("", "qa-unrelated")("?owned=1&statsRooms=1")).tables, []);
  const adminViewer = await mf.dispatchFetch(origin + "/api/ledger", { method: "POST", headers: {
    origin, "content-type": "application/json", cookie: "__Host-circle-admin=" + testOwnerToken,
  }, body: JSON.stringify({ action: "viewer", key: "b".repeat(64) }) });
  assert.equal(adminViewer.status, 200);
  assert.doesNotMatch(adminViewer.headers.get("set-cookie"), /circle-admin/);
  assert.ok(await db.prepare("SELECT 1 FROM admin_sessions WHERE token=?").bind(createHash("sha256").update(testOwnerToken).digest("hex")).first());
  console.log("PASS: approval, locking, rotating invites, simultaneous joins, single-use recovery, polling authorization and admin viewer continuity");
  await db.prepare("DELETE FROM room_join_limits").run();
  for (let attempt = 0; attempt < 30; attempt += 1) await join(stranger, { invite: "A0A0A0" }, "No match", 404);
  await join(stranger, { invite: "A0A0A0" }, "No match", 429);
  const archivedRoom = await get(hostB, bId);
  const returningGuest = await get(p4, bId);
  const nextRound = await action(hostB, archivedRoom, "start");
  assert.equal(nextRound.game.phase, "playing");
  assert.equal(nextRound.invite, archivedRoom.invite);
  assert.deepEqual(nextRound.members, archivedRoom.members);
  assert.equal((await get(p4, bId)).seat, returningGuest.seat);
  assert.deepEqual(nextRound.receipts, archivedRoom.receipts);
  const viewer = client();
  await db.prepare("DELETE FROM room_join_limits").run();
  await viewer("", { op: "watch", invite: nextRound.invite }, 403);
  const watching = await action(hostB, nextRound, "setWatching", { enabled: true });
  assert.equal((await viewer("", { op: "watch", invite: watching.invite })).id, bId);
  const publicView = await get(viewer, bId);
  assert.equal(publicView.role, "Spectator");
  assert.equal(publicView.actions, null);
  assert.equal(publicView.invite, undefined);
  assert.equal(publicView.game.seats[0].netCents, undefined);
  assert.deepEqual(publicView.receipts, []);
  await action(viewer, publicView, "act", { move: "fold" }, 404);
  const rotated = await action(hostB, watching, "rotateInvite");
  await get(viewer, bId, 404);
  await viewer("", { op: "watch", invite: rotated.invite });
  await action(hostB, rotated, "setWatching", { enabled: false });
  await get(viewer, bId, 404);
  await hostA("", { op: "saveProfile", profile: { sound: true, avatar: "frost", table: "wine", chips: "winter" } });
  const soundSaved = await hostA("", { op: "saveSound", sound: false });
  assert.deepEqual(soundSaved.profile, { sound: false, avatar: "frost", table: "wine", chips: "winter" });
  assert.deepEqual((await hostA("?owned=1")).profile, soundSaved.profile);
  await viewer("", { op: "saveSound", sound: false }, 401);
  const signature = { felt: "signature", chips: "black-gold", crest: true };
  let themed = await action(hostB, await get(hostB, bId), "setRoomLook", { look: signature });
  assert.deepEqual((await get(p4, bId)).look, signature);
  assert.deepEqual(await viewer("", { op: "inviteLook", invite: themed.invite, intent: "join" }), { look: signature });
  await viewer("", { op: "inviteLook", invite: themed.invite, intent: "watch" }, 404);
  themed = await action(hostB, themed, "setWatching", { enabled: true });
  assert.deepEqual(await viewer("", { op: "inviteLook", invite: themed.invite, intent: "watch" }), { look: signature });
  await action(p4, themed, "setRoomLook", { look: { ...signature, crest: false } }, 404);
  themed = await action(hostB, themed, "cancelHand");
  themed = await action(hostB, themed, "archive");
  assert.deepEqual(themed.receipts[0].look, signature);
  assert.equal(themed.receipts[1].look, undefined);
  await signedPlayer("", { op: "saveProfile", profile: { sound: false, table: "wine", chips: "signature-ceramic", avatar: "frost", frame: "crescent" } });
  const styledPlayer = await action(signedPlayer, await get(signedPlayer, gateId), "equipSeat");
  assert.deepEqual((await get(hostA, gateId)).seatLooks[styledPlayer.seat], { avatar: "frost", frame: "crescent" });
  assert.equal((await get(hostA, gateId)).look, undefined);
  console.log("PASS: shared theme, invite preview, receipt snapshot and personal frame scope");
  console.log("PASS: opt-in spectator, read-only projection, rotation and Host revocation");
  console.log("PASS: six-character invites, case-insensitive legacy invites and attempt limit");
  console.log("PASS: real Passkey signatures, Host ownership continuity, standalone registration, replay, origin and sign-out");
  console.log("PASS: account Host recovery on a fresh client, owned-room lists, cross-room denial, legacy linking and old-cookie revocation");
  console.log("PASS: scoped role matrix, two rooms, simulated unequal all-in and settlement, duplicate submit, Sit Out, next-hand virtual chips, scoped reset, archive, blind timer, Undo and audit redaction");
} finally {
  await mf.dispose();
}
