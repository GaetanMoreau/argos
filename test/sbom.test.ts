import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { clients, components, scans, sites } from '../src/core/db/schema.ts';
import { buildSbom, sbomFileName } from '../src/core/sbom.ts';

/** Schéma officiel CycloneDX 1.6, embarqué dans le dépôt (aucun téléchargement pendant les tests). */
function validator() {
  const dir = join(import.meta.dirname, 'fixtures/cyclonedx');
  const load = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  // Le schéma utilise des mots-clés d'annotation (`meta:enum`) : mode non strict.
  const ajv = new Ajv({ strict: false, allErrors: true });
  // Module CommonJS : l'export par défaut se trouve sous `default` selon le chargeur.
  ((formats as any).default ?? formats)(ajv);
  // Formats internationalisés absents d'ajv-formats : acceptés tels quels.
  ajv.addFormat('iri-reference', true);
  ajv.addFormat('idn-email', true);
  ajv.addSchema(load('spdx.schema.json'));
  ajv.addSchema(load('jsf-0.82.schema.json'));
  return ajv.compile(load('bom-1.6.schema.json'));
}

const NOW = Date.parse('2026-12-09T10:00:00Z');

function setup(scanStatus: 'ok' | 'error' = 'ok') {
  const db = openDb(':memory:');
  const client = db.insert(clients).values({ name: 'Boulangerie Confidentielle' }).returning().get();
  const site = db
    .insert(sites)
    .values({ clientId: client.id, name: 'Site vitrine', path: '/Users/moi/Clients/secret/site', url: 'https://site.example' })
    .returning()
    .get();
  const scan = db
    .insert(scans)
    .values({ siteId: site.id, status: scanStatus, startedAt: new Date(NOW - 5000), finishedAt: new Date(NOW) })
    .returning()
    .get();
  const c = (ecosystem: string, name: string, version: string, extra: object = {}) => ({
    scanId: scan.id,
    ecosystem,
    name,
    version,
    isDev: false,
    source: 'lockfile' as const,
    ...extra,
  });
  db.insert(components)
    .values([
      c('npm', '@nuxt/kit', '4.2.1'),
      c('npm', 'nuxt', '4.2.1', { direct: true }),
      c('npm', 'vitest', '4.0.0', { isDev: true, direct: true }),
      c('packagist', 'getkirby/cms', '5.1.4', { direct: true }),
      c('wp-core', 'wordpress', '6.8.2', { direct: true, source: 'file' }),
      c('wp-plugin', 'formulaire-contact', '2.3.0', { direct: true, source: 'file', untracked: true }),
      c('runtime', 'php', '8.4', { source: 'manual' }),
    ])
    .run();
  return { db, siteId: site.id };
}

describe('buildSbom', () => {
  it('produit un CycloneDX 1.6 valide selon le schéma officiel', () => {
    const { db, siteId } = setup();
    const bom = buildSbom(db, siteId)!;
    const validate = validator();
    expect(validate(bom), JSON.stringify(validate.errors, null, 2)).toBe(true);
    expect(bom).toMatchObject({ bomFormat: 'CycloneDX', specVersion: '1.6', version: 1 });
    expect(bom.serialNumber).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
  });

  it('identifiants purl npm et Composer, pas de purl inventé pour WordPress, portée selon dev', () => {
    const { db, siteId } = setup();
    const byName = new Map(buildSbom(db, siteId)!.components.map((c: any) => [c.name, c]));
    expect(byName.get('kit')).toMatchObject({ type: 'library', group: '@nuxt', version: '4.2.1', purl: 'pkg:npm/%40nuxt/kit@4.2.1', scope: 'required' });
    expect(byName.get('vitest')).toMatchObject({ purl: 'pkg:npm/vitest@4.0.0', scope: 'optional' });
    expect(byName.get('cms')).toMatchObject({ group: 'getkirby', purl: 'pkg:composer/getkirby/cms@5.1.4' });
    const plugin = byName.get('formulaire-contact');
    expect(plugin.purl).toBeUndefined();
    expect(plugin.properties).toEqual(
      expect.arrayContaining([
        { name: 'argos:ecosystem', value: 'wp-plugin' },
        { name: 'argos:direct', value: 'true' },
        { name: 'argos:untracked', value: 'true' },
      ]),
    );
    expect(byName.get('wordpress')).toMatchObject({ type: 'framework', externalReferences: [{ type: 'website', url: 'https://wordpress.org/' }] });
    expect(byName.get('php')).toMatchObject({ type: 'platform', version: '8.4' });
    expect(byName.get('php').properties).toContainEqual({ name: 'argos:source', value: 'manual' });
  });

  it('décrit le site sans dévoiler le chemin local ni le client ; date du scan', () => {
    const { db, siteId } = setup();
    const bom = buildSbom(db, siteId)!;
    expect(bom.metadata).toMatchObject({
      timestamp: '2026-12-09T10:00:00.000Z',
      component: { type: 'application', name: 'Site vitrine', externalReferences: [{ type: 'website', url: 'https://site.example' }] },
      tools: { components: [{ type: 'application', name: 'Argos' }] },
    });
    const text = JSON.stringify(bom);
    expect(text).not.toContain('/Users/moi');
    expect(text).not.toContain('Confidentielle');
    expect(text).not.toContain('vulnerabilities');
  });

  it('le validateur rejette bien un document non conforme', () => {
    const { db, siteId } = setup();
    const bom = buildSbom(db, siteId)!;
    const validate = validator();
    expect(validate({ ...bom, components: [{ ...bom.components[0], scope: 'dev' }] })).toBe(false);
    expect(validate({ ...bom, specVersion: undefined })).toBe(false);
  });

  it('nom de fichier proposé', () => {
    expect(sbomFileName('Site vitrine (Été)')).toBe('site-vitrine-ete-sbom.cdx.json');
    expect(sbomFileName('***')).toBe('site-sbom.cdx.json');
  });

  it('site inconnu : null ; aucun scan réussi : erreur explicite', () => {
    expect(buildSbom(openDb(':memory:'), 999)).toBeNull();
    const { db, siteId } = setup('error');
    expect(() => buildSbom(db, siteId)).toThrow(/Aucun scan réussi/);
  });
});
