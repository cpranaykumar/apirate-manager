import crypto from 'node:crypto';

const DEFAULT_SECRET = process.env.JWT_SECRET || 'apirate-preppulse-demo-secret-2026';

export const DEMO_PERSONAS = [
  {
    id: 'student-free',
    sub: 'stu_arjun',
    name: 'Arjun Sharma',
    label: 'Student Free',
    tier: 'free',
    org: 'Self-Paced Learner',
    description: 'Free tier student — tightest quotas across heavy AI endpoints.',
  },
  {
    id: 'student-pro',
    sub: 'stu_meera',
    name: 'Meera Nair',
    label: 'Student Pro',
    tier: 'pro',
    org: 'Pro Interview Plan',
    description: 'Paid student plan — 3x–4x higher limits and burst headroom.',
  },
  {
    id: 'campus-lab',
    sub: 'inst_campus',
    name: 'Campus Placement Lab',
    label: 'Campus Institution',
    tier: 'campus',
    org: 'University Placement Cell',
    description: 'Institutional license — highest throughput for batch mock interviews.',
  },
];

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromBase64Url(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf8');
}

function signSegment(unsignedToken, secret) {
  return toBase64Url(crypto.createHmac('sha256', secret).update(unsignedToken).digest());
}

/**
 * Signs an HS256 JWT without external dependencies.
 */
export function signJwt(payload, { secret = DEFAULT_SECRET, expiresInSeconds = 3600 } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const fullPayload = {
    iat: nowSec,
    exp: nowSec + expiresInSeconds,
    iss: 'apirate-preppulse-gateway',
    ...payload,
  };

  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(fullPayload));
  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const signature = signSegment(unsigned, secret);

  return `${unsigned}.${signature}`;
}

/**
 * Verifies an HS256 JWT signature and expiration using timing-safe comparison.
 */
export function verifyJwt(token, { secret = DEFAULT_SECRET, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Missing Bearer token.' };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'Malformed JWT: expected 3 segments.' };
  }

  const [encodedHeader, encodedPayload, encodedSig] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(fromBase64Url(encodedHeader));
    payload = JSON.parse(fromBase64Url(encodedPayload));
  } catch {
    return { valid: false, error: 'Malformed JWT: invalid base64url JSON.' };
  }

  if (header?.alg !== 'HS256') {
    return { valid: false, error: `Unsupported JWT algorithm "${header?.alg}". Expected HS256.` };
  }

  const expectedSig = signSegment(`${encodedHeader}.${encodedPayload}`, secret);
  const actualBuf = Buffer.from(encodedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, error: 'Invalid JWT signature.' };
  }

  if (typeof payload.exp === 'number' && nowSeconds >= payload.exp) {
    return { valid: false, error: 'JWT token has expired.' };
  }

  if (!payload.sub || !payload.tier) {
    return { valid: false, error: 'JWT payload must include "sub" and "tier" claims.' };
  }

  return { valid: true, header, payload };
}

export function getDemoPersonasWithTokens() {
  return DEMO_PERSONAS.map((persona) => {
    const token = signJwt({
      sub: persona.sub,
      name: persona.name,
      tier: persona.tier,
      org: persona.org,
    });
    return { ...persona, token };
  });
}
