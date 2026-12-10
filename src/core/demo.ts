import { rmSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { openDb, type Db } from './db/index.ts';
import { clients, components, findingEvents, findings, httpChecks, pagespeedRuns, scans, sites, vulnerabilities } from './db/schema.ts';
import type { FixPath } from './lockfiles/fix-path.ts';
import type { PageSpeedResult } from './pagespeed.ts';
import type { Ecosystem, Severity } from './types.ts';
import { updateSettings } from './settings.ts';
import { runHttpCheck, type HttpReport } from './web/check.ts';
import type { DomainInfo, EmailInfo } from './web/domain.ts';
import { checkExposures } from './web/exposure.ts';
import { checkWpPluginVersions } from './web/wp-versions.ts';
import { webMatches } from './web/findings.ts';

/**
 * Base de démonstration : clients, sites, composants, failles, rapports HTTP et analyses PageSpeed **fictifs**, pour
 * montrer Argos sans données réelles. Aucune requête réseau : les rapports HTTP passent par le vrai code d'analyse,
 * avec des réponses inventées. Domaines en `.example` (réservé, RFC 2606), chemins locaux inexistants, failles
 * `DEMO-…` sur des composants imaginaires ; seules les fins de support citent des produits réels, avec leurs vraies
 * dates.
 */

const DAY = 24 * 60 * 60 * 1000;
const DEMO_ROOT = '/Users/demo/Sites';

interface DemoVuln {
  id: string;
  severity: Severity;
  summary: string;
  source?: string;
  isKev?: boolean;
  aliases?: string[];
  epss?: number;
  epssPercentile?: number;
}

interface DemoFinding {
  ecosystem: Ecosystem;
  component: string;
  version: string;
  vuln: DemoVuln;
  fixedIn?: string | null;
  isDev?: boolean;
  direct?: boolean;
  fixPath?: FixPath;
  status?: 'open' | 'ignored' | 'fixed';
  note?: string;
  /** Jours écoulés depuis la première détection, ou depuis la correction pour une faille corrigée. */
  daysAgo?: number;
  /** Correctif publié au dernier scan pour cette faille déjà connue. */
  fixAvailable?: boolean;
}

interface DemoComponent {
  ecosystem: Ecosystem;
  name: string;
  version: string;
  latest?: string;
  isDev?: boolean;
  direct?: boolean;
  untracked?: boolean;
  source?: 'lockfile' | 'file' | 'manual' | 'production';
}

/** Réponses inventées du site en ligne, analysées par le vrai code (en-têtes, note, fichiers exposés). */
interface DemoWeb {
  headers: Record<string, string>;
  html?: string;
  redirect?: boolean;
  certDays: number;
  issuer?: string;
  /** Chemins qui répondent, avec leur contenu (le reste répond 404). */
  exposed?: Record<string, string>;
  domainDays: number;
  registrar?: string;
  dnssec?: boolean;
  /** Autorités autorisées par l'enregistrement CAA ; absent = pas de CAA. */
  caa?: string[];
  email: EmailInfo;
}

interface DemoSite {
  name: string;
  path: string;
  url?: string;
  hosting?: string;
  stack: string[];
  /** Frameworks d'un projet JavaScript (voir `detectFrameworks`). */
  framework?: string[];
  dkimSelector?: string;
  /** Le scan échoue : seul le message d'erreur est enregistré. */
  error?: string;
  components?: DemoComponent[];
  findings?: DemoFinding[];
  web?: DemoWeb;
  perf?: { performance: number; accessibility: number; bestPractices: number; seo: number };
}

const GOOD_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const MAIL_OK: EmailInfo = {
  mx: true,
  spf: 'v=spf1 include:_spf.mail.example -all',
  dmarc: { record: 'v=DMARC1; p=reject', policy: 'reject' },
  dkim: ['default'],
  error: null,
};

const demoReadme = (name: string, stable: string) =>
  `=== ${name} ===\nContributors: auteur-fictif\nRequires at least: 6.0\nTested up to: 6.8\nStable tag: ${stable}\nLicense: GPLv2\n\n== Description ==\nExtension fictive.`;

const v = (id: string, severity: Severity, summary: string, extra: Partial<DemoVuln> = {}): DemoVuln => ({
  id,
  severity,
  summary,
  ...extra,
});

const SITES: { client: string; sites: DemoSite[] }[] = [
  {
    client: 'Boulangerie des Tilleuls',
    sites: [
      {
        name: 'Site vitrine',
        path: `${DEMO_ROOT}/boulangerie-tilleuls`,
        url: 'https://boulangerie-tilleuls.example',
        hosting: 'Hébergement mutualisé',
        stack: ['wordpress'],
        components: [
          { ecosystem: 'wp-core', name: 'wordpress', version: '6.8.2', latest: '6.9.1', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'formulaire-contact-pro', version: '2.3.0', latest: '2.4.3', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'galerie-photos-lite', version: '1.8.2', latest: '1.8.2', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'cache-turbo', version: '4.0.1', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'reservation-tables-premium', version: '3.1.0', direct: true, untracked: true, source: 'file' },
          { ecosystem: 'wp-theme', name: 'tilleuls', version: '1.2.0', direct: true, untracked: true, source: 'file' },
          { ecosystem: 'runtime', name: 'php', version: '8.1', source: 'production' },
        ],
        findings: [
          {
            ecosystem: 'wp-plugin',
            component: 'formulaire-contact-pro',
            version: '2.3.0',
            vuln: v('DEMO-2026-0101', 'high', 'Injection SQL via le champ « sujet » du formulaire', { source: 'wpvulnerability' }),
            fixedIn: '2.4.1',
            direct: true,
            daysAgo: 2,
          },
          {
            ecosystem: 'wp-plugin',
            component: 'cache-turbo',
            version: '4.0.1',
            vuln: v('WP-CLOSED-wp-plugin-cache-turbo', 'medium', 'Plugin fermé sur wordpress.org (Security Issue) : plus de mises à jour', {
              source: 'wpvulnerability',
            }),
            direct: true,
            daysAgo: 20,
          },
          {
            ecosystem: 'runtime',
            component: 'php',
            version: '8.1',
            vuln: v('EOL-php-8.1', 'high', "PHP 8.1 n'est plus maintenu depuis le 31/12/2025", { source: 'endoflife' }),
            fixedIn: '8.4',
            daysAgo: 30,
          },
          {
            ecosystem: 'wp-plugin',
            component: 'galerie-photos-lite',
            version: '1.8.0',
            vuln: v('DEMO-2026-0088', 'medium', 'XSS stockée dans la légende des images', { source: 'wpvulnerability' }),
            fixedIn: '1.8.2',
            direct: true,
            status: 'fixed',
            daysAgo: 9,
          },
        ],
        web: {
          headers: { ...GOOD_HEADERS, 'content-security-policy': '', 'permissions-policy': '', server: 'Apache/2.4.58' },
          html: '<html><head><meta name="generator" content="WordPress 6.8.2"></head><body></body></html>',
          redirect: true,
          certDays: 12,
          issuer: "Let's Encrypt",
          exposed: {
            '/wp-content/debug.log': '[08-Dec-2026 09:12:44 UTC] PHP Warning:  Undefined array key "page" in /home/site/wp-content/themes/tilleuls/functions.php on line 42',
            // La production a été mise à jour sans la copie locale : écart signalé comme indication.
            '/wp-content/plugins/formulaire-contact-pro/readme.txt': demoReadme('Formulaire Contact Pro', '2.4.3'),
            '/wp-content/plugins/galerie-photos-lite/readme.txt': demoReadme('Galerie Photos Lite', '1.8.2'),
          },
          domainDays: 240,
          registrar: 'Registraire fictif',
          email: MAIL_OK,
        },
        perf: { performance: 54, accessibility: 88, bestPractices: 79, seo: 92 },
      },
      {
        name: 'Nouveau site (en cours)',
        path: `${DEMO_ROOT}/boulangerie-refonte`,
        stack: ['nuxt'],
        error: `Aucun lockfile npm/pnpm/yarn dans ${DEMO_ROOT}/boulangerie-refonte (ni à la racine d’un monorepo dont il serait un workspace)`,
      },
    ],
  },
  {
    client: 'Atelier Lune',
    sites: [
      {
        name: 'Boutique',
        path: `${DEMO_ROOT}/atelier-lune/boutique`,
        url: 'https://atelier-lune.example',
        hosting: 'Hébergeur Node',
        stack: ['nuxt'],
        components: [
          { ecosystem: 'npm', name: 'nuxt', version: '4.2.1', latest: '4.3.0', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'vue', version: '3.5.24', latest: '3.5.26', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'panier-express', version: '2.0.4', latest: '3.1.0', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'markdown-parseur', version: '1.4.2', source: 'lockfile' },
          { ecosystem: 'npm', name: 'url-outils', version: '0.9.1', source: 'lockfile' },
          { ecosystem: 'npm', name: 'cookie-lecteur', version: '1.0.3', source: 'lockfile' },
          { ecosystem: 'npm', name: 'chemin-utils', version: '2.4.0', source: 'lockfile' },
          { ecosystem: 'npm', name: 'outil-build', version: '5.1.0', isDev: true, direct: true, latest: '5.1.0', source: 'lockfile' },
          { ecosystem: 'runtime', name: 'nodejs', version: '22', source: 'file' },
        ],
        findings: [
          {
            ecosystem: 'npm',
            component: 'markdown-parseur',
            version: '1.4.2',
            vuln: v('DEMO-2026-0142', 'high', 'Déni de service par expression régulière sur les listes imbriquées', {
              epss: 0.27,
              epssPercentile: 0.97,
            }),
            daysAgo: 6,
          },
          {
            ecosystem: 'npm',
            component: 'url-outils',
            version: '0.9.1',
            vuln: v('DEMO-2026-0150', 'medium', 'Analyse incorrecte des URL contenant des antislashs', { epss: 0.004, epssPercentile: 0.45 }),
            daysAgo: 3,
          },
          {
            ecosystem: 'npm',
            component: 'cookie-lecteur',
            version: '1.0.3',
            vuln: v('DEMO-2026-0131', 'low', 'Noms de cookies hors norme acceptés'),
            fixedIn: '1.0.4',
            fixPath: { by: 'update', manager: 'npm' },
            daysAgo: 12,
          },
          {
            ecosystem: 'npm',
            component: 'chemin-utils',
            version: '2.4.0',
            vuln: v('DEMO-2026-0127', 'low', 'Traversée de chemin sur Windows avec des noms de lecteur'),
            fixedIn: '3.0.1',
            fixPath: { by: 'parent', manager: 'npm', blockers: [{ name: 'panier-express', range: '^2.0.0' }] },
            daysAgo: 15,
          },
          {
            ecosystem: 'npm',
            component: 'outil-build',
            version: '5.1.0',
            vuln: v('DEMO-2026-0119', 'critical', 'Exécution de code via un fichier de configuration piégé'),
            fixedIn: '5.1.2',
            isDev: true,
            direct: true,
            daysAgo: 4,
          },
          {
            ecosystem: 'npm',
            component: 'nuxt',
            version: '4.1.3',
            vuln: v('DEMO-2026-0097', 'high', 'Redirection ouverte dans le routeur côté serveur'),
            fixedIn: '4.2.0',
            direct: true,
            status: 'fixed',
            daysAgo: 1,
          },
        ],
        web: {
          headers: { ...GOOD_HEADERS, 'x-powered-by': 'Nuxt' },
          html: '<html><body><div id="__nuxt"></div></body></html>',
          redirect: true,
          certDays: 70,
          issuer: "Let's Encrypt",
          domainDays: 300,
          email: { ...MAIL_OK, dmarc: { record: 'v=DMARC1; p=none', policy: 'none' } },
        },
        perf: { performance: 92, accessibility: 97, bestPractices: 100, seo: 100 },
      },
      {
        name: 'Portfolio',
        path: `${DEMO_ROOT}/atelier-lune/portfolio`,
        url: 'https://portfolio.atelier-lune.example',
        hosting: 'Hébergement mutualisé',
        stack: ['kirby'],
        components: [
          { ecosystem: 'packagist', name: 'getkirby/cms', version: '5.0.2', latest: '5.1.4', direct: true, source: 'lockfile' },
          { ecosystem: 'packagist', name: 'atelier/kirby-seo', version: '1.3.0', direct: true, untracked: true, source: 'file' },
          { ecosystem: 'packagist', name: 'image-optimiseur/core', version: '2.2.0', source: 'lockfile' },
          { ecosystem: 'runtime', name: 'php', version: '8.2', source: 'manual' },
        ],
        findings: [
          {
            ecosystem: 'packagist',
            component: 'getkirby/cms',
            version: '5.0.2',
            vuln: v('DEMO-2026-0133', 'medium', 'Énumération des comptes du panneau via les messages d’erreur'),
            fixedIn: '5.0.4',
            direct: true,
            daysAgo: 8,
          },
          {
            ecosystem: 'runtime',
            component: 'php',
            version: '8.2',
            vuln: v('EOL-SOON-php-8.2', 'medium', 'PHP 8.2 : fin de support le 31/12/2026', { source: 'endoflife' }),
            fixedIn: '8.4',
            daysAgo: 40,
          },
          {
            ecosystem: 'packagist',
            component: 'image-optimiseur/core',
            version: '2.2.0',
            vuln: v('DEMO-2026-0112', 'high', 'Lecture de fichiers arbitraires via un lien symbolique'),
            fixedIn: '2.2.3',
            status: 'ignored',
            note: 'Fonction de conversion non utilisée sur ce site',
            daysAgo: 25,
          },
        ],
        web: {
          headers: { ...GOOD_HEADERS, 'permissions-policy': '' },
          redirect: true,
          certDays: 55,
          issuer: "Let's Encrypt",
          exposed: { '/kirby/composer.json': '{"name": "getkirby/cms", "version": "5.0.2"}' },
          domainDays: 180,
          email: MAIL_OK,
        },
        perf: { performance: 78, accessibility: 94, bestPractices: 96, seo: 100 },
      },
    ],
  },
  {
    client: 'Les Randonneurs du Vercors',
    sites: [
      {
        name: 'Site de l’association',
        path: `${DEMO_ROOT}/randonneurs`,
        url: 'https://randonneurs-vercors.example',
        hosting: 'Hébergement associatif',
        stack: ['wordpress'],
        components: [
          { ecosystem: 'wp-core', name: 'wordpress', version: '6.1.1', latest: '6.9.1', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'agenda-sorties', version: '5.0.3', latest: '5.2.4', direct: true, source: 'file' },
          { ecosystem: 'wp-plugin', name: 'adhesions-en-ligne', version: '2.7.0', latest: '3.0.2', direct: true, source: 'file' },
          { ecosystem: 'wp-theme', name: 'montagne', version: '2.0.0', latest: '2.3.0', direct: true, source: 'file' },
          { ecosystem: 'runtime', name: 'php', version: '7.4', source: 'production' },
        ],
        findings: [
          {
            ecosystem: 'wp-plugin',
            component: 'agenda-sorties',
            version: '5.0.3',
            vuln: v('DEMO-2026-0077', 'critical', 'Envoi de fichiers sans authentification : prise de contrôle du site', {
              source: 'wpvulnerability',
              isKev: true,
              epss: 0.94,
              epssPercentile: 0.999,
            }),
            fixedIn: '5.2.0',
            direct: true,
            daysAgo: 0.25,
          },
          {
            ecosystem: 'wp-core',
            component: 'wordpress',
            version: '6.1.1',
            vuln: v('WP-CORE-INSECURE', 'high', 'Version de WordPress jugée non sûre par wordpress.org : mettre à jour', {
              source: 'wordpress.org',
            }),
            fixedIn: '6.9.1',
            direct: true,
            daysAgo: 60,
          },
          {
            ecosystem: 'runtime',
            component: 'php',
            version: '7.4',
            vuln: v('EOL-php-7.4', 'high', "PHP 7.4 n'est plus maintenu depuis le 28/11/2022", { source: 'endoflife' }),
            fixedIn: '8.4',
            daysAgo: 90,
          },
          {
            ecosystem: 'wp-plugin',
            component: 'adhesions-en-ligne',
            version: '2.7.0',
            vuln: v('DEMO-2026-0064', 'medium', 'Export des adhérents accessible aux comptes « contributeur »', { source: 'wpvulnerability' }),
            fixedIn: '2.8.0',
            direct: true,
            daysAgo: 18,
          },
        ],
        web: {
          headers: { 'x-content-type-options': 'nosniff', server: 'nginx/1.18.0', 'x-powered-by': 'PHP/7.4.33' },
          html: '<html><head><link rel="stylesheet" href="/wp-includes/css/dist/block-library/style.min.css?ver=6.1.1"></head></html>',
          redirect: false,
          certDays: 45,
          issuer: "Let's Encrypt",
          exposed: { '/xmlrpc.php': 'XML-RPC server accepts POST requests only.' },
          domainDays: 20,
          registrar: 'Registraire fictif',
          email: { mx: true, spf: null, dmarc: null, dkim: [], error: null },
        },
        perf: { performance: 41, accessibility: 72, bestPractices: 71, seo: 83 },
      },
    ],
  },
  {
    client: 'Agence Nord',
    sites: [
      {
        name: 'Réservations',
        path: `${DEMO_ROOT}/agence-nord/reservations`,
        url: 'https://reservations.agence-nord.example',
        hosting: 'Hébergement statique',
        stack: ['javascript'],
        framework: ['react'],
        dkimSelector: 'resa2025',
        components: [
          { ecosystem: 'npm', name: 'react', version: '17.0.2', latest: '19.2.1', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'react-dom', version: '17.0.2', latest: '19.2.1', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'calendrier-ui', version: '3.2.0', latest: '3.4.1', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'date-format', version: '2.1.0', source: 'lockfile' },
          { ecosystem: 'npm', name: 'vite', version: '7.1.4', latest: '7.1.4', isDev: true, direct: true, source: 'lockfile' },
          { ecosystem: 'runtime', name: 'nodejs', version: '22', source: 'file' },
        ],
        findings: [
          {
            ecosystem: 'npm',
            component: 'react',
            version: '17.0.2',
            vuln: v('EOL-react-17', 'high', "React 17 n'est plus maintenu", { source: 'endoflife' }),
            fixedIn: '19.2.1',
            direct: true,
            daysAgo: 30,
          },
          {
            ecosystem: 'npm',
            component: 'date-format',
            version: '2.1.0',
            vuln: v('DEMO-2026-0158', 'medium', 'Fuseau horaire ignoré lors de la lecture de certaines dates', {
              epss: 0.031,
              epssPercentile: 0.86,
            }),
            fixedIn: '2.1.3',
            fixPath: { by: 'update', manager: 'npm' },
            daysAgo: 2,
            fixAvailable: true,
          },
        ],
        web: {
          headers: { ...GOOD_HEADERS, 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'" },
          html: '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-4f2a9c.js"></script></head><body><div id="root"></div></body></html>',
          redirect: true,
          certDays: 60,
          issuer: "Let's Encrypt",
          exposed: {
            '/assets/index-4f2a9c.js.map': '{"version":3,"file":"index-4f2a9c.js","sources":["../../src/main.tsx","../../src/Reservation.tsx"],"mappings":"AAAA"}',
          },
          domainDays: 220,
          caa: ['sectigo.com'],
          email: {
            ...MAIL_OK,
            dkim: ['default'],
            selector: { name: 'resa2025', found: false },
            mtaSts: { status: 'broken', problem: 'Serveur de messagerie non couvert par la politique : mx2.mail.example' },
          },
        },
        perf: { performance: 86, accessibility: 95, bestPractices: 100, seo: 92 },
      },
      {
        name: 'Magazine',
        path: `${DEMO_ROOT}/agence-nord/magazine`,
        url: 'https://magazine.agence-nord.example',
        hosting: 'Hébergeur Node',
        stack: ['javascript'],
        framework: ['next'],
        dkimSelector: 'nord2025',
        components: [
          { ecosystem: 'npm', name: 'next', version: '16.0.4', latest: '16.1.0', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'react', version: '19.2.0', latest: '19.2.1', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'react-dom', version: '19.2.0', latest: '19.2.1', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'image-redim', version: '0.6.1', source: 'lockfile' },
          { ecosystem: 'runtime', name: 'nodejs', version: '24', source: 'file' },
        ],
        findings: [
          {
            ecosystem: 'npm',
            component: 'image-redim',
            version: '0.6.1',
            vuln: v('DEMO-2026-0161', 'low', 'Consommation mémoire excessive sur des images très grandes'),
            daysAgo: 9,
          },
          {
            ecosystem: 'npm',
            component: 'next',
            version: '16.0.1',
            vuln: v('DEMO-2026-0149', 'high', 'Contournement du middleware par un en-tête interne'),
            fixedIn: '16.0.3',
            direct: true,
            status: 'fixed',
            daysAgo: 10,
          },
        ],
        web: {
          headers: { ...GOOD_HEADERS, 'x-powered-by': 'Next.js' },
          html: '<!doctype html><html><head><script src="/_next/static/chunks/main-app-8d1e.js" async></script></head><body><script id="__NEXT_DATA__" type="application/json">{}</script></body></html>',
          redirect: true,
          certDays: 75,
          issuer: "Let's Encrypt",
          domainDays: 500,
          dnssec: true,
          caa: ['letsencrypt.org'],
          email: { ...MAIL_OK, dkim: ['nord2025', 'default'], selector: { name: 'nord2025', found: true }, mtaSts: { status: 'ok', mode: 'enforce' } },
        },
        perf: { performance: 94, accessibility: 98, bestPractices: 100, seo: 100 },
      },
    ],
  },
  {
    client: 'Projets perso',
    sites: [
      {
        name: 'Portfolio',
        path: `${DEMO_ROOT}/portfolio`,
        url: 'https://mon-portfolio.example',
        hosting: 'Hébergement statique',
        stack: ['nuxt'],
        components: [
          { ecosystem: 'npm', name: 'nuxt', version: '4.3.0', latest: '4.3.0', direct: true, source: 'lockfile' },
          { ecosystem: 'npm', name: 'vue', version: '3.5.26', latest: '3.5.26', direct: true, source: 'lockfile' },
          { ecosystem: 'runtime', name: 'nodejs', version: '24', source: 'file' },
        ],
        findings: [],
        web: {
          headers: GOOD_HEADERS,
          redirect: true,
          certDays: 80,
          issuer: "Let's Encrypt",
          domainDays: 400,
          email: { mx: false, spf: 'v=spf1 -all', dmarc: { record: 'v=DMARC1; p=reject', policy: 'reject' }, dkim: [], error: null },
        },
        perf: { performance: 99, accessibility: 100, bestPractices: 100, seo: 100 },
      },
      {
        name: 'Blog',
        path: `${DEMO_ROOT}/blog`,
        stack: ['kirby'],
        components: [
          { ecosystem: 'packagist', name: 'getkirby/cms', version: '5.1.4', latest: '5.1.4', direct: true, source: 'lockfile' },
          { ecosystem: 'runtime', name: 'php', version: '8.4', source: 'manual' },
        ],
        findings: [],
      },
    ],
  },
];

/** Réponses HTTP inventées pour un site : page d'accueil, redirection http → https, fichiers sondés. */
function fakeWeb(url: string, web: DemoWeb): typeof fetch {
  const origin = new URL(url).origin;
  return (async (input: string | URL) => {
    const target = String(input);
    if (target === `${origin}/` || target === origin) {
      const headers = Object.fromEntries(Object.entries(web.headers).filter(([, value]) => value));
      return new Response(web.html ?? '<html><body></body></html>', { status: 200, headers });
    }
    if (target.startsWith('http://')) {
      return web.redirect ? new Response(null, { status: 301, headers: { location: `${origin}/` } }) : new Response('', { status: 200 });
    }
    const path = new URL(target).pathname;
    const body = web.exposed?.[path];
    return body === undefined ? new Response('Not found', { status: 404 }) : new Response(body, { status: 200 });
  }) as typeof fetch;
}

async function demoReport(site: DemoSite, now: number): Promise<HttpReport> {
  const web = site.web!;
  const fetcher = fakeWeb(site.url!, web);
  const report = await runHttpCheck(site.url!, {
    fetcher,
    certReader: async () => ({
      validTo: new Date(now + web.certDays * DAY).toISOString(),
      issuer: web.issuer ?? null,
      trusted: true,
      error: null,
    }),
  });
  const host = new URL(site.url!).hostname;
  const domain: DomainInfo = {
    domain: host.split('.').slice(-2).join('.'),
    expiresAt: new Date(now + web.domainDays * DAY).toISOString(),
    registrar: web.registrar ?? 'Registraire fictif',
    dnssec: web.dnssec ?? false,
    error: null,
  };
  return {
    ...report,
    checkedAt: new Date(now).toISOString(),
    exposures: await checkExposures(site.url!, site.stack, fetcher, report.scripts),
    wpPlugins: site.stack.includes('wordpress')
      ? await checkWpPluginVersions(
          site.url!,
          (site.components ?? []).filter((c) => c.ecosystem === 'wp-plugin').map((c) => ({ slug: c.name, version: c.version })),
          fetcher,
          { sleep: async () => {} },
        )
      : undefined,
    domain,
    caa: { domain: web.caa ? domain.domain : null, issue: web.caa ?? null, error: null },
    email: web.email,
  };
}

const metric = (value: number, display: string, rating: 'good' | 'average' | 'poor') => ({ value, display, rating });

function demoPageSpeed(url: string, scores: NonNullable<DemoSite['perf']>): PageSpeedResult {
  const p = scores.performance;
  const rating = p >= 90 ? 'good' : p >= 50 ? 'average' : 'poor';
  const lcp = p >= 90 ? 1.6 : p >= 50 ? 3.4 : 5.8;
  return {
    finalUrl: `${url}/`,
    scores,
    lab: {
      lcp: metric(lcp * 1000, `${lcp.toFixed(1).replace('.', ',')} s`, rating),
      cls: metric(p >= 90 ? 0.01 : 0.12, p >= 90 ? '0,01' : '0,12', p >= 90 ? 'good' : 'average'),
      tbt: metric(p >= 90 ? 40 : 420, p >= 90 ? '40 ms' : '420 ms', rating),
      fcp: metric(p >= 90 ? 900 : 2300, p >= 90 ? '0,9 s' : '2,3 s', rating),
      speedIndex: metric(p >= 90 ? 1400 : 4600, p >= 90 ? '1,4 s' : '4,6 s', rating),
    },
    field: null,
    issues:
      p >= 90
        ? []
        : [
            {
              category: 'performance',
              id: 'uses-optimized-images',
              title: 'Encodez les images de façon efficace',
              description: 'Les images optimisées se chargent plus vite et consomment moins de données mobiles.',
              learnMore: null,
              displayValue: 'Économies potentielles de 640 Kio',
              weight: 0,
              savingsMs: 1200,
              savingsBytes: 655_360,
              items: [{ label: null, selector: null, snippet: null, url: `${url}/medias/accueil.jpg` }],
              itemCount: 1,
            },
          ],
    lcpElement: { label: 'Image principale', selector: 'main > img', snippet: '<img src="/medias/accueil.jpg">', url: null },
    totalWeight: p >= 90 ? '480 Kio' : '3,2 Mio',
  };
}

/** Remplit une base vide avec les données de démonstration. `now` : date de référence (tests). */
export async function seedDemo(db: Db, now = Date.now()) {
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY);
  updateSettings(db, {
    issuer: { name: 'Atelier Démo', activity: 'Création et maintenance de sites', city: 'Lyon', email: 'bonjour@atelier-demo.example' },
  });
  const upsertVuln = (vuln: DemoVuln) =>
    db
      .insert(vulnerabilities)
      .values({
        id: vuln.id,
        source: vuln.source ?? 'osv',
        aliases: vuln.aliases?.join(',') ?? null,
        summary: vuln.summary,
        severity: vuln.severity,
        isKev: vuln.isKev ?? false,
        epss: vuln.epss ?? null,
        epssPercentile: vuln.epssPercentile ?? null,
        url: null,
      })
      .onConflictDoNothing()
      .run();

  for (const group of SITES) {
    const client = db.insert(clients).values({ name: group.client }).returning().get();
    for (const s of group.sites) {
      const site = db
        .insert(sites)
        .values({ clientId: client.id, name: s.name, path: s.path, url: s.url ?? null, hosting: s.hosting ?? null, stack: s.stack.join(','), framework: s.framework?.join(',') ?? null, dkimSelector: s.dkimSelector ?? null })
        .returning()
        .get();

      if (s.error) {
        db.insert(scans).values({ siteId: site.id, startedAt: at(0.2), finishedAt: at(0.2), status: 'error', error: s.error, opened: 0, fixed: 0 }).run();
        continue;
      }

      // Une semaine de scans quotidiens ; l'inventaire est rattaché au dernier. weekScans[d] : scan d'il y a d jours.
      const weekScans: number[] = [];
      for (let d = 6; d >= 0; d--) {
        const started = at(d + 0.25);
        weekScans[d] = db
          .insert(scans)
          .values({ siteId: site.id, startedAt: started, finishedAt: new Date(started.getTime() + 4000 + d * 300), status: 'ok' })
          .returning()
          .get().id;
      }
      const lastScan = weekScans[0]!;
      if (s.components?.length) {
        db.insert(components)
          .values(
            s.components.map((c) => ({
              scanId: lastScan,
              ecosystem: c.ecosystem,
              name: c.name,
              version: c.version,
              isDev: c.isDev ?? false,
              source: c.source ?? 'lockfile',
              untracked: c.untracked ?? false,
              direct: c.direct ?? false,
              latest: c.latest ?? null,
            })),
          )
          .run();
      }

      const rows: DemoFinding[] = [...(s.findings ?? [])];
      if (s.web && s.url) {
        const report = await demoReport(s, now);
        db.insert(httpChecks)
          .values({ siteId: site.id, scanId: lastScan, checkedAt: at(0.25), grade: report.grade ?? null, report: JSON.stringify(report) })
          .run();
        // Alertes du site en ligne : produites par le vrai code à partir du rapport.
        for (const m of webMatches(report, now)) {
          rows.push({
            ecosystem: 'web',
            component: m.component.name,
            version: m.component.version,
            vuln: { ...m.vulnerability, summary: m.vulnerability.summary ?? m.vulnerability.id },
            daysAgo: 3,
          });
        }
      }

      const ids: number[] = [];
      for (const f of rows) {
        upsertVuln(f.vuln);
        const days = f.daysAgo ?? 1;
        const row = db
          .insert(findings)
          .values({
            siteId: site.id,
            ecosystem: f.ecosystem,
            componentName: f.component,
            version: f.version,
            isDev: f.isDev ?? false,
            direct: f.direct ?? false,
            vulnerabilityId: f.vuln.id,
            fixedIn: f.fixedIn ?? null,
            fixPath: f.fixPath ? JSON.stringify(f.fixPath) : null,
            firstSeenAt: at(f.status === 'fixed' ? days + 20 : days),
            lastSeenAt: f.status === 'fixed' ? at(days) : at(0.25),
            status: f.status ?? 'open',
            note: f.note ?? null,
          })
          .returning({ id: findings.id })
          .get();
        ids.push(row.id);
      }

      // Nouveautés et corrections de chaque scan de la semaine, d'après les dates des failles fictives : une faille
      // apparaît au scan de son premier jour, une faille corrigée disparaît au scan qui suit son dernier jour.
      const tally = weekScans.map(() => ({ opened: 0, fixed: 0 }));
      const events: (typeof findingEvents.$inferInsert)[] = [];
      rows.forEach((f, i) => {
        const day = Math.round(f.daysAgo ?? 1);
        if (f.status === 'fixed') {
          if (day < 1 || day > 6) return;
          tally[day - 1]!.fixed++;
          events.push({ scanId: weekScans[day - 1]!, findingId: ids[i]!, kind: 'fixed' });
        } else {
          if (day <= 6) tally[day]!.opened++;
          if (day >= 1 && day <= 6) events.push({ scanId: weekScans[day]!, findingId: ids[i]!, kind: 'opened' });
          // Un même scan ne note qu'un changement par faille : le correctif publié l'emporte sur l'ouverture.
          if (f.fixAvailable) events.push({ scanId: lastScan, findingId: ids[i]!, kind: 'fix_available' });
          else if (day === 0) events.push({ scanId: lastScan, findingId: ids[i]!, kind: 'opened' });
        }
      });
      tally.forEach((t, d) => db.update(scans).set(t).where(eq(scans.id, weekScans[d]!)).run());
      if (events.length) db.insert(findingEvents).values(events).run();

      if (s.perf && s.url) {
        db.insert(pagespeedRuns)
          .values({
            siteId: site.id,
            startedAt: at(2),
            finishedAt: at(2),
            status: 'ok',
            result: JSON.stringify(demoPageSpeed(s.url, s.perf)),
          })
          .run();
      }
    }
  }
}

/** (Re)crée la base de démonstration à `path`. Ne touche à aucune autre base. */
export async function createDemoDb(path: string, now = Date.now()) {
  for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
  const db = openDb(path);
  try {
    await seedDemo(db, now);
    return {
      clients: db.select().from(clients).all().length,
      sites: db.select().from(sites).all().length,
    };
  } finally {
    db.$client.close();
  }
}
