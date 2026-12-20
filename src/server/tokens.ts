import crypto from 'crypto';

const MEDIA_SECRET = process.env.MEDIA_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const DEFAULT_TTL_SEC = 60 * 60 * 12; // 12 hours

export function signScopedToken(
  kind: 'audio' | 'cover',
  resourceId: number,
  userId: number,
  ttlSec: number = DEFAULT_TTL_SEC,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const body = Buffer.from(`${kind}:${resourceId}:${userId}:${exp}`).toString('base64url');
  const sig = crypto.createHmac('sha256', MEDIA_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyScopedToken(
  token: string,
  expectedKind: 'audio' | 'cover',
  expectedResourceId: number,
): { userId: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', MEDIA_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = Buffer.from(body, 'base64url').toString('utf8');
    const [kind, resourceStr, userStr, expStr] = decoded.split(':');
    if (kind !== expectedKind) return null;
    if (Number(resourceStr) !== expectedResourceId) return null;
    const exp = Number(expStr);
    const userId = Number(userStr);
    if (!Number.isFinite(exp) || !Number.isFinite(userId) || userId <= 0) return null;
    if (Math.floor(Date.now() / 1000) > exp) return null;
    return { userId };
  } catch {
    return null;
  }
}
