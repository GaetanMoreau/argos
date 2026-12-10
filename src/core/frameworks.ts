/**
 * Frameworks reconnus dans un projet JavaScript (d'après son package.json) ou PHP (d'après son composer.json). Module sans accès aux fichiers : l'interface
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

/** Dans l'ordre d'affichage : CMS, puis méta-frameworks, Vite (simple outil de build) en dernier. */
const FRAMEWORKS: Framework[] = [
  { id: 'strapi', label: 'Strapi', pkg: '@strapi/strapi', hides: ['react'] },
  { id: 'payload', label: 'Payload', pkg: 'payload', hides: ['react'] },
  { id: 'directus', label: 'Directus', pkg: 'directus' },
  { id: 'next', label: 'Next.js', pkg: 'next', hides: ['react'] },
  { id: 'remix', label: 'Remix', pkg: '@remix-run/react', hides: ['react'] },
  // Mode framework de React Router (ex-Remix) ; `react-router` seul n'est qu'une bibliothèque de routage.
  { id: 'react-router', label: 'React Router', pkg: '@react-router/dev', hides: ['react'] },
  { id: 'gatsby', label: 'Gatsby', pkg: 'gatsby', hides: ['react'] },
  { id: 'sveltekit', label: 'SvelteKit', pkg: '@sveltejs/kit', hides: ['svelte'] },
  { id: 'solidstart', label: 'SolidStart', pkg: '@solidjs/start', hides: ['solid'] },
  { id: 'astro', label: 'Astro', pkg: 'astro' },
  { id: 'qwik', label: 'Qwik', pkg: '@builder.io/qwik' },
  { id: 'eleventy', label: 'Eleventy', pkg: '@11ty/eleventy' },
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

/** Frameworks d'un projet PHP, d'après les `require` de son composer.json. Dans l'ordre d'affichage. */
const PHP_FRAMEWORKS: (Framework & { alsoDeclaredAs?: string[] })[] = [
  { id: 'statamic', label: 'Statamic', pkg: 'statamic/cms', hides: ['laravel'] },
  { id: 'craft', label: 'Craft CMS', pkg: 'craftcms/cms' },
  // Un site Drupal déclare souvent `drupal/core-recommended`, qui tire `drupal/core` (porteur de la version).
  { id: 'drupal', label: 'Drupal', pkg: 'drupal/core', alsoDeclaredAs: ['drupal/core-recommended'] },
  { id: 'laravel', label: 'Laravel', pkg: 'laravel/framework' },
  { id: 'symfony', label: 'Symfony', pkg: 'symfony/framework-bundle' },
];

/** Frameworks PHP déclarés en dépendance de production. */
export function detectPhpFrameworks(composer: any): string[] {
  const declared = composer?.require ?? {};
  const found = PHP_FRAMEWORKS.filter((f) => [f.pkg, ...(f.alsoDeclaredAs ?? [])].some((name) => declared[name]));
  const hidden = new Set(found.flatMap((f) => f.hides ?? []));
  return found.map((f) => f.id).filter((id) => !hidden.has(id));
}

const LABELS = Object.fromEntries([...FRAMEWORKS, ...PHP_FRAMEWORKS].map((f) => [f.id, f.label]));

/** « Next.js », « Astro + React », ou `null` si aucun framework n'est reconnu. */
export function frameworkLabel(ids: string[]): string | null {
  return ids.length ? ids.map((id) => LABELS[id] ?? id).join(' + ') : null;
}

/** Paquet qui porte la version du framework (`next` pour Next.js, `drupal/core` pour Drupal). */
export function frameworkComponent(id: string): { ecosystem: 'npm' | 'packagist'; name: string } | null {
  const npm = FRAMEWORKS.find((f) => f.id === id);
  if (npm) return { ecosystem: 'npm', name: npm.pkg };
  const composer = PHP_FRAMEWORKS.find((f) => f.id === id);
  return composer ? { ecosystem: 'packagist', name: composer.pkg } : null;
}

/** Stacks génériques, précisées par leurs frameworks. */
const GENERIC_STACKS = new Set(['javascript', 'php']);

export const STACK_LABELS: Record<string, string> = {
  wordpress: 'WordPress',
  kirby: 'Kirby',
  nuxt: 'Nuxt',
  php: 'PHP',
  javascript: 'JavaScript',
};

/** Étiquettes de stack affichées : un projet JavaScript ou PHP est précisé par ses frameworks (« PHP · Laravel »). */
export function stackLabels(stack: string[], framework: string[]): string[] {
  return stack.map((s) => {
    const label = STACK_LABELS[s] ?? s;
    const fw = GENERIC_STACKS.has(s) ? frameworkLabel(framework) : null;
    return fw ? `${label} · ${fw}` : label;
  });
}
