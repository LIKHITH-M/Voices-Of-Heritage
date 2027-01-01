/**
 * research-service/src/middleware/auth.js
 *
 * Server-side authentication & ownership middleware for VoH Research Service.
 *
 * Supports two verified caller types:
 *   1. End users: Firebase ID token via `Authorization: Bearer <token>`
 *      (RS256 signature verified against Google's cached X.509 signing certs
 *      using Node's built-in crypto module — zero extra dependencies).
 *   2. Internal microservices (e.g. ai-planner-service):
 *      Shared secret via `X-Internal-Service-Key` matching env INTERNAL_SERVICE_KEY
 *      (constant-time comparison; disabled / fail-closed if env var is unset).
 *
 * Also provides `requireSelfOrInternal` to prevent one authenticated user from
 * reading or mutating another user's trips, experiences, preferences, or PTKG.
 */

const crypto = require('crypto');
const https = require('https');

const DEFAULT_PROJECT_ID = 'voicesofheritage-ef533';
const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let _certs = null;
let _certExpiry = 0;

function base64UrlToBuffer(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function decodeBase64UrlJson(segment) {
  return JSON.parse(base64UrlToBuffer(segment).toString('utf8'));
}

function fetchGooglePublicCerts() {
  return new Promise((resolve, reject) => {
    if (_certs && Date.now() < _certExpiry) return resolve(_certs);
    https
      .get(CERTS_URL, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            if (res.statusCode && res.statusCode >= 400) {
              return reject(new Error(`Failed to fetch Google certs (${res.statusCode})`));
            }
            _certs = JSON.parse(data);
            const cc = res.headers['cache-control'] || '';
            const maxAge = parseInt((cc.match(/max-age=(\d+)/) || [])[1], 10) || 3600;
            _certExpiry = Date.now() + maxAge * 1000;
            resolve(_certs);
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

function timingSafeMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies a Firebase ID token (RS256) and returns decoded claims.
 * Allows injecting `getCerts` and `projectId`/`nowSec` for deterministic unit testing.
 */
async function verifyFirebaseToken(token, options = {}) {
  const projectId = options.projectId || process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID;
  const getCerts = options.getCerts || fetchGooglePublicCerts;
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);

  if (!token || typeof token !== 'string') {
    throw new Error('Missing token');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new Error('Invalid JWT encoding');
  }

  if (header?.alg !== 'RS256' || !header?.kid) {
    throw new Error('Unsupported signing algorithm or missing key ID');
  }

  const certs = await getCerts();
  const cert = certs?.[header.kid];
  if (!cert) {
    throw new Error('Unknown token signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(cert, base64UrlToBuffer(sigB64));
  if (!isValidSig) {
    throw new Error('Invalid token signature');
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId) {
    throw new Error('Invalid token audience');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid token issuer');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing token subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    const err = new Error('Token expired');
    err.code = 'TOKEN_EXPIRED';
    throw err;
  }
  if (typeof payload.iat === 'number' && payload.iat > nowSec + 60) {
    throw new Error('Token issued in the future');
  }

  return payload;
}

/**
 * Creates auth middleware (factory allows injecting verify options for tests).
 */
function createAuthMiddleware(options = {}) {
  return async function authenticateResearch(req, res, next) {
    // 1. Internal service-to-service key (fail-closed when env var is unset)
    const configuredKey = options.internalServiceKey ?? process.env.INTERNAL_SERVICE_KEY;
    const providedKey = req.headers['x-internal-service-key'];
    if (providedKey) {
      if (configuredKey && timingSafeMatch(providedKey, configuredKey)) {
        req.user = {
          firebase_uid: 'internal-service',
          isInternalService: true,
        };
        return next();
      }
      return res.status(401).json({
        success: false,
        error: 'Invalid internal service key.',
      });
    }

    // 2. Firebase ID token (Authorization: Bearer <token>)
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Provide a Firebase ID token or internal service key.',
      });
    }

    const token = authHeader.slice(7).trim();
    try {
      const decoded = await verifyFirebaseToken(token, options);
      req.user = {
        firebase_uid: decoded.sub,
        email: decoded.email || null,
        name: decoded.name || decoded.email || null,
        email_verified: Boolean(decoded.email_verified),
        isInternalService: false,
      };
      return next();
    } catch (err) {
      return res.status(401).json({
        success: false,
        error: err.code === 'TOKEN_EXPIRED'
          ? 'Token expired. Please sign in again.'
          : 'Invalid authentication token.',
      });
    }
  };
}

/**
 * Ensures the authenticated user matches the target userId (param or body),
 * unless the caller is a verified internal service.
 */
function requireSelfOrInternal(paramName = 'userId') {
  return function enforceOwnership(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Authentication required.' });
    }
    if (req.user.isInternalService) {
      return next();
    }
    const targetUserId = req.params?.[paramName] ?? req.body?.[paramName];
    if (!targetUserId) {
      return next();
    }
    if (String(targetUserId) !== String(req.user.firebase_uid)) {
      return res.status(403).json({
        success: false,
        error: 'Access denied. You can only access your own research data.',
      });
    }
    return next();
  };
}

const authenticateResearch = createAuthMiddleware();

module.exports = {
  authenticateResearch,
  createAuthMiddleware,
  requireSelfOrInternal,
  verifyFirebaseToken,
  timingSafeMatch,
};
