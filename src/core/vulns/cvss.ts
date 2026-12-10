import type { Severity } from '../types.ts';

/**
 * Score de base CVSS calculé à partir du vecteur : v3.0 / v3.1 selon la spécification FIRST 3.1 (section 7), v2 selon
 * le guide FIRST v2 (section 3.2.1). Sert quand la base de failles ne donne pas de sévérité. Les métriques
 * temporelles et environnementales sont ignorées : la sévérité affichée partout ailleurs est celle du score de base.
 * CVSS v4 n'est pas calculé (il faudrait la table officielle des macro-vecteurs) : un vecteur v4 seul laisse la
 * sévérité inconnue.
 */

const WEIGHTS = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
} as const;

/** Privilèges requis : pèsent moins quand la portée change (S:C). */
const PR = { U: { N: 0.85, L: 0.62, H: 0.27 }, C: { N: 0.85, L: 0.68, H: 0.5 } } as const;

/** Arrondi supérieur à une décimale, sans erreur de virgule flottante (annexe A de la spécification 3.1). */
function roundUp(x: number): number {
  const i = Math.round(x * 100_000);
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10;
}

/** Score de base d'un vecteur `CVSS:3.x/…`, ou `null` s'il est d'une autre version ou incomplet. */
export function cvss3BaseScore(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const m = Object.fromEntries(vector.split('/').slice(1).map((part) => part.split(':')));
  const av = (WEIGHTS.AV as Record<string, number>)[m.AV];
  const ac = (WEIGHTS.AC as Record<string, number>)[m.AC];
  const ui = (WEIGHTS.UI as Record<string, number>)[m.UI];
  const scope = m.S === 'U' || m.S === 'C' ? (m.S as 'U' | 'C') : null;
  const pr = scope ? (PR[scope] as Record<string, number>)[m.PR] : undefined;
  const [c, i, a] = [m.C, m.I, m.A].map((v) => (WEIGHTS.CIA as Record<string, number>)[v]);
  if ([av, ac, ui, pr, c, i, a].some((w) => w === undefined) || !scope) return null;

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = scope === 'U' ? 6.42 * iss : 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15;
  const exploitability = 8.22 * av * ac * pr! * ui;
  if (impact <= 0) return 0;
  return roundUp(Math.min((scope === 'U' ? 1 : 1.08) * (impact + exploitability), 10));
}

const V2 = {
  AV: { L: 0.395, A: 0.646, N: 1 },
  AC: { H: 0.35, M: 0.61, L: 0.71 },
  Au: { M: 0.45, S: 0.56, N: 0.704 },
  CIA: { N: 0, P: 0.275, C: 0.66 },
} as const;

/** Score de base d'un vecteur v2 (`AV:N/AC:L/Au:N/C:P/I:P/A:P`, préfixe `CVSS:2.0/` toléré), ou `null`. */
export function cvss2BaseScore(vector: string): number | null {
  const body = vector.replace(/^\(?CVSS:2\.0\/|^\(/, '').replace(/\)$/, '');
  if (vector.startsWith('CVSS:') && !vector.startsWith('CVSS:2.0/')) return null;
  const m = Object.fromEntries(body.split('/').map((part) => part.split(':')));
  const av = (V2.AV as Record<string, number>)[m.AV];
  const ac = (V2.AC as Record<string, number>)[m.AC];
  const au = (V2.Au as Record<string, number>)[m.Au];
  const [c, i, a] = [m.C, m.I, m.A].map((v) => (V2.CIA as Record<string, number>)[v]);
  if ([av, ac, au, c, i, a].some((w) => w === undefined)) return null;

  const impact = 10.41 * (1 - (1 - c) * (1 - i) * (1 - a));
  const exploitability = 20 * av * ac * au;
  const score = (0.6 * impact + 0.4 * exploitability - 1.5) * (impact === 0 ? 0 : 1.176);
  return Math.round(score * 10) / 10;
}

/** Échelle qualitative de FIRST : 0,1 à 3,9 faible, 4 à 6,9 moyenne, 7 à 8,9 élevée, 9 et plus critique. */
export function severityFromScore(score: number): Severity {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

/** Échelle de NVD pour CVSS v2 : pas de niveau critique, 7 et plus est élevé. */
function severityFromV2Score(score: number): Severity {
  return score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
}

/** Sévérité déduite d'un vecteur v3 (le plus fidèle), sinon v2, sinon `null`. */
export function severityFromVectors(vectors: string[]): Severity | null {
  for (const vector of vectors) {
    const score = cvss3BaseScore(vector);
    if (score !== null) return severityFromScore(score);
  }
  for (const vector of vectors) {
    const score = cvss2BaseScore(vector);
    if (score !== null) return severityFromV2Score(score);
  }
  return null;
}
