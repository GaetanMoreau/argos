import type { Severity } from './types.ts';

/**
 * Ce qu'un finding ouvert demande de faire :
 * - `urgent` : à traiter vite (site en rouge) ;
 * - `action` : à planifier (site en orange) ;
 * - `info` : à faire à l'occasion, ne colore pas le site ;
 * - `waiting` : aucun correctif publié, rien à faire pour l'instant (surveillé) ;
 * - `dev` : dépendance de développement, au second plan.
 *
 * Calculée à chaque lecture, jamais stockée : quand un correctif paraît, le scan renseigne `fixedIn` et la catégorie
 * change d'elle-même.
 */
export type Priority = 'urgent' | 'action' | 'info' | 'waiting' | 'dev';

export interface ClassifiableFinding {
  ecosystem: string;
  vulnId: string;
  /** Source de la faille : `osv`, `wpvulnerability`, `endoflife`, `wordpress.org`, `http`. */
  source: string;
  severity: Severity;
  isKev: boolean;
  isDev: boolean;
  fixedIn: string | null;
}

/** Fins de support, cœur WordPress non sûr, plugin fermé : se traitent sans attendre de version corrigée. */
const PSEUDO = /^(EOL-|WP-CORE-|WP-CLOSED-)/;
/** Sources de failles de dépendances : sans version corrigée, il n'y a rien à faire qu'attendre. */
const DEPENDENCY_SOURCES = new Set(['osv', 'wpvulnerability']);

export function isPseudoVuln(vulnId: string): boolean {
  return PSEUDO.test(vulnId);
}

export function classifyFinding(f: ClassifiableFinding): Priority {
  if (f.isDev) return 'dev';
  // Exploitée activement : il faut le savoir, et envisager un contournement même sans correctif.
  if (f.isKev) return 'urgent';
  const actionable = Boolean(f.fixedIn) || f.ecosystem === 'web' || isPseudoVuln(f.vulnId);
  if (!actionable && DEPENDENCY_SOURCES.has(f.source)) return 'waiting';
  if (f.severity === 'critical' || f.severity === 'high') return 'urgent';
  if (f.severity === 'medium') return 'action';
  return 'info';
}
