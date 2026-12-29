import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export interface AdminActor {
  userId: string;
  role: string;
}

interface AccessConfiguration {
  ownerEmailDigest?: string;
  ACCESS_JWKS_URL?: string;
  ACCESS_AUDIENCES?: string;
  ACCESS_TEAM_DOMAIN?: string;
}

interface VerifiedAccessConfiguration {
  ACCESS_JWKS_URL: string;
  ACCESS_AUDIENCES: string[];
  ACCESS_TEAM_DOMAIN: string;
}

type AssertionVerifier = (assertion: string, configuration: VerifiedAccessConfiguration) => Promise<JWTPayload>;

async function verifyAssertion(assertion: string, configuration: VerifiedAccessConfiguration): Promise<JWTPayload> {
  const jwks = createRemoteJWKSet(new URL(configuration.ACCESS_JWKS_URL));
  const verified = await jwtVerify(assertion, jwks, {
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'iat', 'exp'],
    audience: configuration.ACCESS_AUDIENCES,
    issuer: `https://${configuration.ACCESS_TEAM_DOMAIN}`,
  });
  return verified.payload;
}

export function parseAccessAudiences(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const audiences = value.split(',').map((audience) => audience.trim()).filter(Boolean);
  if (audiences.length === 0 || new Set(audiences).size !== audiences.length) return [];
  return audiences;
}

export async function verifiedAccessSubject(
  request: Request,
  configuration: AccessConfiguration,
  verifier: AssertionVerifier = verifyAssertion,
): Promise<string> {
  const assertion = request.headers.get('cf-access-jwt-assertion');
  if (!assertion) throw new Error('access_required');
  const audiences = parseAccessAudiences(configuration.ACCESS_AUDIENCES);
  const domain = configuration.ACCESS_TEAM_DOMAIN;
  if (typeof domain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(domain)
    || configuration.ACCESS_JWKS_URL !== `https://${domain}/cdn-cgi/access/certs` || audiences.length === 0) {
    throw new Error('access_verification_not_configured');
  }
  let payload: JWTPayload;
  try {
    payload = await verifier(assertion, {
      ACCESS_JWKS_URL: configuration.ACCESS_JWKS_URL,
      ACCESS_AUDIENCES: audiences,
      ACCESS_TEAM_DOMAIN: domain,
    });
  } catch {
    throw new Error('access_assertion_invalid');
  }
  const subject = payload.sub;
  if (typeof subject !== 'string' || !subject || subject !== subject.trim().toLowerCase()) throw new Error('access_subject_missing');
  if (payload.type !== 'app' || payload.common_name !== undefined
    || typeof payload.email !== 'string' || !payload.email || payload.email !== payload.email.trim()
    || typeof payload.iat !== 'number' || !Number.isSafeInteger(payload.iat) || payload.iat > Date.now() / 1000) {
    throw new Error('access_assertion_invalid');
  }
  if (configuration.ownerEmailDigest !== undefined) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload.email.toLowerCase()));
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (actual !== configuration.ownerEmailDigest) throw new Error('admin_role_required');
  }
  return subject;
}

export function requireActiveAdminMembership(row: { user_id?: unknown; role?: unknown } | undefined): AdminActor {
  if (!row || typeof row.user_id !== 'string' || typeof row.role !== 'string') throw new Error('admin_role_required');
  return { userId: row.user_id, role: row.role };
}
