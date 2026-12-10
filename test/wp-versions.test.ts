import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { clients, httpChecks, sites } from '../src/core/db/schema.ts';
import type { Fetch } from '../src/core/http.ts';
import { scanSite } from '../src/core/scan.ts';
import type { HttpReport } from '../src/core/web/check.ts';
import { checkWpPluginVersions, parseStableTag, versionGaps } from '../src/core/web/wp-versions.ts';

const readme = (stable: string) => `=== Formulaire Contact ===
Contributors: auteur
Requires at least: 6.0
Tested up to: 6.7
Stable tag: ${stable}
License: GPLv2

== Description ==
Un formulaire.`;

describe('parseStableTag', () => {
  it('lit le champ d’un vrai readme.txt', () => {
    expect(parseStableTag(readme('2.4.1'))).toBe('2.4.1');
    expect(parseStableTag(readme('2.4.1').replace(/\n/g, '\r\n'))).toBe('2.4.1');
  });

  it('ignore trunk, un champ absent et les pages d’erreur', () => {
    expect(parseStableTag(readme('trunk'))).toBeNull();
    expect(parseStableTag('=== Plugin ===\nContributors: x')).toBeNull();
    expect(parseStableTag('<!doctype html><title>Introuvable</title><p>Stable tag: 1.0</p>')).toBeNull();
    expect(parseStableTag('Stable tag: 1.0')).toBeNull(); // sans en-tête === … ===
  });
});

describe('checkWpPluginVersions', () => {
  const site = (files: Record<string, string>, calls: string[] = []) =>
    (async (url: string, init?: RequestInit) => {
      calls.push(url);
      expect(init?.redirect).toBe('manual');
      const path = new URL(url).pathname;
      if (path.includes('redirige')) return new Response(null, { status: 302, headers: { location: '/' } });
      return files[path] ? new Response(files[path]) : new Response('<!doctype html><title>404</title>', { status: 404 });
    }) as Fetch;

  it('lit un plugin après l’autre, avec une pause entre deux requêtes', async () => {
    const calls: string[] = [];
    const pauses: number[] = [];
    const r = await checkWpPluginVersions(
      'https://a.fr/accueil',
      [
        { slug: 'formulaire-contact', version: '2.3.0' },
        { slug: 'galerie', version: '1.8.2' },
        { slug: 'absent', version: '1.0.0' },
        { slug: 'redirige', version: '1.0.0' },
      ],
      site(
        {
          '/wp-content/plugins/formulaire-contact/readme.txt': readme('2.4.1'),
          '/wp-content/plugins/galerie/readme.txt': readme('1.8.2'),
        },
        calls,
      ),
      { sleep: async (ms) => void pauses.push(ms) },
    );
    expect(calls).toEqual([
      'https://a.fr/wp-content/plugins/formulaire-contact/readme.txt',
      'https://a.fr/wp-content/plugins/galerie/readme.txt',
      'https://a.fr/wp-content/plugins/absent/readme.txt',
      'https://a.fr/wp-content/plugins/redirige/readme.txt',
    ]);
    expect(pauses).toEqual([300, 300, 300]);
    expect(r).toEqual({
      checked: 4,
      plugins: [
        { slug: 'formulaire-contact', local: '2.3.0', production: '2.4.1' },
        { slug: 'galerie', local: '1.8.2', production: '1.8.2' },
      ],
    });
    expect(versionGaps(r)).toEqual([{ slug: 'formulaire-contact', local: '2.3.0', production: '2.4.1' }]);
  });

  it('au plus 40 plugins, slugs encodés, site injoignable sans erreur', async () => {
    const calls: string[] = [];
    const many = Array.from({ length: 45 }, (_, i) => ({ slug: `p${i}`, version: '1.0' }));
    const r = await checkWpPluginVersions('https://a.fr', many, site({}, calls), { sleep: async () => {} });
    expect(calls).toHaveLength(40);
    expect(r).toEqual({ checked: 40, plugins: [] });

    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as Fetch;
    expect(await checkWpPluginVersions('https://a.fr', [{ slug: 'x', version: '1' }], down, { sleep: async () => {} })).toEqual({ checked: 1, plugins: [] });
  });

  it('versions équivalentes (2.4 et 2.4.0) : pas d’écart', () => {
    expect(versionGaps({ checked: 1, plugins: [{ slug: 'a', local: '2.4', production: '2.4.0' }] })).toEqual([]);
  });
});

describe('scan : versions en ligne', () => {
  it('les vérifications en ligne reçoivent l’inventaire local, le résultat rejoint le rapport sans créer d’alerte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-wp-versions-'));
    const files = {
      'wp-includes/version.php': "<?php\n$wp_version = '6.8.2';\n",
      'wp-content/plugins/formulaire-contact/formulaire-contact.php': '<?php\n/*\nPlugin Name: Formulaire\nVersion: 2.3.0\n*/',
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    const db = openDb(':memory:');
    const client = db.insert(clients).values({ name: 'A' }).returning().get();
    const site = db.insert(sites).values({ clientId: client.id, name: 's', path: dir, url: 'https://a.fr' }).returning().get();
    const ok: HttpReport = { url: 'https://a.fr', checkedAt: '', error: null, finalUrl: 'https://a.fr/', https: true, httpsRedirect: true };
    const wpPlugins = { checked: 1, plugins: [{ slug: 'formulaire-contact', local: '2.3.0', production: '2.4.1' }] };
    let received: string[] = [];

    const result = await scanSite(db, site, {
      fetcher: (async () => new Response(JSON.stringify({ results: [] }))) as Fetch,
      httpCheck: async () => ok,
      onlineChecks: async (_report, _stack, components) => {
        received = components.filter((c) => c.ecosystem === 'wp-plugin').map((c) => `${c.name}@${c.version}`);
        return { wpPlugins };
      },
    });
    expect(received).toEqual(['formulaire-contact@2.3.0']);
    const stored = JSON.parse(db.select().from(httpChecks).where(eq(httpChecks.siteId, site.id)).get()!.report);
    expect(stored.wpPlugins).toEqual(wpPlugins);
    expect(result.opened.some((f) => f.componentName === 'formulaire-contact')).toBe(false);
  });
});
