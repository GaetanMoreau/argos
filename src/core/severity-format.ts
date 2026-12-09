/**
 * Libellés de sévérité, partagés par l'interface et le rapport client. Module sans accès aux fichiers. Une sévérité
 * inconnue n'est jamais présentée comme faible : la base de failles ne l'a pas publiée, c'est tout ce qu'on sait.
 */

export const SEVERITY_LABELS: Record<string, string> = {
  critical: 'Critique',
  high: 'Élevée',
  medium: 'Moyenne',
  low: 'Faible',
  unknown: 'Sévérité non publiée',
};

/** Pour le client : « 3 importants », « 2 de sévérité non publiée ». */
const PLAIN: Record<string, [string, string]> = {
  critical: ['critique', 'critiques'],
  high: ['important', 'importants'],
  medium: ['moyen', 'moyens'],
  low: ['mineur', 'mineurs'],
  unknown: ['de sévérité non publiée', 'de sévérité non publiée'],
};

export function severityCount(severity: string, count: number): string {
  const [one, many] = PLAIN[severity] ?? [severity, severity];
  return `${count} ${count > 1 ? many : one}`;
}
