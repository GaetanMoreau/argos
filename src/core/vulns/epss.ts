import type { Db } from '../db/index.ts';
import { getJson, mapLimit, type Fetch } from '../http.ts';

/**
 * Score EPSS (FIRST) : probabilité qu'une faille soit exploitée dans les 30 jours, et son percentile parmi toutes
 * les failles notées. N'existe que pour les CVE.
 */
export interface Epss {
  score: number;
  percentile: number;
}

const API = 'https://api.first.org/data/v1/epss';
/** L'API renvoie 100 résultats par défaut, et une adresse de 100 CVE reste courte. */
const BATCH = 100;

const isCve = (id: string) => /^CVE-\d{4}-\d+$/.test(id);

/** CVE d'une faille : son identifiant ou ses alias (une alerte GHSA ou WordPress porte souvent un alias CVE). */
export function cvesOf(id: string, aliases: string[]): string[] {
  return [...new Set([id, ...aliases].filter(isCve))];
}

/**
 * Scores des CVE demandées. Une CVE interrogée sans score publié vaut `null` ; une CVE dont le lot a échoué est
 * absente, pour conserver la valeur déjà connue. Les CVE sont triées pour que les lots, et donc le cache de 24 h,
 * restent stables d'un scan à l'autre.
 */
export async function loadEpss(db: Db, fetcher: Fetch, cves: string[]): Promise<Map<string, Epss | null>> {
  const sorted = [...new Set(cves)].sort();
  const batches = Array.from({ length: Math.ceil(sorted.length / BATCH) }, (_, i) => sorted.slice(i * BATCH, (i + 1) * BATCH));
  const scores = new Map<string, Epss | null>();
  await mapLimit(batches, 2, async (batch) => {
    let data: any[];
    try {
      data = (await getJson(db, fetcher, `${API}?cve=${batch.join(',')}`)).data ?? [];
    } catch {
      return;
    }
    for (const cve of batch) scores.set(cve, null);
    for (const row of data) {
      const score = Number(row.epss);
      const percentile = Number(row.percentile);
      if (batch.includes(row.cve) && Number.isFinite(score) && Number.isFinite(percentile)) scores.set(row.cve, { score, percentile });
    }
  });
  return scores;
}

/**
 * Score d'une faille à partir de ses CVE : le plus élevé. `null` si elles ont été interrogées sans score publié,
 * `undefined` si aucune n'a pu l'être (valeur connue conservée).
 */
export function epssOf(cves: string[], scores: Map<string, Epss | null>): Epss | null | undefined {
  const known = cves.filter((c) => scores.has(c)).map((c) => scores.get(c)!);
  if (!known.length) return undefined;
  return known.reduce<Epss | null>((best, s) => (s && (!best || s.score > best.score) ? s : best), null);
}

/** Seuil à partir duquel une faille est considérée comme probablement exploitée (mise en avant à l'affichage). */
export const EPSS_NOTABLE = 0.1;
export const isNotableEpss = (score: number) => score >= EPSS_NOTABLE;

/** « 42 % », « 3,5 % », « < 1 % » (un score infime n'est pas nul). */
export function formatEpss(score: number): string {
  const pct = score * 100;
  if (pct < 1) return '< 1 %';
  const value = pct >= 10 ? Math.round(pct).toString() : pct.toFixed(1).replace('.', ',').replace(/,0$/, '');
  return `${value} %`;
}
