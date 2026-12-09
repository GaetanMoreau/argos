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
onBeforeUnmount(() => clearInterval(perfPoll));

useHead({ title: 'Parc · Argos' });

const adding = ref(false);
const { running, run } = useScan();
const demo = Boolean(useRuntimeConfig().public.demo);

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
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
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
  <div v-if="error" class="panel empty">
    <h2>Impossible de lire la base Argos</h2>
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
      <button v-if="!adding" class="btn" @click="adding = true">
        <Plus :size="16" aria-hidden="true" />
        Ajouter un site
      </button>
      <button
        class="btn btn-primary"
        :disabled="running || demo"
        :title="demo ? 'Démonstration : lecture seule' : undefined"
        @click="run()"
      >
        <RefreshCw v-if="running" :size="16" class="spin" aria-hidden="true" />
        {{ running ? 'Scan en cours…' : 'Tout scanner' }}
      </button>
    </div>

    <AddSiteForm v-if="adding" @close="adding = false" />

    <div v-if="!data.totals.sites && !adding" class="panel empty">
      <h2>Aucun site pour l'instant</h2>
      <p class="muted">
        Indiquez le dossier local d'un projet WordPress, Kirby ou JavaScript : Argos inventorie ses composants et surveille
        leurs failles.
      </p>
      <div>
        <button class="btn btn-primary" @click="adding = true">
          <Plus :size="16" aria-hidden="true" />
          Ajouter un premier site
        </button>
      </div>
      <p class="subtle small">
        Plusieurs projets dans un même dossier ? Depuis le terminal :
        <code>argos site discover ~/chemin --client "Mon client"</code>
      </p>
    </div>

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
          <div class="legend" aria-label="Filtrer les sites par état">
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

      <section class="panel table-wrap" aria-label="Sites suivis">
        <table class="table sites">
          <thead>
            <tr>
              <th>Site</th>
              <th title="Site en ligne : HTTPS, certificat, fichiers exposés, domaine, e-mail">Config.</th>
              <th title="Cœur, plugins, paquets et runtimes de la copie locale">Dépendances</th>
              <th>À faire</th>
              <th class="center" title="Note des en-têtes de sécurité du site en ligne">HTTP</th>
              <th class="num" title="Performance mobile (PageSpeed Insights)">Perf</th>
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
                <span v-if="site.lastScan?.status === 'error'" class="critical-text scan-error" :title="site.lastScan.error ?? ''">
                  {{ site.status === 'unknown' ? 'Scan en erreur' : 'Dernier scan en erreur'
                  }}<template v-if="site.lastScan.error"> : {{ site.lastScan.error }}</template>
                </span>
                <span v-if="site.status === 'unknown' && site.lastScan?.status !== 'error'" class="muted">Pas encore scanné</span>
                <span v-else-if="site.status !== 'unknown'" :class="TODO_TONE[site.status]">{{ todoSummary(site.counts) || 'Rien à faire' }}</span>
                <span v-if="site.status !== 'unknown' && extras(site)" class="subtle small">{{ extras(site) }}</span>
              </td>
              <td class="center"><GradeTag :grade="site.httpGrade" /></td>
              <td class="num">
                <Loader2 v-if="site.perfRunning" :size="14" class="spin subtle" aria-label="Analyse PageSpeed en cours" />
                <span v-else-if="site.perfScore != null" :class="`${scoreStatus(site.perfScore)}-text`">{{ site.perfScore }}</span>
                <span v-else class="subtle">—</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!sites.length" class="no-match muted">Aucun site ne correspond à ce filtre.</p>
      </section>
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
  font-size: 13px;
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
.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  color: var(--text-2);
  font-size: 13px;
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
  font-size: 13.5px;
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
  font-size: 12.5px;
}
.todo {
  font-size: 13px;
}
.todo > span {
  display: block;
}
.todo .scan-error {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  max-width: 40ch;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.no-match {
  padding: 20px;
  border-top: 1px solid var(--border-soft);
}
.empty {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 32px;
}
</style>
