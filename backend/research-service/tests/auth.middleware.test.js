const crypto = require('crypto');
const {
  verifyFirebaseToken,
  createAuthMiddleware,
  requireSelfOrInternal,
} = require('../src/middleware/auth');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TEST_PROJECT_ID = 'test-voh-project';
const TEST_KID = 'test-key-1';

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signTestJwt(payload, headerOverrides = {}) {
  const header = { alg: 'RS256', typ: 'JWT', kid: TEST_KID, ...headerOverrides };
  const headerB64 = toBase64Url(JSON.stringify(header));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = toBase64Url(signer.sign(privateKey));
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function makeMockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

const mockGetCerts = async () => ({ [TEST_KID]: publicKey });
const nowSec = Math.floor(Date.now() / 1000);

describe('research-service auth middleware', () => {
  const authMw = createAuthMiddleware({
    projectId: TEST_PROJECT_ID,
    getCerts: mockGetCerts,
    internalServiceKey: 'super-secret-internal-key',
  });

  test('verifies a valid RS256 Firebase ID token and populates req.user', async () => {
    const token = signTestJwt({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: 'user-123',
      email: 'traveler@example.com',
      name: 'Traveler',
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = makeMockRes();
    const next = jest.fn();

    await authMw(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.firebase_uid).toBe('user-123');
    expect(req.user.email).toBe('traveler@example.com');
    expect(req.user.isInternalService).toBe(false);
  });

  test('rejects missing credentials with 401', async () => {
    const req = { headers: {} };
    const res = makeMockRes();
    const next = jest.fn();

    await authMw(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects expired Firebase ID tokens with 401', async () => {
    const token = signTestJwt({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: 'user-123',
      iat: nowSec - 7200,
      exp: nowSec - 60,
    });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = makeMockRes();
    const next = jest.fn();

    await authMw(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.error).toMatch(/expired/i);
    expect(next).not.toHaveBeenCalled();
  });

  test('verifyFirebaseToken rejects wrong audience, wrong issuer, and tampered signature', async () => {
    const badAud = signTestJwt({
      aud: 'other-project',
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: 'u1',
      exp: nowSec + 300,
    });
    await expect(
      verifyFirebaseToken(badAud, { projectId: TEST_PROJECT_ID, getCerts: mockGetCerts, nowSec })
    ).rejects.toThrow(/audience/i);

    const badIss = signTestJwt({
      aud: TEST_PROJECT_ID,
      iss: 'https://evil.example.com',
      sub: 'u1',
      exp: nowSec + 300,
    });
    await expect(
      verifyFirebaseToken(badIss, { projectId: TEST_PROJECT_ID, getCerts: mockGetCerts, nowSec })
    ).rejects.toThrow(/issuer/i);

    const valid = signTestJwt({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: 'u1',
      exp: nowSec + 300,
    });
    const [h, , s] = valid.split('.');
    const tampered = `${h}.${toBase64Url(JSON.stringify({ aud: TEST_PROJECT_ID, iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`, sub: 'admin', exp: nowSec + 300 }))}.${s}`;
    await expect(
      verifyFirebaseToken(tampered, { projectId: TEST_PROJECT_ID, getCerts: mockGetCerts, nowSec })
    ).rejects.toThrow(/signature/i);
  });

  test('allows valid X-Internal-Service-Key and rejects invalid or unconfigured keys', async () => {
    const okReq = { headers: { 'x-internal-service-key': 'super-secret-internal-key' } };
    const okRes = makeMockRes();
    const okNext = jest.fn();
    await authMw(okReq, okRes, okNext);
    expect(okNext).toHaveBeenCalledTimes(1);
    expect(okReq.user.isInternalService).toBe(true);

    const badReq = { headers: { 'x-internal-service-key': 'wrong-key' } };
    const badRes = makeMockRes();
    const badNext = jest.fn();
    await authMw(badReq, badRes, badNext);
    expect(badRes.statusCode).toBe(401);
    expect(badNext).not.toHaveBeenCalled();

    const failClosedMw = createAuthMiddleware({
      projectId: TEST_PROJECT_ID,
      getCerts: mockGetCerts,
      internalServiceKey: '',
    });
    const fcReq = { headers: { 'x-internal-service-key': 'anything' } };
    const fcRes = makeMockRes();
    const fcNext = jest.fn();
    await failClosedMw(fcReq, fcRes, fcNext);
    expect(fcRes.statusCode).toBe(401);
    expect(fcNext).not.toHaveBeenCalled();
  });

  test('requireSelfOrInternal allows self & internal service and denies other users with 403', () => {
    const mw = requireSelfOrInternal('userId');

    const selfNext = jest.fn();
    mw({ user: { firebase_uid: 'u1', isInternalService: false }, params: { userId: 'u1' } }, makeMockRes(), selfNext);
    expect(selfNext).toHaveBeenCalledTimes(1);

    const otherRes = makeMockRes();
    const otherNext = jest.fn();
    mw({ user: { firebase_uid: 'u1', isInternalService: false }, params: { userId: 'u2' } }, otherRes, otherNext);
    expect(otherRes.statusCode).toBe(403);
    expect(otherNext).not.toHaveBeenCalled();

    const intNext = jest.fn();
    mw({ user: { firebase_uid: 'internal-service', isInternalService: true }, params: { userId: 'u2' } }, makeMockRes(), intNext);
    expect(intNext).toHaveBeenCalledTimes(1);
  });
});
