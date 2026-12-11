import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/core/db/index.ts';
import { clients as clientRows, sites as siteRows } from '../src/core/db/schema.ts';
import {
  createClient,
  createSite,
  createSiteWithClient,
  deleteSite,
  expandPath,
  InputError,
  inspectPath,
  moveSite,
  pathPlaceholder,
  samePath,
  siteAtPath,
  updateSite,
  updateSiteWithPath,
} from '../src/core/sites.ts';

describe('expandPath', () => {
  it('développe ~ et rend le chemin absolu', () => {
    expect(expandPath('~/Sites/a')).toBe(join(homedir(), 'Sites/a'));
    expect(expandPath('~')).toBe(homedir());
    expect(expandPath('  /tmp/x  ')).toBe(resolve('/tmp/x'));
  });

  it('accepte aussi ~\\ (Windows)', () => {
    expect(expandPath('~\\Sites')).toBe(join(homedir(), 'Sites'));
  });
});

describe('chemins déjà suivis', () => {
  it('Windows : même dossier quelle que soit la casse ; ailleurs, la casse compte', () => {
    expect(samePath('C:\\Sites\\Projet', 'c:\\sites\\projet', 'win32')).toBe(true);
    expect(samePath('/Sites/Projet', '/sites/projet', 'linux')).toBe(false);
    expect(samePath('/Sites/Projet', '/Sites/Projet', 'darwin')).toBe(true);
  });

  it('retrouve le site d’un dossier saisi avec une autre casse sous Windows', () => {
    const db = openDb(':memory:');
    const client = createClient(db, 'Client');
    db.insert(siteRows).values({ clientId: client.id, name: 'Projet', path: 'C:\\Sites\\Projet', stack: 'npm' }).run();
    expect(siteAtPath(db, 'c:\\sites\\projet', 'win32')?.name).toBe('Projet');
    expect(siteAtPath(db, 'c:\\sites\\projet', 'linux')).toBeUndefined();
  });
});

describe('pathPlaceholder', () => {
  it('exemple de chemin dans la forme du système', () => {
    expect(pathPlaceholder('darwin')).toBe('~/Sites/client/projet');
    expect(pathPlaceholder('linux')).toBe('~/Sites/client/projet');
    expect(pathPlaceholder('win32')).toBe('C:\\Users\\vous\\Sites\\client\\projet');
  });
});

describe('clients et sites', () => {
  let db: Db;
  let root: string;
  let project: string;

  beforeEach(() => {
    db = openDb(':memory:');
    root = mkdtempSync(join(tmpdir(), 'argos-sites-'));
    project = join(root, 'boutique');
    mkdirSync(project);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^4' } }));
    mkdirSync(join(root, 'brouillon'));
  });

  it('refuse un client vide ou en double', () => {
    createClient(db, 'Atelier');
    expect(() => createClient(db, '  ')).toThrow(InputError);
    expect(() => createClient(db, 'Atelier')).toThrow(/existe déjà/);
  });

  it('crée un site : nom par défaut, URL complétée, stack détectée, doublon refusé', async () => {
    const client = createClient(db, 'Atelier');
    const { site, stack } = await createSite(db, { clientId: client.id, path: project, url: 'boutique.fr' });
    expect(site).toMatchObject({ name: 'boutique', url: 'https://boutique.fr', stack: 'nuxt', phpVersion: null });
    expect(stack).toEqual(['nuxt']);
    await expect(createSite(db, { clientId: client.id, path: project })).rejects.toThrow(/déjà suivi/);
    await expect(createSite(db, { clientId: client.id, path: join(root, 'absent') })).rejects.toThrow(/introuvable/);
    const advanced = await createSite(db, { clientId: client.id, path: join(root, 'brouillon'), phpVersion: '8.3', dkimSelector: 'S2024' });
    expect(advanced.site).toMatchObject({ phpVersion: '8.3', dkimSelector: 's2024' });
  });

  it('inspecte un chemin en cours de saisie et suggère les sous-dossiers', async () => {
    const partial = await inspectPath(db, join(root, 'bo'));
    expect(partial.exists).toBe(false);
    expect(partial.suggestions).toEqual([project]);

    const full = await inspectPath(db, `${root}/`);
    expect(full.suggestions.sort()).toEqual([join(root, 'boutique'), join(root, 'brouillon')]);

    const target = await inspectPath(db, project);
    expect(target).toMatchObject({ exists: true, stack: ['nuxt'], registered: false });
    expect(target.folder?.problem).toMatch(/Aucun lockfile/);
    expect((await inspectPath(db, join(root, 'brouillon'))).folder).toBeNull();
  });

  it('résume le dossier comme au scan : stack et version, Node, lockfile, dépendances', async () => {
    writeFileSync(join(project, '.nvmrc'), 'v20\n');
    writeFileSync(
      join(project, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { nuxt: '^4' } },
          'node_modules/nuxt': { version: '4.1.0' },
          'node_modules/vue': { version: '3.5.0' },
          'node_modules/vitest': { version: '3.0.0', dev: true },
        },
      }),
    );
    expect((await inspectPath(db, project)).folder).toMatchObject({
      stack: ['Nuxt 4.1.0'],
      runtimes: [{ name: 'nodejs', version: '20' }],
      lockfiles: ['package-lock.json'],
      packages: { total: 3, direct: 1, dev: 1 },
      extensions: 0,
      problem: null,
    });
  });

  it('change le dossier d’un site : stack détectée, dossier vide ou déjà suivi refusé', async () => {
    const client = createClient(db, 'Atelier');
    const { site } = await createSite(db, { clientId: client.id, path: join(root, 'brouillon') });
    expect(site.stack).toBe('');
    await expect(moveSite(db, site.id, join(root, 'brouillon'))).rejects.toThrow(/Aucune stack reconnue/);
    await expect(moveSite(db, site.id, join(root, 'absent'))).rejects.toThrow(/introuvable/);
    expect(await moveSite(db, site.id, project)).toMatchObject({ id: site.id, path: project, stack: 'nuxt' });
    // Le même dossier pour le même site : rien à refuser.
    expect((await moveSite(db, site.id, `${project}/`)).path).toBe(project);
    const { site: other } = await createSite(db, { clientId: client.id, path: root });
    await expect(moveSite(db, other.id, project)).rejects.toThrow(/déjà suivi/);
    const spare = join(root, 'autre');
    mkdirSync(spare);
    writeFileSync(join(spare, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^4' } }));
    await expect(moveSite(db, 999, spare)).rejects.toThrow(/Site introuvable/);
  });
});

describe('modification de site', () => {
  it('normalise et valide l’URL, vide = aucune URL', async () => {
    const db = openDb(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'argos-upd-'));
    const client = createClient(db, 'A');
    const { site } = await createSite(db, { clientId: client.id, path: dir });
    expect(updateSite(db, site.id, { url: 'mon-site.fr' }).url).toBe('https://mon-site.fr');
    expect(updateSite(db, site.id, { url: '' }).url).toBeNull();
    expect(() => updateSite(db, site.id, { url: 'pas une url' })).toThrow(/URL invalide/);
    expect(() => updateSite(db, 999, { hosting: 'x' })).toThrow(/introuvable/);
    expect(updateSite(db, site.id, { dkimSelector: ' S2024 ' }).dkimSelector).toBe('s2024');
    expect(updateSite(db, site.id, { dkimSelector: 'k1.mail' }).dkimSelector).toBe('k1.mail');
    expect(updateSite(db, site.id, { dkimSelector: '' }).dkimSelector).toBeNull();
    expect(() => updateSite(db, site.id, { dkimSelector: 's2024._domainkey' })).toThrow(/Sélecteur DKIM invalide/);
    expect(() => updateSite(db, site.id, { dkimSelector: 'avec espace' })).toThrow(/Sélecteur DKIM invalide/);
    expect(() => updateSite(db, site.id, {})).toThrow(/Aucune modification/);
  });

  it('valide tous les champs avant de changer le dossier', async () => {
    const db = openDb(':memory:');
    const root = mkdtempSync(join(tmpdir(), 'argos-atomic-'));
    const original = join(root, 'original');
    const replacement = join(root, 'replacement');
    for (const dir of [original, replacement]) {
      mkdirSync(dir);
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^4' } }));
    }
    const client = createClient(db, 'A');
    const { site } = await createSite(db, { clientId: client.id, path: original });

    await expect(updateSiteWithPath(db, site.id, { path: replacement, url: 'pas une url' })).rejects.toThrow(/URL invalide/);
    expect(db.select().from(siteRows).get()?.path).toBe(original);
    await expect(updateSiteWithPath(db, site.id, { path: replacement, url: 'exemple.fr' })).resolves.toMatchObject({
      path: replacement,
      url: 'https://exemple.fr',
      stack: 'nuxt',
    });
  });

  it('crée un nouveau client et son site atomiquement', async () => {
    const db = openDb(':memory:');
    const path = mkdtempSync(join(tmpdir(), 'argos-client-site-'));
    const results = await Promise.allSettled([
      createSiteWithClient(db, { path }, 'A'),
      createSiteWithClient(db, { path }, 'B'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(db.select().from(clientRows).all()).toHaveLength(1);
    expect(db.select().from(siteRows).all()).toHaveLength(1);
  });
});

describe('suppression de site', () => {
  it('efface le site et ses données, garde le client, les autres sites et les failles partagées', async () => {
    const { findings, httpChecks, scans, sites, vulnerabilities, clients, components } = await import('../src/core/db/schema.ts');
    const db = openDb(':memory:');
    const client = createClient(db, 'A');
    const [a, b] = await Promise.all(
      ['a', 'b'].map(async (n) => (await createSite(db, { clientId: client.id, path: mkdtempSync(join(tmpdir(), `argos-del-${n}-`)) })).site),
    );
    db.insert(vulnerabilities).values({ id: 'GHSA-1', source: 'osv', severity: 'high' }).run();
    for (const site of [a, b]) {
      const scan = db.insert(scans).values({ siteId: site.id, status: 'ok' }).returning().get();
      db.insert(components).values({ scanId: scan.id, ecosystem: 'npm', name: 'x', version: '1', source: 'lockfile' }).run();
      db.insert(findings).values({ siteId: site.id, ecosystem: 'npm', componentName: 'x', version: '1', vulnerabilityId: 'GHSA-1' }).run();
      db.insert(httpChecks).values({ siteId: site.id, scanId: scan.id, report: '{}' }).run();
    }

    expect(deleteSite(db, a.id)).toMatchObject({ scans: 1, findings: 1 });
    expect(db.select().from(sites).all().map((s) => s.id)).toEqual([b.id]);
    expect(db.select().from(scans).all()).toHaveLength(1);
    expect(db.select().from(components).all()).toHaveLength(1);
    expect(db.select().from(findings).all()).toHaveLength(1);
    expect(db.select().from(httpChecks).all()).toHaveLength(1);
    expect(db.select().from(vulnerabilities).all()).toHaveLength(1);
    expect(db.select().from(clients).all()).toHaveLength(1);
    expect(() => deleteSite(db, a.id)).toThrow(/introuvable/);
  });
});

describe('version de PHP', () => {
  it('valide la saisie, vide = retour à l’estimation', async () => {
    const { normalizePhpVersion } = await import('../src/core/sites.ts');
    expect(normalizePhpVersion('8.5')).toBe('8.5');
    expect(normalizePhpVersion(' PHP 8.5.1 ')).toBe('8.5.1');
    expect(normalizePhpVersion('')).toBeNull();
    expect(() => normalizePhpVersion('huit')).toThrow(/invalide/);
  });
});
