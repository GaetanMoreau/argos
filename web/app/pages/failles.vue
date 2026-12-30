<script setup lang="ts">
import { ExternalLink, Search, SlidersHorizontal, X } from 'lucide-vue-next';
import type { listFindings } from '../../../src/core/queries.ts';
import { isMalicious } from '../../../src/core/priority.ts';

useHead({ title: 'Failles · Argos' });

type Finding = ReturnType<typeof listFindings>[number];
type Tab = 'open' | 'waiting' | 'ignored' | 'fixed';

// Tous les statuts sont chargés d'un coup : onglets, compteurs et filtres se calculent ici.
const { data: findings, status: loading, refresh } = await useFetch('/api/findings', { query: { status: 'all' } });
const { data: overview } = await useFetch('/api/overview');

// Filtres dans l'URL (?status=, ?severity=, ?site=, ?dev=1) : une vue filtrée peut être rouverte telle quelle.
const route = useRoute();
const router = useRouter();
const TABS: { value: Tab; label: string }[] = [
  { value: 'open', label: 'À traiter' },
  { value: 'waiting', label: 'En attente de correctif' },
  { value: 'ignored', label: 'Ignorées' },
  { value: 'fixed', label: 'Corrigées' },
];
/** Seuils de sévérité ; une sévérité non publiée compte comme moyenne : elle n'est jamais écartée comme faible. */
const SEVERITY_FLOORS = { critical: 'critique', high: 'élevée+', medium: 'moyenne+' } as const;
const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, unknown: 2, low: 1 };
const FLOOR_LABELS = { critical: 'Critique', high: 'Élevée et plus', medium: 'Moyenne et plus' } as const;
type Floor = keyof typeof SEVERITY_FLOORS;

const tab = computed<Tab>(() => (TABS.some((t) => t.value === route.query.status) ? (route.query.status as Tab) : 'open'));
const floor = computed<Floor | null>(() => (route.query.severity as string) in SEVERITY_FLOORS ? (route.query.severity as Floor) : null);
const sites = computed(() =>
  (overview.value?.clients ?? []).map((c) => ({ name: c.name, sites: c.sites.map((s) => ({ id: s.id, name: s.name })) })),
);
const siteFilter = computed(() => {
  const id = Number(route.query.site);
  return sites.value.flatMap((c) => c.sites).find((s) => s.id === id) ?? null;
});
const showDev = computed(() => route.query.dev === '1');
const tablist = ref<HTMLElement>();
onMounted(() => revealSelectedTab(tablist.value));
watch(tab, () => nextTick(() => revealSelectedTab(tablist.value)));
const setQuery = (key: 'status' | 'severity' | 'site' | 'dev', value?: string) =>
  router.replace({ query: { ...route.query, [key]: value } });

// Recherche libre, sans accents ni majuscules ; Retour arrière dans un champ vide retire la dernière étiquette.
const search = ref('');
const searchInput = ref<HTMLInputElement>();
function removeLastFilter() {
  if (search.value) return;
  if (siteFilter.value) setQuery('site');
  else if (floor.value) setQuery('severity');
}

// Menu « Filtrer » : se referme au clic à l'extérieur et avec Échap.
const menuOpen = ref(false);
const menu = ref<HTMLElement>();
function closeMenu(event: Event) {
  if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.value?.contains(event.target as Node)) menuOpen.value = false;
}
onMounted(() => {
  document.addEventListener('click', closeMenu);
  document.addEventListener('keydown', closeMenu);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', closeMenu);
  document.removeEventListener('keydown', closeMenu);
});

const tabOf = (f: Finding): Tab => (f.status === 'open' ? (f.priority === 'waiting' ? 'waiting' : 'open') : f.status);
const filtered = computed(() => {
  const needle = fold(search.value.trim());
  return (findings.value ?? []).filter(
    (f) =>
      // Un paquet malveillant reste visible même en dépendance de dev.
      (showDev.value || !f.isDev || f.priority === 'urgent') &&
      (!floor.value || (SEVERITY_RANK[f.severity] ?? 0) >= SEVERITY_RANK[floor.value]!) &&
      (!siteFilter.value || f.siteId === siteFilter.value.id) &&
      (!needle ||
        fold(`${f.component} ${f.vulnId} ${f.aliases.join(' ')} ${f.summary ?? ''} ${f.siteName} ${f.clientName}`).includes(needle)),
  );
});
const counts = computed(() =>
  Object.fromEntries(TABS.map((t) => [t.value, filtered.value.filter((f) => tabOf(f) === t.value).length])) as Record<Tab, number>,
);

/** Exploitées et malveillantes d'abord, puis par priorité, puis par probabilité d'exploitation (EPSS). */
const PRIORITY_RANK: Record<string, number> = { urgent: 1, action: 2, info: 3, waiting: 4, dev: 5 };
const rankOf = (f: Finding) => (f.isKev || isMalicious(f.vulnId, f.aliases) ? 0 : (PRIORITY_RANK[f.priority] ?? 9));
const rows = computed(() =>
  filtered.value
    .filter((f) => tabOf(f) === tab.value)
    .sort((a, b) =>
      tab.value === 'fixed'
        ? b.lastSeenAt.localeCompare(a.lastSeenAt)
        : rankOf(a) - rankOf(b) || (b.epss ?? -1) - (a.epss ?? -1),
    ),
);
const siteCount = computed(() => new Set(rows.value.map((f) => f.siteId)).size);
const summary = computed(() => {
  const n = rows.value.length;
  const what = {
    open: n > 1 ? 'failles à traiter' : 'faille à traiter',
    waiting: n > 1 ? 'failles en attente de correctif' : 'faille en attente de correctif',
    ignored: n > 1 ? 'failles ignorées' : 'faille ignorée',
    fixed: n > 1 ? 'failles corrigées' : 'faille corrigée',
  }[tab.value];
  if (!n) return `Aucune ${what.replace(/^failles? /, 'faille ')}`;
  const order = tab.value === 'fixed' ? 'les plus récentes d’abord' : 'triées par priorité, puis par probabilité d’exploitation';
  return `${n} ${what} sur ${plural(siteCount.value, 'site', 'sites')} · ${order}`;
});

const SEVERITY_TONES: Record<string, string> = {
  critical: 'tag-critical',
  high: 'tag-critical',
  medium: 'tag-warning',
  low: '',
  unknown: 'tag-unrated',
};
/** Ce que la faille demande de faire ; en attente de correctif, c'est sa sévérité qui la distingue. */
function priorityTag(f: Finding) {
  if (isMalicious(f.vulnId, f.aliases)) return { label: 'Malveillant', tone: 'tag-kev' };
  if (f.isKev) return { label: 'Exploitée', tone: 'tag-kev' };
  if (f.priority === 'dev') return { label: 'Dev', tone: '' };
  if (f.priority === 'waiting') return { label: SEVERITY_LABELS[f.severity] ?? f.severity, tone: SEVERITY_TONES[f.severity] ?? '' };
  if (f.priority === 'urgent') return { label: 'Urgent', tone: 'tag-critical' };
  if (f.priority === 'action') {
    return f.severity === 'unknown' ? { label: SEVERITY_LABELS.unknown, tone: 'tag-unrated' } : { label: 'À planifier', tone: 'tag-warning' };
  }
  return { label: 'Faible', tone: '' };
}

const editing = ref<number | null>(null);
async function ignored() {
  editing.value = null;
  await refresh();
}
const { reactivating, reactivate } = useReactivate(refresh);

const EMPTY: Record<Tab, string> = {
  open: 'Aucune faille à traiter. Le scan quotidien vous préviendra si cela change.',
  waiting: 'Aucune faille sans correctif publié.',
  ignored: 'Aucune faille ignorée.',
  fixed: 'Aucune faille corrigée pour l’instant.',
};
</script>

<template>
  <div class="failles">
    <header>
      <h1>Failles</h1>
      <p v-if="findings" class="muted summary">{{ summary }}</p>
    </header>

    <div class="toolbar">
      <div ref="tablist" class="tabs" role="tablist" aria-label="Statut des failles" @keydown="onTablistKeydown">
        <button
          v-for="t in TABS"
          :id="`failles-tab-${t.value}`"
          :key="t.value"
          type="button"
          role="tab"
          class="pill"
          :aria-selected="tab === t.value"
          :tabindex="tab === t.value ? 0 : -1"
          @click="setQuery('status', t.value === 'open' ? undefined : t.value)"
        >
          {{ t.label }} <span class="pill-count">{{ counts[t.value] }}</span>
        </button>
      </div>
      <div class="searchbar" role="search" @click.self="searchInput?.focus()">
        <Search :size="16" aria-hidden="true" @click="searchInput?.focus()" />
        <span v-if="floor" class="chip">
          <span class="chip-key">sévérité:</span>{{ SEVERITY_FLOORS[floor] }}
          <button aria-label="Retirer le filtre de sévérité" @click="setQuery('severity')"><X :size="12" aria-hidden="true" /></button>
        </span>
        <span v-if="siteFilter" class="chip">
          <span class="chip-key">site:</span>{{ siteFilter.name }}
          <button aria-label="Retirer le filtre de site" @click="setQuery('site')"><X :size="12" aria-hidden="true" /></button>
        </span>
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          aria-label="Filtrer les failles"
          placeholder="Composant, CVE, site, client…"
          @keydown.backspace="removeLastFilter"
        />
      </div>
      <div ref="menu" class="filter-menu">
        <button class="btn" :aria-expanded="menuOpen" aria-controls="filter-options" @click="menuOpen = !menuOpen">
          <SlidersHorizontal :size="16" aria-hidden="true" />
          Filtrer
        </button>
        <div v-if="menuOpen" id="filter-options" class="panel menu-pop">
          <p class="menu-title">Sévérité minimale</p>
          <div class="menu-options">
            <button
              v-for="(label, key) in FLOOR_LABELS"
              :key="key"
              class="pill"
              :aria-pressed="floor === key"
              @click="setQuery('severity', floor === key ? undefined : key)"
            >
              {{ label }}
            </button>
          </div>
          <label for="site-filter" class="menu-title">Site</label>
          <select
            id="site-filter"
            class="select"
            :value="siteFilter?.id ?? ''"
            @change="setQuery('site', ($event.target as HTMLSelectElement).value || undefined)"
          >
            <option value="">Tous les sites</option>
            <optgroup v-for="c in sites" :key="c.name" :label="c.name">
              <option v-for="s in c.sites" :key="s.id" :value="s.id">{{ s.name }}</option>
            </optgroup>
          </select>
        </div>
      </div>
    </div>

    <label class="check small muted">
      <input type="checkbox" :checked="showDev" @change="setQuery('dev', showDev ? undefined : '1')" />
      Inclure les dépendances de dev
    </label>

    <!-- Le panneau de l'onglet : la liste du statut choisi (recherche et filtres valent pour tous les onglets). -->
    <div role="tabpanel" :aria-labelledby="`failles-tab-${tab}`">
      <div v-if="loading === 'pending' && !findings" class="panel loading">
        <div v-for="i in 5" :key="i" class="skeleton" />
      </div>
      <div
        v-else-if="rows.length"
        class="panel table-wrap"
        :class="{ refreshing: loading === 'pending' }"
        tabindex="0"
        role="region"
        aria-labelledby="findings-caption"
      >
        <table class="table">
          <caption id="findings-caption" class="sr-only">Failles : {{ TABS.find((t) => t.value === tab)?.label }}</caption>
          <thead>
            <tr>
              <th scope="col">Priorité</th>
              <th scope="col">Faille</th>
              <th scope="col">Composant</th>
              <th scope="col">Site</th>
              <th scope="col" class="num">EPSS</th>
              <th scope="col" class="num">{{ tab === 'fixed' ? 'Corrigée' : 'Vue' }}</th>
              <th scope="col"><span class="sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="f in rows" :key="f.id">
              <tr :class="{ dim: f.status !== 'open', editing: editing === f.id }">
                <td><span class="tag priority" :class="priorityTag(f).tone">{{ priorityTag(f).label }}</span></td>
                <td class="finding">
                  <p class="finding-summary">{{ f.summary ?? f.vulnId }}</p>
                  <p class="meta dot-list small subtle">
                    <a v-if="f.url" :href="f.url" target="_blank" rel="noopener" class="link mono">
                      {{ f.vulnId }} <ExternalLink :size="11" aria-hidden="true" />
                    </a>
                    <span v-else class="mono">{{ f.vulnId }}</span>
                    <span v-if="f.isKev">CISA KEV</span>
                  </p>
                  <p v-if="f.status === 'ignored' && f.note" class="note small">« {{ f.note }} »</p>
                </td>
                <td>
                  <span class="comp-name">{{ f.component }}</span>
                  <span v-if="f.isDev" class="tag dev">dev</span>
                  <div class="mono subtle">
                    {{ f.version }}<template v-if="f.fixedIn"> → {{ f.fixedIn }}</template>
                  </div>
                </td>
                <td>
                  <NuxtLink :to="`/sites/${f.siteId}`" class="site">{{ f.siteName }}</NuxtLink>
                  <div class="small subtle">{{ f.clientName }}</div>
                </td>
                <td class="num">
                  <span
                    v-if="f.epss != null"
                    :class="{ 'epss-high': isNotableEpss(f.epss) }"
                    :title="epssTitle(f.epss, f.epssPercentile)"
                  >
                    {{ formatEpss(f.epss) }}
                  </span>
                  <span v-else class="subtle">—</span>
                </td>
                <td class="num muted nowrap">{{ fromNow(tab === 'fixed' ? f.lastSeenAt : f.firstSeenAt) }}</td>
                <td class="action">
                  <button
                    v-if="f.status === 'open' && editing !== f.id"
                    class="btn btn-ghost btn-sm"
                    @click="editing = f.id"
                  >
                    Ignorer
                  </button>
                  <button
                    v-else-if="f.status === 'ignored'"
                    class="btn btn-sm"
                    :disabled="reactivating"
                    @click="reactivate(f.id)"
                  >
                    Réactiver
                  </button>
                </td>
              </tr>
              <tr v-if="editing === f.id" class="form-row">
                <td colspan="7">
                  <IgnoreForm :finding-id="f.id" @saved="ignored" @cancel="editing = null" />
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div v-else class="panel notice">
        <h2>Rien ici</h2>
        <p class="muted">{{ floor || siteFilter || search.trim() ? 'Aucune faille ne correspond à ces filtres.' : EMPTY[tab] }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.failles {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.summary {
  margin-top: 6px;
  font-size: 0.84375rem;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.searchbar {
  flex: 1 1 300px;
}
.filter-menu {
  position: relative;
}
.menu-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 320px;
  padding: 16px;
  box-shadow: 0 12px 32px color-mix(in srgb, var(--text) 12%, transparent);
}
.menu-title {
  color: var(--text-4);
  font-size: 0.75rem;
}
.menu-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}
.menu-options .pill {
  min-block-size: 2rem;
  padding: 0 12px;
  font-size: 0.8125rem;
}
.check {
  align-self: flex-start;
}
.loading {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
}
.loading .skeleton {
  height: 44px;
}
.table {
  min-width: 920px;
}
.table td {
  vertical-align: top;
}
.priority {
  justify-content: center;
  min-width: 112px;
}
.finding {
  max-width: 420px;
}
.finding-summary {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.meta {
  margin-top: 2px;
}
.meta a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.note {
  margin-top: 4px;
}
.comp-name {
  font-weight: 600;
}
.epss-high {
  color: var(--critical);
  font-weight: 700;
}
.dev {
  margin-left: 6px;
}
.site:hover {
  color: var(--accent);
}
.action {
  text-align: right;
}
.dim .priority,
.dim .finding-summary {
  opacity: 0.6;
}
.editing td {
  border-bottom: 0;
}
.form-row td {
  padding-top: 0;
}
.form-row :deep(.ignore-form) {
  max-width: 640px;
  margin: 0 0 6px auto;
}
.refreshing {
  opacity: 0.6;
  transition: opacity 150ms ease;
}
</style>
