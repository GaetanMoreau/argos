import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stackLabels } from './frameworks.ts';
import { locateNpmLockfile } from './lockfiles/npm.ts';
import { copyFreshness, localVersions } from './queries.ts';
import { inventoryOf } from './scan.ts';
import { markDirect } from './updates.ts';

export interface FolderSummary {
  /** « Nuxt 3.14.1 », « WordPress 6.8.2 » : la stack et la version de la copie locale. */
  stack: string[];
  /** Runtimes déclarés par le projet (`nodejs` 20, `php` 8.2). */
  runtimes: { name: string; version: string }[];
  /** Chemins relatifs au dossier : celui d'un monorepo est au-dessus (`../../pnpm-lock.yaml`). */
  lockfiles: string[];
  /** Paquets npm et Composer ; extensions et thèmes WordPress à part. */
  packages: { total: number; direct: number; dev: number };
  extensions: number;
  modifiedAt: string | null;
  /** Ce qui ferait échouer le scan (lockfile absent, stack inconnue), ou null. */
  problem: string | null;
}

/** Copie locale d'un projet lue comme au scan, sans réseau : le panneau « Dans ce dossier » de l'ajout d'un site. */
export async function folderSummary(path: string): Promise<FolderSummary> {
  const summary: FolderSummary = {
    stack: [],
    runtimes: [],
    lockfiles: [],
    packages: { total: 0, direct: 0, dev: 0 },
    extensions: 0,
    modifiedAt: copyFreshness(path),
    problem: null,
  };
  const npmLock = await locateNpmLockfile(path);
  if (npmLock) summary.lockfiles.push(relative(path, join(npmLock.root, npmLock.file)));
  if (existsSync(join(path, 'composer.lock'))) summary.lockfiles.push('composer.lock');
  try {
    const inv = await inventoryOf(path);
    const components = await markDirect(path, inv.components);
    const versions = localVersions(components);
    const packages = components.filter((c) => c.ecosystem === 'npm' || c.ecosystem === 'packagist');
    summary.stack = stackLabels(inv.stack, inv.framework?.split(',') ?? []).map((label) =>
      [label, versions[label.toLowerCase()]].filter(Boolean).join(' '),
    );
    summary.runtimes = components.filter((c) => c.ecosystem === 'runtime').map((c) => ({ name: c.name, version: c.version }));
    summary.packages = {
      total: packages.length,
      direct: packages.filter((c) => c.direct).length,
      dev: packages.filter((c) => c.isDev).length,
    };
    summary.extensions = components.filter((c) => c.ecosystem === 'wp-plugin' || c.ecosystem === 'wp-theme').length;
  } catch (err) {
    summary.problem = (err as Error).message;
  }
  return summary;
}
