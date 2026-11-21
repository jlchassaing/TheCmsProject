import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ApiEnv } from '../../config/env';

const UUID_PART_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANT_PART_REGEX = /^[a-z0-9_]{1,32}$/;
const EXT_PART_REGEX = /^[a-z0-9]{2,5}$/;

/**
 * Valide en temps linéaire O(n) qu'une clé de stockage respecte le format UUID strict
 * `<uuid>[_<variant>].<ext>` (anti-Path Traversal et anti-ReDoS).
 *
 * @security Interdit tout `/`, `\`, `..` ou nom de fichier arbitraire issu du client.
 */
export function isSafeStorageKey(key: string): boolean {
  const dotIdx = key.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== key.lastIndexOf('.')) {
    return false;
  }
  const stem = key.slice(0, dotIdx);
  const ext = key.slice(dotIdx + 1);
  if (!EXT_PART_REGEX.test(ext)) {
    return false;
  }
  if (stem.length === 36) {
    return UUID_PART_REGEX.test(stem);
  }
  if (stem.length > 37 && stem.charAt(36) === '_') {
    return UUID_PART_REGEX.test(stem.slice(0, 36)) && VARIANT_PART_REGEX.test(stem.slice(37));
  }
  return false;
}

/** Interface abstraite de stockage binaire (Local hors webroot ou S3/RustFS). */
export interface StorageAdapter {
  readonly provider: 'local' | 's3';
  putObject(key: string, buffer: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Adaptateur de stockage local hors webroot (`LOCAL_STORAGE_DIR`).
 *
 * @security Vérifie `isSafeStorageKey` ET que le chemin résolu reste confiné dans `baseDir`.
 */
export class LocalStorageAdapter implements StorageAdapter {
  public readonly provider = 'local' as const;
  private readonly baseDir: string;

  public constructor(baseDir: string) {
    this.baseDir = resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    if (!isSafeStorageKey(key)) {
      throw new Error(`Clé de stockage rejetée (format invalide) : "${key}".`);
    }
    const target = resolve(this.baseDir, key);
    if (!target.startsWith(`${this.baseDir}${sep}`)) {
      throw new Error('Tentative de Path Traversal bloquée.');
    }
    return target;
  }

  public async putObject(key: string, buffer: Buffer): Promise<void> {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- répertoire serveur résolu à l'initialisation
    await mkdir(this.baseDir, { recursive: true });
    const target = this.resolveSafePath(key);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- chemin strictement confiné dans baseDir via isSafeStorageKey
    await writeFile(target, buffer, { mode: 0o600 });
  }

  public async getObject(key: string): Promise<Buffer> {
    const target = this.resolveSafePath(key);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- chemin strictement confiné dans baseDir via isSafeStorageKey
    return readFile(target);
  }

  public async deleteObject(key: string): Promise<void> {
    const target = this.resolveSafePath(key);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- chemin strictement confiné dans baseDir via isSafeStorageKey
    await unlink(target).catch(() => undefined);
  }
}

/**
 * Adaptateur de stockage S3-compatible (RustFS en dev local, AWS S3 / Scaleway / R2 en prod).
 */
export class S3StorageAdapter implements StorageAdapter {
  public readonly provider = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private bucketReady = false;

  public constructor(config: {
    readonly endpoint?: string;
    readonly region: string;
    readonly bucket: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
  }) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region,
      ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    this.bucketReady = true;
  }

  public async putObject(key: string, buffer: Buffer, contentType: string): Promise<void> {
    if (!isSafeStorageKey(key)) {
      throw new Error(`Clé de stockage S3 invalide : "${key}".`);
    }
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
  }

  public async getObject(key: string): Promise<Buffer> {
    if (!isSafeStorageKey(key)) {
      throw new Error(`Clé de stockage S3 invalide : "${key}".`);
    }
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) {
      throw new Error('Objet S3 vide ou introuvable.');
    }
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  public async deleteObject(key: string): Promise<void> {
    if (!isSafeStorageKey(key)) {
      throw new Error(`Clé de stockage S3 invalide : "${key}".`);
    }
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/**
 * Construit le `StorageAdapter` approprié depuis la configuration validée `ApiEnv`.
 */
export function createStorageAdapter(env: ApiEnv): StorageAdapter {
  if (env.STORAGE_PROVIDER === 's3' && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY) {
    return new S3StorageAdapter({
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }
  return new LocalStorageAdapter(env.LOCAL_STORAGE_DIR);
}
