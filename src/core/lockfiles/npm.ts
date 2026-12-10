import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { dedupe, type Component } from '../types.ts';

const npm = (name: string, version: string, isDev: boolean): Component => ({
  ecosystem: 'npm',
  name,
  version,
  isDev,
  source: 'lockfile',
});

/** Emplacement d'un paquet tel que Node le résout depuis `from` : node_modules de chaque dossier parent. */
export function resolveLocation(packages: Record<string, any>, from: string, name: string): string | null {
  const parts = from ? from.split('/') : [];
  for (let i = parts.length; i >= 0; i--) {
    if (i > 0 && parts[i - 1] === 'node_modules') continue;
    const key = [...parts.slice(0, i), 'node_modules', name].join('/');
    if (packages[key]) return key;
  }
  return null;
}

/**
 * Paquets d'un workspace dans le lockfile d'un monorepo : ce qui est atteignable depuis ses dépendances (prod) et
 * ses devDependencies (dev). Les autres workspaces et la racine ne sont pas comptés.
 */
function workspacePackages(packages: Record<string, any>, workspace: string): Component[] {
  const reached = new Map<string, boolean>(); // emplacement → dev
  const queue: [string, boolean][] = [];
  const follow = (from: string, deps: Record<string, string> = {}, dev: boolean) => {
    for (const name of Object.keys(deps)) {
      let key = resolveLocation(packages, from, name);
      // Dépendance vers un autre workspace : on suit le lien.
      while (key && packages[key]?.link) key = packages[key].resolved ?? null;
      if (!key || !packages[key]) continue;
      const prev = reached.get(key);
      if (prev === false || (prev === true && dev)) continue;
      reached.set(key, dev);
      queue.push([key, dev]);
    }
  };
  const root = packages[workspace];
  follow(workspace, root.dependencies, false);
  follow(workspace, root.optionalDependencies, false);
  follow(workspace, root.peerDependencies, false);
  follow(workspace, root.devDependencies, true);
  while (queue.length) {
    const [key, dev] = queue.pop()!;
    if (reached.get(key) !== dev) continue; // repassé en prod entre-temps
    const entry = packages[key];
    for (const group of ['dependencies', 'optionalDependencies', 'peerDependencies']) follow(key, entry[group], dev);
  }
  const out: Component[] = [];
  for (const [key, dev] of reached) {
    const entry = packages[key];
    if (!key.includes('node_modules/') || !entry.version) continue; // workspace local
    const name = entry.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    out.push(npm(name, entry.version, dev));
  }
  return out;
}

/** package-lock.json (v1, v2, v3). `workspace` : chemin relatif du projet dans un monorepo. */
export function parsePackageLock(text: string, workspace?: string): Component[] {
  const lock = JSON.parse(text);
  const out: Component[] = [];

  if (lock.packages && workspace) {
    if (!lock.packages[workspace]) throw new Error(`Workspace ${workspace} absent du package-lock.json`);
    out.push(...workspacePackages(lock.packages, workspace));
  } else if (lock.packages) {
    for (const [path, entry] of Object.entries<any>(lock.packages)) {
      if (!path || entry.link || !entry.version) continue;
      const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      out.push(npm(name, entry.version, Boolean(entry.dev || entry.devOptional)));
    }
  } else {
    const walk = (deps: Record<string, any> = {}) => {
      for (const [name, entry] of Object.entries(deps)) {
        if (entry.version && !entry.version.startsWith('file:')) out.push(npm(name, entry.version, Boolean(entry.dev)));
        walk(entry.dependencies);
      }
    };
    walk(lock.dependencies);
  }
  return dedupe(out);
}

/** Découpe une clé pnpm (`/@scope/a@1.0.0(peer@2)`, `a@1.0.0`, `/a/1.0.0`) en nom et version. */
export function splitPnpmKey(key: string): { name: string; version: string } | null {
  const clean = key.replace(/^\//, '').replace(/\(.*$/, '');
  const at = clean.indexOf('@', 1);
  if (at > 0) return { name: clean.slice(0, at), version: clean.slice(at + 1) };
  const slash = clean.lastIndexOf('/');
  return slash > 0 ? { name: clean.slice(0, slash), version: clean.slice(slash + 1) } : null;
}

/** pnpm-lock.yaml (v5 à v9). `workspace` : en v9, seul cet importer est suivi ; avant, tout le lockfile est lu. */
export function parsePnpmLock(text: string, workspace?: string): Component[] {
  const lock = parseYaml(text) ?? {};
  const packages: Record<string, any> = lock.packages ?? {};
  const keys = Object.keys(packages);

  // Avant v9, chaque paquet porte son propre flag `dev`.
  if (keys.some((k) => typeof packages[k]?.dev === 'boolean')) {
    return dedupe(
      keys.flatMap((k) => {
        const p = splitPnpmKey(k);
        return p ? [npm(p.name, p.version, packages[k].dev === true)] : [];
      }),
    );
  }

  // v9 : on recalcule ce qui est atteignable depuis les dépendances de prod.
  const snapshots: Record<string, any> = lock.snapshots ?? {};
  const importers: Record<string, any> = lock.importers ?? {};
  if (workspace && !importers[workspace]) throw new Error(`Workspace ${workspace} absent du pnpm-lock.yaml`);
  const depKey = (name: string, version: string): string | null => {
    if (version.startsWith('link:') || version.startsWith('file:')) return null;
    return /^\d/.test(version) ? `${name}@${version}` : version; // sinon alias `vrai-nom@1.0.0`
  };
  /** Clés atteignables depuis les groupes de dépendances donnés des importers suivis. */
  const reach = (groups: string[]) => {
    const seen = new Set<string>();
    const stack: string[] = [];
    const todo = workspace ? [workspace] : Object.keys(importers);
    const visited = new Set(todo);
    while (todo.length) {
      const id = todo.pop()!;
      // Un paquet partagé du monorepo (`link:../../packages/shared`) n'apporte que ses dépendances de prod.
      for (const group of id === workspace || !workspace ? groups : ['dependencies', 'optionalDependencies']) {
        for (const [name, dep] of Object.entries<any>(importers[id]?.[group] ?? {})) {
          const version: string = typeof dep === 'string' ? dep : dep.version;
          const linked = version.startsWith('link:') && posix.join(id, version.slice(5));
          if (linked && importers[linked] && !visited.has(linked)) {
            visited.add(linked);
            todo.push(linked);
          }
          const k = depKey(name, version);
          if (k) stack.push(k);
        }
      }
    }
    while (stack.length) {
      const k = stack.pop()!;
      if (seen.has(k)) continue;
      seen.add(k);
      const snap = snapshots[k] ?? {};
      for (const group of ['dependencies', 'optionalDependencies']) {
        for (const [name, version] of Object.entries<string>(snap[group] ?? {})) {
          const next = depKey(name, version);
          if (next) stack.push(next);
        }
      }
    }
    return new Set([...seen].map((k) => k.replace(/\(.*$/, '')));
  };
  const prodBase = reach(['dependencies', 'optionalDependencies']);
  // Dans un workspace, les paquets des autres projets du monorepo sont exclus.
  const used = workspace ? reach(['dependencies', 'optionalDependencies', 'devDependencies']) : null;

  return dedupe(
    keys.flatMap((k) => {
      const p = splitPnpmKey(k);
      if (!p || (used && !used.has(`${p.name}@${p.version}`))) return [];
      return [npm(p.name, p.version, !prodBase.has(`${p.name}@${p.version}`))];
    }),
  );
}

/** yarn.lock (classic et berry). Yarn n'indique pas les dépendances de dev : tout est considéré prod. */
export function parseYarnLock(text: string): Component[] {
  const out: Component[] = [];
  let name: string | null = null;
  for (const line of text.split('\n')) {
    if (/^\S.*:$/.test(line) && !line.startsWith('#') && !line.startsWith('__metadata')) {
      const firstSpec = line.slice(0, -1).split(',')[0].trim().replace(/^"|"$/g, '');
      name = firstSpec.slice(0, firstSpec.indexOf('@', 1));
    } else if (name) {
      const m = line.match(/^ {2}version:? "?([^"\s]+)"?/);
      if (m) {
        if (!m[1].includes('use.local')) out.push(npm(name, m[1], false));
        name = null;
      }
    }
  }
  return dedupe(out);
}

const LOCKFILES: [string, (text: string, workspace?: string) => Component[]][] = [
  ['pnpm-lock.yaml', parsePnpmLock],
  ['package-lock.json', parsePackageLock],
  ['yarn.lock', (text) => parseYarnLock(text)],
];

/** Workspaces déclarés par un lockfile (chemins relatifs à son dossier). */
function lockfileWorkspaces(file: string, text: string): string[] {
  switch (file) {
    case 'package-lock.json':
      return Object.keys(JSON.parse(text).packages ?? {}).filter((k) => k && !k.split('/').includes('node_modules'));
    case 'pnpm-lock.yaml':
      return Object.keys(parseYaml(text)?.importers ?? {}).filter((k) => k !== '.');
    default: // yarn berry : `"@scope/app@workspace:apps/app":`
      return [...text.matchAll(/@workspace:([^",\s]+)/g)].map((m) => m[1]).filter((k) => k !== '.');
  }
}

export interface NpmLockfile {
  /** Dossier du lockfile : le projet, ou la racine du monorepo. */
  root: string;
  file: string;
  /** Chemin du projet dans le monorepo, absent si le lockfile est le sien. */
  workspace?: string;
}

/** Lockfile du projet : dans son dossier, sinon à la racine du monorepo dont il est un workspace. */
export async function locateNpmLockfile(dir: string): Promise<NpmLockfile | null> {
  for (let current = dir; ; current = dirname(current)) {
    for (const [file] of LOCKFILES) {
      if (!existsSync(join(current, file))) continue;
      if (current === dir) return { root: dir, file };
      // Premier lockfile parent : soit celui de notre monorepo, soit sans rapport avec le projet.
      const workspace = relative(current, dir).split(sep).join('/');
      const text = await readFile(join(current, file), 'utf8');
      return lockfileWorkspaces(file, text).includes(workspace) ? { root: current, file, workspace } : null;
    }
    if (dirname(current) === current) return null;
  }
}

/** Dossiers des workspaces d'un monorepo (vide si `dir` n'en est pas la racine). */
export async function npmWorkspaces(dir: string): Promise<string[]> {
  for (const [file] of LOCKFILES) {
    const path = join(dir, file);
    if (existsSync(path)) return lockfileWorkspaces(file, await readFile(path, 'utf8')).map((w) => join(dir, w));
  }
  return [];
}

/** Composants npm du projet, ou `null` sans lockfile. Dans un monorepo, seuls ceux du workspace. */
export async function readNpmLockfile(dir: string, located?: NpmLockfile | null): Promise<Component[] | null> {
  const lock = located === undefined ? await locateNpmLockfile(dir) : located;
  if (!lock) return null;
  const parse = LOCKFILES.find(([file]) => file === lock.file)![1];
  return parse(await readFile(join(lock.root, lock.file), 'utf8'), lock.workspace);
}
