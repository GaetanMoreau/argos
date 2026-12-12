import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectAdapters } from '../src/core/adapters/index.ts';
import { javascript } from '../src/core/adapters/javascript.ts';
import { detectFrameworks, frameworkLabel, stackLabels } from '../src/core/frameworks.ts';
import { discoverSites } from '../src/core/sites.ts';

const lock = (packages: Record<string, string> = {}) =>
  JSON.stringify({
    lockfileVersion: 3,
    packages: { '': {}, ...Object.fromEntries(Object.entries(packages).map(([n, v]) => [`node_modules/${n}`, { version: v }])) },
  });

function project(files: Record<string, unknown>, base = mkdtempSync(join(tmpdir(), 'argos-js-'))) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(base, name, '..'), { recursive: true });
    writeFileSync(join(base, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return base;
}

const stackOf = async (dir: string) => (await detectAdapters(dir)).map((a) => a.id);

describe('detectFrameworks', () => {
  const fw = (deps: Record<string, string>, devDeps: Record<string, string> = {}) =>
    detectFrameworks({ dependencies: deps, devDependencies: devDeps });

  it('React + Vite : React seul, Vite n’est qu’un outil de build', () => {
    expect(fw({ react: '^19', 'react-dom': '^19' }, { vite: '^7' })).toEqual(['react']);
  });

  it('un méta-framework masque sa base', () => {
    expect(fw({ next: '^16', react: '^19' })).toEqual(['next']);
    expect(fw({}, { '@sveltejs/kit': '^2', svelte: '^5', vite: '^7' })).toEqual(['sveltekit']);
  });

  it('Astro garde ses intégrations', () => {
    expect(fw({ astro: '^5', react: '^19', '@astrojs/react': '^4' })).toEqual(['astro', 'react']);
  });

  it('Vue + Vite, Angular, Solid, Vite seul, rien de reconnu', () => {
    expect(fw({ vue: '^3' }, { vite: '^7' })).toEqual(['vue']);
    expect(fw({ '@angular/core': '^21' })).toEqual(['angular']);
    expect(fw({ 'solid-js': '^1' })).toEqual(['solid']);
    expect(fw({}, { vite: '^7' })).toEqual(['vite']);
    expect(fw({ express: '^5' })).toEqual([]);
  });

  it('CMS et méta-frameworks ajoutés : chacun masque sa base', () => {
    expect(fw({ '@strapi/strapi': '^5', react: '^18' })).toEqual(['strapi']);
    expect(fw({ payload: '^3', next: '^15', react: '^19' })).toEqual(['payload', 'next']);
    expect(fw({ directus: '^11' })).toEqual(['directus']);
    expect(fw({ '@remix-run/react': '^2', react: '^18' })).toEqual(['remix']);
    expect(fw({ react: '^19' }, { '@react-router/dev': '^7' })).toEqual(['react-router']);
    expect(fw({ gatsby: '^5', react: '^18' })).toEqual(['gatsby']);
    expect(fw({ '@solidjs/start': '^1', 'solid-js': '^1' })).toEqual(['solidstart']);
    expect(fw({}, { '@builder.io/qwik': '^1', vite: '^5' })).toEqual(['qwik']);
    expect(fw({}, { '@11ty/eleventy': '^3' })).toEqual(['eleventy']);
  });

  it('React Router simple bibliothèque : le projet reste React', () => {
    expect(fw({ react: '^19', 'react-router': '^7' })).toEqual(['react']);
  });

  it('libellés affichés', () => {
    expect(frameworkLabel(['payload', 'next'])).toBe('Payload + Next.js');
    expect(frameworkLabel(['eleventy'])).toBe('Eleventy');
    expect(frameworkLabel(['next'])).toBe('Next.js');
    expect(frameworkLabel(['astro', 'react'])).toBe('Astro + React');
    expect(frameworkLabel([])).toBeNull();
  });

  it('étiquettes de stack : le framework précise un projet JavaScript', () => {
    expect(stackLabels(['javascript'], ['next'])).toEqual(['JavaScript · Next.js']);
    expect(stackLabels(['javascript'], ['astro', 'react'])).toEqual(['JavaScript · Astro + React']);
    expect(stackLabels(['javascript'], [])).toEqual(['JavaScript']);
    expect(stackLabels(['kirby', 'nuxt'], [])).toEqual(['Kirby', 'Nuxt']);
  });
});

describe('adaptateur javascript', () => {
  it('React + Vite, Next.js, Vue + Vite, Astro : stack javascript, inventaire du lockfile', async () => {
    const cases = [
      { dependencies: { react: '^19', 'react-dom': '^19' }, devDependencies: { vite: '^7' } },
      { dependencies: { next: '^16', react: '^19' } },
      { dependencies: { vue: '^3' }, devDependencies: { vite: '^7' } },
      { dependencies: { astro: '^5' } },
    ];
    for (const pkg of cases) {
      const dir = project({ 'package.json': pkg, 'package-lock.json': lock({ react: '19.1.0' }), '.nvmrc': '24' });
      expect(await stackOf(dir)).toEqual(['javascript']);
      const components = await javascript.inventory(dir);
      expect(components.map((c) => `${c.ecosystem}:${c.name}`)).toEqual(['npm:react', 'runtime:nodejs']);
    }
  });

  it('Nuxt reste nuxt, sans javascript en plus', async () => {
    const dir = project({ 'package.json': { dependencies: { nuxt: '^4', vue: '^3' } }, 'package-lock.json': lock() });
    expect(await stackOf(dir)).toEqual(['nuxt']);
  });

  it('Kirby avec un build front (package.json) reste kirby', async () => {
    const dir = project({
      'composer.json': { require: { 'getkirby/cms': '^5.0' } },
      'package.json': { devDependencies: { vite: '^7' } },
      'package-lock.json': lock({ vite: '7.0.0' }),
    });
    expect(await stackOf(dir)).toEqual(['kirby']);
  });

  it('sans dépendance déclarée : pas un projet', async () => {
    expect(await stackOf(project({ 'package.json': { name: 'outils', scripts: { build: 'x' } } }))).toEqual([]);
    expect(await stackOf(project({}))).toEqual([]);
  });

  it('sans lockfile : reconnu, mais le scan échoue avec un message clair', async () => {
    const dir = project({ 'package.json': { dependencies: { react: '^19' } } });
    expect(await stackOf(dir)).toEqual(['javascript']);
    await expect(javascript.inventory(dir)).rejects.toThrow(/Aucun lockfile npm\/pnpm\/yarn/);
  });

  it('monorepo : la racine n’est pas un site, chaque workspace en est un', async () => {
    const root = project({
      'package.json': { private: true, workspaces: ['apps/*'], devDependencies: { turbo: '^2' } },
      'package-lock.json': JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { workspaces: ['apps/*'] },
          'apps/web': { dependencies: { next: '^16' } },
          'apps/docs': { dependencies: { astro: '^5' } },
          'node_modules/next': { version: '16.1.0' },
          'node_modules/astro': { version: '5.2.0' },
        },
      }),
      'apps/web/package.json': { name: 'web', dependencies: { next: '^16' } },
      'apps/docs/package.json': { name: 'docs', dependencies: { astro: '^5' } },
    });
    expect(await stackOf(root)).toEqual([]);
    const found = await discoverSites(root);
    expect(found.map((s) => [s.path.slice(root.length + 1), s.stack])).toEqual([
      [join('apps', 'web'), ['javascript']],
      [join('apps', 'docs'), ['javascript']],
    ]);
    const web = await javascript.inventory(join(root, 'apps/web'));
    expect(web.map((c) => c.name)).toEqual(['next']);
  });

  it('pnpm-workspace.yaml marque aussi une racine de monorepo', async () => {
    const root = project({ 'package.json': { devDependencies: { typescript: '^5' } }, 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' });
    expect(await stackOf(root)).toEqual([]);
  });
});
