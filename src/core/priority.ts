import type { Severity } from './types.ts';

/**
 * Ce qu'un finding ouvert demande de faire :
 * - `urgent` : à traiter vite (site en rouge), dont tout paquet malveillant ;
 * - `action` : à planifier (site en orange), dont toute faille corrigeable de sévérité non publiée ;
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
  /** Alias de la faille, séparés par des virgules (tels que stockés). */
  aliases?: string | null;
}

/** Fins de support, cœur WordPress non sûr, plugin fermé : se traitent sans attendre de version corrigée. */
const PSEUDO = /^(EOL-|WP-CORE-|WP-CLOSED-)/;
/** Sources de failles de dépendances : sans version corrigée, il n'y a rien à faire qu'attendre. */
const DEPENDENCY_SOURCES = new Set(['osv', 'wpvulnerability']);

export function isPseudoVuln(vulnId: string): boolean {
  return PSEUDO.test(vulnId);
}

/**
 * Paquet malveillant (base OSV/OpenSSF, identifiants `MAL-`) : ce n'est pas une faille à corriger mais du code hostile,
 * déjà exécuté à l'installation. Il n'y a pas de version corrigée à attendre, et une dépendance de dev est aussi grave.
 */
export function isMalicious(vulnId: string, aliases?: string | string[] | null): boolean {
  const list = Array.isArray(aliases) ? aliases : (aliases ?? '').split(',');
  return [vulnId, ...list].some((id) => id.trim().startsWith('MAL-'));
}

export function classifyFinding(f: ClassifiableFinding): Priority {
  if (isMalicious(f.vulnId, f.aliases)) return 'urgent';
  if (f.isDev) return 'dev';
  // Exploitée activement : il faut le savoir, et envisager un contournement même sans correctif.
  if (f.isKev) return 'urgent';
  const actionable = Boolean(f.fixedIn) || f.ecosystem === 'web' || isPseudoVuln(f.vulnId);
  if (!actionable && DEPENDENCY_SOURCES.has(f.source)) return 'waiting';
  if (f.severity === 'critical' || f.severity === 'high') return 'urgent';
  // Sévérité non publiée : on ne sait pas, donc on ne la range pas avec les failles faibles.
  if (f.severity === 'medium' || f.severity === 'unknown') return 'action';
  return 'info';
}
