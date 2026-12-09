import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectAdapters } from '../src/core/adapters/index.ts';
import { php } from '../src/core/adapters/php.ts';
import { detectPhpFrameworks, frameworkComponent, stackLabels } from '../src/core/frameworks.ts';

function project(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'argos-php-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

const stackOf = async (dir: string) => (await detectAdapters(dir)).map((a) => a.id);
const composerLock = (packages: Record<string, string>, dev: Record<string, string> = {}) => ({
  packages: Object.entries(packages).map(([name, version]) => ({ name, version })),
  'packages-dev': Object.entries(dev).map(([name, version]) => ({ name, version })),
});
const npmLock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/vite': { version: '7.1.0', dev: true } } };

describe('detectPhpFrameworks', () => {
  const fw = (require: Record<string, string>) => detectPhpFrameworks({ require });

  it('Laravel, Symfony, Craft CMS, Drupal', () => {
    expect(fw({ php: '^8.3', 'laravel/framework': '^12.0' })).toEqual(['laravel']);
    expect(fw({ 'symfony/framework-bundle': '7.4.*', 'symfony/console': '7.4.*' })).toEqual(['symfony']);
    expect(fw({ 'craftcms/cms': '^5.0' })).toEqual(['craft']);
    expect(fw({ 'drupal/core-recommended': '^11.2' })).toEqual(['drupal']);
  });

  it('Statamic masque Laravel, sur lequel il repose', () => {
    expect(fw({ 'laravel/framework': '^12.0', 'statamic/cms': '^6.0' })).toEqual(['statamic']);
  });

  it('rien de reconnu', () => {
    expect(fw({ 'monolog/monolog': '^3' })).toEqual([]);
    expect(detectPhpFrameworks(null)).toEqual([]);
  });

  it('paquet qui porte la version : drupal/core même si le projet déclare core-recommended', () => {
    expect(frameworkComponent('drupal')).toEqual({ ecosystem: 'packagist', name: 'drupal/core' });
    expect(frameworkComponent('next')).toEqual({ ecosystem: 'npm', name: 'next' });
  });

  it('étiquettes : le framework précise un projet PHP', () => {
    expect(stackLabels(['php'], ['laravel'])).toEqual(['PHP · Laravel']);
    expect(stackLabels(['php'], [])).toEqual(['PHP']);
  });
});

describe('adaptateur php', () => {
  it('Laravel avec un build Vite : stack php seule, dépendances Composer, npm et version de PHP', async () => {
    const dir = project({
      'composer.json': { require: { php: '^8.2', 'laravel/framework': '^12.0' } },
      'composer.lock': composerLock({ 'laravel/framework': 'v12.20.0' }, { 'phpunit/phpunit': '11.5.0' }),
      'package.json': { devDependencies: { vite: '^7' } },
      'package-lock.json': npmLock,
    });
    expect(await stackOf(dir)).toEqual(['php']);
    const components = await php.inventory(dir);
    expect(components.map((c) => `${c.ecosystem}:${c.name}@${c.version}${c.isDev ? ' (dev)' : ''}`).sort()).toEqual([
      'npm:vite@7.1.0 (dev)',
      'packagist:laravel/framework@12.20.0',
      'packagist:phpunit/phpunit@11.5.0 (dev)',
      'runtime:php@8.2',
    ]);
  });

  it('Kirby et WordPress gardent leur adaptateur', async () => {
    const dir = project({ 'composer.json': { require: { 'getkirby/cms': '^5.0' } } });
    expect(await stackOf(dir)).toEqual(['kirby']);
  });

  it('composer.json sans dépendance de production (outils de dev seulement) : pas un projet PHP', async () => {
    const dir = project({
      'composer.json': { require: { php: '^8.2', 'ext-json': '*' }, 'require-dev': { 'friendsofphp/php-cs-fixer': '^3' } },
      'package.json': { dependencies: { react: '^19' } },
    });
    expect(await stackOf(dir)).toEqual(['javascript']);
  });

  it('sans composer.lock : reconnu, mais le scan échoue avec un message clair', async () => {
    const dir = project({ 'composer.json': { require: { 'symfony/framework-bundle': '7.4.*' } } });
    expect(await stackOf(dir)).toEqual(['php']);
    await expect(php.inventory(dir)).rejects.toThrow(/Aucun composer\.lock/);
  });
});
