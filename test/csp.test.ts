import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, inlineScriptHashes } from '../src/core/csp.ts';

const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

describe('inlineScriptHashes', () => {
  it('hache les scripts en ligne exécutables et la carte d’imports, pas les scripts externes ni les données', () => {
    const config = 'window.__NUXT__={};window.__NUXT__.config={public:{demo:true}}';
    const importmap = '{"imports":{"#entry":"/_nuxt/abc.js"}}';
    const head = [
      `<script type="importmap">${importmap}</script>`,
      '<script type="module" src="/_nuxt/abc.js" crossorigin></script>',
      '<link rel="modulepreload" href="/_nuxt/def.js">',
    ];
    const bodyAppend = [`<script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">[{"a":1}]</script>`, `<script>${config}</script>`];
    expect(inlineScriptHashes([...head, ...bodyAppend])).toEqual([sha(importmap), sha(config)]);
  });

  it('une empreinte par contenu, même répété ; aucun script, aucune empreinte', () => {
    expect(inlineScriptHashes(['<script>a()</script>', '<script>a()</script>'])).toEqual([sha('a()')]);
    expect(inlineScriptHashes(['<title>Argos</title>'])).toEqual([]);
  });
});

describe('contentSecurityPolicy', () => {
  it('scripts de l’interface et empreintes, sans plugin, <base>, formulaire externe ni cadre', () => {
    const policy = contentSecurityPolicy(["'sha256-abc'"]);
    expect(policy).toContain("script-src 'self' 'sha256-abc' 'report-sample'");
    for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'", "require-trusted-types-for 'script'"]) {
      expect(policy).toContain(directive);
    }
    expect(policy).not.toContain('unsafe');
  });
});
