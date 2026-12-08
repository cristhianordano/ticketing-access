import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import * as client from 'openid-client';

export interface Identity {
  sub: string;
  email: string;
  emailVerified: boolean;
}

export interface Challenge {
  state: string;
  nonce: string;
  verifier: string;
}

export interface IdentityProvider {
  authorizationUrl(c: Challenge, redirectUri: string): Promise<string>;
  /** `callbackUrl` es la dirección completa a la que volvió el navegador. */
  exchange(callbackUrl: URL, c: Challenge): Promise<Identity>;
}

export const newChallenge = (): Challenge => ({
  state: client.randomState(),
  nonce: client.randomNonce(),
  verifier: client.randomPKCECodeVerifier(),
});

/** OpenID Connect: Authorization Code con PKCE, `state` y `nonce`. */
export function oidcProvider(o: { issuer: string; clientId: string; clientSecret: string }): IdentityProvider {
  let discovered: Promise<client.Configuration> | undefined;
  const config = () => {
    discovered ??= client
      .discovery(
        new URL(o.issuer),
        o.clientId,
        o.clientSecret,
        undefined,
        // Solo un emisor local de pruebas puede usar http.
        o.issuer.startsWith('http://') ? { execute: [client.allowInsecureRequests] } : undefined,
      )
      // Si falla (sin internet al arrancar), el siguiente intento vuelve a probar.
      .catch((err) => {
        discovered = undefined;
        throw err;
      });
    return discovered;
  };
  return {
    async authorizationUrl(c, redirectUri) {
      return client.buildAuthorizationUrl(await config(), {
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        state: c.state,
        nonce: c.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(c.verifier),
        code_challenge_method: 'S256',
        // En equipos compartidos siempre se elige la cuenta.
        prompt: 'select_account',
      }).href;
    },
    async exchange(callbackUrl, c) {
      const tokens = await client.authorizationCodeGrant(await config(), callbackUrl, {
        pkceCodeVerifier: c.verifier,
        expectedState: c.state,
        expectedNonce: c.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims?.sub || typeof claims.email !== 'string') throw new Error('El proveedor no devolvió cuenta y correo');
      return { sub: claims.sub, email: claims.email.toLowerCase(), emailVerified: claims.email_verified === true };
    },
  };
}

/**
 * Cookie cifrada y con vencimiento para lo que dura el viaje a Google. No vive en la memoria del proceso: cualquier réplica
 * puede atender el regreso.
 */
export function sealer(secret: string) {
  const key = Buffer.from(hkdfSync('sha256', secret, 'acceso', 'oidc-cookie', 32));
  return {
    seal(value: object, ttlSeconds: number): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(JSON.stringify({ ...value, exp: Date.now() + ttlSeconds * 1000 })), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
    },
    open<T>(sealed: string | undefined): T | null {
      if (!sealed) return null;
      try {
        const raw = Buffer.from(sealed, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        const value = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString());
        return value.exp > Date.now() ? (value as T) : null;
      } catch {
        return null;
      }
    },
  };
}
