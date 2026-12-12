import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';

const sessionCookie = '__Host-wong-auth';
const challengeCookie = '__Host-wong-challenge';
const challengeMs = 5 * 60 * 1000;
const sessionMs = 30 * 86400 * 1000;
const encoder = new TextEncoder();

const toBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0));
const digest = async secret => toBase64(await crypto.subtle.digest('SHA-256', encoder.encode(secret)));
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');

function getCookie(request, key) {
  const value = request.headers.get('Cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(key + '='))?.slice(key.length + 1);
  return /^[a-f0-9]{64}$/.test(value ?? '') ? value : null;
}

function withCookie(response, key, value, seconds) {
  response.headers.append('Set-Cookie', `${key}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`);
  return response;
}

export async function passkeyOwner(db, request, now) {
  const token = getCookie(request, sessionCookie);
  if (!token) return null;
  const row = await db.prepare('SELECT owner FROM passkey_sessions WHERE id = ? AND expires > ?')
    .bind(await digest(token), now).first();
  return row?.owner ?? null;
}

export async function hasPasskey(db, owner) {
  if (!owner) return false;
  return !!await db.prepare('SELECT 1 AS found FROM passkey_credentials WHERE owner = ? LIMIT 1').bind(owner).first();
}

export async function passkeyRequest({ db, request, url, owner, body, now, json, requireValue }) {
  const operation = body.op.slice('passkey/'.length);
  if (operation === 'signout') {
    const token = getCookie(request, sessionCookie);
    if (token) await db.prepare('DELETE FROM passkey_sessions WHERE id = ?').bind(await digest(token)).run();
    return withCookie(json({ ok: true }), sessionCookie, '', 0);
  }

  const register = operation === 'register-options' || operation === 'register-finish';
  const ceremony = register ? 'registration' : 'authentication';
  requireValue(register || ['login-options', 'login-finish'].includes(operation), 404, 'ไม่พบหน้าที่ขอ');

  if (operation.endsWith('-options')) {
    const previous = getCookie(request, challengeCookie);
    if (previous) await db.prepare('DELETE FROM passkey_challenges WHERE id = ?').bind(await digest(previous)).run();
    await db.prepare('DELETE FROM passkey_challenges WHERE expires <= ?').bind(now).run();
    const registrationOwner = register ? owner ?? 'passkey:' + crypto.randomUUID() : null;
    const credentials = owner && register ?
      (await db.prepare('SELECT id FROM passkey_credentials WHERE owner = ? LIMIT 16').bind(owner).all()).results : [];
    requireValue(credentials.length < 16, 409, 'บัญชีนี้มี Passkey ครบจำนวนแล้ว');
    const options = register ? await generateRegistrationOptions({
      rpName: 'วงไพ่ Poker',
      rpID: url.hostname,
      userID: new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(registrationOwner))),
      userName: 'Poker Host ' + registrationOwner.slice(-8),
      userDisplayName: 'Host · วงไพ่ Poker',
      attestationType: 'none',
      supportedAlgorithmIDs: [-7, -257],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: credentials,
    }) : await generateAuthenticationOptions({ rpID: url.hostname, userVerification: 'required' });
    const token = random();
    await db.prepare('INSERT INTO passkey_challenges (id, challenge, ceremony, owner, actor, expires) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await digest(token), options.challenge, ceremony, registrationOwner, owner, now + challengeMs).run();
    return withCookie(json(options), challengeCookie, token, challengeMs / 1000);
  }

  const pending = getCookie(request, challengeCookie);
  requireValue(pending, 400, 'เริ่มใช้ Passkey ใหม่อีกครั้ง');
  const challenge = await db.prepare('DELETE FROM passkey_challenges WHERE id = ? AND ceremony = ? AND expires > ? RETURNING challenge, owner, actor')
    .bind(await digest(pending), ceremony, now).first();
  requireValue(challenge, 400, 'คำขอหมดอายุ กรุณาเริ่มใหม่');
  requireValue(body.credential && typeof body.credential.id === 'string', 400, 'ข้อมูล Passkey ไม่ครบ');
  const verifyOptions = {
    response: body.credential, expectedChallenge: challenge.challenge,
    expectedOrigin: url.origin, expectedRPID: url.hostname, requireUserVerification: true,
  };
  const failure = 'ยืนยัน Passkey ไม่สำเร็จ กรุณาลองอีกครั้ง';
  let authenticated;
  if (register) {
    requireValue(challenge.actor === owner, 403, failure);
    const result = await verifyRegistrationResponse(verifyOptions).catch(() => null);
    requireValue(result?.verified, 400, failure);
    const { id, publicKey, counter, transports } = result.registrationInfo.credential;
    const inserted = await db.prepare('INSERT INTO passkey_credentials (id, owner, public_key, counter, transports) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, challenge.owner, toBase64(publicKey), counter, JSON.stringify(transports ?? [])).run();
    requireValue(inserted.meta.changes === 1, 409, 'Passkey นี้ถูกเพิ่มแล้ว');
    authenticated = challenge.owner;
  } else {
    const saved = await db.prepare('SELECT * FROM passkey_credentials WHERE id = ?').bind(body.credential.id).first();
    requireValue(saved && (!owner || saved.owner === owner), 400, failure);
    const result = await verifyAuthenticationResponse({
      ...verifyOptions, credential: { id: saved.id, publicKey: fromBase64(saved.public_key), counter: saved.counter, transports: JSON.parse(saved.transports) },
    }).catch(() => null);
    requireValue(result?.verified, 400, failure);
    const updated = await db.prepare('UPDATE passkey_credentials SET counter = ? WHERE id = ? AND counter = ?')
      .bind(result.authenticationInfo.newCounter, saved.id, saved.counter).run();
    requireValue(updated.meta.changes === 1, 409, 'กรุณาลองลงชื่อเข้าใช้อีกครั้ง');
    authenticated = saved.owner;
  }

  return withCookie(await issueRoomSession(db, request, authenticated, now, json({ ok: true })), challengeCookie, '', 0);
}

export async function issueRoomSession(db, request, authenticated, now, response) {
  const current = getCookie(request, sessionCookie);
  if (current) await db.prepare('DELETE FROM passkey_sessions WHERE id = ?').bind(await digest(current)).run();
  await db.prepare('DELETE FROM passkey_sessions WHERE expires <= ?').bind(now).run();
  const token = random();
  await db.prepare('INSERT INTO passkey_sessions (id, owner, expires) VALUES (?, ?, ?)')
    .bind(await digest(token), authenticated, now + sessionMs).run();
  return withCookie(response, sessionCookie, token, sessionMs / 1000);
}
