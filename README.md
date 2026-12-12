# Argos

[![CI](https://github.com/GaetanMoreau/argos/actions/workflows/ci.yml/badge.svg)](https://github.com/GaetanMoreau/argos/actions/workflows/ci.yml) [![Sécurité](https://github.com/GaetanMoreau/argos/actions/workflows/security.yml/badge.svg)](https://github.com/GaetanMoreau/argos/actions/workflows/security.yml)

Inventaire et veille de sécurité **locale** pour les développeurs qui maintiennent plusieurs sites web (WordPress, Kirby, projets PHP comme Laravel ou Drupal, projets JavaScript comme Nuxt, Next.js ou Astro) : savoir ce qui est installé sur chaque site, ce qui est vulnérable ou en fin de support, ce qui est à mettre à jour, et être prévenu quand une faille apparaît.

Argos tourne sur votre ordinateur (macOS, Linux ou Windows), sans compte ni service en ligne : une ligne de commande et une interface web locale. Le scan quotidien se planifie avec l'outil du système (cron, systemd, Planificateur de tâches).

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
- Scan quotidien lancé par l'outil de planification du système, avec un résumé des nouveautés et un code de sortie pour être prévenu d'une urgence.
- Chaque problème est suivi d'un scan à l'autre : ouvert, ignoré, corrigé automatiquement quand il disparaît.
- Rapport de maintenance par site, imprimable ou exportable en PDF, rédigé pour le client et présenté au nom de l'émetteur (nom, activité, ville, contact, SIRET, logo) renseigné dans les réglages.

## Prérequis

- **macOS, Linux ou Windows**, avec **Node.js 24 ou plus** pour seul prérequis : Argos exécute directement son code TypeScript.
- Une copie locale de chaque projet à suivre.

## Installation

```sh
git clone https://github.com/GaetanMoreau/argos.git argos
cd argos
npm install
npm link          # rend la commande `argos` disponible partout
```

Le fichier `.npmrc` du dépôt désactive les scripts d'installation (`ignore-scripts=true`) : aucun script de dépendance n'est exécuté, et `better-sqlite3` utilise ses binaires précompilés au lieu d'être compilé depuis ses sources, ce qui demanderait des outils C++. Il écarte aussi les versions publiées depuis moins de 7 jours (`min-release-age=7`).

Les mêmes commandes valent sous Windows (PowerShell) : `npm link` y crée `argos.cmd` dans le dossier global de npm. Sans `npm link`, remplacez `argos` par `npm run argos --` dans les exemples.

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

Les sites peuvent aussi être ajoutés depuis l'interface (bouton « Ajouter un site » du Parc), en collant le chemin du dossier : la page montre ce qu'Argos reconnaît dans le dossier avant l'ajout, et le client se choisit ou se crée au même endroit.

Pour activer la vérification du site en ligne, renseignez son URL (à l'ajout, dans l'onglet « Sécurité en ligne » ou avec `argos site set <site> --url mon-site.fr`).

## Interface

`argos serve` compile l'interface au premier lancement (et après chaque modification du code), puis l'ouvre dans le navigateur.

Une barre latérale donne accès au Parc, aux Failles et aux Réglages, liste les clients avec la pastille de leur pire état et indique la date du dernier scan, avec un lien vers la [planification](#planifier-un-scan-quotidien) quand il date de plus de 2 jours.

- **Parc** : une phrase qui résume l'état (« 4 sites à traiter sur 9 suivis »), la répartition des sites par état, puis le tableau des sites avec deux indicateurs (configuration du site en ligne, dépendances de la copie locale), ce qu'il reste à faire, leur note HTTP et leur performance. Rouge : action urgente ; orange : à planifier ; pointillé gris : état inconnu ; vert : rien à faire dans l'immédiat, même si des failles sans correctif publié sont surveillées. Le panneau « Depuis le dernier scan » liste les failles apparues, réapparues ou corrigées et les correctifs publiés. La barre de filtre cherche par site, client ou URL ; un clic sur la légende de la répartition ou sur un client de la barre latérale y ajoute un filtre.
- **Ajouter un site** : choix du dossier, du client et de l'URL, aperçu de ce que contient le dossier (stack, versions, nombre de paquets, date de modification), options avancées (version PHP de production, sélecteur DKIM) et scan immédiat en option.
- **Fiche site** : état de la configuration et des dépendances, puis des onglets : failles à traiter groupées par composant avec la version cible (celles sans correctif publié à part, « En attente de correctif » ; pour une dépendance indirecte, si une simple mise à jour suffit ou quel paquet parent la bloque), composants et mises à jour, sécurité en ligne, performance, historique des scans. Le rapport de maintenance et l'export SBOM partent de là.
- **Failles** : vue globale filtrable (statut, sévérité, site, dépendances de dev).
- **Réglages** : émetteur des rapports, avec un aperçu de l'en-tête ; clé PageSpeed Insights.

Utilisable sur mobile : la barre latérale devient une barre du haut avec un menu.

## Ligne de commande

| Commande | Rôle |
|---|---|
| `argos client add <nom>` · `client list` | Gérer les clients |
| `argos site add --client <c> --path <dossier> [--url] [--hosting]` | Ajouter un site |
| `argos site discover <dossier> [--client <c>]` | Reconnaître un projet ou les projets d'un dossier |
| `argos site list` · `site set <site> [--url] [--hosting] [--php] [--dkim]` | Lister, modifier un site |
| `argos site archive <site>` · `site remove <site> --yes` | Exclure des scans, supprimer |
| `argos scan [--site <site>] [--quiet] [--fail-on-urgent] [--fail-on-error]` | Scanner tous les sites ou un seul (voir [Planifier un scan quotidien](#planifier-un-scan-quotidien)) |
| `argos findings [--site] [--status] [--prod]` | Lister les failles |
| `argos ignore <id> --note "<raison>"` | Ignorer une faille, avec justification |
| `argos components <site> [--all] [--untracked] [--outdated]` | Inventaire du dernier scan |
| `argos pagespeed key` · `pagespeed run <site>` | PageSpeed Insights (clé demandée sans s'afficher) |
| `argos serve [--port] [--no-open] [--dev] [--demo]` | Interface web (`--demo` : base de démonstration) |
| `argos sbom <site> [--output fichier]` | Exporte l'inventaire du dernier scan réussi au format CycloneDX 1.6 (JSON), sans chemin local, nom du client ni failles ; aussi via le bouton « SBOM » de la fiche site |
| `argos demo` | Crée ou recrée une base de démonstration aux données fictives (`data/demo.db`), séparée de la vôtre |

`argos <commande> --help` détaille chaque commande.

## Planifier un scan quotidien

Argos ne planifie rien lui-même : `argos scan` est fait pour être lancé chaque jour par l'outil du système. À la fin, il affiche un résumé (les urgences, puis le reste, ou « Rien de nouveau. ») et l'ajoute à `data/logs/scan.log`. Avec `--quiet`, seul ce résumé s'affiche, sans la progression site par site.

Une urgence, c'est un paquet malveillant, une faille critique ou élevée avec un correctif disponible, ou une faille exploitée. Une faille sans correctif publié n'est jamais urgente : elle est surveillée, et le site reste vert si rien d'autre n'est à faire. Quand son correctif paraît, Argos le signale.

| Code de sortie | Signification |
|---|---|
| `0` | Scan terminé (sans les options ci-dessous, même avec une urgence ou des sites en erreur, listés dans le résumé) |
| `1` | Erreur d'exécution : base inaccessible, exception |
| `2` | Scan terminé avec au moins une urgence nouvelle, **seulement** avec `--fail-on-urgent` |
| `3` | Scan terminé avec au moins un site en erreur (dossier introuvable, lockfile absent…), **seulement** avec `--fail-on-error` ; le code `2` passe avant s'il y a aussi une urgence |

`--fail-on-urgent` et `--fail-on-error` servent à être prévenu : le planificateur voit une sortie non nulle comme un échec (mail de cron, unité systemd en échec, résultat `0x2` ou `0x3` dans le Planificateur de tâches).

Les planificateurs n'ont pas le `PATH` du terminal : donnez le chemin complet de `argos` (`command -v argos`, sous Windows `(Get-Command argos.cmd).Source`) et celui du dossier de Node (`dirname "$(command -v node)"`). Les exemples utilisent `/usr/local/bin` : remplacez-le par vos chemins.

**cron (macOS, Linux)** : `crontab -e`, puis

```sh
PATH=/usr/local/bin:/usr/bin:/bin
0 9 * * * out=$(/usr/local/bin/argos scan --quiet --fail-on-urgent --fail-on-error 2>&1) || echo "$out"
```

cron envoie par mail ce qu'une tâche affiche : ici, le résumé n'est affiché (donc envoyé) qu'en cas d'urgence, de site en erreur ou d'erreur d'exécution ; le reste du temps, il n'est que dans `data/logs/scan.log`. Pour recevoir le résumé chaque jour : `0 9 * * * /usr/local/bin/argos scan --quiet`. cron ne rattrape pas un scan manqué ordinateur éteint ; sous Linux, préférez systemd.

Sous macOS, cron n'a pas accès à `~/Documents`, `~/Desktop`, `~/Downloads` ni à iCloud Drive : si Argos (son dossier `data/`) ou un projet suivi s'y trouve, le scan échoue (« Operation not permitted »). Deux solutions :

- garder Argos et les projets hors de ces dossiers, par exemple dans `~/Sites` ou `~/dev` ;
- ou donner l'**Accès complet au disque** à cron : Réglages Système › Confidentialité et sécurité › Accès complet au disque, bouton +, puis `Cmd`+`Maj`+`G` pour saisir `/usr/sbin/cron`. Cet accès vaut pour toutes les tâches cron de l'ordinateur, pas seulement Argos.

**Timer systemd utilisateur (Linux)** : `~/.config/systemd/user/argos-scan.service`

```ini
[Unit]
Description=Scan Argos

[Service]
Type=oneshot
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/local/bin/argos scan --quiet --fail-on-urgent --fail-on-error
```

et `~/.config/systemd/user/argos-scan.timer` (`Persistent=true` rattrape au démarrage un scan manqué ordinateur éteint) :

```ini
[Unit]
Description=Scan Argos quotidien

[Timer]
OnCalendar=*-*-* 09:00:00
Persistent=true

[Install]
WantedBy=timers.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now argos-scan.timer
loginctl enable-linger "$USER"     # facultatif : scanner même sans session ouverte
journalctl --user -u argos-scan    # résumés des scans ; une urgence ou un site en erreur met l'unité en échec
```

**Planificateur de tâches (Windows)**, dans PowerShell (`-StartWhenAvailable` rattrape un scan manqué ordinateur éteint) :

```powershell
$argos = (Get-Command argos.cmd).Source
$action = New-ScheduledTaskAction -Execute $argos -Argument 'scan --quiet --fail-on-urgent --fail-on-error'
$trigger = New-ScheduledTaskTrigger -Daily -At 9am
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName 'Argos scan' -Action $action -Trigger $trigger -Settings $settings
```

À chaque scan, une fenêtre de console s'ouvre puis se referme seule à la fin : `argos.cmd` est un programme de console. Ne la fermez pas, cela interromprait le scan. Pour l'éviter, cochez « Exécuter même si l'utilisateur n'est pas connecté » dans les propriétés de la tâche (Planificateur de tâches › Argos scan › Propriétés › Général) : la tâche tourne alors en arrière-plan, sans fenêtre, et Windows demande le mot de passe du compte pour l'enregistrer.

Le résultat de la dernière exécution (`0x2` en cas d'urgence, `0x3` pour un site en erreur) s'affiche dans le Planificateur de tâches, le résumé dans `data\logs\scan.log`. Pour retirer la tâche : `Unregister-ScheduledTask -TaskName 'Argos scan'`.

Argos n'envoie pas de notification lui-même. Piste pour plus tard : une requête HTTP vers un webhook (ntfy, Discord, Slack), qui marcherait sur tous les systèmes.

## PageSpeed Insights

L'API de Google exige une clé, gratuite ([obtenir une clé](https://developers.google.com/speed/docs/insights/v5/get-started), puis activer « PageSpeed Insights API » dans le projet Google Cloud) :

```sh
argos pagespeed key    # demande la clé sans l'afficher
```

ou dans la page Réglages de l'interface. La clé est écrite dans `data/pagespeed-key`, lisible par votre seul compte (droits 0600 ; sous Windows, seulement si Argos est dans votre dossier utilisateur, voir le [modèle de menace](#modèle-de-menace)). Chaque nouveau site est analysé à son premier scan, puis à la demande.

Pour ne pas l'écrire sur le disque, définissez plutôt la variable d'environnement `ARGOS_PAGESPEED_KEY` : elle passe avant le fichier, et l'interface ne peut alors ni la remplacer ni la supprimer. `argos pagespeed key AIza…` reste possible, mais laisse la clé dans l'historique du shell.

## Mise à jour depuis une version précédente (macOS)

Les versions précédentes s'appuyaient sur launchd, les notifications et le trousseau de macOS. Après `git pull` et `npm install` :

```sh
# Reprendre la clé PageSpeed du trousseau, puis l'y effacer
security find-generic-password -s argos -a pagespeed-api-key -w | argos pagespeed key
security delete-generic-password -s argos -a pagespeed-api-key

# Retirer l'ancien agent de scan quotidien
launchctl bootout "gui/$(id -u)/com.argos.scan"
rm ~/Library/LaunchAgents/com.argos.scan.plist
```

Puis planifiez le scan avec cron ([voir plus haut](#planifier-un-scan-quotidien)). Le réglage des notifications est effacé de la base au premier lancement.

## Données et confidentialité

- Tout reste sur l'ordinateur : base SQLite dans `data/argos.db` (emplacement modifiable avec `ARGOS_DB`), lisible par le seul compte courant (sous Windows, seulement dans le dossier utilisateur).
- L'interface n'écoute que sur `127.0.0.1` et refuse les requêtes venant d'autres sites (DNS rebinding, CSRF).
- Ce qui sort de l'ordinateur : les noms et versions des composants (vers les bases de failles et les registres de paquets), les URL des sites (vers Google PageSpeed) et des requêtes en lecture vers vos propres sites et vers les registres de domaines.

## Modèle de menace

Argos n'a ni compte ni mot de passe : il est conçu pour un seul utilisateur, sur son propre ordinateur. Sa sécurité repose sur le fait que l'interface et les données restent propres à cet ordinateur et à ce compte.

**Ce qu'Argos protège**
- L'inventaire de vos sites et de ceux de vos clients (chemins, URL, versions, failles ouvertes) : une carte de ce qui est vulnérable, à ne pas laisser fuiter.
- Les actions de l'interface (lancer un scan, ignorer une faille, ajouter ou supprimer un site, modifier les réglages ou la clé PageSpeed).
- La clé API Google PageSpeed.

**Contre quoi, et comment**

| Menace | Mesure |
|---|---|
| Un appareil du réseau local ou d'Internet qui joint l'interface | Écoute sur `127.0.0.1` uniquement : injoignable depuis le réseau. |
| *DNS rebinding* : un site piégé dont le domaine pointe vers `127.0.0.1` pour lire l'interface | L'en-tête `Host` doit être `localhost`, `127.0.0.1` ou `::1`, sinon refus (`src/core/request-guard.ts`). |
| *CSRF* : un site ouvert dans le navigateur qui déclenche une action | Toute requête qui modifie exige un corps JSON (impossible sans pré-vérification CORS, jamais accordée) et une `Origin` identique à l'interface quand elle est présente. |
| *Clickjacking* | `X-Frame-Options: DENY` et `frame-ancestors 'none'`. |
| Une source de failles compromise qui injecte du contenu | Seuls les liens `http(s)` sont affichés, aucun HTML brut n'est rendu. |
| Un autre compte de l'ordinateur qui lit les données | Dossier `data/` en 700, base, journaux et clé en 600 : lisibles par le seul compte courant. Sous Windows, ces droits sont sans effet : clonez Argos dans votre dossier utilisateur (`C:\Users\vous\…`), protégé des autres comptes ; ailleurs (`C:\argos`), les droits par défaut peuvent les laisser lire `data\`. |
| Fuite de la clé API | Variable d'environnement `ARGOS_PAGESPEED_KEY`, ou fichier `data/pagespeed-key` en 600 ; jamais dans la base, les journaux ni le SBOM ; l'interface n'en reçoit que la source et les 4 derniers caractères ; envoyée uniquement à Google, en HTTPS. |
| Injection | Requêtes SQL paramétrées (Drizzle) ; aucune valeur saisie n'est passée à un shell. Seule l'adresse de l'interface, au port vérifié, passe par `cmd /c start` pour ouvrir le navigateur sous Windows. |
| Un projet local piégé | Argos lit les fichiers des projets (lockfiles, en-têtes de plugins) sans jamais exécuter leur code ni installer leurs dépendances. |

**Limites assumées**
- **Un autre compte du même ordinateur** peut joindre l'interface sur `127.0.0.1` tant que `argos serve` tourne : il ne peut pas lire la base, mais peut consulter l'inventaire par l'interface et y agir. Argos vise un ordinateur à un seul utilisateur ; fermez `argos serve` après usage sur un ordinateur partagé.
- **Le compte de l'utilisateur lui-même** : un logiciel malveillant qui tourne sous votre compte a accès à tout (base, clé PageSpeed, interface). Argos ne cherche pas à s'en protéger.
- **Clé API donnée en argument** : `argos pagespeed key <clé>` la laisse dans l'historique du shell. Préférez `argos pagespeed key` sans argument (saisie masquée) ou l'interface, ou effacez la ligne de l'historique.
- **Données envoyées à l'extérieur** : noms et versions des composants (bases de failles, registres), URL des sites (Google PageSpeed). C'est le prix de la veille ; rien d'autre ne sort de l'ordinateur.

Pour signaler une faille : voir [SECURITY.md](SECURITY.md).

## Limites

- **WordPress** : les versions sont lues dans la copie locale. Pour repérer un plugin mis à jour depuis l'administration en production, Argos lit aussi le `readme.txt` public de chaque plugin (son « Stable tag ») et signale un écart avec la copie dans l'inventaire (« en ligne : 2.4.1 ? »). Ce n'est qu'une indication, jamais une alerte : le readme peut être absent, bloqué ou ne pas suivre la version installée. Les failles restent calculées sur la copie locale, à mettre à jour.
- **PHP** : sa version de production est rarement visible depuis l'extérieur. Argos l'estime d'après `composer.json` ; elle peut être saisie par site.
- **DKIM** ne se découvre qu'en connaissant le sélecteur du fournisseur d'e-mail : sans sélecteur indiqué pour le site (`argos site set <site> --dkim <sélecteur>` ou onglet « Sécurité en ligne »), seuls les sélecteurs courants sont essayés et rien n'est signalé. Avec lui, une clé absente devient une alerte.
- **Windows** : fermez `argos serve --demo` avant de lancer `argos demo`. Windows refuse de supprimer une base ouverte : la recréation échoue tant que l'interface de démonstration tourne.
- Interface en français.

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
