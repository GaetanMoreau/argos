import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { eq } from 'drizzle-orm';
import { components, findings, httpChecks, scans, sites, vulnerabilities } from '../src/core/db/schema.ts';
import { exposureAction, siteMaintenanceReport } from '../src/core/report.ts';
import { EXPOSURE_IDS } from '../src/core/web/exposure.ts';
import { createClient, createSite } from '../src/core/sites.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000);

async function setup(vulns: { id: string; severity: 'critical' | 'high' | 'medium' | 'low'; summary: string; isKev?: boolean }[], rows: {
  vulnId: string;
  component: string;
  ecosystem?: string;
  status?: 'open' | 'fixed' | 'ignored';
  fixedIn?: string;
  isDev?: boolean;
  lastSeen?: Date;
  version?: string;
}[]) {
  const db = openDb(':memory:');
  const client = createClient(db, 'Atelier');
  const { site } = await createSite(db, { clientId: client.id, path: mkdtempSync(join(tmpdir(), 'argos-report-')), url: 'a.fr' });
  db.insert(scans).values({ siteId: site.id, status: 'ok' }).run();
  db.insert(vulnerabilities).values(vulns.map((v) => ({ ...v, source: 'osv' }))).run();
  db.insert(findings)
    .values(rows.map((r) => ({
      siteId: site.id,
      ecosystem: r.ecosystem ?? 'packagist',
      componentName: r.component,
      version: r.version ?? '1.0',
      vulnerabilityId: r.vulnId,
      status: r.status ?? 'open',
      fixedIn: r.fixedIn ?? null,
      isDev: r.isDev ?? false,
      lastSeenAt: r.lastSeen ?? daysAgo(0),
    })))
    .run();
  return { db, siteId: site.id };
}

describe('siteMaintenanceReport', () => {
  it('regroupe les failles par composant, la priorité d’abord, ignore le dev', async () => {
    const { db, siteId } = await setup(
      [
        { id: 'GHSA-1', severity: 'critical', summary: 'RCE' },
        { id: 'GHSA-2', severity: 'high', summary: 'XSS' },
        { id: 'GHSA-3', severity: 'high', summary: 'outil de build' },
        { id: 'TLS-EXPIRING-30', severity: 'medium', summary: 'Certificat TLS expirant dans moins de 30 jours' },
        { id: 'EOL-SOON-kirby-4', severity: 'medium', summary: 'Kirby 4 : fin de support le 28/11/2026' },
        { id: 'WEB-NO-HTTPS-REDIRECT', severity: 'medium', summary: 'http:// ne redirige pas vers https://' },
        { id: 'EXPOSED-COMPOSER', severity: 'low', summary: 'composer.json public : dépendances et versions exposées' },
      ],
      [
        { vulnId: 'GHSA-1', component: 'getkirby/cms', fixedIn: '4.9.0' },
        { vulnId: 'GHSA-2', component: 'getkirby/cms', fixedIn: '4.9.5' },
        { vulnId: 'GHSA-3', component: 'gulp', ecosystem: 'npm', isDev: true },
        { vulnId: 'TLS-EXPIRING-30', component: 'a.fr', ecosystem: 'web', version: '2026-11-20' },
        { vulnId: 'EOL-SOON-kirby-4', component: 'getkirby/cms' },
        { vulnId: 'WEB-NO-HTTPS-REDIRECT', component: 'a.fr', ecosystem: 'web' },
        { vulnId: 'EXPOSED-COMPOSER', component: 'a.fr', ecosystem: 'web' },
      ],
    );
    const { site } = siteMaintenanceReport(db, siteId, 30, NOW)!;
    expect(site.todo).toEqual([
      { action: 'Mettre à jour Kirby vers 4.9.5, qui corrige 2 failles de sécurité', due: null, priority: true },
      { action: 'Renouveler le certificat HTTPS', due: 'avant le 20/11/2026', priority: false },
      { action: 'Mettre à jour Kirby 4 avant sa fin de support', due: 'avant le 28/11/2026', priority: false },
      { action: 'Rediriger automatiquement http:// vers https://', due: null, priority: false },
      { action: 'Bloquer l’accès public au fichier composer.json', due: null, priority: false },
    ]);
    expect(site.brief).toBe(
      '1 point est à traiter en priorité. 4 autres points sont à planifier, dont un avant le 20/11/2026. Aucune intervention sur la période.',
    );
  });

  it('composant hors support ou « non sûr » : pas de ligne de faille en double', async () => {
    const { db, siteId } = await setup(
      [
        { id: 'CVE-1', severity: 'high', summary: 'XSS' },
        { id: 'WP-CORE-INSECURE', severity: 'high', summary: 'Version de WordPress jugée non sûre par wordpress.org : mettre à jour' },
      ],
      [
        { vulnId: 'CVE-1', component: 'wordpress', ecosystem: 'wp-core' },
        { vulnId: 'WP-CORE-INSECURE', component: 'wordpress', ecosystem: 'wp-core' },
      ],
    );
    expect(siteMaintenanceReport(db, siteId, 30, NOW)!.site.todo).toEqual([
      { action: 'Mettre à jour WordPress, version jugée non sûre par wordpress.org', due: null, priority: true },
    ]);
  });

  it('à prévoir : une action par ligne, l’échéance à part, jamais deux deux-points', async () => {
    const { db, siteId } = await setup(
      [
        { id: 'TLS-EXPIRED', severity: 'critical', summary: 'Certificat TLS expiré : le site affiche une alerte de sécurité' },
        { id: 'DOMAIN-EXPIRING-30', severity: 'medium', summary: 'Nom de domaine expirant dans moins de 30 jours : renouvellement à vérifier' },
        { id: 'EXPOSED-WP-DEBUG-LOG', severity: 'high', summary: 'Journal de débogage WordPress public : chemins et erreurs du serveur' },
        { id: 'EOL-php-8.1', severity: 'high', summary: "PHP 8.1 n'est plus maintenu depuis le 31/12/2025" },
        { id: 'WP-CORE-OUTDATED', severity: 'low', summary: 'Version de WordPress à jour de sécurité mais pas la dernière' },
        { id: 'DNS-NO-SPF', severity: 'medium', summary: 'Pas d’enregistrement SPF : n’importe quel serveur peut envoyer des e-mails au nom du domaine' },
        { id: 'DNS-DMARC-NONE', severity: 'low', summary: 'DMARC en « p=none » : surveillance seule, les e-mails usurpés passent' },
        { id: 'DNS-CAA-MISMATCH', severity: 'medium', summary: 'Enregistrement CAA incompatible avec l’autorité du certificat actuel : son renouvellement échouera' },
      ],
      [
        { vulnId: 'TLS-EXPIRED', component: 'a.fr', ecosystem: 'web', version: '2026-10-20' },
        { vulnId: 'DOMAIN-EXPIRING-30', component: 'a.fr', ecosystem: 'web', version: '2026-11-15' },
        { vulnId: 'EXPOSED-WP-DEBUG-LOG', component: 'a.fr', ecosystem: 'web' },
        { vulnId: 'EOL-php-8.1', component: 'php', ecosystem: 'runtime', fixedIn: '8.5.1', version: '8.1' },
        { vulnId: 'WP-CORE-OUTDATED', component: 'wordpress', ecosystem: 'wp-core', fixedIn: '7.1.3' },
        { vulnId: 'DNS-NO-SPF', component: 'a.fr', ecosystem: 'web', version: 'dns' },
        { vulnId: 'DNS-DMARC-NONE', component: 'a.fr', ecosystem: 'web', version: 'dns' },
        { vulnId: 'DNS-CAA-MISMATCH', component: 'a.fr', ecosystem: 'web', version: 'caa' },
      ],
    );
    const todo = siteMaintenanceReport(db, siteId, 30, NOW)!.site.todo;
    expect(todo.slice(0, 5)).toEqual([
      { action: 'Renouveler le certificat HTTPS, expiré le 20/10/2026', due: null, priority: true },
      { action: 'Bloquer l’accès public au journal de débogage WordPress', due: null, priority: true },
      { action: 'Mettre à jour PHP 8.1 vers 8.5.1, sans correctif de sécurité depuis le 31/12/2025', due: null, priority: true },
      { action: 'Renouveler le nom de domaine', due: 'avant le 15/11/2026', priority: false },
      { action: 'Mettre à jour WordPress vers 7.1.3', due: null, priority: false },
    ]);
    // Alertes DNS : l'ordre entre deux alertes de même sévérité n'est pas garanti.
    expect(todo.slice(5).map((t) => t.action).sort()).toEqual([
      'Corriger l’enregistrement CAA avant le renouvellement du certificat',
      'Passer la politique DMARC de « p=none » à « quarantine » ou « reject »',
      'Publier un enregistrement SPF pour le domaine',
    ]);
    for (const t of todo) expect(t.action.split(' : ').length).toBeLessThanOrEqual(2);
  });

  it('fichier exposé : chaque vérification a son action, une clé publiée se révoque', () => {
    for (const id of EXPOSURE_IDS) {
      const action = exposureAction(`EXPOSED-${id.toUpperCase()}`, 'Titre : détail');
      expect(action, id).not.toContain(' : ');
      expect(action, id).not.toContain('Titre');
    }
    expect(exposureAction('EXPOSED-SECRET-STRIPE', '')).toBe('Révoquer la clé secrète Stripe et la retirer du JavaScript public');
    // Vérification ajoutée plus tard sans phrase dédiée : son titre, sans deux-points en trop.
    expect(exposureAction('EXPOSED-NOUVEAU', 'Fichier nouveau public : détail')).toBe('Bloquer l’accès public (fichier nouveau public)');
  });

  it('faille sans correctif publié : surveillée, pas à prévoir', async () => {
    const { db, siteId } = await setup(
      [{ id: 'GHSA-1', severity: 'high', summary: 'RCE' }, { id: 'GHSA-2', severity: 'critical', summary: 'Sans correctif' }],
      [
        { vulnId: 'GHSA-1', component: 'getkirby/cms', fixedIn: '4.9.0' },
        { vulnId: 'GHSA-2', component: 'league/commonmark' },
      ],
    );
    const { site } = siteMaintenanceReport(db, siteId, 30, NOW)!;
    expect(site.todo).toEqual([{ action: 'Mettre à jour Kirby vers 4.9.0, qui corrige une faille de sécurité', due: null, priority: true }]);
    expect(site.brief).toContain('1 faille sans correctif publié reste sous surveillance');
  });

  it('interventions : celles de la période, datées du scan qui a vu la correction, une par mise à jour', async () => {
    const { db, siteId } = await setup(
      [
        { id: 'GHSA-1', severity: 'high', summary: 'RCE' },
        { id: 'GHSA-3', severity: 'medium', summary: 'XSS' },
        { id: 'GHSA-2', severity: 'low', summary: 'ancienne' },
        { id: 'TLS-EXPIRING-30', severity: 'medium', summary: 'Certificat TLS expirant dans moins de 30 jours' },
      ],
      [
        { vulnId: 'GHSA-1', component: 'getkirby/cms', status: 'fixed', lastSeen: daysAgo(3), version: '4.1.0' },
        { vulnId: 'GHSA-3', component: 'getkirby/cms', status: 'fixed', lastSeen: daysAgo(3), version: '4.1.0' },
        { vulnId: 'GHSA-2', component: 'gsap', ecosystem: 'npm', status: 'fixed', lastSeen: daysAgo(200) },
        { vulnId: 'TLS-EXPIRING-30', component: 'a.fr', ecosystem: 'web', status: 'fixed', lastSeen: daysAgo(10), version: '2026-11-01' },
      ],
    );
    db.insert(scans).values({ siteId, status: 'ok', startedAt: daysAgo(9) }).run();
    const scan = db.insert(scans).values({ siteId, status: 'ok', startedAt: daysAgo(2) }).returning().get();
    db.insert(components)
      .values([{ scanId: scan.id, ecosystem: 'packagist', name: 'getkirby/cms', version: '4.2.0', isDev: false, source: 'lockfile' }])
      .run();
    const r = siteMaintenanceReport(db, siteId, 30, NOW)!;
    expect(r.client.name).toBe('Atelier');
    expect(r.issuer.name).toBe('');
    expect(r.number).toBe('2026-10');
    expect(r.site.interventions).toEqual([
      { date: daysAgo(9).toISOString(), text: 'Certificat HTTPS renouvelé.' },
      { date: daysAgo(2).toISOString(), text: 'Mise à jour de Kirby de 4.1.0 vers 4.2.0. Failles corrigées : RCE ; XSS.' },
    ]);
    expect(siteMaintenanceReport(db, siteId, 365, NOW)!.site.interventions).toContainEqual({ date: daysAgo(9).toISOString(), text: 'gsap n’est plus installé. Faille corrigée : ancienne.' });
    expect(siteMaintenanceReport(db, 999)).toBeNull();
  });

  it('état du site : un élément par ligne, les problèmes d’abord', async () => {
    const { db, siteId } = await setup(
      [
        { id: 'EOL-php-8.1', severity: 'high', summary: "PHP 8.1 n'est plus maintenu depuis le 31/12/2025" },
        { id: 'GHSA-1', severity: 'high', summary: 'XSS' },
        { id: 'EXPOSED-WP-DEBUG-LOG', severity: 'high', summary: 'Journal de débogage WordPress public : chemins et erreurs du serveur' },
      ],
      [
        { vulnId: 'EOL-php-8.1', component: 'php', ecosystem: 'runtime', fixedIn: '8.4', version: '8.1' },
        { vulnId: 'GHSA-1', component: 'contact-form', ecosystem: 'wp-plugin', fixedIn: '2.4.1' },
        { vulnId: 'EXPOSED-WP-DEBUG-LOG', component: 'a.fr', ecosystem: 'web' },
      ],
    );
    const scan = db.insert(scans).values({ siteId, status: 'ok' }).returning().get();
    db.insert(components)
      .values([
        { scanId: scan.id, ecosystem: 'wp-core', name: 'wordpress', version: '6.8.2', latest: '6.8.2', isDev: false, source: 'local' },
        { scanId: scan.id, ecosystem: 'wp-plugin', name: 'contact-form', version: '2.3.0', latest: '2.4.1', isDev: false, direct: true, source: 'local' },
        { scanId: scan.id, ecosystem: 'wp-plugin', name: 'slider', version: '1.0.0', latest: '1.1.0', isDev: false, direct: true, source: 'local' },
        { scanId: scan.id, ecosystem: 'runtime', name: 'php', version: '8.1', isDev: false, source: 'production' },
      ])
      .run();
    db.insert(httpChecks)
      .values({
        siteId,
        scanId: scan.id,
        grade: 'B',
        report: JSON.stringify({
          url: 'https://a.fr',
          checkedAt: daysAgo(0).toISOString(),
          error: null,
          statusCode: 200,
          https: true,
          cert: { validTo: '2027-01-15T10:00:00Z', issuer: null, trusted: true, error: null },
          exposures: [{ id: 'wp-debug-log', title: 'Journal', severity: 'high', status: 'exposed', url: 'https://a.fr/wp-content/debug.log' }],
          domain: { domain: 'a.fr', expiresAt: '2027-08-06T00:00:00Z', registrar: null, error: null },
        }),
      })
      .run();
    db.update(sites).set({ stack: 'wordpress' }).where(eq(sites.id, siteId)).run();
    const { site } = siteMaintenanceReport(db, siteId, 30, NOW)!;
    expect(site.state).toEqual([
      { label: 'Fichiers sensibles', state: '1 exposé', tone: 'critical', detail: 'Journal de débogage WordPress public' },
      { label: 'Extensions', state: '2 à mettre à jour', tone: 'critical', detail: 'contact-form (faille), slider' },
      { label: 'PHP du serveur', state: 'Plus maintenu', tone: 'critical', detail: 'Version 8.1, sans correctif depuis le 31/12/2025' },
      { label: 'Certificat HTTPS', state: 'Valide', tone: 'ok', detail: 'Jusqu’au 15/01/2027' },
      { label: 'WordPress', state: 'À jour', tone: 'ok', detail: 'Version 6.8.2' },
      { label: 'Nom de domaine', state: 'Renouvelé', tone: 'ok', detail: 'Jusqu’au 06/08/2027' },
    ]);
    expect(site.brief).toMatch(/^Le site est en ligne\. 3 points sont à traiter en priorité\./);
  });

  it('projet JavaScript : une ligne par framework, avec sa version', async () => {
    const { db, siteId } = await setup(
      [{ id: 'GHSA-1', severity: 'low', summary: 'ancienne' }],
      [{ vulnId: 'GHSA-1', component: 'gsap', ecosystem: 'npm', status: 'fixed', lastSeen: daysAgo(60) }],
    );
    const scan = db.insert(scans).values({ siteId, status: 'ok' }).returning().get();
    db.insert(components)
      .values([
        { scanId: scan.id, ecosystem: 'npm', name: 'astro', version: '5.2.0', isDev: false, direct: true, source: 'lockfile' },
        { scanId: scan.id, ecosystem: 'npm', name: 'react', version: '19.1.0', isDev: false, direct: true, source: 'lockfile' },
      ])
      .run();
    db.update(sites).set({ stack: 'javascript', framework: 'astro,react' }).where(eq(sites.id, siteId)).run();
    const labels = () => siteMaintenanceReport(db, siteId, 30, NOW)!.site.state.map((r) => `${r.label} ${r.detail}`);
    expect(labels()).toEqual(['Astro Version 5.2.0', 'React Version 19.1.0']);
    db.update(sites).set({ framework: null }).where(eq(sites.id, siteId)).run();
    expect(labels()).toEqual(['Dépendances 2 dépendances directes']);
  });

  it('projet PHP : son framework, versionné par le paquet Composer qui le porte', async () => {
    const { db, siteId } = await setup(
      [{ id: 'GHSA-1', severity: 'low', summary: 'ancienne' }],
      [{ vulnId: 'GHSA-1', component: 'gsap', ecosystem: 'npm', status: 'fixed', lastSeen: daysAgo(60) }],
    );
    const scan = db.insert(scans).values({ siteId, status: 'ok' }).returning().get();
    db.insert(components)
      .values([{ scanId: scan.id, ecosystem: 'packagist', name: 'drupal/core', version: '11.2.5', isDev: false, direct: true, source: 'lockfile' }])
      .run();
    db.update(sites).set({ stack: 'php', framework: 'drupal' }).where(eq(sites.id, siteId)).run();
    const labels = () => siteMaintenanceReport(db, siteId, 30, NOW)!.site.state.map((r) => `${r.label} ${r.detail}`);
    expect(labels()).toEqual(['Drupal Version 11.2.5']);
    db.update(sites).set({ framework: null }).where(eq(sites.id, siteId)).run();
    expect(labels()).toEqual(['Dépendances 1 dépendance directe']);
  });
});
