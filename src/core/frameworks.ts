/**
 * Frameworks reconnus dans un projet JavaScript, d'après son package.json. Module sans accès aux fichiers : l'interface
 * en réutilise les libellés.
 */

interface Framework {
  id: string;
  label: string;
  /** Paquet qui révèle le framework. */
  pkg: string;
  /** Frameworks qu'il englobe et qu'il est inutile d'afficher en plus (Next.js inclut React). */
  hides?: string[];
}

/** Dans l'ordre d'affichage : méta-frameworks d'abord, Vite (simple outil de build) en dernier. */
const FRAMEWORKS: Framework[] = [
  { id: 'next', label: 'Next.js', pkg: 'next', hides: ['react'] },
  { id: 'sveltekit', label: 'SvelteKit', pkg: '@sveltejs/kit', hides: ['svelte'] },
  { id: 'astro', label: 'Astro', pkg: 'astro' },
  { id: 'angular', label: 'Angular', pkg: '@angular/core' },
  { id: 'react', label: 'React', pkg: 'react' },
  { id: 'vue', label: 'Vue', pkg: 'vue' },
  { id: 'svelte', label: 'Svelte', pkg: 'svelte' },
  { id: 'solid', label: 'Solid', pkg: 'solid-js' },
  { id: 'vite', label: 'Vite', pkg: 'vite' },
];

/** Frameworks principaux déclarés (dépendances et devDependencies) ; Vite seulement s'il n'y a rien d'autre. */
export function detectFrameworks(pkg: any): string[] {
  const declared = { ...pkg?.devDependencies, ...pkg?.dependencies };
  const found = FRAMEWORKS.filter((f) => declared[f.pkg]);
  const hidden = new Set(found.flatMap((f) => f.hides ?? []));
  const ids = found.map((f) => f.id).filter((id) => !hidden.has(id));
  return ids.length > 1 ? ids.filter((id) => id !== 'vite') : ids;
}

const LABELS = Object.fromEntries(FRAMEWORKS.map((f) => [f.id, f.label]));

/** « Next.js », « Astro + React », ou `null` si aucun framework n'est reconnu. */
export function frameworkLabel(ids: string[]): string | null {
  return ids.length ? ids.map((id) => LABELS[id] ?? id).join(' + ') : null;
}
