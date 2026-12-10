# Argos

[![CI](https://github.com/GaetanMoreau/argos/actions/workflows/ci.yml/badge.svg)](https://github.com/GaetanMoreau/argos/actions/workflows/ci.yml) [![Sécurité](https://github.com/GaetanMoreau/argos/actions/workflows/security.yml/badge.svg)](https://github.com/GaetanMoreau/argos/actions/workflows/security.yml)

Inventaire et veille de sécurité **locale** pour les développeurs qui maintiennent plusieurs sites web (WordPress, Kirby, projets PHP comme Laravel ou Drupal, projets JavaScript comme Nuxt, Next.js ou Astro) : savoir ce qui est installé sur chaque site, ce qui est vulnérable ou en fin de support, ce qui est à mettre à jour, et être prévenu quand une faille apparaît.

Argos tourne sur votre Mac, sans compte ni service en ligne : une ligne de commande, une interface web locale et un scan quotidien automatique.

![Parc : le nombre de sites à traiter, leur répartition par état, le tableau des sites avec deux indicateurs (configuration, dépendances), ce qu'il reste à faire, la note HTTP et la performance, et à droite les changements depuis le dernier scan](.github/assets/sites.png)

| Fiche site | Rapport de maintenance pour le client |
|---|---|
| ![Fiche d'un site : état de la configuration et des dépendances, informations du site, puis les failles à traiter groupées par composant, avec la version cible](.github/assets/fiche-site.png) | ![Rapport imprimable au nom de l'émetteur : en bref, état du site, interventions de la période et points à prévoir](.github/assets/rapport.png) |

*Captures réalisées avec `argos demo` : clients, sites et failles fictifs.*

## Ce que fait Argos

**Inventaire**
- Détecte la stack de chaque projet local et liste ses composants : cœur, plugins, thèmes, dépendances npm et Composer, versions de Node et PHP. Stacks reconnues : WordPress et Kirby ; tout projet PHP géré par Composer, précisé par son framework (Laravel, Symfony, Craft CMS, Statamic, Drupal) ; tout projet JavaScript, précisé par son framework (Nuxt, Next.js, React, Vue, Svelte, Astro, Remix, Gatsby, Eleventy…) ou son CMS (Strapi, Payload, Directus).
- Distingue les dépendances choisies par le projet des dépendances indirectes, et les dépendances de développement.
- Indique la dernière version publiée de chaque composant direct (majeure, mineure, correctif).

**Failles et fins de support**
- Croise chaque version installée avec [OSV](https://osv.dev) (npm, Packagist) et [WPVulnerability](https://www.wpvulnerability.net) (cœur, plugins et thèmes WordPress).
- Signale les paquets malveillants (à supprimer immédiatement, même en dépendance de dev) et les failles activement exploitées (catalogue [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)), indique leur probabilité d'exploitation ([EPSS](https://www.first.org/epss/) de FIRST, qui départage les failles de même sévérité) et les versions en fin de support ([endoflife.date](https://endoflife.date) : Node, PHP, Nuxt, Kirby, Laravel, Symfony, Craft CMS, Statamic, Drupal, React, Next.js, Angular, Svelte, Strapi, Vue à la majeure ; statut officiel du cœur WordPress).
- Pour chaque faille : sévérité, version corrigée, lien vers l'avis de sécurité. Quand la base ne publie pas la sévérité, Argos la calcule à partir du vecteur CVSS (v3, sinon v2) ; s'il n'y parvient pas, la faille est marquée « sévérité non publiée » et reste à planifier, jamais rangée parmi les failles faibles. Une faille peut être ignorée avec une justification.

**Site en ligne**
- HTTPS, redirection, certificat TLS (expiration, validité), en-têtes de sécurité avec une note de A+ à F.
- Fichiers sensibles laissés accessibles (`.git`, `.env`, copies de `wp-config.php`, `debug.log`, liste des utilisateurs WordPress, contenu Kirby, source maps et secrets laissés dans le JavaScript public d'un projet JavaScript…), en vérifiant le contenu et pas seulement le code HTTP.
- WordPress : version de chaque plugin annoncée par son `readme.txt` public, comparée à la copie locale. Un écart est montré comme une indication, pas comme une certitude.
- Expiration du nom de domaine (RDAP), DNSSEC, enregistrement CAA et protection de l'e-mail (SPF, DMARC, DKIM, MTA-STS). Une absence est seulement affichée ; seule une configuration cassée (certificat qui ne pourra pas être renouvelé, politique MTA-STS inutilisable) crée une alerte.
- Performance mobile via Google PageSpeed Insights, avec le détail des points à corriger.

**Suivi**
- Scan quotidien automatique (launchd), notifications macOS pour les nouveautés seulement.
- Chaque problème est suivi d'un scan à l'autre : ouvert, ignoré, corrigé automatiquement quand il disparaît.
- Rapport de maintenance par site, imprimable ou exportable en PDF, rédigé pour le client et présenté au nom de l'émetteur (nom, activité, ville, contact, SIRET, logo) renseigné dans les réglages.

## Prérequis

- **macOS** : notifications, scan planifié (launchd), trousseau et sélecteur de dossier utilisent les outils du système.
- **Node.js 24 ou plus** : Argos exécute directement son code TypeScript.
- Une copie locale de chaque projet à suivre.

## Installation

```sh
git clone https://github.com/GaetanMoreau/argos.git argos
cd argos
npm install
npm link          # rend la commande `argos` disponible partout
```

Sans `npm link`, remplacez `argos` par `npm run argos --` dans les exemples.

## Démarrage rapide

Pour découvrir Argos sans rien configurer, avec des données fictives :

```sh
argos demo           # crée data/demo.db, séparée de votre base
argos serve --demo   # interface en lecture seule sur http://localhost:4000
```

Puis avec vos propres sites :

```sh
argos client add "Mon client"
argos site discover ~/Sites/mon-projet --client "Mon client"   # un projet, ou un dossier qui en contient plusieurs
argos scan
argos serve                                                      # http://localhost:4000
```

Les sites peuvent aussi être ajoutés depuis l'interface (bouton « Ajouter un site » du Parc), avec le sélecteur de dossier de macOS : la page montre ce qu'Argos reconnaît dans le dossier avant l'ajout, et le client se choisit ou se crée au même endroit.

Pour activer la vérification du site en ligne, renseignez son URL (à l'ajout, dans l'onglet « Sécurité en ligne » ou avec `argos site set <site> --url mon-site.fr`).

## Interface

`argos serve` compile l'interface au premier lancement (et après chaque modification du code), puis l'ouvre dans le navigateur.

Une barre latérale donne accès au Parc, aux Failles et aux Réglages, liste les clients avec la pastille de leur pire état et indique le prochain scan quotidien.

- **Parc** : une phrase qui résume l'état (« 4 sites à traiter sur 9 suivis »), la répartition des sites par état, puis le tableau des sites avec deux indicateurs (configuration du site en ligne, dépendances de la copie locale), ce qu'il reste à faire, leur note HTTP et leur performance. Rouge : action urgente ; orange : à planifier ; pointillé gris : état inconnu ; vert : rien à faire dans l'immédiat, même si des failles sans correctif publié sont surveillées. Le panneau « Depuis le dernier scan » liste les failles apparues, réapparues ou corrigées et les correctifs publiés. La barre de filtre cherche par site, client ou URL ; un clic sur la légende de la répartition ou sur un client de la barre latérale y ajoute un filtre.
- **Ajouter un site** : choix du dossier, du client et de l'URL, aperçu de ce que contient le dossier (stack, versions, nombre de paquets, date de modification), options avancées (version PHP de production, sélecteur DKIM) et scan immédiat en option.
- **Fiche site** : état de la configuration et des dépendances, puis des onglets : failles à traiter groupées par composant avec la version cible (celles sans correctif publié à part, « En attente de correctif » ; pour une dépendance indirecte, si une simple mise à jour suffit ou quel paquet parent la bloque), composants et mises à jour, sécurité en ligne, performance, historique des scans. Le rapport de maintenance et l'export SBOM partent de là.
- **Failles** : vue globale filtrable (statut, sévérité, site, dépendances de dev).
- **Réglages** : émetteur des rapports, avec un aperçu de l'en-tête ; scan quotidien (heure, installation, désinstallation) ; notifications ; clé PageSpeed Insights.

Utilisable sur mobile : la barre latérale devient une barre du haut avec un menu.

## Ligne de commande

| Commande | Rôle |
|---|---|
| `argos client add <nom>` · `client list` | Gérer les clients |
| `argos site add --client <c> --path <dossier> [--url] [--hosting]` | Ajouter un site |
| `argos site discover <dossier> [--client <c>]` | Reconnaître un projet ou les projets d'un dossier |
| `argos site list` · `site set <site> [--url] [--hosting] [--php] [--dkim]` | Lister, modifier un site |
| `argos site archive <site>` · `site remove <site> --yes` | Exclure des scans, supprimer |
| `argos scan [--site <site>] [--notify]` | Scanner tous les sites ou un seul |
| `argos findings [--site] [--status] [--prod]` | Lister les failles |
| `argos ignore <id> --note "<raison>"` | Ignorer une faille, avec justification |
| `argos components <site> [--all] [--untracked] [--outdated]` | Inventaire du dernier scan |
| `argos pagespeed key <clé>` · `pagespeed run <site>` | PageSpeed Insights |
| `argos notify test` | Notification macOS de test |
| `argos schedule install [--at 09:00]` · `uninstall` · `status` | Scan quotidien |
| `argos serve [--port] [--no-open] [--dev] [--demo]` | Interface web (`--demo` : base de démonstration) |
| `argos sbom <site> [--output fichier]` | Exporte l'inventaire du dernier scan réussi au format CycloneDX 1.6 (JSON), sans chemin local, nom du client ni failles ; aussi via le bouton « SBOM » de la fiche site |
| `argos demo` | Crée ou recrée une base de démonstration aux données fictives (`data/demo.db`), séparée de la vôtre |

`argos <commande> --help` détaille chaque commande.

## Scan quotidien

```sh
argos schedule install --at 09:00
```

ou depuis la page Réglages de l'interface. Un agent launchd lance `argos scan --notify` chaque jour, rattrapé au réveil si le Mac dormait. Les notifications ne concernent que les nouveautés : urgentes (paquet malveillant, faille critique ou élevée avec un correctif disponible, ou exploitée) ou résumé. Une faille sans correctif publié n'est jamais urgente : elle est surveillée, et le site reste vert si rien d'autre n'est à faire. Quand son correctif paraît, Argos le signale. Les réglages permettent de ne recevoir que les urgences, ou aucune notification. Le détail est écrit dans `data/logs/scan.log`.

Le chemin de Node est figé dans l'agent : réinstallez-le après avoir changé de version de Node (`argos schedule install`, ou « Réinstaller » dans les réglages, qui le signalent).

## PageSpeed Insights

L'API de Google exige une clé, gratuite ([obtenir une clé](https://developers.google.com/speed/docs/insights/v5/get-started), puis activer « PageSpeed Insights API » dans le projet Google Cloud) :

```sh
argos pagespeed key AIza…
```

ou dans la page Réglages de l'interface. La clé est rangée dans le trousseau macOS, jamais dans un fichier. Chaque nouveau site est analysé à son premier scan, puis à la demande.

## Données et confidentialité

- Tout reste sur le Mac : base SQLite dans `data/argos.db` (emplacement modifiable avec `ARGOS_DB`), lisible par le seul compte courant.
- L'interface n'écoute que sur `127.0.0.1` et refuse les requêtes venant d'autres sites (DNS rebinding, CSRF).
- Ce qui sort du Mac : les noms et versions des composants (vers les bases de failles et les registres de paquets), les URL des sites (vers Google PageSpeed) et des requêtes en lecture vers vos propres sites et vers les registres de domaines.

## Modèle de menace

Argos n'a ni compte ni mot de passe : il est conçu pour un seul utilisateur, sur son propre Mac. Sa sécurité repose sur le fait que l'interface et les données restent propres à ce Mac et à ce compte.

**Ce qu'Argos protège**
- L'inventaire de vos sites et de ceux de vos clients (chemins, URL, versions, failles ouvertes) : une carte de ce qui est vulnérable, à ne pas laisser fuiter.
- Les actions de l'interface (lancer un scan, ignorer une faille, ajouter ou supprimer un site, modifier les réglages, installer ou retirer le scan quotidien).
- La clé API Google PageSpeed.

**Contre quoi, et comment**

| Menace | Mesure |
|---|---|
| Un appareil du réseau local ou d'Internet qui joint l'interface | Écoute sur `127.0.0.1` uniquement : injoignable depuis le réseau. |
| *DNS rebinding* : un site piégé dont le domaine pointe vers `127.0.0.1` pour lire l'interface | L'en-tête `Host` doit être `localhost`, `127.0.0.1` ou `::1`, sinon refus (`src/core/request-guard.ts`). |
| *CSRF* : un site ouvert dans le navigateur qui déclenche une action | Toute requête qui modifie exige un corps JSON (impossible sans pré-vérification CORS, jamais accordée) et une `Origin` identique à l'interface quand elle est présente. |
| *Clickjacking* | `X-Frame-Options: DENY` et `frame-ancestors 'none'`. |
| Une source de failles compromise qui injecte du contenu | Seuls les liens `http(s)` sont affichés, aucun HTML brut n'est rendu. |
| Un autre compte du Mac qui lit les données | Dossier `data/` en 700, base et journaux en 600 : lisibles par le seul compte courant. |
| Fuite de la clé API | Rangée dans le trousseau macOS, jamais dans un fichier, la base ou les journaux ; envoyée uniquement à Google, en HTTPS. |
| Injection | Requêtes SQL paramétrées (Drizzle), commandes lancées sans shell (`execFile`), chaînes AppleScript échappées. |
| Un projet local piégé | Argos lit les fichiers des projets (lockfiles, en-têtes de plugins) sans jamais exécuter leur code ni installer leurs dépendances. |

**Limites assumées**
- **Un autre compte du même Mac** peut joindre l'interface sur `127.0.0.1` tant que `argos serve` tourne : il ne peut pas lire la base, mais peut consulter l'inventaire par l'interface et y agir. Argos vise un Mac à un seul utilisateur ; fermez `argos serve` après usage sur un Mac partagé.
- **Le compte de l'utilisateur lui-même** : un logiciel malveillant qui tourne sous votre compte a accès à tout (base, trousseau déverrouillé, interface). Argos ne cherche pas à s'en protéger.
- **Clé API saisie en ligne de commande** : `argos pagespeed key <clé>` la laisse dans l'historique du shell. Préférez la saisie dans l'interface, ou effacez la ligne de l'historique. À l'enregistrement, la clé est passée en argument à l'outil `security` de macOS et apparaît brièvement dans la liste des processus.
- **Données envoyées à l'extérieur** : noms et versions des composants (bases de failles, registres), URL des sites (Google PageSpeed). C'est le prix de la veille ; rien d'autre ne sort du Mac.

Pour signaler une faille : voir [SECURITY.md](SECURITY.md).

## Limites

- **WordPress** : les versions sont lues dans la copie locale. Pour repérer un plugin mis à jour depuis l'administration en production, Argos lit aussi le `readme.txt` public de chaque plugin (son « Stable tag ») et signale un écart avec la copie dans l'inventaire (« en ligne : 2.4.1 ? »). Ce n'est qu'une indication, jamais une alerte : le readme peut être absent, bloqué ou ne pas suivre la version installée. Les failles restent calculées sur la copie locale, à mettre à jour.
- **PHP** : sa version de production est rarement visible depuis l'extérieur. Argos l'estime d'après `composer.json` ; elle peut être saisie par site.
- **DKIM** ne se découvre qu'en connaissant le sélecteur du fournisseur d'e-mail : sans sélecteur indiqué pour le site (`argos site set <site> --dkim <sélecteur>` ou onglet « Sécurité en ligne »), seuls les sélecteurs courants sont essayés et rien n'est signalé. Avec lui, une clé absente devient une alerte.
- macOS uniquement, interface en français.

## Développement

```sh
npm test               # tests (Vitest)
npm run typecheck      # TypeScript
npm run db:generate    # migration après modification de src/core/db/schema.ts
argos serve --dev      # interface avec rechargement à chaud
```

| Dossier | Contenu |
|---|---|
| `src/core` | Logique : adaptateurs de stack, sources de failles, scan, vérifications en ligne, requêtes |
| `src/cli` | Ligne de commande (Commander) |
| `web` | Interface Nuxt ; ses routes serveur réutilisent `src/core` |
| `drizzle` | Migrations SQLite, appliquées automatiquement au démarrage |
| `test` | Tests, sans accès réseau |

Stack : TypeScript, Node.js 24, SQLite (better-sqlite3, Drizzle ORM), Nuxt 4, Vitest.

## Licence

[MIT](LICENSE)
