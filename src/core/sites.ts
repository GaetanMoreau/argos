import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { detectAdapters } from './adapters/index.ts';
import type { Db } from './db/index.ts';
import { clients, findings, httpChecks, pagespeedRuns, scans, sites } from './db/schema.ts';
import { folderSummary } from './folder.ts';
import { locateNpmLockfile, npmWorkspaces } from './lockfiles/npm.ts';

/** Erreur de saisie : le message est destiné à l'utilisateur. */
export class InputError extends Error {}

const clientName = (name: string) => {
  const clean = name.trim();
  if (!clean) throw new InputError('Le nom du client est obligatoire');
  return clean;
};

/** Chemin absolu ; `~` désigne le dossier personnel (`~/` ou `~\\` sous Windows). */
export function expandPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed === '~') return homedir();
  return resolve(/^~[\\/]/.test(trimmed) ? join(homedir(), trimmed.slice(2)) : trimmed);
}

/** Forme comparable d'un chemin absolu : sous Windows, les chemins ne tiennent pas compte de la casse. */
const pathKey = (path: string, platform: NodeJS.Platform) => (platform === 'win32' ? path.toLowerCase() : path);

export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return pathKey(a, platform) === pathKey(b, platform);
}

/** Site déjà suivi dans ce dossier (chemin absolu), s'il y en a un. */
export function siteAtPath(db: Db, path: string, platform: NodeJS.Platform = process.platform) {
  return db
    .select()
    .from(sites)
    .all()
    .find((s) => samePath(s.path, path, platform));
}

/** Test « ce dossier est-il déjà suivi ? » pour plusieurs chemins, en une seule lecture de la base. */
export function trackedPaths(db: Db): (path: string) => boolean {
  const known = new Set(db.select({ path: sites.path }).from(sites).all().map((s) => pathKey(s.path, process.platform)));
  return (path) => known.has(pathKey(path, process.platform));
}

/** Exemple affiché dans le champ du dossier, dans la forme des chemins du système. */
export function pathPlaceholder(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'C:\\Users\\vous\\Sites\\client\\projet' : '~/Sites/client/projet';
}

/**
 * Qui peut lire les données d'Argos (base, journaux, clé PageSpeed). Sous Windows, les droits 0600 et 0700 sont sans
 * effet : seul le dossier utilisateur (`C:\Users\…`) les protège des autres comptes.
 */
export function dataPrivacy(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? 'à l’abri des autres comptes si Argos est installé dans votre dossier utilisateur'
    : 'lisible par votre seul compte';
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

export function createClient(db: Db, name: string) {
  const clean = clientName(name);
  const row = db.insert(clients).values({ name: clean }).onConflictDoNothing().returning().get();
  if (!row) throw new InputError(`Le client « ${clean} » existe déjà`);
  return row;
}

/** Nom par défaut : celui du dossier, préfixé par le monorepo pour un workspace (« Odyssée - app »). */
async function defaultSiteName(path: string): Promise<string> {
  const lock = await locateNpmLockfile(path).catch(() => null);
  return lock?.workspace ? `${basename(lock.root)} - ${basename(path)}` : basename(path);
}

/** Workspaces d'un monorepo dont la stack est reconnue : chacun devient un site à part. */
async function workspaceSites(dir: string): Promise<{ path: string; stack: string[] }[]> {
  const out = [];
  for (const path of await npmWorkspaces(dir).catch(() => [])) {
    const stack = isDir(path) ? (await detectAdapters(path)).map((a) => a.id) : [];
    if (stack.length) out.push({ path, stack });
  }
  return out;
}

/**
 * Sites contenus dans un dossier : lui-même s'il en est un, sinon les workspaces de son monorepo, sinon ses
 * sous-dossiers (et les workspaces des monorepos qu'il contient).
 */
export async function discoverSites(dir: string): Promise<{ path: string; stack: string[] }[]> {
  const stack = (await detectAdapters(dir)).map((a) => a.id);
  if (stack.length) return [{ path: dir, stack }];
  const workspaces = await workspaceSites(dir);
  if (workspaces.length) return workspaces;
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    const sub = (await detectAdapters(path)).map((a) => a.id);
    out.push(...(sub.length ? [{ path, stack: sub }] : await workspaceSites(path)));
  }
  return out;
}

/** État d'un dossier candidat : existe-t-il, quelle stack, est-il déjà suivi, et ses sous-dossiers (pour l'autocomplétion). */
export async function inspectPath(db: Db, input: string) {
  const path = expandPath(input);
  const exists = isDir(path);
  // Pour un chemin en cours de saisie, on suggère depuis le dernier dossier existant.
  const inside = exists && /[\\/]$/.test(input.trim());
  const base = inside ? path : dirname(path);
  const prefix = inside ? '' : basename(path).toLowerCase();
  const suggestions = isDir(base)
    ? readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
        .filter((e) => e.name.toLowerCase().startsWith(prefix))
        .slice(0, 30)
        .map((e) => join(base, e.name))
    : [];
  const stack = exists ? (await detectAdapters(path)).map((a) => a.id) : [];
  const known = trackedPaths(db);
  return {
    path,
    exists,
    stack,
    registered: known(path),
    suggestions,
    defaultName: exists ? await defaultSiteName(path) : basename(path),
    // Racine d'un monorepo : ses projets, à ajouter un par un.
    workspaces: exists && !stack.length ? (await workspaceSites(path)).map((w) => ({ ...w, registered: known(w.path) })) : [],
    folder: stack.length ? await folderSummary(path) : null,
  };
}

export interface NewSite {
  clientId: number;
  path: string;
  name?: string;
  url?: string;
  hosting?: string;
  phpVersion?: string;
  dkimSelector?: string;
}

/** `mon-site.fr` → `https://mon-site.fr` ; vide → null. */
export function normalizeUrl(input: string | null | undefined): string | null {
  const url = input?.trim();
  if (!url) return null;
  const full = /^https?:\/\//.test(url) ? url : `https://${url}`;
  try {
    new URL(full);
  } catch {
    throw new InputError(`URL invalide : ${url}`);
  }
  return full;
}

/** `8.5`, `8.5.1` ; vide → null (retour à l'estimation). */
export function normalizePhpVersion(input: string | null | undefined): string | null {
  const version = input?.trim().replace(/^php\s*/i, '');
  if (!version) return null;
  if (!/^\d+\.\d+(\.\d+)?$/.test(version)) throw new InputError(`Version de PHP invalide : ${input} (attendu : 8.5 ou 8.5.1)`);
  return version;
}

/** Sélecteur DKIM : un ou plusieurs labels DNS (`s2024`, `k1.mail`) ; vide → null. */
export function normalizeDkimSelector(input: string | null | undefined): string | null {
  const selector = input?.trim().toLowerCase();
  if (!selector) return null;
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(selector)) {
    throw new InputError(`Sélecteur DKIM invalide : ${input} (attendu : le nom avant « ._domainkey », ex. s2024)`);
  }
  return selector;
}

export interface SiteChanges {
  url?: string | null;
  hosting?: string | null;
  phpVersion?: string | null;
  dkimSelector?: string | null;
}

function normalizedSiteChanges(changes: SiteChanges): Partial<typeof sites.$inferInsert> {
  const set: Partial<typeof sites.$inferInsert> = {};
  if ('url' in changes) set.url = normalizeUrl(changes.url);
  if ('hosting' in changes) set.hosting = changes.hosting?.trim() || null;
  if ('phpVersion' in changes) set.phpVersion = normalizePhpVersion(changes.phpVersion);
  if ('dkimSelector' in changes) set.dkimSelector = normalizeDkimSelector(changes.dkimSelector);
  return set;
}

function saveSite(db: Db, id: number, set: Partial<typeof sites.$inferInsert>) {
  if (!Object.keys(set).length) throw new InputError('Aucune modification fournie');
  const row = db.update(sites).set(set).where(eq(sites.id, id)).returning().get();
  if (!row) throw new InputError('Site introuvable');
  return row;
}

export function updateSite(db: Db, id: number, changes: SiteChanges) {
  return saveSite(db, id, normalizedSiteChanges(changes));
}

/**
 * Change le dossier local d'un site, par exemple après un scan en échec faute de stack reconnue. Son historique est
 * conservé ; le prochain scan lit le nouveau dossier.
 */
export async function moveSite(db: Db, id: number, input: string) {
  return updateSiteWithPath(db, id, { path: input });
}

/** Valide le dossier et les autres champs avant de les enregistrer ensemble. */
export async function updateSiteWithPath(db: Db, id: number, { path: input, ...changes }: SiteChanges & { path?: string }) {
  const current = db.select().from(sites).where(eq(sites.id, id)).get();
  if (!current) throw new InputError('Site introuvable');
  const set = normalizedSiteChanges(changes);
  if (input === undefined) return saveSite(db, id, set);
  const path = expandPath(input);
  if (!isDir(path)) throw new InputError(`Dossier introuvable : ${path}`);
  const other = siteAtPath(db, path);
  if (other && other.id !== id) throw new InputError(`Ce dossier est déjà suivi : ${path}`);
  const stack = (await detectAdapters(path)).map((a) => a.id);
  if (!stack.length) {
    throw new InputError(`Aucune stack reconnue dans ${path} : il doit contenir WordPress, un composer.json ou un package.json avec son lockfile`);
  }
  return saveSite(db, id, { ...set, path, stack: stack.join(',') });
}

/**
 * Supprime un site et tout ce qu'Argos en sait (scans, inventaires, failles, rapports HTTP, analyses PageSpeed).
 * Les fichiers du projet ne sont pas touchés ; le client est conservé.
 */
export function deleteSite(db: Db, id: number) {
  return db.transaction((tx) => {
    const site = tx.select().from(sites).where(eq(sites.id, id)).get();
    if (!site) throw new InputError('Site introuvable');
    tx.delete(httpChecks).where(eq(httpChecks.siteId, id)).run();
    tx.delete(pagespeedRuns).where(eq(pagespeedRuns.siteId, id)).run();
    const removedFindings = tx.delete(findings).where(eq(findings.siteId, id)).returning({ id: findings.id }).all().length;
    // Les composants suivent leurs scans (ON DELETE CASCADE).
    const removedScans = tx.delete(scans).where(eq(scans.siteId, id)).returning({ id: scans.id }).all().length;
    tx.delete(sites).where(eq(sites.id, id)).run();
    return { site, scans: removedScans, findings: removedFindings };
  });
}

type SiteInput = Omit<NewSite, 'clientId'>;

async function prepareSite(db: Db, input: SiteInput) {
  const path = expandPath(input.path);
  if (!existsSync(path) || !isDir(path)) throw new InputError(`Dossier introuvable : ${path}`);
  if (siteAtPath(db, path)) throw new InputError(`Ce dossier est déjà suivi : ${path}`);

  const url = normalizeUrl(input.url);
  const stack = (await detectAdapters(path)).map((a) => a.id);
  const values = {
    path,
    name: input.name?.trim() || (await defaultSiteName(path)),
    url,
    hosting: input.hosting?.trim() || null,
    phpVersion: normalizePhpVersion(input.phpVersion),
    dkimSelector: normalizeDkimSelector(input.dkimSelector),
    stack: stack.join(','),
  };
  return { values, stack };
}

export async function createSite(db: Db, { clientId, ...input }: NewSite) {
  if (!db.select().from(clients).where(eq(clients.id, clientId)).get()) throw new InputError('Client introuvable');
  const { values, stack } = await prepareSite(db, input);
  const site = db.insert(sites).values({ ...values, clientId }).onConflictDoNothing().returning().get();
  if (!site) throw new InputError(`Ce dossier est déjà suivi : ${values.path}`);
  return { site, stack };
}

/** Crée le client et son premier site dans une même transaction. */
export async function createSiteWithClient(db: Db, input: SiteInput, name: string) {
  const clean = clientName(name);
  const { values, stack } = await prepareSite(db, input);
  return db.transaction((tx) => {
    const client = tx.insert(clients).values({ name: clean }).onConflictDoNothing().returning().get();
    if (!client) throw new InputError(`Le client « ${clean} » existe déjà`);
    const site = tx.insert(sites).values({ ...values, clientId: client.id }).onConflictDoNothing().returning().get();
    if (!site) throw new InputError(`Ce dossier est déjà suivi : ${values.path}`);
    return { client, site, stack };
  });
}
