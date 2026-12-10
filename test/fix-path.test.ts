import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import type { Fetch } from '../src/core/http.ts';
import {
  fixPathFrom,
  npmFixPaths,
  npmLockParents,
  pnpmLockParents,
  yarnLockParents,
} from '../src/core/lockfiles/fix-path.ts';

const packageLock = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    '': { name: 'site', dependencies: { nuxt: '^3.0.0', h3: '^1.0.0' } },
    'node_modules/nuxt': { version: '3.13.0', dependencies: { ufo: '^1.5.0', defu: '^6.0.0' } },
    'node_modules/h3': { version: '1.12.0', dependencies: { ufo: '~1.4.0' } },
    'node_modules/ufo': { version: '1.5.3' },
    'node_modules/h3/node_modules/ufo': { version: '1.4.0' },
    'node_modules/defu': { version: '6.1.0' },
    'node_modules/@nuxt/kit': { version: '3.13.0', peerDependencies: { defu: '*' } },
  },
});

describe('npmLockParents', () => {
  it('trouve chaque parent qui résout vers cette version, avec la plage qu’il demande', () => {
    expect(npmLockParents(packageLock, 'ufo', '1.5.3')).toEqual([{ name: 'nuxt', range: '^1.5.0' }]);
    expect(npmLockParents(packageLock, 'ufo', '1.4.0')).toEqual([{ name: 'h3', range: '~1.4.0' }]);
    expect(npmLockParents(packageLock, 'defu', '6.1.0')).toEqual([
      { name: 'nuxt', range: '^6.0.0' },
      { name: '@nuxt/kit', range: '*' },
    ]);
  });

  it('lockfile v1 : non pris en charge', () => {
    expect(npmLockParents(JSON.stringify({ lockfileVersion: 1, dependencies: {} }), 'ufo', '1.0.0')).toBeNull();
  });
});

describe('yarnLockParents', () => {
  it('yarn classic', () => {
    const lock = `# yarn lockfile v1


h3@^1.0.0:
  version "1.12.0"
  dependencies:
    ufo "~1.4.0"

nuxt@^3.0.0:
  version "3.13.0"
  dependencies:
    "@vue/shared" "^3.5.0"
    ufo "^1.5.0"

ufo@^1.5.0:
  version "1.5.3"

ufo@~1.4.0:
  version "1.4.0"
`;
    expect(yarnLockParents(lock, 'ufo', '1.5.3')).toEqual([{ name: 'nuxt', range: '^1.5.0' }]);
    expect(yarnLockParents(lock, 'ufo', '1.4.0')).toEqual([{ name: 'h3', range: '~1.4.0' }]);
  });

  it('yarn berry', () => {
    const lock = `__metadata:
  version: 8

"@nuxt/kit@npm:^3.13.0":
  version: 3.13.0
  resolution: "@nuxt/kit@npm:3.13.0"
  dependencies:
    ufo: "npm:^1.5.0"
  languageName: node

"site@workspace:.":
  version: 0.0.0-use.local
  dependencies:
    "@nuxt/kit": "npm:^3.13.0"

"ufo@npm:^1.5.0":
  version: 1.5.3
  resolution: "ufo@npm:1.5.3"
`;
    expect(yarnLockParents(lock, 'ufo', '1.5.3')).toEqual([{ name: '@nuxt/kit', range: '^1.5.0' }]);
  });
});

describe('pnpmLockParents', () => {
  it('v9 : snapshots, hors importers (dépendances directes)', () => {
    const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      ufo:
        specifier: ^1.0.0
        version: 1.5.3
packages:
  h3@1.12.0: {}
  ufo@1.5.3: {}
snapshots:
  h3@1.12.0:
    dependencies:
      ufo: 1.5.3
  '@nuxt/kit@3.13.0(magicast@0.3.5)':
    dependencies:
      ufo: 1.5.3
  ufo@1.5.3: {}
`;
    expect(pnpmLockParents(lock, 'ufo', '1.5.3')).toEqual([
      { name: 'h3', version: '1.12.0' },
      { name: '@nuxt/kit', version: '3.13.0' },
    ]);
  });

  it('v6 : dépendances dans packages', () => {
    const lock = `lockfileVersion: '6.0'
packages:
  /h3@1.12.0:
    dependencies:
      ufo: 1.4.0
    dev: false
  /ufo@1.4.0:
    dev: false
`;
    expect(pnpmLockParents(lock, 'ufo', '1.4.0')).toEqual([{ name: 'h3', version: '1.12.0' }]);
  });
});

describe('fixPathFrom', () => {
  it('simple mise à jour si tous les parents acceptent la version corrigée', () => {
    expect(fixPathFrom('npm', [{ name: 'nuxt', range: '^1.5.0' }, { name: 'kit', range: '*' }], '1.5.4')).toEqual({
      by: 'update',
      manager: 'npm',
    });
  });

  it('parents bloquants, sans doublon', () => {
    const parents = [
      { name: 'nuxt', range: '^1.5.0' },
      { name: 'h3', range: '~1.4.0' },
      { name: 'h3', range: '~1.4.0' },
    ];
    expect(fixPathFrom('pnpm', parents, '1.5.4')).toEqual({
      by: 'parent',
      manager: 'pnpm',
      blockers: [{ name: 'h3', range: '~1.4.0' }],
    });
  });

  it('indéterminé : aucun parent, plage inconnue ou non semver', () => {
    expect(fixPathFrom('npm', [], '1.5.4')).toBeNull();
    expect(fixPathFrom('npm', [{ name: 'a', range: null }], '1.5.4')).toBeNull();
    expect(fixPathFrom('npm', [{ name: 'a', range: 'github:x/y' }], '1.5.4')).toBeNull();
    expect(fixPathFrom('npm', [{ name: 'a', range: 'npm:autre@^1' }], '1.5.4')).toBeNull();
  });
});

describe('npmFixPaths', () => {
  it('package-lock.json : sans réseau, versions multiples réunies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-fix-'));
    writeFileSync(join(dir, 'package-lock.json'), packageLock);
    const noNetwork = (async () => {
      throw new Error('réseau interdit');
    }) as unknown as Fetch;
    const paths = await npmFixPaths(openDb(':memory:'), noNetwork, dir, [
      { name: 'ufo', versions: ['1.5.3'], fixedIn: '1.5.4' },
      { name: 'ufo', versions: ['1.5.3', '1.4.0'], fixedIn: '1.5.4' },
      { name: 'inconnu', versions: ['1.0.0'], fixedIn: '1.0.1' },
    ]);
    expect(paths).toEqual([
      { by: 'update', manager: 'npm' },
      { by: 'parent', manager: 'npm', blockers: [{ name: 'h3', range: '~1.4.0' }] },
      null,
    ]);
  });

  it('pnpm : plages lues sur le registre npm (mis en cache), registre injoignable → indéterminé', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-fix-'));
    writeFileSync(
      join(dir, 'pnpm-lock.yaml'),
      `lockfileVersion: '9.0'
importers:
  .: {}
packages: {}
snapshots:
  h3@1.12.0:
    dependencies:
      ufo: 1.4.0
  ofetch@1.0.0:
    dependencies:
      destr: 2.0.0
`,
    );
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(url);
      if (url === 'https://registry.npmjs.org/h3/1.12.0') return new Response(JSON.stringify({ dependencies: { ufo: '^1.4.0' } }));
      return new Response('', { status: 500 });
    }) as Fetch;
    const db = openDb(':memory:');
    const targets = [
      { name: 'ufo', versions: ['1.4.0'], fixedIn: '1.5.4' },
      { name: 'destr', versions: ['2.0.0'], fixedIn: '2.0.1' },
    ];
    expect(await npmFixPaths(db, fetcher, dir, targets)).toEqual([{ by: 'update', manager: 'pnpm' }, null]);
    await npmFixPaths(db, fetcher, dir, targets.slice(0, 1));
    expect(calls.filter((u) => u.includes('/h3/'))).toHaveLength(1);
  });

  it('yarn : berry ou classic selon le lockfile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-fix-'));
    writeFileSync(join(dir, 'yarn.lock'), `nuxt@^3.0.0:\n  version "3.13.0"\n  dependencies:\n    ufo "^1.5.0"\n\nufo@^1.5.0:\n  version "1.5.3"\n`);
    const [path] = await npmFixPaths(openDb(':memory:'), fetch, dir, [{ name: 'ufo', versions: ['1.5.3'], fixedIn: '1.5.4' }]);
    expect(path).toEqual({ by: 'update', manager: 'yarn-classic' });
  });

  it('sans lockfile : rien', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-fix-'));
    expect(await npmFixPaths(openDb(':memory:'), fetch, dir, [{ name: 'ufo', versions: ['1.0.0'], fixedIn: '1.0.1' }])).toEqual([null]);
  });
});
