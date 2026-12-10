import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { clients, components, findings, httpChecks, scans, sites, vulnerabilities } from './db/schema.ts';
import type { Severity } from './types.ts';
import { updateLag } from './version.ts';
import { lastPageSpeedScores, latestPageSpeed, type PageSpeedResult } from './pagespeed.ts';
import type { FixPath } from './lockfiles/fix-path.ts';
import { classifyFinding, type Priority } from './priority.ts';
import { scanErrorReason } from './scan-error.ts';
import { worstStatus, type SiteStatus } from './site-status.ts';
import type { HttpReport } from './web/check.ts';

/** Failles ouvertes d'un site. Les compteurs par sévérité, KEV et fin de support ne portent que sur les failles à traiter. */
interface SeverityCounts extends Record<Priority, number> {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  kev: number;
  /** Fins de support et cœur WordPress non sûr. */
  lifecycle: number;
  /** Toutes les failles ouvertes, dev et en attente de correctif comprises. */
  total: number;
}

const emptyCounts = (): SeverityCounts => ({
  critical: 0, high: 0, medium: 0, low: 0, unknown: 0, kev: 0, lifecycle: 0,
  urgent: 0, action: 0, info: 0, waiting: 0, dev: 0, total: 0,
});

/**
 * Failles ouvertes d'un site, en tout et par indicateur : configuration (écosystème `web` : HTTPS, TLS, fichiers
 * exposés, domaine, e-mail, que je maîtrise entièrement) et dépendances (tout le reste).
 */
interface SiteCounts {
  all: SeverityCounts;
  config: SeverityCounts;
  deps: SeverityCounts;
}

const emptySiteCounts = (): SiteCounts => ({ all: emptyCounts(), config: emptyCounts(), deps: emptyCounts() });

/** Failles à traiter : ni en attente de correctif, ni de dev. */
const toHandle = (c: SeverityCounts) => c.urgent + c.action + c.info;

const LIFECYCLE = sql`(${vulnerabilities.id} like 'EOL-%' or ${vulnerabilities.id} like 'WP-CORE-%')`;

function openCounts(db: Db, siteIds?: number[]) {
  const rows = db
    .select({
      siteId: findings.siteId,
      ecosystem: findings.ecosystem,
      vulnId: vulnerabilities.id,
      aliases: vulnerabilities.aliases,
      source: vulnerabilities.source,
      severity: vulnerabilities.severity,
      isDev: findings.isDev,
      isKev: vulnerabilities.isKev,
      fixedIn: findings.fixedIn,
      lifecycle: sql<number>`${LIFECYCLE}`,
    })
    .from(findings)
    .innerJoin(vulnerabilities, eq(vulnerabilities.id, findings.vulnerabilityId))
    .where(and(eq(findings.status, 'open'), siteIds ? inArray(findings.siteId, siteIds) : undefined))
    .all();
  const bySite = new Map<number, SiteCounts>();
  for (const r of rows) {
    const site = bySite.get(r.siteId) ?? emptySiteCounts();
    bySite.set(r.siteId, site);
    const priority = classifyFinding(r);
    for (const c of [site.all, r.ecosystem === 'web' ? site.config : site.deps]) {
      c.total++;
      c[priority]++;
      if (priority === 'dev' || priority === 'waiting') continue;
      c[r.severity]++;
      if (r.isKev) c.kev++;
      if (r.lifecycle) c.lifecycle++;
    }
  }
  return bySite;
}

/** Dernière ligne de `table` pour chaque site (plus grand id). */
function latestPerSite<T extends typeof scans | typeof httpChecks>(db: Db, table: T, siteIds: number[]) {
  if (!siteIds.length) return new Map<number, T['$inferSelect']>();
  const latest = db
    .select({ id: sql<number>`max(${table.id})` })
    .from(table)
    .where(inArray(table.siteId, siteIds))
    .groupBy(table.siteId);
  const rows = db.select().from(table).where(inArray(table.id, latest)).all() as T['$inferSelect'][];
  return new Map(rows.map((r) => [r.siteId, r]));
}

function lastOkScans(db: Db, siteIds: number[]) {
  if (!siteIds.length) return new Map<number, number>();
  const rows = db
    .select({ siteId: scans.siteId, id: sql<number>`max(${scans.id})` })
    .from(scans)
    .where(and(inArray(scans.siteId, siteIds), eq(scans.status, 'ok')))
    .groupBy(scans.siteId)
    .all();
  return new Map(rows.map((r) => [r.siteId, r.id]));
}

function statusOf(scan: typeof scans.$inferSelect | undefined, counts: SeverityCounts): SiteStatus {
  if (!scan || scan.status !== 'ok') return 'unknown';
  if (counts.urgent) return 'critical';
  return counts.action ? 'warning' : 'ok';
}

/** État de chaque indicateur ; sans URL, la configuration n'est pas vérifiée (`null`), ce qui n'est pas « à jour ». */
function indicatorsOf(scan: typeof scans.$inferSelect | undefined, counts: SiteCounts, url: string | null) {
  return { config: url ? statusOf(scan, counts.config) : null, deps: statusOf(scan, counts.deps) };
}

export function overview(db: Db) {
  const allSites = db.select().from(sites).where(eq(sites.archived, false)).orderBy(sites.name).all();
  const ids = allSites.map((s) => s.id);
  const bySite = openCounts(db, ids);
  const scansBySite = latestPerSite(db, scans, ids);
  const okScans = lastOkScans(db, ids);
  const http = latestPerSite(db, httpChecks, ids);
  const perf = lastPageSpeedScores(db, ids);
  const perfRuns = latestPageSpeed(db, ids);

  const componentCounts = new Map<number, { total: number; untracked: number; updates: number; majorUpdates: number }>();
  const okIds = [...okScans.values()];
  if (okIds.length) {
    const rows = db
      .select({
        scanId: components.scanId,
        total: sql<number>`count(*)`,
        untracked: sql<number>`sum(${components.untracked})`,
      })
      .from(components)
      // Composants choisis par le projet : le total des dépendances indirectes (des centaines) n'apprend rien.
      .where(and(inArray(components.scanId, okIds), eq(components.direct, true)))
      .groupBy(components.scanId)
      .all();
    const byScan = new Map(rows.map((r) => [r.scanId, r]));
    const lags = db
      .select({ scanId: components.scanId, version: components.version, latest: components.latest })
      .from(components)
      .where(and(inArray(components.scanId, okIds), eq(components.direct, true), isNotNull(components.latest)))
      .all()
      .map((c) => ({ scanId: c.scanId, lag: updateLag(c.version, c.latest) }))
      .filter((c) => c.lag);
    const lagsByScan = new Map<number, { updates: number; majorUpdates: number }>();
    for (const { scanId, lag } of lags) {
      const count = lagsByScan.get(scanId) ?? { updates: 0, majorUpdates: 0 };
      count.updates++;
      if (lag === 'major') count.majorUpdates++;
      lagsByScan.set(scanId, count);
    }
    for (const [siteId, scanId] of okScans) {
      const r = byScan.get(scanId);
      const siteLags = lagsByScan.get(scanId) ?? { updates: 0, majorUpdates: 0 };
      componentCounts.set(siteId, {
        total: r?.total ?? 0,
        untracked: r?.untracked ?? 0,
        ...siteLags,
      });
    }
  }

  const siteRows = allSites.map((s) => {
    const siteCounts = bySite.get(s.id) ?? emptySiteCounts();
    const counts = siteCounts.all;
    const scan = scansBySite.get(s.id);
    return {
      id: s.id,
      clientId: s.clientId,
      name: s.name,
      url: s.url,
      stack: s.stack ? s.stack.split(',') : [],
      framework: s.framework ? s.framework.split(',') : [],
      status: statusOf(scan, counts),
      indicators: indicatorsOf(scan, siteCounts, s.url),
      counts,
      components: componentCounts.get(s.id) ?? { total: 0, untracked: 0, updates: 0, majorUpdates: 0 },
      httpGrade: s.url ? (http.get(s.id)?.grade ?? null) : null,
      perfScore: perf.get(s.id) ?? null,
      perfRunning: perfRuns.get(s.id)?.status === 'running',
      // Cause courte seulement : le message complet, avec son chemin, est sur la fiche du site.
      lastScan: scan ? { at: scan.startedAt.toISOString(), status: scan.status, reason: scanErrorReason(scan.error) } : null,
    };
  });

  const clientRows = db.select().from(clients).orderBy(clients.name).all();
  const totals = {
    clients: clientRows.length,
    sites: siteRows.length,
    critical: siteRows.filter((s) => s.status === 'critical').length,
    warning: siteRows.filter((s) => s.status === 'warning').length,
    // Failles à traiter ; celles sans correctif publié sont comptées à part.
    openFindings: siteRows.reduce((n, s) => n + toHandle(s.counts), 0),
    waiting: siteRows.reduce((n, s) => n + s.counts.waiting, 0),
    // Comptés en sites, comme les autres chiffres du résumé.
    lifecycle: siteRows.filter((s) => s.counts.lifecycle > 0).length,
    unknown: siteRows.filter((s) => s.status === 'unknown').length,
    lastScanAt: siteRows.reduce<string | null>((latest, s) => {
      const at = s.lastScan?.at;
      return at && (!latest || at > latest) ? at : latest;
    }, null),
  };

  const sitesByClient = new Map<number, typeof siteRows>();
  for (const site of siteRows) {
    const list = sitesByClient.get(site.clientId);
    if (list) list.push(site);
    else sitesByClient.set(site.clientId, [site]);
  }

  return {
    totals,
    clients: clientRows
      .map((c) => {
        const clientSites = sitesByClient.get(c.id) ?? [];
        return { id: c.id, name: c.name, status: worstStatus(clientSites.map((s) => s.status)), sites: clientSites };
      })
      .filter((c) => c.sites.length),
  };
}

/** Dernière modification de la copie locale : lockfiles, cœur et extensions WordPress ou Kirby. */
export function copyFreshness(path: string): string | null {
  const candidates = [
    'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'composer.lock',
    'wp-includes/version.php', 'wp-content/plugins', 'web/app/plugins', 'kirby/composer.json', 'site/plugins',
  ];
  const times = candidates
    .map((f) => join(path, f))
    .filter((p) => existsSync(p))
    .map((p) => statSync(p).mtimeMs);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

const findingColumns = {
  id: findings.id,
  siteId: findings.siteId,
  siteName: sites.name,
  clientName: clients.name,
  ecosystem: findings.ecosystem,
  component: findings.componentName,
  version: findings.version,
  isDev: findings.isDev,
  fixedIn: findings.fixedIn,
  fixPath: findings.fixPath,
  status: findings.status,
  note: findings.note,
  firstSeenAt: findings.firstSeenAt,
  lastSeenAt: findings.lastSeenAt,
  vulnId: vulnerabilities.id,
  source: vulnerabilities.source,
  aliases: vulnerabilities.aliases,
  summary: vulnerabilities.summary,
  severity: vulnerabilities.severity,
  isKev: vulnerabilities.isKev,
  epss: vulnerabilities.epss,
  epssPercentile: vulnerabilities.epssPercentile,
  url: vulnerabilities.url,
};

const SEVERITY_ORDER = sql`case ${vulnerabilities.severity} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`;

export interface FindingFilters {
  status?: 'open' | 'ignored' | 'fixed' | 'all';
  siteId?: number;
  severity?: Severity;
  prodOnly?: boolean;
}

export function listFindings(db: Db, filters: FindingFilters = {}) {
  const status = filters.status ?? 'open';
  return db
    .select(findingColumns)
    .from(findings)
    .innerJoin(sites, eq(sites.id, findings.siteId))
    .innerJoin(clients, eq(clients.id, sites.clientId))
    .innerJoin(vulnerabilities, eq(vulnerabilities.id, findings.vulnerabilityId))
    .where(
      and(
        eq(sites.archived, false),
        status === 'all' ? undefined : eq(findings.status, status),
        filters.siteId ? eq(findings.siteId, filters.siteId) : undefined,
        filters.severity ? eq(vulnerabilities.severity, filters.severity) : undefined,
        filters.prodOnly ? eq(findings.isDev, false) : undefined,
      ),
    )
    // Fins de support et statut du cœur en tête : ils résument l'action à mener mieux qu'une faille isolée.
    // À sévérité égale, l'EPSS départage ; sans score (NULL), la faille vient après.
    .orderBy(findings.isDev, desc(vulnerabilities.isKev), SEVERITY_ORDER, desc(LIFECYCLE), desc(vulnerabilities.epss), sites.name, findings.componentName)
    .all()
    .map((f) => ({
      ...f,
      priority: classifyFinding(f),
      fixPath: f.fixPath ? (JSON.parse(f.fixPath) as FixPath) : null,
      aliases: f.aliases ? f.aliases.split(',') : [],
      firstSeenAt: f.firstSeenAt.toISOString(),
      lastSeenAt: f.lastSeenAt.toISOString(),
    }));
}

/** Dernière analyse PageSpeed telle qu'affichée : état, dates et résultat décodé. */
export function pageSpeedView(run: ReturnType<typeof latestPageSpeed> extends Map<number, infer R> ? R | undefined : never) {
  if (!run) return null;
  return {
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    error: run.error,
    result: run.result ? (JSON.parse(run.result) as PageSpeedResult) : null,
  };
}

/** Versions de WordPress, Nuxt et Kirby dans une liste de composants (clé : nom de la stack en minuscules). */
export function localVersions(list: { ecosystem: string; name: string; version: string }[]): Record<string, string> {
  return Object.fromEntries(
    (
      [
        ['wordpress', list.find((c) => c.ecosystem === 'wp-core')],
        // Nuxt est souvent déclaré en devDependencies : on prend la version quel que soit le flag.
        ['nuxt', list.find((c) => c.ecosystem === 'npm' && c.name === 'nuxt')],
        ['kirby', list.find((c) => c.ecosystem === 'packagist' && c.name === 'getkirby/cms')],
      ] as const
    ).flatMap(([key, c]) => (c ? [[key, c.version]] : [])),
  );
}

/** Site fictif dont la copie locale est ancienne, pour montrer l'avertissement (le site de l'association). */
const DEMO_STALE_COPY_SITE = 5;

/**
 * Copie locale d'un site fictif (démo) : ses dossiers n'existent pas. Date plausible et stable, quelques jours avant
 * le dernier scan, sauf pour un site dont la copie a 94 jours.
 */
function demoCopyModifiedAt(siteId: number, lastScanAt: Date | null, now: number): string {
  const base = lastScanAt?.getTime() ?? now;
  const days = siteId === DEMO_STALE_COPY_SITE ? 94 : ((siteId * 5) % 9) + 1;
  return new Date(base - days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * `now` : instant de référence pour la fenêtre des corrections récentes (injecté par le rapport et les tests).
 * `demo` : sites fictifs, dont la date de copie locale est simulée.
 */
export function siteDetail(db: Db, id: number, now = Date.now(), { demo = false }: { demo?: boolean } = {}) {
  const site = db.select().from(sites).where(eq(sites.id, id)).get();
  if (!site) return null;
  const client = db.select().from(clients).where(eq(clients.id, site.clientId)).get()!;
  const bySite = openCounts(db, [id]);
  const history = db.select().from(scans).where(eq(scans.siteId, id)).orderBy(desc(scans.id)).limit(15).all();
  // Note des en-têtes relevée par chaque scan (un contrôle HTTP par scan, aucun sans URL ni pour un scan en erreur).
  const grades = history.length
    ? new Map(
        db
          .select({ scanId: httpChecks.scanId, grade: httpChecks.grade })
          .from(httpChecks)
          .where(inArray(httpChecks.scanId, history.map((s) => s.id)))
          .all()
          .map((h) => [h.scanId, h.grade]),
      )
    : new Map<number | null, string | null>();
  const lastOk = lastOkScans(db, [id]).get(id);
  const siteCounts = bySite.get(id) ?? emptySiteCounts();
  const counts = siteCounts.all;

  const inventory = lastOk
    ? db.select().from(components).where(eq(components.scanId, lastOk)).orderBy(components.ecosystem, components.name).all()
    : [];
  const httpRow = site.url ? latestPerSite(db, httpChecks, [id]).get(id) : undefined;

  return {
    site: {
      id: site.id,
      name: site.name,
      url: site.url,
      path: site.path,
      hosting: site.hosting,
      notes: site.notes,
      dkimSelector: site.dkimSelector,
      stack: site.stack ? site.stack.split(',') : [],
      framework: site.framework ? site.framework.split(',') : [],
      status: statusOf(history[0], counts),
      indicators: indicatorsOf(history[0], siteCounts, site.url),
      copyModifiedAt: demo
        ? demoCopyModifiedAt(site.id, history[0]?.startedAt ?? null, now)
        : existsSync(site.path)
          ? copyFreshness(site.path)
          : null,
    },
    client: { id: client.id, name: client.name },
    counts,
    /** Failles ouvertes par indicateur, pour détailler l'en-tête de la fiche. */
    indicatorCounts: { config: siteCounts.config, deps: siteCounts.deps },
    http: httpRow ? (JSON.parse(httpRow.report) as HttpReport) : null,
    pagespeed: pageSpeedView(latestPageSpeed(db, [id]).get(id)),
    /** PHP retenu au dernier scan et d'où il vient ; `manual` = valeur saisie (peut être plus récente que le scan). */
    php: (() => {
      const c = inventory.find((x) => x.ecosystem === 'runtime' && x.name === 'php');
      if (!c && !site.phpVersion) return null;
      return { version: c?.version ?? site.phpVersion, source: c?.source ?? 'manual', manual: site.phpVersion };
    })(),
    /** Versions de la copie locale, à comparer avec la techno détectée en production (clé : nom en minuscules). */
    localVersions: localVersions(inventory),
    components: inventory.map((c) => ({
      ecosystem: c.ecosystem,
      name: c.name,
      version: c.version,
      isDev: c.isDev,
      untracked: c.untracked,
      direct: c.direct,
      latest: c.latest,
    })),
    findings: listFindings(db, { siteId: id, status: 'all' }).filter(
      (f) => f.status !== 'fixed' || now - Date.parse(f.lastSeenAt) < 90 * 24 * 3600 * 1000,
    ),
    scans: history.map((s) => ({
      id: s.id,
      at: s.startedAt.toISOString(),
      finishedAt: s.finishedAt?.toISOString() ?? null,
      status: s.status,
      error: s.error,
      opened: s.opened,
      fixed: s.fixed,
      httpGrade: grades.get(s.id) ?? null,
    })),
  };
}

export function setFindingStatus(db: Db, id: number, status: 'open' | 'ignored', note?: string) {
  return db
    .update(findings)
    .set({ status, note: status === 'ignored' ? note : null })
    .where(and(eq(findings.id, id), inArray(findings.status, ['open', 'ignored'])))
    .returning()
    .get();
}
