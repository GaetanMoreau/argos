import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { root, type Db } from './db/index.ts';
import { components, scans, sites } from './db/schema.ts';
import { InputError } from './sites.ts';

/**
 * Inventaire du dernier scan réussi au format CycloneDX 1.6 (JSON). Fait pour être transmis : ni chemin local, ni
 * nom du client, ni failles. Argos ne garde pas l'arbre des dépendances, d'où l'absence de section `dependencies`.
 */

type Row = typeof components.$inferSelect;

const argosVersion = (() => {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string;
  } catch {
    return undefined;
  }
})();

/** `@nuxt/kit` → groupe `@nuxt`, nom `kit` ; `getkirby/cms` → groupe `getkirby`, nom `cms`. */
function split(name: string): { group?: string; name: string } {
  const i = name.lastIndexOf('/');
  return i > 0 ? { group: name.slice(0, i), name: name.slice(i + 1) } : { name };
}

/** purl pour les écosystèmes qui en ont un officiel ; WordPress n'en a pas (le type `wordpress` n'est qu'une proposition). */
function purl(c: Row): string | undefined {
  const version = encodeURIComponent(c.version);
  if (c.ecosystem === 'npm') return `pkg:npm/${c.name.replace(/^@/, '%40')}@${version}`;
  if (c.ecosystem === 'packagist') return `pkg:composer/${c.name}@${version}`;
  return undefined;
}

function typeOf(c: Row): 'library' | 'framework' | 'platform' {
  if (c.ecosystem === 'runtime') return 'platform';
  if (c.ecosystem === 'wp-core') return 'framework';
  return 'library';
}

function component(c: Row) {
  const id = purl(c);
  return {
    type: typeOf(c),
    'bom-ref': `${c.ecosystem}:${c.name}@${c.version}`,
    ...split(c.name),
    version: c.version,
    scope: c.isDev ? 'optional' : 'required',
    ...(id && { purl: id }),
    ...(c.ecosystem === 'wp-core' && { externalReferences: [{ type: 'website', url: 'https://wordpress.org/' }] }),
    properties: [
      { name: 'argos:ecosystem', value: c.ecosystem },
      { name: 'argos:direct', value: String(c.direct) },
      { name: 'argos:source', value: c.source },
      ...(c.untracked ? [{ name: 'argos:untracked', value: 'true' }] : []),
    ],
  };
}

/** SBOM du site, ou `null` s'il n'existe pas ; erreur s'il n'a jamais été scanné avec succès. */
export function buildSbom(db: Db, siteId: number) {
  const site = db.select().from(sites).where(eq(sites.id, siteId)).get();
  if (!site) return null;
  const scan = db
    .select()
    .from(scans)
    .where(and(eq(scans.siteId, siteId), eq(scans.status, 'ok')))
    .orderBy(desc(scans.id))
    .limit(1)
    .get();
  if (!scan) throw new InputError(`Aucun scan réussi pour « ${site.name} » : lancez d’abord argos scan --site ${site.id}`);

  const rows = db.select().from(components).where(eq(components.scanId, scan.id)).orderBy(components.ecosystem, components.name).all();
  // Une même version peut apparaître deux fois (plusieurs emplacements du lockfile) : bom-ref doit rester unique.
  const unique = [...new Map(rows.map((c) => [`${c.ecosystem}:${c.name}@${c.version}`, c])).values()];

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: (scan.finishedAt ?? scan.startedAt).toISOString(),
      tools: { components: [{ type: 'application', name: 'Argos', ...(argosVersion && { version: argosVersion }) }] },
      component: {
        type: 'application',
        'bom-ref': 'site',
        name: site.name,
        ...(site.url && { externalReferences: [{ type: 'website', url: site.url }] }),
      },
    },
    components: unique.map(component),
  };
}

/** Nom de fichier proposé : `site-vitrine-sbom.cdx.json`. */
export function sbomFileName(siteName: string): string {
  const slug = siteName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'site'}-sbom.cdx.json`;
}
