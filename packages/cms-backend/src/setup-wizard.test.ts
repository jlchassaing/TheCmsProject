import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadApiEnv } from '@cms/api/config/env';
import {
  buildDatabaseUrl,
  buildEnvFileContent,
  buildStandaloneComposeFile,
  parseSetupArgs,
  runSetupWizard,
} from './setup-wizard';

describe('SECURITY & Setup — cms-setup installation wizard', () => {
  it('generates valid .env passing strict apiEnvSchema for docker, local and managed TLS databases', () => {
    const dockerOut = buildEnvFileContent({
      mode: 'monorepo',
      dbPreset: 'docker',
      storage: 's3',
    });
    const parsedDocker = loadApiEnv(dockerOut.envMap);
    expect(parsedDocker.STORAGE_PROVIDER).toBe('s3');
    expect(parsedDocker.JWT_SIGNING_SECRET.length).toBeGreaterThanOrEqual(64);
    expect(parsedDocker.DATA_ENCRYPTION_KEY_HEX).toMatch(/^[0-9a-f]{64}$/);
    expect(dockerOut.nextSteps).toContain('pnpm dev:infra');

    const localOut = buildEnvFileContent({
      mode: 'packages',
      dbPreset: 'local',
      dbHost: '127.0.0.1',
      dbPort: 5433,
      dbUser: 'app_user',
      dbPassword: 'p@ss/word#1',
      dbName: 'cms_prod',
      storage: 'local',
    });
    expect(localOut.databaseUrl).toBe(
      'postgresql://app_user:p%40ss%2Fword%231@127.0.0.1:5433/cms_prod',
    );
    expect(loadApiEnv(localOut.envMap).STORAGE_PROVIDER).toBe('local');

    const managedOut = buildEnvFileContent({
      mode: 'packages',
      dbPreset: 'managed',
      databaseUrl: 'postgresql://neon_user:secret@ep-demo.eu-central-1.aws.neon.tech:5432/cms',
      storage: 'local',
    });
    expect(managedOut.databaseUrl).toContain('sslmode=require');
    expect(loadApiEnv(managedOut.envMap).DATABASE_URL).toContain('sslmode=require');
  });

  it('rejects non-PostgreSQL database URLs and invalid CLI arguments', () => {
    expect(() =>
      buildDatabaseUrl({
        mode: 'packages',
        dbPreset: 'managed',
        databaseUrl: 'mysql://root:pass@127.0.0.1:3306/cms',
        storage: 'local',
      }),
    ).toThrow(/PostgreSQL/i);

    expect(() => parseSetupArgs(['--db=sqlite'])).toThrow(/--db invalide/);
    expect(() => parseSetupArgs(['--mode=invalid'])).toThrow(/--mode invalide/);
    expect(() => parseSetupArgs(['--storage=ftp'])).toThrow(/--storage invalide/);
  });

  it('writes .env with 0600 permissions, optional docker-compose.cms.yml, and refuses overwrite without --force', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-setup-test-'));
    try {
      await runSetupWizard(
        ['--db=docker', '--storage=local', '--mode=packages', '--write-compose'],
        dir,
      );

      const envPath = join(dir, '.env');
      const composePath = join(dir, 'docker-compose.cms.yml');
      const mode = statSync(envPath).mode & 0o777;
      expect(mode).toBe(0o600);
      expect(readFileSync(envPath, 'utf8')).toContain('DATABASE_URL=postgresql://');
      expect(readFileSync(composePath, 'utf8')).toContain('postgres:16-alpine');
      expect(buildStandaloneComposeFile('s3')).toContain('rustfs/rustfs');

      await expect(
        runSetupWizard(['--db=docker', '--storage=local', '--mode=packages'], dir),
      ).rejects.toThrow(/existe déjà/);

      await runSetupWizard(['--db=docker', '--storage=s3', '--mode=packages', '--force'], dir);
      expect(readFileSync(envPath, 'utf8')).toContain('STORAGE_PROVIDER=s3');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
