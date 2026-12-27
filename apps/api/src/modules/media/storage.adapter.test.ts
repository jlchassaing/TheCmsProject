import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiEnv } from '../../config/env';
import {
  createStorageAdapter,
  isSafeStorageKey,
  LocalStorageAdapter,
  S3StorageAdapter,
} from './storage.adapter';

const VALID_KEY = '11111111-1111-4111-8111-111111111111.webp';
const VALID_VARIANT_KEY = '11111111-1111-4111-8111-111111111111_thumb_300.webp';

describe('SECURITY & IO — StorageAdapter', () => {
  const dirsToClean: string[] = [];

  afterEach(async () => {
    for (const dir of dirsToClean.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('validates strict UUID storage keys and blocks path traversal', () => {
    expect(isSafeStorageKey(VALID_KEY)).toBe(true);
    expect(isSafeStorageKey(VALID_VARIANT_KEY)).toBe(true);
    expect(isSafeStorageKey('../etc/passwd')).toBe(false);
    expect(isSafeStorageKey('foo/bar.png')).toBe(false);
    expect(isSafeStorageKey('noext')).toBe(false);
    expect(isSafeStorageKey('11111111-1111-4111-8111-111111111111.tar.gz')).toBe(false);
    expect(isSafeStorageKey('11111111-1111-4111-8111-111111111111-bad.png')).toBe(false);
  });

  it('stores, reads, and deletes objects safely with LocalStorageAdapter', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cms-storage-test-'));
    dirsToClean.push(dir);
    const adapter = new LocalStorageAdapter(dir);

    const payload = Buffer.from('hello-secure-media', 'utf8');
    await adapter.putObject(VALID_KEY, payload);
    const readBack = await adapter.getObject(VALID_KEY);
    expect(readBack.equals(payload)).toBe(true);

    await adapter.deleteObject(VALID_KEY);
    await expect(adapter.getObject(VALID_KEY)).rejects.toThrow();

    // Delete idempotent si absent
    await expect(adapter.deleteObject(VALID_KEY)).resolves.toBeUndefined();

    // Clé invalide rejetée sur toutes les opérations
    await expect(adapter.putObject('../evil.png', payload)).rejects.toThrow(/invalide/);
    await expect(adapter.getObject('../evil.png')).rejects.toThrow(/invalide/);
    await expect(adapter.deleteObject('../evil.png')).rejects.toThrow(/invalide/);
  });

  it('selects LocalStorageAdapter or S3StorageAdapter via createStorageAdapter', () => {
    const baseEnv = {
      STORAGE_PROVIDER: 'local',
      LOCAL_STORAGE_DIR: '/tmp/cms-local',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'cms-media',
    } as ApiEnv;

    const local = createStorageAdapter(baseEnv);
    expect(local).toBeInstanceOf(LocalStorageAdapter);
    expect(local.provider).toBe('local');

    const s3 = createStorageAdapter({
      ...baseEnv,
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
    } as ApiEnv);
    expect(s3).toBeInstanceOf(S3StorageAdapter);
    expect(s3.provider).toBe('s3');
  });
});
