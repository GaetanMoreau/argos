import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJsonIfExists } from '../json.ts';
import { parseComposerLock, phpRuntime } from '../lockfiles/composer.ts';
import { readNpmLockfile } from '../lockfiles/npm.ts';
import type { StackAdapter } from '../types.ts';

/** Exigences de plateforme (`php`, `ext-…`, `lib-…`, `composer-…`) : pas des paquets. */
const isPlatform = (name: string) => name === 'php' || /^(ext|lib|composer)-/.test(name) || name === 'composer';

/**
 * Tout projet PHP géré par Composer (Laravel, Symfony, Craft CMS, Statamic, Drupal…) que les autres adaptateurs ne
 * reconnaissent pas : un composer.json qui déclare au moins une dépendance de production. Un composer.json réduit à des
 * outils de dev (php-cs-fixer dans un projet JavaScript) ne compte pas. Sans composer.lock, le projet est reconnu mais
 * son scan échoue avec un message explicite.
 */
export const php: StackAdapter = {
  id: 'php',
  fallback: true,

  async detect(dir) {
    const composer = await readJsonIfExists(join(dir, 'composer.json'));
    return Object.keys(composer?.require ?? {}).some((name) => !isPlatform(name));
  },

  async inventory(dir) {
    const lockPath = join(dir, 'composer.lock');
    if (!existsSync(lockPath)) throw new Error(`Aucun composer.lock dans ${dir} : lancer composer install`);
    const out = parseComposerLock(await readFile(lockPath, 'utf8'));

    const runtime = phpRuntime(await readJsonIfExists(join(dir, 'composer.json')));
    if (runtime) out.push(runtime);

    // Build front éventuel (Vite, Mix) : ses dépendances finissent dans les assets publiés.
    out.push(...((await readNpmLockfile(dir)) ?? []));
    return out;
  },
};
