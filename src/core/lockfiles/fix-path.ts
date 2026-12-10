import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import type { Db } from '../db/index.ts';
import { getJson, mapLimit, type Fetch } from '../http.ts';
import { locateNpmLockfile, resolveLocation, splitPnpmKey } from './npm.ts';

/** `yarn-classic` (v1) n'a pas de commande pour mettre à jour une dépendance indirecte, contrairement à Berry. */
export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'yarn-classic';

/**
 * Comment corriger une faille d'une dépendance npm indirecte :
 * - `update` : chaque paquet parent accepte déjà la version corrigée, une mise à jour du lockfile suffit ;
 * - `parent` : au moins un parent la refuse (`blockers`) : le mettre à jour, ou forcer la version (overrides).
 */
export type FixPath =
  | { by: 'update'; manager: PackageManager }
  | { by: 'parent'; manager: PackageManager; blockers: { name: string; range: string }[] };

/** Paquet qui dépend du composant, et la plage qu'il demande (`null` : inconnue). */
export interface ParentRange {
  name: string;
  range: string | null;
}

const GROUPS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
/** Les versions publiées sur le registre ne changent jamais : un long cache suffit. */
const REGISTRY_TTL = 30 * 24 * 60 * 60 * 1000;

/** package-lock.json v2/v3 : paquets dont la dépendance `name` se résout vers `version`. `null` pour le format v1. */
export function npmLockParents(text: string, name: string, version: string): ParentRange[] | null {
  const packages: Record<string, any> | undefined = JSON.parse(text).packages;
  if (!packages) return null;
  const out: ParentRange[] = [];
  for (const [key, entry] of Object.entries<any>(packages)) {
    // Le projet et ses workspaces ne sont pas des parents : une dépendance qu'ils déclarent est directe.
    if (!key.includes('node_modules/') || entry.link) continue;
    for (const group of GROUPS) {
      const range = entry[group]?.[name];
      if (typeof range !== 'string') continue;
      const location = resolveLocation(packages, key, name);
      if (location && packages[location].version === version) {
        out.push({ name: entry.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length), range });
      }
    }
  }
  return out;
}

/** Nom et plage d'une spécification yarn (`ufo@^1.5.0`, `@scope/a@npm:^1.0.0`). */
function splitYarnSpec(spec: string): { name: string; range: string } {
  const at = spec.indexOf('@', 1);
  return { name: spec.slice(0, at), range: spec.slice(at + 1).replace(/^npm:/, '') };
}

interface YarnEntry {
  specs: { name: string; range: string }[];
  version: string | null;
  deps: Record<string, string>;
}

function parseYarnEntries(text: string): YarnEntry[] {
  const entries: YarnEntry[] = [];
  let current: YarnEntry | null = null;
  let inDeps = false;
  for (const line of text.split('\n')) {
    if (/^\S.*:$/.test(line)) {
      current = null;
      if (line.startsWith('#') || line.startsWith('__metadata')) continue;
      const specs = line.slice(0, -1).split(',').map((s) => splitYarnSpec(s.trim().replace(/^"|"$/g, '')));
      current = { specs, version: null, deps: {} };
      entries.push(current);
      inDeps = false;
    } else if (current) {
      const version = line.match(/^ {2}version:? "?([^"\s]+)"?/);
      if (version) current.version = version[1];
      if (/^ {2}\S/.test(line)) inDeps = /^ {2}(dependencies|optionalDependencies|peerDependencies):$/.test(line);
      const dep = inDeps && line.match(/^ {4}"?(@?[^"\s:]+)"?:?\s+"?([^"]*?)"?\s*$/);
      if (dep) current.deps[dep[1]] = dep[2].replace(/^npm:/, '');
    }
  }
  return entries;
}

/** yarn.lock (classic et Berry) : la clé de chaque entrée liste les plages qui se résolvent vers sa version. */
export function yarnLockParents(text: string, name: string, version: string): ParentRange[] {
  const entries = parseYarnEntries(text);
  const ranges = new Set(
    entries
      .filter((e) => e.version === version)
      .flatMap((e) => e.specs.filter((s) => s.name === name).map((s) => s.range)),
  );
  const out: ParentRange[] = [];
  for (const e of entries) {
    const range = e.deps[name];
    // Le projet lui-même (Berry : `site@workspace:.`) n'est pas un parent.
    if (range === undefined || !ranges.has(range) || e.specs[0]?.range.startsWith('workspace:')) continue;
    out.push({ name: e.specs[0].name, range });
  }
  return out;
}

/**
 * pnpm-lock.yaml : paquets (nom et version) dont la dépendance `name` est résolue en `version`. Le lockfile ne garde
 * pas les plages demandées : elles sont lues ensuite sur le registre npm.
 */
export function pnpmLockParents(text: string, name: string, version: string): { name: string; version: string }[] {
  const lock = parseYaml(text) ?? {};
  // v9 : dépendances dans `snapshots` ; avant, dans `packages`.
  const source: Record<string, any> = lock.snapshots ?? lock.packages ?? {};
  const out: { name: string; version: string }[] = [];
  for (const [key, entry] of Object.entries<any>(source)) {
    const resolved = ['dependencies', 'optionalDependencies']
      .map((g) => entry?.[g]?.[name])
      .find((v) => typeof v === 'string');
    if (!resolved || resolved.replace(/\(.*$/, '') !== version) continue;
    const parent = splitPnpmKey(key);
    if (parent) out.push(parent);
  }
  return out;
}

const encodeName = (name: string) => (name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name));

/** Plage demandée par `parent@version` pour `name`, d'après son package.json publié ; `null` si injoignable. */
async function registryRange(db: Db, fetcher: Fetch, parent: { name: string; version: string }, name: string) {
  try {
    const manifest = await getJson(db, fetcher, `https://registry.npmjs.org/${encodeName(parent.name)}/${parent.version}`, REGISTRY_TTL);
    const range = GROUPS.map((g) => manifest?.[g]?.[name]).find((r) => typeof r === 'string');
    return range ?? null;
  } catch {
    return null;
  }
}

/** Verdict à partir des parents ; `null` quand on ne peut pas conclure (aucun parent, plage inconnue ou non semver). */
export function fixPathFrom(manager: PackageManager, parents: ParentRange[], fixedIn: string): FixPath | null {
  if (!parents.length || parents.some((p) => !p.range || !semver.validRange(p.range, { loose: true }))) return null;
  const blockers = new Map<string, { name: string; range: string }>();
  for (const p of parents) {
    if (!semver.satisfies(fixedIn, p.range!, { loose: true, includePrerelease: true })) {
      blockers.set(`${p.name}|${p.range}`, { name: p.name, range: p.range! });
    }
  }
  return blockers.size ? { by: 'parent', manager, blockers: [...blockers.values()] } : { by: 'update', manager };
}

export interface FixTarget {
  name: string;
  /** Versions installées concernées par la faille. */
  versions: string[];
  fixedIn: string;
}

/**
 * Pour chaque faille npm indirecte, dit si une mise à jour du lockfile suffit à installer la version corrigée.
 * `null` quand on ne sait pas : pas de lockfile lisible, format non pris en charge, registre injoignable.
 */
export async function npmFixPaths(db: Db, fetcher: Fetch, dir: string, targets: FixTarget[]): Promise<(FixPath | null)[]> {
  const located = await locateNpmLockfile(dir).catch(() => null);
  if (!located || !targets.length) return targets.map(() => null);
  const text = await readFile(join(located.root, located.file), 'utf8').catch(() => null);
  if (text === null) return targets.map(() => null);

  let manager: PackageManager;
  let parentsOf: (name: string, version: string) => Promise<ParentRange[] | null>;
  switch (located.file) {
    case 'package-lock.json':
      manager = 'npm';
      parentsOf = async (name, version) => npmLockParents(text, name, version);
      break;
    case 'yarn.lock':
      manager = text.includes('__metadata:') ? 'yarn' : 'yarn-classic';
      parentsOf = async (name, version) => yarnLockParents(text, name, version);
      break;
    default:
      manager = 'pnpm';
      parentsOf = async (name, version) => {
        const parents = pnpmLockParents(text, name, version);
        const ranges = await mapLimit(parents, 6, (p) => registryRange(db, fetcher, p, name));
        return parents.map((p, i) => ({ name: p.name, range: ranges[i] }));
      };
  }

  return Promise.all(
    targets.map(async (t) => {
      try {
        const lists = await Promise.all(t.versions.map((v) => parentsOf(t.name, v)));
        if (lists.some((l) => l === null)) return null;
        return fixPathFrom(manager, lists.flat() as ParentRange[], t.fixedIn);
      } catch {
        return null;
      }
    }),
  );
}
