/** Affichage du score EPSS. Module sans dépendance : l'interface l'utilise aussi dans le navigateur. */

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
