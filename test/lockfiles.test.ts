import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  locateNpmLockfile,
  npmWorkspaces,
  parsePackageLock,
  parsePnpmLock,
  parseYarnLock,
  readNpmLockfile,
} from '../src/core/lockfiles/npm.ts';

const pick = (cs: { name: string; version: string; isDev: boolean }[]) =>
  cs.map(({ name, version, isDev }) => ({ name, version, isDev })).sort((a, b) => a.name.localeCompare(b.name));

describe('parsePackageLock', () => {
  it('lit le format v3 (scopes, imbrication, dev, liens ignorés)', () => {
    const lock = {
      lockfileVersion: 3,
      packages: {
        '': { name: 'site', version: '1.0.0' },
        'node_modules/nuxt': { version: '3.13.0' },
        'node_modules/@vue/shared': { version: '3.5.0' },
        'node_modules/vitest': { version: '2.0.0', dev: true },
        'node_modules/nuxt/node_modules/ufo': { version: '1.5.0' },
        'node_modules/local': { resolved: 'packages/local', link: true },
      },
    };
    expect(pick(parsePackageLock(JSON.stringify(lock)))).toEqual([
      { name: '@vue/shared', version: '3.5.0', isDev: false },
      { name: 'nuxt', version: '3.13.0', isDev: false },
      { name: 'ufo', version: '1.5.0', isDev: false },
      { name: 'vitest', version: '2.0.0', isDev: true },
    ]);
  });

  it('lit le format v1', () => {
    const lock = {
      lockfileVersion: 1,
      dependencies: {
        vue: { version: '2.7.0', dependencies: { '@vue/compiler-sfc': { version: '2.7.0' } } },
        jest: { version: '29.0.0', dev: true },
      },
    };
    expect(pick(parsePackageLock(JSON.stringify(lock)))).toEqual([
      { name: '@vue/compiler-sfc', version: '2.7.0', isDev: false },
      { name: 'jest', version: '29.0.0', isDev: true },
      { name: 'vue', version: '2.7.0', isDev: false },
    ]);
  });
});

describe('parsePnpmLock', () => {
  it('v9 : déduit dev/prod du graphe', () => {
    const lock = `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      nuxt:
        specifier: ^3.13.0
        version: 3.13.0(vue@3.5.0)
    devDependencies:
      vitest:
        specifier: ^2.0.0
        version: 2.0.0
packages:
  nuxt@3.13.0:
    resolution: {integrity: sha512-x}
  vue@3.5.0:
    resolution: {integrity: sha512-x}
  '@vue/shared@3.5.0':
    resolution: {integrity: sha512-x}
  vitest@2.0.0:
    resolution: {integrity: sha512-x}
  tinyspy@3.0.0:
    resolution: {integrity: sha512-x}
snapshots:
  nuxt@3.13.0(vue@3.5.0):
    dependencies:
      vue: 3.5.0
  vue@3.5.0:
    dependencies:
      '@vue/shared': 3.5.0
  '@vue/shared@3.5.0': {}
  vitest@2.0.0:
    dependencies:
      tinyspy: 3.0.0
  tinyspy@3.0.0: {}
`;
    expect(pick(parsePnpmLock(lock))).toEqual([
      { name: '@vue/shared', version: '3.5.0', isDev: false },
      { name: 'nuxt', version: '3.13.0', isDev: false },
      { name: 'tinyspy', version: '3.0.0', isDev: true },
      { name: 'vitest', version: '2.0.0', isDev: true },
      { name: 'vue', version: '3.5.0', isDev: false },
    ]);
  });

  it('v6 : utilise le flag dev', () => {
    const lock = `
lockfileVersion: '6.0'
packages:
  /nuxt@3.8.0(vue@3.3.0):
    dev: false
  /@types/node@20.0.0:
    dev: true
`;
    expect(pick(parsePnpmLock(lock))).toEqual([
      { name: '@types/node', version: '20.0.0', isDev: true },
      { name: 'nuxt', version: '3.8.0', isDev: false },
    ]);
  });
});

describe('parseYarnLock', () => {
  it('lit yarn classic', () => {
    const lock = `# yarn lockfile v1

"@vue/shared@^3.5.0", "@vue/shared@3.5.0":
  version "3.5.0"
  resolved "https://registry.yarnpkg.com/x"

nuxt@^3.13.0:
  version "3.13.0"
`;
    expect(pick(parseYarnLock(lock))).toEqual([
      { name: '@vue/shared', version: '3.5.0', isDev: false },
      { name: 'nuxt', version: '3.13.0', isDev: false },
    ]);
  });

  it('lit yarn berry et ignore le projet local', () => {
    const lock = `__metadata:
  version: 8

"nuxt@npm:^3.13.0":
  version: 3.13.0
  resolution: "nuxt@npm:3.13.0"

"site@workspace:.":
  version: 0.0.0-use.local
`;
    expect(pick(parseYarnLock(lock))).toEqual([{ name: 'nuxt', version: '3.13.0', isDev: false }]);
  });
});

describe('monorepo (workspaces)', () => {
  // Deux apps : `app` dépend de `shared` (workspace) et de `a` en deux versions (hissée / imbriquée).
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'mono', workspaces: ['apps/*', 'packages/*'], devDependencies: { husky: '^9' } },
      'apps/app': { name: '@m/app', dependencies: { a: '^2', '@m/shared': '*' }, devDependencies: { vitest: '^2' } },
      'apps/web': { name: '@m/web', dependencies: { a: '^1', c: '^1' } },
      'packages/shared': { name: '@m/shared', version: '1.0.0', dependencies: { b: '^1' } },
      'node_modules/@m/app': { resolved: 'apps/app', link: true },
      'node_modules/@m/web': { resolved: 'apps/web', link: true },
      'node_modules/@m/shared': { resolved: 'packages/shared', link: true },
      'node_modules/a': { version: '1.0.0' },
      'apps/app/node_modules/a': { version: '2.0.0', dependencies: { b: '^1' } },
      'node_modules/b': { version: '1.1.0' },
      'node_modules/c': { version: '1.0.0' },
      'node_modules/vitest': { version: '2.0.0', dev: true, dependencies: { b: '^1', tinyspy: '^3' } },
      'node_modules/tinyspy': { version: '3.0.0', dev: true },
      'node_modules/husky': { version: '9.0.0', dev: true },
    },
  };
  const text = JSON.stringify(lock);

  it('ne garde que les paquets atteignables depuis le workspace', () => {
    expect(pick(parsePackageLock(text, 'apps/app'))).toEqual([
      { name: 'a', version: '2.0.0', isDev: false },
      { name: 'b', version: '1.1.0', isDev: false }, // aussi utilisé par vitest : reste prod
      { name: 'tinyspy', version: '3.0.0', isDev: true },
      { name: 'vitest', version: '2.0.0', isDev: true },
    ]);
    expect(pick(parsePackageLock(text, 'apps/web'))).toEqual([
      { name: 'a', version: '1.0.0', isDev: false },
      { name: 'c', version: '1.0.0', isDev: false },
    ]);
  });

  it('refuse un workspace absent', () => {
    expect(() => parsePackageLock(text, 'apps/admin')).toThrow(/absent/);
  });

  it('trouve le lockfile à la racine et liste les workspaces', async () => {
    const root = mkdtempSync(join(tmpdir(), 'argos-mono-'));
    for (const w of ['apps/app', 'apps/web', 'packages/shared', 'scripts']) mkdirSync(join(root, w), { recursive: true });
    writeFileSync(join(root, 'package-lock.json'), text);

    expect(await locateNpmLockfile(join(root, 'apps/web'))).toEqual({ root, file: 'package-lock.json', workspace: 'apps/web' });
    expect(await locateNpmLockfile(join(root, 'scripts'))).toBeNull(); // dossier qui n'est pas un workspace
    expect(pick((await readNpmLockfile(join(root, 'apps/web')))!)).toEqual([
      { name: 'a', version: '1.0.0', isDev: false },
      { name: 'c', version: '1.0.0', isDev: false },
    ]);
    expect(await npmWorkspaces(root)).toEqual(['apps/app', 'apps/web', 'packages/shared'].map((w) => join(root, w)));
  });

  it('pnpm v9 : suit l’importer du workspace et ses paquets partagés', () => {
    const pnpm = `
lockfileVersion: '9.0'
importers:
  apps/app:
    dependencies:
      a:
        specifier: ^2
        version: 2.0.0
  apps/web:
    dependencies:
      c:
        specifier: ^1
        version: 1.0.0
      '@m/shared':
        specifier: workspace:*
        version: link:../../packages/shared
    devDependencies:
      d:
        specifier: ^1
        version: 1.0.0
  packages/shared:
    dependencies:
      e:
        specifier: ^1
        version: 1.0.0
packages:
  a@2.0.0:
    resolution: {integrity: sha512-x}
  c@1.0.0:
    resolution: {integrity: sha512-x}
  d@1.0.0:
    resolution: {integrity: sha512-x}
  e@1.0.0:
    resolution: {integrity: sha512-x}
snapshots:
  a@2.0.0: {}
  c@1.0.0: {}
  d@1.0.0: {}
  e@1.0.0: {}
`;
    expect(pick(parsePnpmLock(pnpm, 'apps/web'))).toEqual([
      { name: 'c', version: '1.0.0', isDev: false },
      { name: 'd', version: '1.0.0', isDev: true },
      { name: 'e', version: '1.0.0', isDev: false }, // via le paquet partagé
    ]);
  });
});
