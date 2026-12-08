import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonIfExists } from '../json.ts';
import { locateNpmLockfile, readNpmLockfile } from '../lockfiles/npm.ts';
import type { Component, StackAdapter } from '../types.ts';

/** Version de Node demandée (.nvmrc, .node-version, puis engines.node) : par le projet, sinon par son monorepo. */
async function nodeRuntime(dirs: string[]): Promise<Component | null> {
  let raw: string | undefined;
  for (const dir of dirs) {
    for (const file of ['.nvmrc', '.node-version']) {
      const path = join(dir, file);
      if (existsSync(path)) {
        raw = (await readFile(path, 'utf8')).trim();
        break;
      }
    }
    raw ??= (await readJsonIfExists(join(dir, 'package.json')))?.engines?.node;
    if (raw) break;
  }
  const version = raw?.match(/\d+(\.\d+){0,2}/)?.[0];
  return version ? { ecosystem: 'runtime', name: 'nodejs', version, isDev: false, source: 'file' } : null;
}

export const nuxt: StackAdapter = {
  id: 'nuxt',

  async detect(dir) {
    const pkg = await readJsonIfExists(join(dir, 'package.json'));
    return Boolean(pkg?.dependencies?.nuxt || pkg?.devDependencies?.nuxt);
  },

  async inventory(dir) {
    const lock = await locateNpmLockfile(dir);
    if (!lock) {
      throw new Error(`Aucun lockfile npm/pnpm/yarn dans ${dir} (ni à la racine d'un monorepo dont il serait un workspace)`);
    }
    const components = (await readNpmLockfile(dir, lock))!;
    const runtime = await nodeRuntime(lock.root === dir ? [dir] : [dir, lock.root]);
    return runtime ? [...components, runtime] : components;
  },
};
