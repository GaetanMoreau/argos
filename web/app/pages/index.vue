<script setup lang="ts">
import { Loader2, Plus, RefreshCw, Search, X } from 'lucide-vue-next';
import { STATUS_ORDER, type SiteStatus } from '../../../src/core/site-status.ts';

const { data, status, error, refresh } = await useFetch('/api/overview');

// Analyses PageSpeed en arrière-plan : la liste se rafraîchit jusqu'à ce qu'elles soient toutes terminées.
const perfRunning = computed(() => data.value?.clients.some((c) => c.sites.some((s) => s.perfRunning)) ?? false);
let perfPoll: ReturnType<typeof setInterval> | undefined;
watch(
  perfRunning,
  (isRunning) => {
    clearInterval(perfPoll);
    if (isRunning && import.meta.client) perfPoll = setInterval(refresh, 5000);
  },
  { immediate: true },
);

useHead({ title: 'Parc · Argos' });

/** Panneau « Depuis le dernier scan » : les huit changements les plus récents, le reste dans Failles. */
const MAX_CHANGES = 8;
const CHANGE_LABELS = { critical: 'Urgent', warning: 'À planifier', unknown: 'À surveiller', ok: 'Corrigé' } as const;

const { running, allStartedAt, run } = useScan();
const demo = Boolean(useRuntimeConfig().public.demo);

// Scan de tous les sites : la liste se rafraîchit pour suivre sa progression site par site.
let scanPoll: ReturnType<typeof setInterval> | undefined;
watch(allStartedAt, (start) => {
  clearInterval(scanPoll);
  if (start && import.meta.client) scanPoll = setInterval(refresh, 1500);
});
onBeforeUnmount(() => {
  clearInterval(perfPoll);
  clearInterval(scanPoll);
});

type Step = 'done' | 'error' | 'running' | 'waiting';
const STEP_LABELS: Record<Step, string> = { done: 'terminé', error: 'en erreur', running: 'en cours', waiting: 'en attente' };
/**
 * Progression du scan de tous les sites, lue dans le dernier scan de chacun : ils passent un par un, dans l'ordre où
 * ils ont été ajoutés. On montre le site précédent, celui en cours et le suivant, plus les échecs déjà rencontrés.
 */
const progress = computed(() => {
  const start = allStartedAt.value;
  if (!start || !data.value) return null;
  const steps = data.value.clients
    .flatMap((c) => c.sites)
    .sort((a, b) => a.id - b.id)
    .map((s) => {
      // Les dates de scan sont enregistrées à la seconde.
      const scan = s.lastScan && Date.parse(s.lastScan.at) >= start - 1000 ? s.lastScan : null;
      const step: Step = !scan ? 'waiting' : scan.status === 'running' ? 'running' : scan.status === 'error' ? 'error' : 'done';
      return { id: s.id, name: s.name, step };
    });
  const finished = steps.filter((s) => s.step === 'done' || s.step === 'error').length;
  const current = steps.findIndex((s) => s.step === 'running');
  const at = current >= 0 ? current : Math.min(finished, steps.length - 1);
  return {
    steps: steps.filter((s, i) => Math.abs(i - at) <= 1 || s.step === 'error'),
    finished,
    total: steps.length,
    current: steps[current]?.name ?? null,
  };
});

// Filtres dans l'URL : un client choisi dans la barre latérale (?client=), un état choisi dans la légende (?statut=).
const route = useRoute();
const router = useRouter();
const STATUS_FILTERS: Record<string, SiteStatus> = { urgent: 'critical', planifier: 'warning', sain: 'ok', inconnu: 'unknown' };
const statusFilter = computed(() => {
  const v = route.query.statut;
  return typeof v === 'string' && v in STATUS_FILTERS ? v : null;
});
const clientFilter = computed(() => data.value?.clients.find((c) => c.id === Number(route.query.client)) ?? null);
const setFilter = (key: 'statut' | 'client', value?: string) =>
  router.replace({ query: { ...route.query, [key]: value } });
const toggleStatus = (key: string) => setFilter('statut', statusFilter.value === key ? undefined : key);

// Recherche libre sur le site, son client et son URL, sans tenir compte des accents ni de la casse.
const search = ref('');
const searchInput = ref<HTMLInputElement>();
function removeLastFilter() {
  if (search.value) return;
  if (clientFilter.value) setFilter('client');
  else if (statusFilter.value) setFilter('statut');
}

const sites = computed(() => {
  const needle = fold(search.value.trim());
  return (data.value?.clients ?? [])
    .flatMap((c) => c.sites.map((s) => ({ ...s, clientName: c.name })))
    .filter((s) => !clientFilter.value || s.clientId === clientFilter.value.id)
    .filter((s) => !statusFilter.value || s.status === STATUS_FILTERS[statusFilter.value])
    .filter((s) => !needle || fold(`${s.name} ${s.clientName} ${s.url ?? ''}`).includes(needle))
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        b.counts.urgent - a.counts.urgent ||
        b.counts.action - a.counts.action ||
        a.name.localeCompare(b.name, 'fr'),
    );
});
type SiteRow = (typeof sites.value)[number];

const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dateLine = computed(() => {
  const last = data.value?.totals.lastScanAt;
  return `${today.charAt(0).toUpperCase()}${today.slice(1)} · ${last ? `scanné ${fromNow(last)}` : 'jamais scanné'}`;
});

/** Répartition des sites suivis par état, dans l'ordre de gravité ; chaque entrée filtre la liste. */
const legend = computed(() => {
  const t = data.value?.totals;
  if (!t) return [];
  return [
    { key: 'urgent', status: 'critical' as const, count: t.critical, label: t.critical > 1 ? 'urgents' : 'urgent' },
    { key: 'planifier', status: 'warning' as const, count: t.warning, label: 'à planifier' },
    // Jamais scanné ou dernier scan en erreur.
    { key: 'inconnu', status: 'unknown' as const, count: t.unknown, label: t.unknown > 1 ? 'états inconnus' : 'état inconnu' },
    { key: 'sain', status: 'ok' as const, count: t.sites - t.critical - t.warning - t.unknown, label: 'sans action' },
  ].filter((l) => l.count);
});

const TODO_TONE: Record<SiteStatus, string> = { critical: 'critical-text', warning: 'warning-text', ok: 'muted', unknown: 'muted' };

/** En second plan : failles sans correctif publié, mises à jour disponibles, composants inconnus des bases. */
const extras = (s: SiteRow) =>
  [
    s.counts.waiting && `${s.counts.waiting} en attente de correctif`,
    s.components.updates && `${s.components.updates} à mettre à jour`,
    s.components.untracked && plural(s.components.untracked, 'non suivi', 'non suivis'),
  ]
    .filter(Boolean)
    .join(' · ');
</script>

<template>
  <div v-if="error" class="panel notice">
    <h1>Impossible de lire la base Argos</h1>
    <p class="muted">{{ error.statusMessage || error.message }}</p>
  </div>

  <div v-else-if="status === 'pending' && !data" class="parc" aria-busy="true">
    <div class="skeleton" style="height: 40px" />
    <div class="skeleton" style="height: 112px" />
    <div class="skeleton" style="height: 320px" />
  </div>

  <div v-else-if="data" class="parc">
    <div v-if="data.totals.sites" class="toolbar">
      <div class="searchbar" role="search" @click.self="searchInput?.focus()">
        <Search :size="16" aria-hidden="true" @click="searchInput?.focus()" />
        <span v-if="statusFilter" class="chip">
          <span class="chip-key">statut:</span>{{ statusFilter }}
          <button aria-label="Retirer le filtre d’état" @click="setFilter('statut')"><X :size="12" aria-hidden="true" /></button>
        </span>
        <span v-if="clientFilter" class="chip">
          <span class="chip-key">client:</span>{{ clientFilter.name }}
          <button aria-label="Retirer le filtre client" @click="setFilter('client')"><X :size="12" aria-hidden="true" /></button>
        </span>
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          aria-label="Filtrer les sites"
          placeholder="Filtrer : site, client, URL…"
          @keydown.backspace="removeLastFilter"
        />
      </div>
      <NuxtLink :to="{ path: '/sites/nouveau', query: clientFilter ? { client: clientFilter.id } : {} }" class="btn">
        <Plus :size="16" aria-hidden="true" />
        Ajouter un site
      </NuxtLink>
      <button
        class="btn"
        :class="{ 'btn-primary': !demo }"
        :disabled="running || demo"
        :title="demo ? 'Démonstration : lecture seule' : undefined"
        @click="run()"
      >
        <RefreshCw v-if="running" :size="16" class="spin" aria-hidden="true" />
        {{ running ? 'Scan en cours…' : 'Tout scanner' }}
      </button>
    </div>

    <div v-if="progress" class="panel scan-progress">
      <div class="scan-head">
        <Loader2 :size="16" class="spin" aria-hidden="true" />
        <strong>Scan en cours</strong>
        <span class="muted">
          {{ Math.min(progress.finished + 1, progress.total) }} sur {{ progress.total
          }}<template v-if="progress.current"> · {{ progress.current }}</template>
        </span>
      </div>
      <div
        class="scan-bar"
        role="progressbar"
        aria-label="Sites scannés"
        aria-valuemin="0"
        :aria-valuemax="progress.total"
        :aria-valuenow="progress.finished"
      >
        <span :style="{ transform: `scaleX(${progress.finished / progress.total})` }" />
      </div>
      <ul class="scan-steps">
        <li v-for="step in progress.steps" :key="step.id" :class="`step-${step.step}`">
          <span>{{ step.name }}</span>
          <span class="step-state">
            <Loader2 v-if="step.step === 'running'" :size="14" class="spin" aria-hidden="true" />
            {{ STEP_LABELS[step.step] }}
          </span>
        </li>
      </ul>
    </div>

    <section v-if="!data.totals.sites" class="panel empty">
      <!-- Le symbole d'Argos au trait : un œil encore vide. -->
      <svg class="empty-mark" viewBox="3.6 1.3 20.8 27.5" aria-hidden="true">
        <path d="M14 1.5C21.5 9 24.2 14.6 24.2 18.4a10.2 10.2 0 0 1-20.4 0C3.8 14.6 6.5 9 14 1.5Z" />
        <ellipse cx="14" cy="18.6" rx="6.2" ry="6.4" />
        <circle cx="14" cy="18.8" r="3" />
      </svg>
      <div class="empty-text">
        <h1>Aucun site suivi pour l’instant</h1>
        <p>
          Ajoutez le dossier d’un projet. Argos reconnaît WordPress, Kirby, les projets PHP gérés par Composer et les
          projets JavaScript.
        </p>
        <div class="empty-actions">
          <NuxtLink to="/sites/nouveau" class="btn btn-primary">Ajouter un site</NuxtLink>
        </div>
        <p class="small muted">
          Pour découvrir Argos avec des données fictives, relancez <span class="mono">argos serve --demo</span>. Plusieurs
          projets dans un même dossier ? <span class="mono">argos site discover ~/chemin --client "Mon client"</span>
        </p>
      </div>
    </section>

    <template v-else-if="data.totals.sites">
      <section class="panel summary">
        <div class="headline">
          <p class="date">{{ dateLine }}</p>
          <h1>
            {{
              data.totals.critical + data.totals.warning
                ? `${plural(data.totals.critical + data.totals.warning, 'site', 'sites')} à traiter`
                : 'Aucun site à traiter'
            }}
            <span class="of">sur {{ plural(data.totals.sites, 'suivi', 'suivis') }}</span>
          </h1>
        </div>
        <div class="spread">
          <div class="bar" aria-hidden="true">
            <span v-for="l in legend" :key="l.key" :class="['segment', l.status]" :style="{ flexGrow: l.count }" />
          </div>
          <div class="legend" role="group" aria-label="Filtrer les sites par état">
            <button
              v-for="l in legend"
              :key="l.key"
              class="legend-item"
              :aria-pressed="statusFilter === l.key"
              @click="toggleStatus(l.key)"
            >
              <span :class="['swatch', l.status]" />
              <span class="count">{{ l.count }}</span> {{ l.label }}
            </button>
            <span v-if="data.totals.waiting" class="waiting">
              {{ plural(data.totals.waiting, 'faille', 'failles') }} en attente de correctif
            </span>
          </div>
        </div>
      </section>

      <div class="board">
        <div class="panel table-wrap" tabindex="0" role="region" aria-labelledby="sites-caption">
          <table class="table sites">
            <caption id="sites-caption" class="sr-only">Sites suivis</caption>
            <thead>
              <tr>
                <th scope="col">Site</th>
                <th scope="col" title="Site en ligne : HTTPS, certificat, fichiers exposés, domaine, e-mail">Config.</th>
                <th scope="col" title="Cœur, plugins, paquets et runtimes de la copie locale">Dépendances</th>
                <th scope="col">À faire</th>
                <th scope="col" class="center" title="Note des en-têtes de sécurité du site en ligne">HTTP</th>
                <th scope="col" class="num" title="Performance mobile (PageSpeed Insights)">Perf</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="site in sites" :key="site.id" class="clickable" @click="navigateTo(`/sites/${site.id}`)">
                <td :title="site.lastScan ? `Dernier scan ${fromNow(site.lastScan.at)}` : 'Jamais scanné'">
                  <NuxtLink :to="`/sites/${site.id}`" class="site-name" @click.stop>{{ site.name }}</NuxtLink>
                  <div class="site-meta">
                    {{ [site.clientName, ...stackLabels(site.stack, site.framework)].join(' · ') }}
                  </div>
                </td>
                <td>
                  <StatusDot
                    :status="site.indicators.config ?? 'none'"
                    :label="`Configuration : ${indicatorState(site.indicators.config)}`"
                  />
                </td>
                <td>
                  <StatusDot :status="site.indicators.deps" :label="`Dépendances : ${indicatorState(site.indicators.deps)}`" />
                </td>
                <td class="todo">
                  <span v-if="site.lastScan?.status === 'error'" class="critical-text">
                    {{ site.status === 'unknown' ? 'Scan en erreur' : 'Dernier scan en erreur'
                    }}<template v-if="site.lastScan.reason"> · {{ site.lastScan.reason }}</template>
                  </span>
                  <span v-if="site.status === 'unknown' && site.lastScan?.status !== 'error'" class="muted">Pas encore scanné</span>
                  <span v-else-if="site.status !== 'unknown'" :class="TODO_TONE[site.status]">{{ todoSummary(site.counts) || 'Rien à faire' }}</span>
                  <span v-if="site.status !== 'unknown' && extras(site)" class="subtle small">{{ extras(site) }}</span>
                </td>
                <td class="center"><GradeTag :grade="site.httpGrade" /></td>
                <td class="num">
                  <Loader2 v-if="site.perfRunning" :size="14" class="spin subtle" role="img" aria-label="Analyse PageSpeed en cours" />
                  <span v-else-if="site.perfScore != null" :class="`${scoreStatus(site.perfScore)}-text`">{{ site.perfScore }}</span>
                  <span v-else class="subtle">—</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!sites.length" class="no-match muted">Aucun site ne correspond à ce filtre.</p>
        </div>

        <aside class="panel changes" aria-labelledby="changes-title">
          <h2 id="changes-title" class="panel-title">Depuis le dernier scan</h2>
          <ol v-if="data.changes.length" class="timeline">
            <li v-for="(change, i) in data.changes.slice(0, MAX_CHANGES)" :key="i" class="change">
              <StatusDot :status="change.tone" :label="CHANGE_LABELS[change.tone]" class="change-dot" />
              <div class="change-body">
                <p class="change-at subtle">{{ dayTime(change.at) }}</p>
                <p>{{ change.text }}</p>
                <NuxtLink :to="`/sites/${change.siteId}`" class="change-site muted">{{ change.site }} · {{ change.client }}</NuxtLink>
              </div>
            </li>
          </ol>
          <p v-else class="small muted">Rien de nouveau au dernier scan des sites.</p>
          <NuxtLink v-if="data.changes.length > MAX_CHANGES" to="/failles" class="link small">
            {{ plural(data.changes.length - MAX_CHANGES, 'autre changement', 'autres changements') }} : voir les failles
          </NuxtLink>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.parc {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.toolbar .searchbar {
  flex: 1 1 420px;
}
/* Tableau des sites et, à droite (dessous sur écran étroit), le panneau « Depuis le dernier scan ». */
.board {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 22px;
}
.board .table-wrap {
  flex: 999 1 640px;
  min-width: 0;
}
.changes {
  flex: 1 1 320px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 22px;
}
.timeline {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* Pastille, puis un trait jusqu'au changement suivant. */
.change {
  position: relative;
  display: flex;
  gap: 12px;
  padding-bottom: 16px;
}
.change:last-child {
  padding-bottom: 0;
}
.change:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 20px;
  bottom: 2px;
  width: 1px;
  background: var(--border);
}
.change-dot {
  margin-top: 5px;
}
.change-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  font-size: 0.84375rem;
  line-height: 1.4;
}
.change-at {
  font-size: 0.71875rem;
}
.change-site {
  font-size: 0.78125rem;
}
.change-site:hover {
  color: var(--text);
}
.summary {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 24px;
  padding: 22px 24px;
}
.headline {
  display: flex;
  flex: 1 1 360px;
  flex-direction: column;
  gap: 6px;
}
.date {
  color: var(--text-3);
  font-size: 0.8125rem;
}
.of {
  color: var(--text-3);
  font-weight: 500;
}
.spread {
  display: flex;
  flex: 1 1 380px;
  flex-direction: column;
  gap: 10px;
}
.bar {
  display: flex;
  gap: 2px;
  height: 10px;
  overflow: hidden;
  border-radius: var(--radius-pill);
}
.segment.critical,
.swatch.critical {
  background: var(--critical);
}
.segment.warning,
.swatch.warning {
  background: var(--warning);
}
.segment.ok,
.swatch.ok {
  background: var(--ok);
}
/* Inconnu : contour pointillé, jamais un aplat. */
.segment.unknown,
.swatch.unknown {
  border: 1.5px dashed var(--unknown);
}
.segment.unknown {
  border-radius: var(--radius-pill);
}
/* Couleurs forcées : segments et pastilles de la légende sont des fonds, qui disparaîtraient.
   Leurs couleurs portent l'état, on les garde. */
@media (forced-colors: active) {
  .segment,
  .swatch {
    forced-color-adjust: none;
  }
}
.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  color: var(--text-2);
  font-size: 0.8125rem;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 2px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.legend-item:hover,
.legend-item[aria-pressed='true'] {
  color: var(--text);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.swatch {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.count {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.waiting {
  color: var(--text-4);
}
.sites {
  min-width: 720px;
  font-size: 0.84375rem;
}
.sites th,
.sites td {
  padding-inline: 8px;
}
.sites th:first-child,
.sites td:first-child {
  padding-left: 20px;
}
.sites th:last-child,
.sites td:last-child {
  padding-right: 20px;
}
.sites .center {
  text-align: center;
}
.site-name {
  font-weight: 600;
}
.site-name:hover {
  color: var(--accent);
}
.site-meta {
  color: var(--text-4);
  font-size: 0.78125rem;
}
.todo {
  font-size: 0.8125rem;
}
.todo > span {
  display: block;
}
.no-match {
  padding: 20px;
  border-top: 1px solid var(--border-soft);
}
.empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 40px;
  padding: 48px;
}
.empty-mark {
  flex: none;
  width: 54px;
  height: 72px;
  fill: none;
  stroke: var(--accent);
  stroke-width: 0.9;
}
.empty-mark circle {
  fill: var(--gold);
  stroke: none;
}
.empty-text {
  flex: 1 1 420px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.empty-text h1 {
  font-size: 1.5rem;
  letter-spacing: -0.02em;
}
.empty-text > p:first-of-type {
  max-width: 620px;
  color: var(--text-2);
  font-size: 0.9375rem;
}
.empty-actions {
  margin: 8px 0 4px;
}
.scan-progress {
  overflow: hidden;
}
.scan-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 14px 20px;
}
.scan-head .spin {
  color: var(--accent);
}
.scan-bar {
  height: 4px;
  background: var(--border-soft);
}
.scan-bar span {
  display: block;
  height: 100%;
  background: var(--accent);
  transform-origin: left;
  /* La barre glisse d'une étape à l'autre, ou saute directement si l'utilisateur demande moins de mouvement. */
  @media (prefers-reduced-motion: no-preference) {
    transition: transform 300ms ease-out;
  }
}
/* Couleurs forcées : piste cerclée, remplissage en Highlight, sinon la barre disparaît. */
@media (forced-colors: active) {
  .scan-bar {
    outline: 1px solid CanvasText;
  }
  .scan-bar span {
    forced-color-adjust: none;
    background: Highlight;
  }
}
.scan-steps {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.84375rem;
}
.scan-steps li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 20px;
  border-top: 1px solid var(--border-soft);
}
.step-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.step-done .step-state {
  color: var(--ok);
}
.step-error .step-state {
  color: var(--critical);
}
.step-running .step-state {
  color: var(--accent);
}
.step-waiting {
  color: var(--text-4);
}
@media (max-width: 45em) {
  .empty {
    gap: 24px;
    padding: 28px 20px;
  }
}
</style>
