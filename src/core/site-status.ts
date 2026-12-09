/**
 * État d'un site, partagé par les requêtes et l'interface. Module sans accès aux fichiers.
 * critical : au moins une faille `urgent` · warning : au moins une `action` · ok : rien à faire (les failles `info`,
 * `waiting` et `dev` ne colorent pas le site) · unknown : jamais scanné ou en erreur. Voir `classifyFinding`.
 */
export type SiteStatus = 'critical' | 'warning' | 'ok' | 'unknown';

/** Du plus grave au plus calme. Un état inconnu passe avant « rien à faire », qu'il ne doit jamais sembler être. */
export const STATUS_ORDER: readonly SiteStatus[] = ['critical', 'warning', 'unknown', 'ok'];

/** État d'un groupe de sites (ceux d'un client) : le plus grave d'entre eux. Sans site, rien n'est connu. */
export function worstStatus(statuses: readonly SiteStatus[]): SiteStatus {
  return STATUS_ORDER.find((s) => statuses.includes(s)) ?? 'unknown';
}
