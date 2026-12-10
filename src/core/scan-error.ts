// Cause courte d'un scan en erreur, pour une liste de sites (« Scan en erreur · aucun lockfile ») : le message
// complet, avec son chemin, reste sur la fiche du site. Les motifs suivent les messages levés par le scan
// (adaptateurs, lockfiles, http.ts) et les erreurs système de Node.
const REASONS: [RegExp, string][] = [
  [/^Aucune stack reconnue/, 'aucune stack reconnue'],
  [/^Aucun lockfile npm\/pnpm\/yarn/, 'aucun lockfile'],
  [/^Aucun composer\.lock/, 'aucun composer.lock'],
  [/^Workspace .+ absent du/, 'workspace absent du lockfile'],
  [/^WordPress introuvable/, 'WordPress introuvable'],
  [/^Version de WordPress illisible/, 'version de WordPress illisible'],
  [/^Version de Kirby introuvable/, 'version de Kirby introuvable'],
  [/\b(EACCES|EPERM)\b/, 'accès refusé'],
  [/\bENOENT\b/, 'fichier introuvable'],
  [/fetch failed|→ HTTP \d{3}|aborted due to timeout/, 'service en ligne injoignable'],
];

/** Cause courte d'un message d'erreur de scan, ou null si elle n'est pas reconnue. */
export function scanErrorReason(message: string | null): string | null {
  if (!message) return null;
  return REASONS.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}
