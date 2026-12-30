import { resolve } from 'node:path';

// Le code serveur réutilise src/core, qui a besoin de connaître la racine du projet (migrations, base).
process.env.ARGOS_ROOT ??= resolve(import.meta.dirname, '..');

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  ssr: true,
  devtools: { enabled: false },
  telemetry: false,
  // Polices embarquées (sous-ensemble latin) : l'interface fonctionne hors ligne, sans domaine externe.
  css: [
    '@fontsource/ibm-plex-sans/latin-400.css',
    '@fontsource/ibm-plex-sans/latin-500.css',
    '@fontsource/ibm-plex-sans/latin-600.css',
    '@fontsource/ibm-plex-sans/latin-700.css',
    '@fontsource/ibm-plex-mono/latin-400.css',
    '@fontsource/ibm-plex-mono/latin-500.css',
    '~/assets/main.css',
  ],
  app: {
    head: {
      htmlAttrs: { lang: 'fr' },
      title: 'Argos',
      // Les tailles de texte sont en rem : la page peut suivre la taille de texte choisie dans le système
      // (navigateurs qui connaissent cette balise ; les autres l'ignorent).
      meta: [{ name: 'text-scale', content: 'scale' }],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg?v=3' }],
    },
  },
  // `argos serve --demo` fixe NUXT_PUBLIC_DEMO=true au lancement : base de démonstration, lecture seule.
  runtimeConfig: { public: { demo: false } },
  routeRules: {
    '/**': {
      headers: {
        'X-Frame-Options': 'DENY',
        // Pour les réponses autres que les pages (API, fichiers) ; les pages reçoivent la politique complète
        // de server/plugins/security-headers.ts, qui remplace celle-ci.
        'Content-Security-Policy': "frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        // Les liens vers les fiches CVE ne révèlent pas les adresses locales (noms de sites, identifiants).
        'Referrer-Policy': 'no-referrer',
        // Une page qui ouvrirait l'interface ne garde pas de référence vers sa fenêtre (fuites entre sites) ;
        // les liens externes que l'interface ouvre elle-même restent possibles.
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        // Pages, API et fichiers ne se chargent que depuis l'interface : ni balise img ni script d'un site tiers.
        'Cross-Origin-Resource-Policy': 'same-origin',
        // Fonctions du navigateur dont l'interface n'a pas besoin.
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      },
    },
  },
  nitro: {
    debug: false,
    timing: false,
    externals: { external: ['better-sqlite3'] },
  },
  typescript: {
    tsConfig: { compilerOptions: { allowImportingTsExtensions: true } },
  },
});
