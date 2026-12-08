import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonIfExists } from '../json.ts';
import { locateNpmLockfile, readNpmLockfile } from '../lockfiles/npm.ts';
import type { Component, StackAdapter } from '../types.ts';

/**
 * Ce qui est commun aux projets JavaScript (Nuxt et les autres) : dépendances du lockfile npm, pnpm ou yarn (celui du
 * projet ou de son monorepo) et version de Node demandée.
 */

/** Version de Node demandée (.nvmrc, .node-version, puis engines.node) : par le projet, sinon par son monorepo. */
export async function nodeRuntime(dirs: string[]): Promise<Component | null> {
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

/** Composants d'un projet JavaScript : lockfile (obligatoire) et runtime Node s'il est déclaré. */
export async function javascriptInventory(dir: string): Promise<Component[]> {
  const lock = await locateNpmLockfile(dir);
  if (!lock) {
    throw new Error(`Aucun lockfile npm/pnpm/yarn dans ${dir} (ni à la racine d'un monorepo dont il serait un workspace)`);
  }
  const components = (await readNpmLockfile(dir, lock))!;
  const runtime = await nodeRuntime(lock.root === dir ? [dir] : [dir, lock.root]);
  return runtime ? [...components, runtime] : components;
}

/** package.json du projet, ou `null`. */
export const readPackageJson = (dir: string) => readJsonIfExists(join(dir, 'package.json'));

/** Le projet déclare-t-il ce paquet (dépendance ou devDependency) ? */
export function declares(pkg: any, name: string): boolean {
  return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
}

/**
 * Racine d'un monorepo (champ `workspaces` ou pnpm-workspace.yaml) : ce n'est pas un site, ses workspaces en sont
 * (voir `discoverSites`).
 */
function isMonorepoRoot(dir: string, pkg: any): boolean {
  return Boolean(pkg?.workspaces) || existsSync(join(dir, 'pnpm-workspace.yaml'));
}

/**
 * Tout projet JavaScript (React, Next.js, Vue, Svelte, Astro…) que les autres adaptateurs ne reconnaissent pas :
 * un package.json qui déclare des dépendances. Sans lockfile, le projet est reconnu mais son scan échoue avec un
 * message explicite.
 */
export const javascript: StackAdapter = {
  id: 'javascript',
  fallback: true,

  async detect(dir) {
    const pkg = await readPackageJson(dir);
    if (!pkg || isMonorepoRoot(dir, pkg)) return false;
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
  },

  inventory: javascriptInventory,
};
