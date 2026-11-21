import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { jwtVerify, SignJWT } from 'jose';

/** Paramètres OWASP Argon2id (64 MiB, 3 itérations, 1 thread). */
const ARGON2_PARAMS = {
  algorithm: 2, // Argon2id
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
} as const;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const JWT_ISSUER = 'the-cms-project';
const JWT_AUDIENCE = 'cms-admin';

/** Claims vérifiés extraits d'un Access Token JWT. */
export interface AccessTokenClaims {
  /** UUID de l'utilisateur (`sub`). */
  readonly userId: string;
  /** Adresse e-mail normalisée. */
  readonly email: string;
  /** Indique si la 2FA TOTP a été validée sur la session courante. */
  readonly mfaVerified: boolean;
  /** Identifiant unique du jeton (`jti`). */
  readonly jti: string;
}

/**
 * Hache un mot de passe en clair avec Argon2id (paramètres OWASP).
 *
 * @security Ne jamais journaliser le mot de passe en clair.
 * @param plainPassword - Mot de passe brut (12 à 128 caractères).
 * @returns Empreinte encodée Argon2id.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2Hash(plainPassword, ARGON2_PARAMS);
}

/**
 * Vérifie un mot de passe en clair face à son empreinte Argon2id.
 *
 * @param passwordHash - Empreinte stockée en base de données.
 * @param plainPassword - Mot de passe soumis.
 * @returns `true` si le mot de passe correspond, `false` sinon.
 */
export async function verifyPassword(
  passwordHash: string,
  plainPassword: string,
): Promise<boolean> {
  try {
    return await argon2Verify(passwordHash, plainPassword);
  } catch {
    return false;
  }
}

/**
 * Calcule le hash SHA-256 hexadécimal d'une chaîne (ex. refresh token avant stockage BDD).
 *
 * @param value - Valeur brute à hacher.
 * @returns Empreinte SHA-256 hexadécimale (64 caractères).
 */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Génère un jeton opaque cryptographiquement aléatoire (256 bits, base64url).
 *
 * @returns Jeton aléatoire adapté aux refresh tokens et jetons CSRF.
 */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Chiffre une donnée sensible au repos avec AES-256-GCM (ex. secret TOTP, secret webhook).
 *
 * @security Génère un IV aléatoire unique de 96 bits par chiffrement et authentifie le texte chiffré.
 * @param plaintext - Texte en clair à protéger.
 * @param keyHex - Clé AES-256 de 64 caractères hexadécimaux (32 octets).
 * @returns Chaîne versionnée `v1:<ivHex>:<authTagHex>:<ciphertextHex>`.
 * @throws {Error} Si la clé hexadécimale n'a pas une longueur de 32 octets.
 */
export function encryptSecret(plaintext: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('La clé AES-256-GCM doit contenir exactement 32 octets (64 chars hex).');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Déchiffre une valeur produite par `encryptSecret`.
 *
 * @param payload - Chaîne chiffrée `v1:<ivHex>:<authTagHex>:<ciphertextHex>`.
 * @param keyHex - Clé AES-256 (64 caractères hexadécimaux).
 * @returns Texte déchiffré.
 * @throws {Error} Si le format est invalide ou si l'authentification GCM échoue (altération).
 */
export function decryptSecret(payload: string, keyHex: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format de secret chiffré invalide.');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Composants de secret chiffré manquants.');
  }
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('La clé AES-256-GCM doit contenir exactement 32 octets.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

/** Encode un buffer binaire en Base32 RFC 4648 sans remplissage (`=`). */
function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31] ?? '';
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31] ?? '';
  }
  return output;
}

/** Décode une chaîne Base32 RFC 4648 en Buffer. */
function decodeBase32(base32: string): Buffer {
  const cleaned = base32.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error('Caractère Base32 invalide.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Génère un secret TOTP aléatoire de 160 bits encodé en Base32 (RFC 6238).
 *
 * @returns Secret Base32 prêt à être chiffré via `encryptSecret` avant stockage.
 */
export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

/**
 * Construit l'URI `otpauth://totp/...` compatible avec les applications d'authentification.
 *
 * @param email - Identifiant de l'utilisateur.
 * @param secretBase32 - Secret TOTP en Base32.
 * @param issuer - Nom de l'émetteur (par défaut `TheCmsProject`).
 * @returns URI `otpauth://`.
 */
export function buildTotpUri(
  email: string,
  secretBase32: string,
  issuer = 'TheCmsProject',
): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Calcule le code TOTP 6 chiffres pour un compteur de pas de 30s donné (RFC 6238). */
export function computeTotpAtCounter(secretBase32: string, counter: number): string {
  const key = decodeBase32(secretBase32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const digest = createHmac('sha1', key).update(msg).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const code =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

/**
 * Vérifie un code TOTP à 6 chiffres avec comparaison en temps constant (fenêtre ±1 pas = ±30s).
 *
 * @security Utilise `crypto.timingSafeEqual` pour empêcher les attaques temporelles.
 * @param secretBase32 - Secret TOTP en Base32.
 * @param code - Code 6 chiffres soumis par l'utilisateur.
 * @param nowMs - Horodatage courant en millisecondes (injectable pour les tests).
 * @returns `true` si le code est valide dans la fenêtre autorisée.
 */
export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) {
    return false;
  }
  const currentCounter = Math.floor(nowMs / 1000 / 30);
  const submittedBuf = Buffer.from(code, 'utf8');
  for (const drift of [-1, 0, 1]) {
    const expected = computeTotpAtCounter(secretBase32, currentCounter + drift);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === submittedBuf.length && timingSafeEqual(expectedBuf, submittedBuf)) {
      return true;
    }
  }
  return false;
}

/**
 * Génère 10 codes de récupération 2FA à usage unique et leurs empreintes SHA-256 stockables.
 *
 * @returns Les codes en clair (à afficher une unique fois à l'utilisateur) et leurs hashes.
 */
export function generateRecoveryCodes(): {
  readonly plainCodes: readonly string[];
  readonly hashedCodes: readonly string[];
} {
  const plainCodes: string[] = [];
  const hashedCodes: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const raw = randomBytes(5).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    plainCodes.push(formatted);
    hashedCodes.push(sha256Hex(formatted));
  }
  return { plainCodes, hashedCodes };
}

/**
 * Signe un Access Token JWT de courte durée (15 minutes par défaut).
 *
 * @security Claims strictement minimaux — aucune donnée sensible dans le payload.
 * @param claims - Identité vérifiée de l'utilisateur.
 * @param signingSecret - Secret de signature (>= 32 caractères).
 * @param ttlSeconds - Durée de validité en secondes (défaut : 900s = 15 min).
 * @returns Chaîne JWT signée.
 */
export async function signAccessToken(
  claims: Omit<AccessTokenClaims, 'jti'>,
  signingSecret: string,
  ttlSeconds = 900,
): Promise<string> {
  const secretKey = new TextEncoder().encode(signingSecret);
  const jti = randomBytes(16).toString('hex');
  return new SignJWT({
    email: claims.email,
    mfaVerified: claims.mfaVerified,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setJti(jti)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(secretKey);
}

/**
 * Vérifie la signature, l'expiration, l'émetteur et l'audience d'un Access Token JWT.
 *
 * @param token - JWT brut issu de l'en-tête `Authorization: Bearer ...`.
 * @param signingSecret - Secret de signature configuré côté serveur.
 * @returns Claims typés vérifiés.
 * @throws {Error} Si le jeton est expiré, altéré ou invalide.
 */
export async function verifyAccessToken(
  token: string,
  signingSecret: string,
): Promise<AccessTokenClaims> {
  const secretKey = new TextEncoder().encode(signingSecret);
  const { payload } = await jwtVerify(token, secretKey, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    algorithms: ['HS256'],
  });

  if (
    typeof payload.sub !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.email !== 'string' ||
    typeof payload.mfaVerified !== 'boolean'
  ) {
    throw new Error('Payload JWT incomplet ou mal formé.');
  }

  return {
    userId: payload.sub,
    email: payload.email,
    mfaVerified: payload.mfaVerified,
    jti: payload.jti,
  };
}
