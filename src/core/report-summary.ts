import { inArray } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { vulnerabilities } from './db/schema.ts';
import { classifyFinding, isMalicious } from './priority.ts';
import type { ScanResult } from './scan.ts';

interface Message {
  title: string;
  body: string;
}

export interface Report {
  urgent: Message | null;
  digest: Message | null;
}

const RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 } as const;

/**
 * Urgent : finding nouveau, ou dont un correctif vient d'être publié, de catégorie `urgent` (voir `classifyFinding`) ;
 * une faille sans correctif publié ne l'est jamais. Le reste (y compris les erreurs de scan) part dans le résumé.
 */
export function buildReport(db: Db, results: ScanResult[]): Report {
  const events = results.flatMap((r) => [
    ...r.opened.map((f) => ({ site: r.site.name, f, fixAvailable: false })),
    ...r.fixAvailable.map((f) => ({ site: r.site.name, f, fixAvailable: true })),
  ]);
  const ids = [...new Set(events.map((o) => o.f.vulnerabilityId))];
  const vulns = new Map(
    ids.length ? db.select().from(vulnerabilities).where(inArray(vulnerabilities.id, ids)).all().map((v) => [v.id, v]) : [],
  );

  const lines = events
    .map(({ site, f, fixAvailable }) => {
      const v = vulns.get(f.vulnerabilityId)!;
      const priority = classifyFinding({ ...f, vulnId: v.id, aliases: v.aliases, source: v.source, severity: v.severity, isKev: v.isKev });
      const urgent = priority === 'urgent';
      const state = fixAvailable ? ', correctif disponible' : priority === 'waiting' ? ', sans correctif' : '';
      const tag = isMalicious(v.id, v.aliases) ? 'MALVEILLANT' : v.isKev ? 'EXPLOITÉE' : `${v.severity}${state}`;
      const fix = f.fixedIn ? ` → ${f.fixedIn}` : '';
      return {
        urgent,
        fixAvailable,
        rank: v.isKev ? -1 : RANK[v.severity],
        text: `[${tag}] ${site} · ${f.componentName}@${f.version}${fix}\n   ${v.summary ?? v.id}`,
      };
    })
    .sort((a, b) => a.rank - b.rank);

  const urgent = lines.filter((l) => l.urgent);
  const rest = lines.filter((l) => !l.urgent && !l.fixAvailable);
  const fixes = lines.filter((l) => !l.urgent && l.fixAvailable);
  const errors = results.filter((r) => r.error).map((r) => `${r.site.name} : ${r.error}`);

  return {
    urgent: urgent.length
      ? {
          title: `⚠ ${urgent.length} alerte(s) urgente(s)`,
          body: urgent.map((l) => l.text).join('\n'),
        }
      : null,
    digest:
      rest.length || fixes.length || errors.length
        ? {
            title: 'Argos : résumé du scan',
            body: [...rest, ...fixes].map((l) => l.text).concat(errors.map((e) => `[ERREUR] ${e}`)).join('\n'),
          }
        : null,
  };
}

/** Résumé de fin de scan, affiché et écrit dans le journal : le bilan, puis les urgences, puis le reste. */
export function formatSummary(report: Report, results: ScanResult[]): string {
  const errors = results.filter((r) => r.error).length;
  const head = `${results.length} site(s) scanné(s)${errors ? `, ${errors} en erreur` : ''}`;
  const messages = [report.urgent, report.digest].filter((m) => m !== null).map((m) => `${m.title}\n${m.body}`);
  return [head, ...(messages.length ? messages : ['Rien de nouveau.'])].join('\n\n');
}

/**
 * Code de sortie pour le planificateur (cron, systemd, Planificateur de tâches) : 2 si une urgence est apparue
 * (`--fail-on-urgent`), sinon 3 si un site est en erreur (`--fail-on-error`), sinon 0.
 */
export function scanExitCode(
  report: Report,
  results: ScanResult[],
  { failOnUrgent = false, failOnError = false }: { failOnUrgent?: boolean; failOnError?: boolean },
): 0 | 2 | 3 {
  if (failOnUrgent && report.urgent) return 2;
  if (failOnError && results.some((r) => r.error)) return 3;
  return 0;
}
