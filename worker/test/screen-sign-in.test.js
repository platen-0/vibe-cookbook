import assert from 'node:assert/strict';
import test from 'node:test';

import worker, { ScreenSignIns, createScreenToken, normalizeScreenCode } from '../src/index.js';

const PROJECT = 'vibe-cookbook';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());
const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const newKeys = () =>
  crypto.subtle.generateKey(
    { ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify']
  );

// Stand-ins for Google's sign-in keys and for the screen signer; made fresh for each run.
const googleKeys = await newKeys();
const signerKeys = await newKeys();
const googleJwk = { ...(await crypto.subtle.exportKey('jwk', googleKeys.publicKey)), kid: 'test' };
const signerPem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(
  await crypto.subtle.exportKey('pkcs8', signerKeys.privateKey)
).toString('base64')}\n-----END PRIVATE KEY-----\n`;
globalThis.fetch = async (url) => {
  assert.match(String(url), /securetoken@system/);
  return Response.json({ keys: [googleJwk] });
};

async function phoneToken(uid, extra = {}) {
  const now = Math.floor(Date.now() / 1_000);
  const unsigned = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: uid,
    iat: now,
    exp: now + 600,
    email: `${uid}@example.com`,
    email_verified: true,
    ...extra
  })}`;
  const signature = await crypto.subtle.sign(rsa, googleKeys.privateKey, Buffer.from(unsigned));
  return `${unsigned}.${Buffer.from(signature).toString('base64url')}`;
}

function createEnv() {
  const entries = new Map();
  const storage = {
    get: async (key) => entries.get(key),
    put: async (key, value) => void entries.set(key, value),
    delete: async (key) => entries.delete(key),
    list: async () => new Map(entries)
  };
  const object = new ScreenSignIns({ storage });
  return {
    entries,
    FIREBASE_PROJECT_ID: PROJECT,
    FIREBASE_SCREEN_SIGNER: JSON.stringify({
      project_id: PROJECT,
      client_email: 'screens@example.iam.gserviceaccount.com',
      private_key: signerPem
    }),
    IMPORT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SCREEN_SIGN_INS: {
      idFromName: (name) => name,
      get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) })
    }
  };
}

async function post(env, path, body, token, origin = 'https://levashel.com') {
  const response = await worker.fetch(
    new Request(`https://worker.example${path}`, {
      method: 'POST',
      headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    }),
    env
  );
  return { status: response.status, body: await response.json() };
}

test('a screen gets a token for the person who approved its code, once', async () => {
  const env = createEnv();
  const { body: screen } = await post(env, '/screen/start', {});
  assert.equal(normalizeScreenCode(screen.code), screen.code);
  assert.ok(![...env.entries.values()].some((entry) => JSON.stringify(entry).includes(screen.secret)));

  assert.deepEqual((await post(env, '/screen/claim', screen)).body, { status: 'pending' });

  const typed = ` ${screen.code.slice(0, 4).toLowerCase()}-${screen.code.slice(4)} `;
  const approved = await post(env, '/screen/approve', { code: typed }, await phoneToken('tal'));
  assert.deepEqual(approved, { status: 200, body: { status: 'approved' } });

  const claimed = await post(env, '/screen/claim', screen);
  assert.equal(claimed.body.status, 'approved');
  const [header, payload, signature] = claimed.body.token.split('.');
  const claims = decode(payload);
  assert.equal(claims.uid, 'tal');
  assert.deepEqual(claims.claims, { screen: true });
  assert.equal(claims.iss, claims.sub);
  assert.ok(claims.exp - claims.iat <= 3_600);
  assert.ok(
    await crypto.subtle.verify(
      rsa,
      signerKeys.publicKey,
      Buffer.from(signature, 'base64url'),
      Buffer.from(`${header}.${payload}`)
    )
  );

  assert.equal((await post(env, '/screen/claim', screen)).status, 404);
  assert.equal(env.entries.size, 0);
});

test('knowing the code is not enough to collect the token', async () => {
  const env = createEnv();
  const { body: screen } = await post(env, '/screen/start', {});
  await post(env, '/screen/approve', { code: screen.code }, await phoneToken('tal'));
  for (const secret of ['guess', screen.secret.slice(1), undefined, ['x']]) {
    const stolen = await post(env, '/screen/claim', { code: screen.code, secret });
    assert.ok(stolen.status === 404 || stolen.status === 400);
    assert.equal(stolen.body.token, undefined);
  }
  assert.equal((await post(env, '/screen/claim', screen)).body.status, 'approved');
});

test('approving needs a real sign-in, for an own account, and not from a screen', async () => {
  const env = createEnv();
  const { body: screen } = await post(env, '/screen/start', {});
  const approve = (token, body = {}) =>
    post(env, '/screen/approve', { code: screen.code, ...body }, token);

  assert.equal((await approve(undefined)).status, 401);
  const forged = (await phoneToken('tal')).replace(/\.[^.]+$/, `.${'A'.repeat(342)}`);
  assert.equal((await approve(forged)).status, 401);
  assert.equal((await approve(await phoneToken('tal', { email_verified: false }))).status, 403);
  assert.equal((await approve(await phoneToken('tal', { screen: true }))).status, 403);
  assert.equal((await post(env, '/screen/claim', screen)).body.status, 'pending');

  // A uid in the request is ignored: the account is always the caller's own.
  await approve(await phoneToken('guest'), { uid: 'tal' });
  const claimed = await post(env, '/screen/claim', screen);
  assert.equal(decode(claimed.body.token.split('.')[1]).uid, 'guest');
});

test('a code can be approved only once and expires', async () => {
  const env = createEnv();
  const { body: screen } = await post(env, '/screen/start', {});
  await post(env, '/screen/approve', { code: screen.code }, await phoneToken('tal'));
  const second = await post(env, '/screen/approve', { code: screen.code }, await phoneToken('guest'));
  assert.equal(second.status, 409);

  env.entries.get(screen.code).expiresAt = Date.now() - 1;
  assert.equal((await post(env, '/screen/claim', screen)).status, 404);
  await post(env, '/screen/start', {});
  assert.ok(!env.entries.has(screen.code), 'expired codes are cleared');
});

test('refuses strangers, floods, rate-limited callers and a missing setup', async () => {
  const env = createEnv();
  assert.equal((await post(env, '/screen/start', {}, null, 'https://evil.example')).status, 403);
  for (let index = 0; index < 200; index += 1) {
    env.entries.set(`filler-${index}`, { expiresAt: Date.now() + 60_000 });
  }
  assert.equal((await post(env, '/screen/start', {})).status, 429);

  const limited = { ...createEnv(), IMPORT_RATE_LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await post(limited, '/screen/start', {})).status, 429);
  assert.equal((await post(limited, '/screen/claim', {})).status, 429);

  assert.equal((await post({ ...createEnv(), FIREBASE_SCREEN_SIGNER: '' }, '/screen/start', {})).status, 503);
  await assert.rejects(
    createScreenToken('tal', {
      FIREBASE_SCREEN_SIGNER: JSON.stringify({ project_id: 'another-project' })
    }),
    /different Firebase project/
  );
});
