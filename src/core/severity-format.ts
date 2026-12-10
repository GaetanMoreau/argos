/**
 * Libellés de sévérité de l'interface. Module sans accès aux fichiers. Une sévérité
 * inconnue n'est jamais présentée comme faible : la base de failles ne l'a pas publiée, c'est tout ce qu'on sait.
 */

export const SEVERITY_LABELS: Record<string, string> = {
  critical: 'Critique',
  high: 'Élevée',
  medium: 'Moyenne',
  low: 'Faible',
  unknown: 'Sévérité non publiée',
};
