import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import type { Fetch } from '../src/core/http.ts';
import type { Component } from '../src/core/types.ts';
import { findMajorRelease, findRelease, queryEndOfLife, queryWordPressCore } from '../src/core/vulns/eol.ts';

const c = (ecosystem: Component['ecosystem'], name: string, version: string, isDev = false): Component => ({
  ecosystem,
  name,
  version,
  isDev,
  source: 'file',
});

const fakeFetch = (responses: Record<string, unknown>) =>
  (async (url: string) => new Response(JSON.stringify(responses[url] ?? {}))) as Fetch;

const releases = (list: object[]) => ({ result: { releases: list } });

describe('findRelease', () => {
  const list = [{ name: '8.1' }, { name: '3' }];
  it('essaie majeure.mineure puis majeure', () => {
    expect(findRelease(list, '8.1.27')?.name).toBe('8.1');
    expect(findRelease(list, '3.21.0')?.name).toBe('3');
    expect(findRelease(list, '9.0')).toBeNull();
  });
});

describe('findMajorRelease', () => {
  const list = [
    { name: '3.5', isEol: false, eolFrom: null },
    { name: '3.4', isEol: true, eolFrom: '2024-09-03' },
    { name: '2.7', isEol: true, eolFrom: '2023-12-31' },
    { name: '2.6', isEol: true, eolFrom: '2022-07-01' },
  ];
  it('agrège les mineures : terminée seulement si toutes le sont, à la dernière date', () => {
    expect(findMajorRelease(list, '2.6.14')).toEqual({ name: '2', isEol: true, eolFrom: '2023-12-31' });
    expect(findMajorRelease(list, '3.4.0')).toEqual({ name: '3', isEol: false, eolFrom: null });
    expect(findMajorRelease(list, '4.0.0')).toBeNull();
  });
});

describe('queryEndOfLife', () => {
  const now = Date.parse('2026-10-23');
  const fetcher = fakeFetch({
    'https://endoflife.date/api/v1/products/nuxt/': releases([
      { name: '4', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '4.6.2' } },
      { name: '3', isEol: true, isMaintained: false, eolFrom: '2026-07-31' },
    ]),
    'https://endoflife.date/api/v1/products/kirby/': releases([
      { name: '5', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '5.6.1' } },
      { name: '4', isEol: false, isMaintained: true, eolFrom: '2026-11-28' },
    ]),
    'https://endoflife.date/api/v1/products/nodejs/': releases([
      { name: '24', isEol: false, isMaintained: true, eolFrom: '2028-04-30', latest: { name: '24.22.1' } },
    ]),
  });

  it('signale les branches terminées, bientôt terminées, et ignore le reste', async () => {
    const { matches } = await queryEndOfLife(
      openDb(':memory:'),
      fetcher,
      [
        c('npm', 'nuxt', '3.13.0'),
        c('packagist', 'getkirby/cms', '4.3.0'),
        c('runtime', 'nodejs', '24'),
        c('npm', 'nuxt', '3.0.0', true), // dev : ignoré
        c('npm', 'lodash', '4.17.21'),
      ],
      now,
    );
    expect(matches.map((m) => [m.vulnerability.id, m.vulnerability.severity, m.fixedIn])).toEqual([
      ['EOL-nuxt-3', 'high', '4.6.2'],
      ['EOL-SOON-kirby-4', 'medium', '5.6.1'],
    ]);
    expect(matches[1].vulnerability.summary).toBe('Kirby 4 : fin de support le 28/11/2026');
  });
});

describe('queryEndOfLife : frameworks JavaScript', () => {
  const now = Date.parse('2026-10-23');
  const direct = (name: string, version: string, isDev = false): Component => ({ ...c('npm', name, version, isDev), direct: true });
  const fetcher = fakeFetch({
    'https://endoflife.date/api/v1/products/react/': releases([
      { name: '19', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '19.2.1' } },
      { name: '17', isEol: true, isMaintained: false, eolFrom: '2022-03-29' },
    ]),
    'https://endoflife.date/api/v1/products/nextjs/': releases([
      { name: '16', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '16.1.0' } },
      { name: '14', isEol: true, isMaintained: false, eolFrom: '2025-10-21' },
    ]),
    'https://endoflife.date/api/v1/products/angular/': releases([
      { name: '21', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '21.0.3' } },
      { name: '18', isEol: true, isMaintained: false, eolFrom: '2025-11-21' },
    ]),
    'https://endoflife.date/api/v1/products/svelte/': releases([
      { name: '5', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '5.40.0' } },
      { name: '3', isEol: true, isMaintained: false, eolFrom: '2023-12-31' },
    ]),
    'https://endoflife.date/api/v1/products/strapi/': releases([
      { name: '5', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '5.65.0' } },
      { name: '4', isEol: true, isMaintained: false, eolFrom: '2026-06-09' },
    ]),
    'https://endoflife.date/api/v1/products/vue/': releases([
      { name: '3.5', isEol: false, isMaintained: true, eolFrom: null, latest: { name: '3.5.22' } },
      { name: '3.4', isEol: true, isMaintained: false, eolFrom: '2024-09-03' },
      { name: '2.7', isEol: true, isMaintained: false, eolFrom: '2023-12-31' },
      { name: '2.6', isEol: true, isMaintained: false, eolFrom: '2022-07-01' },
    ]),
  });
  const ids = async (components: Component[]) =>
    (await queryEndOfLife(openDb(':memory:'), fetcher, components, now)).matches.map((m) => [m.vulnerability.id, m.fixedIn]);

  it('signale React, Next.js, Angular et Svelte en fin de support', async () => {
    expect(
      await ids([direct('react', '17.0.2'), direct('next', '14.2.3'), direct('@angular/core', '18.2.0'), direct('svelte', '3.59.2')]),
    ).toEqual([
      ['EOL-react-17', '19.2.1'],
      ['EOL-nextjs-14', '16.1.0'],
      ['EOL-angular-18', '21.0.3'],
      ['EOL-svelte-3', '5.40.0'],
    ]);
  });

  it('Strapi : branche 4 terminée', async () => {
    expect(await ids([direct('@strapi/strapi', '4.25.0'), direct('@strapi/strapi', '5.10.0')])).toEqual([['EOL-strapi-4', '5.65.0']]);
  });

  it('ignore les frameworks indirects ou de développement', async () => {
    expect(await ids([c('npm', 'react', '17.0.2'), direct('svelte', '3.59.2', true)])).toEqual([]);
  });

  it('Vue : alerte pour une majeure terminée, rien pour une mineure dépassée de la branche 3', async () => {
    const { matches } = await queryEndOfLife(openDb(':memory:'), fetcher, [direct('vue', '2.6.14'), direct('vue', '3.4.21')], now);
    expect(matches.map((m) => [m.vulnerability.id, m.vulnerability.severity, m.fixedIn])).toEqual([['EOL-vue-2', 'high', '3.5.22']]);
    expect(matches[0].vulnerability.summary).toBe("Vue 2 n'est plus maintenu depuis le 31/12/2023");
  });
});

describe('queryEndOfLife : frameworks PHP', () => {
  const now = Date.parse('2026-10-23');
  const fetcher = fakeFetch({
    'https://endoflife.date/api/v1/products/laravel/': releases([
      { name: '12', isEol: false, isMaintained: true, eolFrom: '2027-02-24', latest: { name: '12.76.0' } },
      { name: '10', isEol: true, isMaintained: false, eolFrom: '2025-02-04' },
    ]),
    'https://endoflife.date/api/v1/products/drupal/': releases([
      { name: '11.3', isEol: false, isMaintained: true, eolFrom: '2026-12-09', latest: { name: '11.3.23' } },
      { name: '11.2', isEol: true, isMaintained: false, eolFrom: '2026-07-01' },
    ]),
    'https://endoflife.date/api/v1/products/craft-cms/': releases([
      { name: '5', isEol: false, isMaintained: true, eolFrom: '2031-12-31', latest: { name: '5.12.5' } },
    ]),
  });

  it('Laravel terminé, Drupal par mineure (fin proche : medium), Craft CMS à jour', async () => {
    const { matches } = await queryEndOfLife(
      openDb(':memory:'),
      fetcher,
      [c('packagist', 'laravel/framework', '10.48.0'), c('packagist', 'drupal/core', '11.3.4'), c('packagist', 'craftcms/cms', '5.8.0')],
      now,
    );
    expect(matches.map((m) => [m.vulnerability.id, m.vulnerability.severity, m.fixedIn])).toEqual([
      ['EOL-laravel-10', 'high', '12.76.0'],
      ['EOL-SOON-drupal-11.3', 'medium', '11.3.23'],
    ]);
  });
});

describe('queryWordPressCore', () => {
  const fetcher = fakeFetch({
    'https://api.wordpress.org/core/stable-check/1.0/': { '6.0': 'insecure', '7.1.2': 'outdated', '7.1.3': 'latest' },
  });

  it('traduit le statut officiel', async () => {
    const { matches } = await queryWordPressCore(openDb(':memory:'), fetcher, [
      c('wp-core', 'wordpress', '6.0'),
      c('wp-core', 'wordpress', '7.1.2'),
      c('wp-core', 'wordpress', '7.1.3'),
    ]);
    expect(matches.map((m) => [m.component.version, m.vulnerability.id, m.vulnerability.severity, m.fixedIn])).toEqual([
      ['6.0', 'WP-CORE-INSECURE', 'high', '7.1.3'],
      ['7.1.2', 'WP-CORE-OUTDATED', 'low', '7.1.3'],
    ]);
  });
});
