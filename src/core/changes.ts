import { and, desc, eq, max, or } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { clients, findingEvents, findings, scans, sites, vulnerabilities } from './db/schema.ts';
import { classifyFinding, isMalicious, isPseudoVuln, type Priority } from './priority.ts';
import { head, webIntervention } from './report.ts';

/** Une ligne du panneau « Depuis le dernier scan » : ce qui a changé pour un composant ou une alerte d'un site. */
export interface Change {
  /** Fin du scan qui a constaté le changement. */
  at: string;
  siteId: number;
  site: string;
  client: string;
  /** Pastille : verte pour une correction, sinon la couleur de la priorité. */
  tone: 'critical' | 'warning' | 'ok' | 'unknown';
  text: string;
}

const TONES: Record<Priority, Change['tone']> = { urgent: 'critical', action: 'warning', info: 'unknown', waiting: 'unknown', dev: 'unknown' };
const RANK: Record<Change['tone'], number> = { critical: 0, warning: 1, unknown: 2, ok: 3 };

/**
 * Nouveautés et corrections du dernier scan réussi de chaque site, les plus récentes d'abord. Une faille de
 * développement n'y figure pas, sauf un paquet malveillant ; une faille ignorée depuis non plus, sauf sa correction.
 * Les failles d'un même composant font une ligne par type de changement ; une alerte en ligne ou de fin de support,
 * une ligne à elle seule.
 */
export function recentChanges(db: Db): Change[] {
  const lastOk = db
    .select({ siteId: scans.siteId, scanId: max(scans.id).as('last_scan_id') })
    .from(scans)
    .where(eq(scans.status, 'ok'))
    .groupBy(scans.siteId)
    .as('last_ok');
  const rows = db
    .select({
      kind: findingEvents.kind,
      at: scans.finishedAt,
      siteId: sites.id,
      site: sites.name,
      client: clients.name,
      ecosystem: findings.ecosystem,
      component: findings.componentName,
      isDev: findings.isDev,
      fixedIn: findings.fixedIn,
      vulnId: vulnerabilities.id,
      aliases: vulnerabilities.aliases,
      source: vulnerabilities.source,
      severity: vulnerabilities.severity,
      isKev: vulnerabilities.isKev,
      summary: vulnerabilities.summary,
    })
    .from(lastOk)
    .innerJoin(findingEvents, eq(findingEvents.scanId, lastOk.scanId))
    .innerJoin(scans, eq(scans.id, lastOk.scanId))
    .innerJoin(findings, eq(findings.id, findingEvents.findingId))
    .innerJoin(vulnerabilities, eq(vulnerabilities.id, findings.vulnerabilityId))
    .innerJoin(sites, and(eq(sites.id, lastOk.siteId), eq(sites.archived, false)))
    .innerJoin(clients, eq(clients.id, sites.clientId))
    .where(or(eq(findingEvents.kind, 'fixed'), eq(findings.status, 'open')))
    .orderBy(desc(scans.finishedAt))
    .all();

  type Row = (typeof rows)[number];
  const groups = new Map<string, { row: Row; kind: 'opened' | 'fix_available' | 'fixed'; count: number; tone: Change['tone']; malicious: boolean; kev: boolean }>();
  for (const row of rows) {
    const malicious = isMalicious(row.vulnId, row.aliases);
    if (row.isDev && !malicious) continue;
    const kind = row.kind === 'reopened' ? 'opened' : row.kind;
    const single = row.ecosystem === 'web' || isPseudoVuln(row.vulnId);
    const key = [row.siteId, kind, single ? row.vulnId : `${row.ecosystem}|${row.component}`].join('|');
    const tone = kind === 'fixed' ? 'ok' : TONES[classifyFinding(row)];
    const group = groups.get(key);
    if (!group) groups.set(key, { row, kind, count: 1, tone, malicious, kev: row.isKev });
    else {
      group.count++;
      if (RANK[tone] < RANK[group.tone]) group.tone = tone;
      group.malicious ||= malicious;
      group.kev ||= row.isKev;
    }
  }

  return [...groups.values()]
    .map(({ row, kind, count, tone, malicious, kev }) => {
      const single = row.ecosystem === 'web' || isPseudoVuln(row.vulnId);
      const name = row.component;
      const text =
        kind === 'fixed'
          ? single
            ? webIntervention(row).replace(/\.$/, '')
            : count > 1
              ? `${count} failles corrigées dans ${name}`
              : `Faille corrigée dans ${name}`
          : kind === 'fix_available'
            ? `Correctif publié pour ${name}${row.fixedIn ? `, version ${row.fixedIn}` : ''}`
            : single
              ? head(row)
              : malicious
                ? `Paquet malveillant : ${name}`
                : kev
                  ? `Faille exploitée dans ${name}`
                  : count > 1
                    ? `${count} nouvelles failles dans ${name}`
                    : `Nouvelle faille dans ${name}`;
      return { at: row.at!.toISOString(), siteId: row.siteId, site: row.site, client: row.client, tone, text };
    })
    .sort((a, b) => b.at.localeCompare(a.at) || RANK[a.tone] - RANK[b.tone]);
}
