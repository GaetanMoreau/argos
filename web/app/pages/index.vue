<script setup lang="ts">
import { Loader2, Plus, RefreshCw } from 'lucide-vue-next';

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

useHead({ title: 'Sites · Argos' });

const adding = ref(false);
const { running, run } = useScan();
const demo = Boolean(useRuntimeConfig().public.demo);

// Un client choisi dans la barre latérale (?client=) restreint la liste à ses sites.
const route = useRoute();
const clientFilter = computed(() => data.value?.clients.find((c) => c.id === Number(route.query.client)) ?? null);

/** Failles à traiter : celles sans correctif publié et les dépendances de dev n'en font pas partie. */
const toHandle = (c: { urgent: number; action: number; info: number }) => c.urgent + c.action + c.info;

// Les chiffres du résumé filtrent la liste des sites, comme dans Plausible.
type Filter = 'all' | 'critical' | 'warning' | 'lifecycle' | 'unknown';
const filter = ref<Filter>('all');
const toggle = (f: Filter) => (filter.value = filter.value === f ? 'all' : f);

type SiteRow = NonNullable<typeof data.value>['clients'][number]['sites'][number];
const matches = (s: SiteRow) =>
  filter.value === 'all' ||
  (filter.value === 'lifecycle' ? s.counts.lifecycle > 0 : s.status === filter.value);

const clients = computed(() =>
  (data.value?.clients ?? [])
    .filter((c) => !clientFilter.value || c.id === clientFilter.value.id)
    .map((c) => ({ ...c, sites: c.sites.filter(matches) }))
    .filter((c) => c.sites.length),
);

const stats = computed(() => {
  const t = data.value?.totals;
  if (!t) return [];
  return [
    { key: 'all' as const, label: 'Tous les sites', value: t.sites, dot: null },
    { key: 'critical' as const, label: 'Action urgente', value: t.critical, dot: 'critical' as const },
    { key: 'warning' as const, label: 'À surveiller', value: t.warning, dot: 'warning' as const },
    { key: 'lifecycle' as const, label: 'En fin de support', value: t.lifecycle, dot: null },
    { key: 'unknown' as const, label: 'Non scannés', value: t.unknown, dot: 'unknown' as const },
  ];
});
</script>

<template>
  <div v-if="error" class="panel empty">
    <h2>Impossible de lire la base Argos</h2>
    <p class="muted">{{ error.statusMessage || error.message }}</p>
  </div>

  <template v-else-if="status === 'pending' && !data">
    <div class="skeleton" style="height: 28px; width: 160px" />
    <div class="skeleton" style="height: 88px; margin-top: 24px" />
    <div class="skeleton" style="height: 240px; margin-top: 32px" />
  </template>

  <template v-else-if="data">
    <div class="head">
      <h1>Sites</h1>
      <p class="muted">
        {{ plural(data.totals.sites, 'site', 'sites') }} chez {{ plural(data.totals.clients, 'client', 'clients') }}
        <template v-if="data.totals.lastScanAt"> · dernier scan {{ fromNow(data.totals.lastScanAt) }}</template>
      </p>
      <div v-if="data.totals.sites" class="actions">
        <button v-if="!adding" class="btn" @click="adding = true">
          <Plus :size="14" aria-hidden="true" />
          Ajouter un site
        </button>
        <button
          class="btn btn-primary"
          :disabled="running || demo"
          :title="demo ? 'Démonstration : lecture seule' : undefined"
          @click="run()"
        >
          <RefreshCw :size="14" :class="{ spin: running }" aria-hidden="true" />
          {{ running ? 'Scan en cours…' : 'Tout scanner' }}
        </button>
      </div>
    </div>
    <p v-if="clientFilter" class="client-filter muted">
      Sites de <strong class="client-name">{{ clientFilter.name }}</strong> ·
      <NuxtLink to="/" class="link">voir tous les clients</NuxtLink>
    </p>

    <AddSiteForm v-if="adding" @close="adding = false" />

    <div v-if="!data.totals.sites && !adding" class="panel empty">
      <h2>Aucun site pour l'instant</h2>
      <p class="muted">
        Indiquez le dossier local d'un projet WordPress, Kirby ou JavaScript : Argos inventorie ses composants et surveille
        leurs failles.
      </p>
      <div>
        <button class="btn btn-primary" @click="adding = true">
          <Plus :size="14" aria-hidden="true" />
          Ajouter un premier site
        </button>
      </div>
      <p class="subtle small">
        Plusieurs projets dans un même dossier ? Depuis le terminal :
        <code>argos site discover ~/chemin --client "Mon client"</code>
      </p>
    </div>

    <template v-else-if="data.totals.sites">
      <section class="panel stats" aria-label="Filtrer les sites">
        <button
          v-for="s in stats"
          :key="s.key"
          class="stat"
          :aria-pressed="filter === s.key || (s.key === 'all' && filter === 'all')"
          :disabled="s.key !== 'all' && !s.value"
          @click="toggle(s.key)"
        >
          <span class="stat-label"><StatusDot v-if="s.dot" :status="s.dot" /> {{ s.label }}</span>
          <span class="stat-value" :class="{ critical: s.key === 'critical' && s.value }">{{ s.value }}</span>
        </button>
      </section>

      <section v-for="client in clients" :key="client.id" class="client">
        <div class="client-head">
          <h2>{{ client.name }}</h2>
          <span class="subtle small">{{ plural(client.sites.length, 'site', 'sites') }}</span>
        </div>
        <div class="panel table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th class="col-state" title="Configuration du site en ligne et dépendances de la copie locale, chacune avec son état">État</th>
                <th class="col-site">Site</th>
                <th class="col-stack hide-sm">Stack</th>
                <th class="col-components hide-sm num">Composants</th>
                <th class="col-http hide-sm" title="Note des en-têtes de sécurité du site en ligne">HTTP</th>
                <th class="col-perf hide-sm" title="Performance mobile (PageSpeed Insights)">Perf</th>
                <th>À traiter</th>
                <th class="col-scan num hide-sm">Dernier scan</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="site in client.sites"
                :key="site.id"
                class="clickable"
                @click="navigateTo(`/sites/${site.id}`)"
              >
                <td><SiteIndicators :indicators="site.indicators" /></td>
                <td>
                  <NuxtLink :to="`/sites/${site.id}`" class="site-name" @click.stop>{{ site.name }}</NuxtLink>
                  <div v-if="site.url" class="subtle small host">{{ displayUrl(site.url) }}</div>
                  <div class="subtle small show-sm">
                    {{ site.lastScan ? `scanné ${fromNow(site.lastScan.at)}` : 'jamais scanné' }}
                  </div>
                </td>
                <td class="hide-sm">
                  <span class="stack">
                    <span v-for="label in stackLabels(site.stack, site.framework)" :key="label" class="tag">{{ label }}</span>
                  </span>
                </td>
                <td class="hide-sm num">
                  {{ site.components.total }}
                  <div v-if="site.components.updates" class="small nowrap" :class="site.components.majorUpdates ? 'warning-text' : 'subtle'">
                    {{ site.components.updates }} à mettre à jour
                  </div>
                  <div v-if="site.components.untracked" class="subtle small">
                    {{ site.components.untracked }} non suivi{{ site.components.untracked > 1 ? 's' : '' }}
                  </div>
                </td>
                <td class="hide-sm"><GradeTag :grade="site.httpGrade" /></td>
                <td class="hide-sm">
                  <Loader2 v-if="site.perfRunning" :size="14" class="spin subtle" aria-label="Analyse PageSpeed en cours" />
                  <ScoreTag v-else :score="site.perfScore" />
                </td>
                <td>
                  <span v-if="site.status === 'unknown' && site.lastScan?.status !== 'error'" class="subtle small">
                    Pas encore scanné
                  </span>
                  <div v-if="site.lastScan?.status === 'error'" class="scan-error small" :title="site.lastScan.error ?? ''">
                    <span class="critical-text">{{ site.status === 'unknown' ? 'Scan en erreur' : 'Dernier scan en erreur' }}</span>
                    <span v-if="site.lastScan.error" class="muted"> : {{ site.lastScan.error }}</span>
                  </div>
                  <template v-if="site.status !== 'unknown'">
                    <span v-if="!toHandle(site.counts)" class="todo">
                      <span class="ok-text small">Rien à signaler</span>
                      <span v-if="site.counts.waiting" class="subtle small" title="Failles connues sans correctif publié : surveillées">
                        {{ site.counts.waiting }} en attente de correctif
                      </span>
                    </span>
                    <span v-else class="todo">
                      <span v-if="site.counts.kev" class="tag tag-kev">Exploitée</span>
                      <span v-if="site.counts.urgent" class="tag tag-critical">
                        {{ plural(site.counts.urgent, 'urgente', 'urgentes') }}
                      </span>
                      <span v-if="site.counts.lifecycle" class="tag tag-warning">Fin de support</span>
                      <span v-if="site.counts.medium" class="tag tag-warning">{{ plural(site.counts.medium, 'moyenne', 'moyennes') }}</span>
                      <span v-if="site.counts.low" class="tag">{{ plural(site.counts.low, 'faible', 'faibles') }}</span>
                      <span v-if="site.counts.unknown" class="tag tag-unknown">
                        {{ site.counts.unknown }} à sévérité non publiée
                      </span>
                      <span v-if="site.counts.waiting" class="subtle small" title="Failles connues sans correctif publié : surveillées">
                        {{ site.counts.waiting }} en attente de correctif
                      </span>
                    </span>
                  </template>
                </td>
                <td class="num subtle small hide-sm">{{ fromNow(site.lastScan?.at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <p v-if="!clients.length" class="muted filtered-empty">Aucun site dans cette catégorie.</p>
    </template>
  </template>
</template>

<style scoped>
.scan-error {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  max-width: 36ch;
  overflow-wrap: anywhere;
}
.head {
  display: flex;
  align-items: baseline;
  gap: 16px;
  flex-wrap: wrap;
}
.actions {
  display: flex;
  gap: 10px;
  align-self: center;
  margin-left: auto;
}
.client-filter {
  margin-top: 8px;
}
.client-name {
  color: var(--text);
  font-weight: 600;
}
.stats {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  margin-top: 24px;
  overflow: hidden;
}
.stat {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 18px 20px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}
.stat + .stat {
  border-left: 1px solid var(--border);
}
.stat:hover:not(:disabled) {
  background: var(--surface-2);
}
.stat:disabled {
  cursor: default;
}
.stat:disabled .stat-value {
  color: var(--text-4);
}
.stat[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 2px;
  background: var(--accent);
}
.stat:focus-visible {
  outline-offset: -2px;
}
.host {
  max-width: 260px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.filtered-empty {
  margin-top: 32px;
}
.stat-label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-3);
  font-size: 12.5px;
  font-weight: 500;
}
.stat-value {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.1;
}
.stat-value.critical {
  color: var(--critical);
}
.client {
  margin-top: 40px;
}
.client-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}
/* Largeurs fixes : les colonnes restent alignées d'un client à l'autre, quel que soit le contenu. */
.table-wrap .table {
  table-layout: fixed;
  min-width: 860px;
}
.col-state {
  width: 120px;
}
.col-site {
  width: 22%;
}
.col-stack {
  width: 120px;
}
.col-components {
  width: 140px;
}
.col-http {
  width: 76px;
}
.col-perf {
  width: 76px;
}
.col-scan {
  width: 120px;
}
.site-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.site-name:hover {
  color: var(--accent);
}
.stack,
.todo {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}
.empty {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 24px;
  padding: 32px;
}
@media (max-width: 720px) {
  .table-wrap .table {
    min-width: 0;
  }
  .col-site {
    width: 50%;
  }
  .stats {
    grid-template-columns: repeat(2, 1fr);
  }
  .stat:first-child {
    grid-column: 1 / -1;
  }
  .stat:nth-child(2),
  .stat:nth-child(4) {
    border-left: 0;
  }
  .stat:nth-child(n + 2) {
    border-top: 1px solid var(--border);
  }
  .host {
    max-width: 150px;
  }
}
</style>
