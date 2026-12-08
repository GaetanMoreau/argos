import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nuxt } from '../src/core/adapters/nuxt.ts';

const lock = (packages: Record<string, unknown>) => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...packages } });

function project(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'argos-nuxt-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

describe('adaptateur Nuxt', () => {
  it('détecte nuxt en dépendance ou en devDependency', async () => {
    expect(await nuxt.detect(project({ 'package.json': '{"dependencies":{"nuxt":"^4"}}' }))).toBe(true);
    expect(await nuxt.detect(project({ 'package.json': '{"devDependencies":{"nuxt":"^4"}}' }))).toBe(true);
    expect(await nuxt.detect(project({ 'package.json': '{"dependencies":{"vue":"^3"}}' }))).toBe(false);
    expect(await nuxt.detect(project({}))).toBe(false);
  });

  it('inventaire : lockfile et version de Node (.nvmrc avant engines)', async () => {
    const dir = project({
      'package.json': '{"dependencies":{"nuxt":"^4"},"engines":{"node":">=20"}}',
      'package-lock.json': lock({ 'node_modules/nuxt': { version: '4.1.0' } }),
      '.nvmrc': 'v22.11.0\n',
    });
    const components = await nuxt.inventory(dir);
    expect(components.map((c) => `${c.ecosystem}:${c.name}@${c.version}`)).toEqual(['npm:nuxt@4.1.0', 'runtime:nodejs@22.11.0']);
  });

  it('version de Node du monorepo quand le workspace n’en déclare pas', async () => {
    const root = project({
      'package.json': '{"workspaces":["apps/*"],"engines":{"node":"24.x"}}',
      'package-lock.json': lock({
        'apps/site': { dependencies: { nuxt: '^4' } },
        'node_modules/nuxt': { version: '4.1.0' },
        'node_modules/site': { resolved: 'apps/site', link: true },
      }),
      'apps/site/package.json': '{"name":"site","dependencies":{"nuxt":"^4"}}',
    });
    const components = await nuxt.inventory(join(root, 'apps/site'));
    expect(components.find((c) => c.ecosystem === 'runtime')).toMatchObject({ name: 'nodejs', version: '24' });
  });

  it('sans lockfile : erreur explicite', async () => {
    const dir = project({ 'package.json': '{"dependencies":{"nuxt":"^4"}}' });
    await expect(nuxt.inventory(dir)).rejects.toThrow(/Aucun lockfile npm\/pnpm\/yarn/);
  });
});
