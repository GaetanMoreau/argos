<script setup lang="ts">
import { Loader2, RefreshCw, Search } from 'lucide-vue-next';
import { updateLag } from '../../../../../src/core/version.ts';
import { versionGaps } from '../../../../../src/core/web/wp-version-gaps.ts';

const route = useRoute();
const id = computed(() => Number(route.params.id));
const { data, error, refresh } = await useFetch(() => `/api/sites/${id.value}`);
const { data: system } = await useFetch('/api/system', { key: 'system' });
const { running, run } = useScan();
const demo = Boolean(useRuntimeConfig().public.demo);

// PageSpeed tourne en arrière-plan côté serveur : tant qu'il est en cours, on interroge son état toutes les 3 s.
const perfRunning = computed(() => data.value?.pagespeed?.status === 'running');
let perfPoll: ReturnType<typeof setInterval> | undefined;
watch(
  perfRunning,
  (isRunning) => {
    clearInterval(perfPoll);
    if (!isRunning || !import.meta.client) return;
    perfPoll = setInterval(async () => {
      const view = await $fetch(`/api/sites/${id.value}/pagespeed`).catch(() => null);
      if (view?.status !== 'running') await refresh();
    }, 3000);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearInterval(perfPoll));

useHead({ title: () => `${data.value?.site.name ?? 'Site'} · Argos` });

type Tab = 'todo' | 'components' | 'http' | 'perf' | 'history';
const tab = computed<Tab>(() =>
  ['components', 'http', 'perf', 'history'].includes(route.query.tab as string) ? (route.query.tab as Tab) : 'todo',
);
const setTab = (t: Tab) => navigateTo({ query: t === 'todo' ? {} : { tab: t } }, { replace: true });
const tablist = ref<HTMLElement>();
onMounted(() => revealSelectedTab(tablist.value));
watch(tab, () => nextTick(() => revealSelectedTab(tablist.value)));
/** Attributs d'un onglet : seul l'onglet choisi entre dans l'ordre de tabulation, les flèches mènent aux autres. */
const tabAttrs = (t: Tab) => ({
  id: `tab-${t}`,
  type: 'button' as const,
  role: 'tab',
  'aria-selected': tab.value === t,
  tabindex: tab.value === t ? 0 : -1,
});

/** La techno détectée, avec la version de la copie locale quand Argos la connaît (« WordPress 6.8.2 »). */
const stackTags = computed(() =>
  data.value
    ? stackLabels(data.value.site.stack, data.value.site.framework).map((label) =>
        [label, data.value!.localVersions[label.toLowerCase()]].filter(Boolean).join(' '),
      )
    : [],
);
const lastScan = computed(() => data.value?.scans[0]);

const showDev = ref(false);
const open = computed(
  () => data.value?.findings.filter((f) => f.status === 'open' && f.priority !== 'waiting' && (showDev.value || !f.isDev)) ?? [],
);
// Sans correctif publié : rien à faire pour l'instant, surveillées au second plan.
const waiting = computed(() => data.value?.findings.filter((f) => f.status === 'open' && f.priority === 'waiting') ?? []);
const toHandle = computed(() => (data.value ? data.value.counts.urgent + data.value.counts.action + data.value.counts.info : 0));
const devCount = computed(() => data.value?.findings.filter((f) => f.status === 'open' && f.isDev).length ?? 0);
const ignored = computed(() => data.value?.findings.filter((f) => f.status === 'ignored') ?? []);
const fixed = computed(() => data.value?.findings.filter((f) => f.status === 'fixed') ?? []);

// Composants : portée (directes ou toutes), recherche et un filtre rapide.
const search = ref('');
const compScope = ref<'direct' | 'all'>('direct');
const compFilter = ref<'updates' | 'untracked' | null>(null);
const toggleFilter = (f: 'updates' | 'untracked') => (compFilter.value = compFilter.value === f ? null : f);
const LAG_LABELS = { major: 'majeure', minor: 'mineure', patch: 'correctif' } as const;
const LAG_RANK = { major: 3, minor: 2, patch: 1 } as const;
/** Plugins dont la version annoncée en ligne (readme.txt) diffère de la copie locale : indication seulement. */
const onlineVersions = computed(() => {
  const report = data.value?.http?.wpPlugins;
  return new Map(report ? versionGaps(report).map((p) => [p.slug, p.production]) : []);
});

const directComponents = computed(() => (data.value?.components ?? []).filter((c) => c.direct));
const scoped = computed(() => (compScope.value === 'all' ? (data.value?.components ?? []) : directComponents.value));
const updatesCount = computed(() => scoped.value.filter((c) => updateLag(c.version, c.latest)).length);
const untrackedCount = computed(() => scoped.value.filter((c) => c.untracked).length);

/** Failles ouvertes par composant ; les fins de support (`EOL-…`) sont comptées à part. */
const openByComponent = computed(() => {
  const byKey = new Map<string, { vulns: number; eol: 'past' | 'soon' | null }>();
  for (const f of data.value?.findings ?? []) {
    if (f.status !== 'open') continue;
    const key = `${f.ecosystem}|${f.component}`;
    const entry = byKey.get(key) ?? { vulns: 0, eol: null };
    if (f.vulnId.startsWith('EOL-SOON-')) entry.eol ??= 'soon';
    else if (f.vulnId.startsWith('EOL-')) entry.eol = 'past';
    else entry.vulns++;
    byKey.set(key, entry);
  }
  return byKey;
});

type Component = NonNullable<typeof data.value>['components'][number];
/** État d'un composant, du plus grave au plus rassurant ; un composant non suivi passe avant « à jour ». */
function componentState(c: Component) {
  const found = openByComponent.value.get(`${c.ecosystem}|${c.name}`);
  if (found?.vulns) return { rank: 0, tone: 'tag-critical', label: found.vulns > 1 ? `${found.vulns} failles` : 'Faille' };
  if (found?.eol === 'past') return { rank: 1, tone: 'tag-warning', label: 'Fin de support' };
  if (found?.eol === 'soon') return { rank: 1, tone: 'tag-warning', label: 'Fin de support proche' };
  if (updateLag(c.version, c.latest)) return { rank: 2, tone: '', label: 'Mise à jour' };
  if (c.untracked) return { rank: 3, tone: 'tag-unknown', label: 'Non suivi' };
  if (c.latest) return { rank: 5, tone: 'tag-ok', label: 'À jour' };
  return { rank: 4, tone: null, label: null };
}

/** Précision sous le nom : origine de la version de PHP, version annoncée en ligne, absence des bases de failles. */
function componentNote(c: Component) {
  if (c.ecosystem === 'runtime' && c.name === 'php') return phpOrigin.value.text;
  const online = c.ecosystem === 'wp-plugin' ? onlineVersions.value.get(c.name) : undefined;
  if (online) return `en ligne : ${online} ?`;
  return c.untracked ? 'inconnu des bases de failles' : null;
}

const components = computed(() => {
  const q = search.value.trim().toLowerCase();
  return scoped.value
    .filter(
      (c) =>
        (compFilter.value !== 'updates' || updateLag(c.version, c.latest)) &&
        (compFilter.value !== 'untracked' || c.untracked) &&
        (!q || c.name.toLowerCase().includes(q)),
    )
    .map((c) => ({ ...c, lag: updateLag(c.version, c.latest), state: componentState(c), note: componentNote(c) }))
    .sort(
      (a, b) =>
        a.state.rank - b.state.rank ||
        (b.lag ? LAG_RANK[b.lag] : 0) - (a.lag ? LAG_RANK[a.lag] : 0) ||
        a.name.localeCompare(b.name),
    );
});
const showsOnlineVersion = computed(() => components.value.some((c) => c.note?.startsWith('en ligne')));

async function scanThis() {
  await run(id.value);
  await refresh();
}

// Scan en échec : l'erreur la plus courante est un dossier sans stack reconnue, qu'on remplace sur place.
const NO_STACK = 'Aucune stack reconnue dans ';
const movingError = ref<string | null>(null);
const moving = ref(false);
/** Chemin saisi pour remplacer le dossier ; null tant que le champ n'est pas ouvert. */
const newPath = ref<string | null>(null);
async function changeFolder() {
  if (!newPath.value?.trim()) return;
  moving.value = true;
  movingError.value = null;
  try {
    await $fetch(`/api/sites/${id.value}`, { method: 'PATCH', body: { path: newPath.value } });
    newPath.value = null;
    await scanThis();
  } catch (err: any) {
    movingError.value = err?.data?.statusMessage ?? 'Impossible de changer de dossier';
  } finally {
    moving.value = false;
  }
}

// Site injoignable au dernier contrôle (sans certificat lu : un certificat refusé se montre dans Sécurité en ligne).
const unreachable = computed(() => (data.value?.http?.error && !data.value.http.cert ? data.value.http : null));

// Les versions viennent de la copie locale : au-delà de 90 jours sans modification, elle a pu prendre du retard.
const STALE_COPY_DAYS = 90;
const copyAge = computed(() => {
  const at = data.value?.site.copyModifiedAt;
  const days = at ? Math.floor((Date.now() - Date.parse(at)) / 86_400_000) : 0;
  return days > STALE_COPY_DAYS ? days : null;
});

// Version de PHP : saisie > annoncée par la production > estimée d'après composer.json.
const showPhp = computed(() => Boolean(data.value?.php) || data.value?.site.stack.some((s) => s === 'kirby' || s === 'wordpress'));
const phpOrigin = computed(() => {
  const php = data.value?.php;
  if (!php) return { tone: 'subtle', text: 'PHP non annoncé par le serveur' };
  if (php.manual) {
    return php.source === 'manual' && php.version === php.manual
      ? { tone: 'subtle', text: 'version saisie à la main' }
      : { tone: 'subtle', text: 'version saisie, prise en compte au prochain scan' };
  }
  if (php.source === 'production') return { tone: 'subtle', text: 'version lue sur le serveur en ligne' };
  return { tone: 'warning-text', text: 'version estimée d’après composer.json' };
});
const editingPhp = ref(false);
const phpInput = ref('');
const savingPhp = ref(false);
const phpError = ref<string | null>(null);
function startPhpEdit() {
  phpInput.value = data.value?.php?.manual ?? '';
  phpError.value = null;
  editingPhp.value = true;
  nextTick(() => document.getElementById('php-version')?.focus());
}
async function savePhp() {
  savingPhp.value = true;
  phpError.value = null;
  try {
    await $fetch(`/api/sites/${id.value}`, { method: 'PATCH', body: { phpVersion: phpInput.value } });
    editingPhp.value = false;
    await run(id.value); // les fins de support PHP sont recalculées avec la bonne version
    await refresh();
  } catch (err: any) {
    phpError.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer';
  } finally {
    savingPhp.value = false;
  }
}

// Suppression : encart en bas de la fiche, remplacé sur place par la confirmation. Le focus va sur « Annuler »
// pour éviter une validation par réflexe, et revient sur « Supprimer… » si on annule.
const confirmingDelete = ref(false);
const deleting = ref(false);
const deleteError = ref<string | null>(null);
const deleteButton = ref<HTMLButtonElement | null>(null);
const cancelDeleteButton = ref<HTMLButtonElement | null>(null);
function askDelete() {
  confirmingDelete.value = true;
  deleteError.value = null;
  nextTick(() => cancelDeleteButton.value?.focus());
}
function cancelDelete() {
  confirmingDelete.value = false;
  nextTick(() => deleteButton.value?.focus());
}
async function removeSite() {
  deleting.value = true;
  deleteError.value = null;
  try {
    await $fetch(`/api/sites/${id.value}`, { method: 'DELETE' });
    await navigateTo('/');
  } catch (err: any) {
    deleteError.value = err?.data?.statusMessage ?? 'La suppression a échoué';
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div v-if="error" class="panel notice">
    <h1>{{ error.statusCode === 404 ? 'Ce site n’existe pas' : 'Erreur de chargement' }}</h1>
    <NuxtLink to="/" class="link">Retour au parc</NuxtLink>
  </div>

  <div v-else-if="data" class="site">
    <nav class="crumbs" aria-label="Fil d’Ariane">
      <ol>
        <li><NuxtLink to="/">Parc</NuxtLink></li>
        <li><NuxtLink :to="{ path: '/', query: { client: data.client.id } }">{{ data.client.name }}</NuxtLink></li>
      </ol>
    </nav>

    <header class="site-head">
      <div class="head-main">
        <div class="title">
          <h1>{{ data.site.name }}</h1>
          <span v-for="label in stackTags" :key="label" class="tag stack">{{ label }}</span>
        </div>
        <p class="indicators">
          <SiteIndicators :indicators="data.site.indicators" :counts="data.indicatorCounts" />
          <span v-if="data.counts.waiting && data.site.status !== 'unknown'" class="subtle">
            {{ data.counts.waiting }} en attente de correctif
          </span>
          <NuxtLink v-if="perfRunning" :to="{ query: { tab: 'perf' } }" class="perf-running">
            <Loader2 :size="13" class="spin" aria-hidden="true" />
            Analyse PageSpeed en cours
          </NuxtLink>
        </p>
      </div>
      <div class="head-actions">
        <NuxtLink :to="`/sites/${data.site.id}/rapport`" class="btn">Rapport client</NuxtLink>
        <a
          v-if="data.scans.some((s) => s.status === 'ok')"
          :href="`/api/sites/${data.site.id}/sbom`"
          class="btn"
          download
          title="Inventaire du dernier scan réussi, au format CycloneDX (JSON)"
        >
          SBOM
        </a>
        <button
          class="btn"
          :class="{ 'btn-primary': !demo }"
          :disabled="running || demo"
          :title="demo ? 'Démonstration : lecture seule' : undefined"
          @click="scanThis"
        >
          <RefreshCw v-if="running" :size="16" class="spin" aria-hidden="true" />
          {{ running ? 'Scan en cours…' : 'Scanner ce site' }}
        </button>
      </div>
    </header>

    <div v-if="lastScan?.status === 'error'" class="panel alert alert-critical" role="alert">
      <StatusDot status="critical" decorative />
      <div class="alert-body">
        <h2>Le dernier scan a échoué</h2>
        <p v-if="lastScan.error?.startsWith(NO_STACK)">
          {{ NO_STACK }}<span class="mono">{{ shortPath(lastScan.error.slice(NO_STACK.length)) }}</span>. Le dossier doit
          contenir WordPress, un composer.json ou un package.json avec son lockfile.
        </p>
        <p v-else class="scan-error">{{ lastScan.error || 'Erreur inconnue' }}</p>
        <p v-if="data.scans.some((s) => s.status === 'ok')" class="small muted">
          Les informations ci-dessous viennent du dernier scan réussi.
        </p>
        <p v-if="movingError" class="critical-text small" role="alert">{{ movingError }}</p>
        <form v-if="!demo && newPath !== null" class="alert-actions move-form" @submit.prevent="changeFolder">
          <input
            v-model="newPath"
            class="input mono"
            aria-label="Nouveau dossier du projet"
            :placeholder="system?.pathPlaceholder"
            autocomplete="off"
            spellcheck="false"
            required
          />
          <button class="btn btn-primary btn-sm" type="submit" :disabled="moving || running || !newPath.trim()">
            Enregistrer et scanner
          </button>
          <button class="btn btn-ghost btn-sm" type="button" @click="newPath = null">Annuler</button>
        </form>
        <div v-else-if="!demo" class="alert-actions">
          <button class="btn btn-sm" :disabled="moving || running" @click="newPath = data.site.path">Changer de dossier</button>
          <button class="btn btn-ghost btn-sm" :disabled="moving || running" @click="scanThis">Réessayer</button>
        </div>
      </div>
    </div>

    <div v-if="unreachable" class="panel alert alert-warning">
      <StatusDot status="warning" decorative />
      <div class="alert-body">
        <h2>Le site ne répond pas</h2>
        <p :title="unreachable.error ?? undefined">
          {{ displayUrl(unreachable.url) }} n’a pas répondu au dernier contrôle, {{ dayTime(unreachable.checkedAt) }}. Les
          alertes en ligne restent ouvertes jusqu’au prochain contrôle réussi<template v-if="lastScan?.status === 'ok'"
            >, l’analyse des dépendances a bien eu lieu</template
          >.
        </p>
      </div>
    </div>

    <div v-if="copyAge" class="panel alert">
      <StatusDot status="unknown" decorative />
      <div class="alert-body">
        <h2>Copie locale modifiée il y a {{ copyAge }} jours</h2>
        <p v-if="data.site.stack.includes('wordpress')">
          Les versions de WordPress et des extensions sont lues dans cette copie. Si le site a été mis à jour depuis
          l’administration, synchronisez la copie avant de vous fier aux résultats.
        </p>
        <p v-else>
          Les versions des composants sont lues dans cette copie. Si le site en ligne a été mis à jour depuis, synchronisez
          la copie avant de vous fier aux résultats.
        </p>
      </div>
    </div>

    <dl class="panel facts">
      <div>
        <dt>URL</dt>
        <dd class="cut">
          <a v-if="data.site.url" :href="data.site.url" target="_blank" rel="noopener" class="url">
            {{ displayUrl(data.site.url) }}
          </a>
          <span v-else class="subtle">Non renseignée</span>
        </dd>
      </div>
      <div>
        <dt>Dossier local</dt>
        <dd class="mono cut" :title="data.site.path">{{ shortPath(data.site.path) }}</dd>
      </div>
      <div>
        <dt>Hébergement</dt>
        <dd v-if="!editingPhp">
          <span v-if="data.site.hosting">{{ data.site.hosting }}</span>
          <span v-else-if="!showPhp" class="subtle">Non renseigné</span>
          <template v-if="showPhp">
            <template v-if="data.site.hosting">, </template>
            <span class="php-control">
              <span v-if="data.php?.version" :title="phpOrigin.text">PHP {{ data.php.manual ?? data.php.version }}</span>
              <span v-else class="subtle">PHP inconnu</span>
              <button class="inline-edit link small" @click="startPhpEdit">
                {{ data.php?.manual ? 'Modifier' : 'Corriger' }}
              </button>
            </span>
            <div v-if="data.php?.source !== 'production'" class="small" :class="phpOrigin.tone">{{ phpOrigin.text }}</div>
          </template>
        </dd>
        <dd v-else>
          <form class="php-form" @submit.prevent="savePhp">
            <input
              id="php-version"
              v-model="phpInput"
              class="input mono"
              placeholder="8.5"
              inputmode="decimal"
              aria-label="Version de PHP du serveur"
              @keydown.esc="editingPhp = false"
            />
            <button class="btn btn-primary btn-sm" type="submit" :disabled="savingPhp">OK</button>
          </form>
          <p class="small subtle">Vide : revenir à l’estimation.</p>
          <p v-if="phpError" class="critical-text small" role="alert">{{ phpError }}</p>
        </dd>
      </div>
      <div>
        <dt>Copie locale</dt>
        <dd>
          <span v-if="data.site.copyModifiedAt" :title="formatDate(data.site.copyModifiedAt)">
            modifiée {{ fromNow(data.site.copyModifiedAt) }}
          </span>
          <span v-else class="subtle">Dossier introuvable</span>
        </dd>
      </div>
      <div>
        <dt>Dernier scan</dt>
        <dd>
          <span v-if="lastScan" :class="{ 'critical-text': lastScan.status === 'error' }">
            {{ dayTime(lastScan.at) }}<template v-if="lastScan.status === 'error'">, en échec</template>
          </span>
          <span v-else class="subtle">Jamais</span>
        </dd>
      </div>
    </dl>

    <div ref="tablist" class="tabs" role="tablist" aria-label="Onglets du site" @keydown="onTablistKeydown">
      <button v-bind="tabAttrs('todo')" class="pill" @click="setTab('todo')">
        À traiter <span class="pill-count">{{ toHandle }}</span>
      </button>
      <button v-bind="tabAttrs('components')" class="pill" @click="setTab('components')">
        Composants <span class="pill-count">{{ directComponents.length }}</span>
      </button>
      <button v-bind="tabAttrs('http')" class="pill" @click="setTab('http')">
        Sécurité en ligne
        <span v-if="data.http?.grade" class="pill-count" :title="`Note des en-têtes de sécurité : ${data.http.grade}`">
          {{ data.http.grade }}
        </span>
      </button>
      <button v-bind="tabAttrs('perf')" class="pill" @click="setTab('perf')">
        Performance
        <Loader2 v-if="perfRunning" :size="13" class="spin" role="img" aria-label="Analyse en cours" />
        <span v-else-if="data.pagespeed?.result" class="pill-count">{{ data.pagespeed.result.scores.performance }}</span>
      </button>
      <button v-bind="tabAttrs('history')" class="pill" @click="setTab('history')">Historique</button>
    </div>

    <section v-if="tab === 'todo'" role="tabpanel" aria-labelledby="tab-todo" tabindex="0" class="tab-panel">
      <label v-if="devCount" class="check small muted">
        <input v-model="showDev" type="checkbox" />
        Inclure les dépendances de dev ({{ devCount }})
      </label>
      <FindingList v-if="open.length" :findings="open" @changed="refresh" />
      <div v-else class="panel notice">
        <h2>Rien à traiter</h2>
        <p class="muted">
          {{
            data.site.status === 'unknown'
              ? 'Lancez un scan pour inventorier ce site.'
              : waiting.length
                ? 'Aucune faille à corriger pour l’instant. Celles sans correctif publié sont surveillées ci-dessous : le scan quotidien vous préviendra quand un correctif paraîtra.'
                : 'Aucune faille ouverte sur les composants suivis. Le scan quotidien vous préviendra si cela change.'
          }}
        </p>
      </div>

      <div v-if="waiting.length || ignored.length || fixed.length" class="more">
        <details v-if="waiting.length">
          <summary>En attente de correctif ({{ waiting.length }})</summary>
          <p class="small muted waiting-help">
            Failles connues pour lesquelles aucune version corrigée n’est publiée : rien à faire pour l’instant. Argos les
            surveille et vous préviendra dès qu’un correctif paraîtra.
          </p>
          <FindingList :findings="waiting" @changed="refresh" />
        </details>
        <details v-if="ignored.length">
          <summary>Ignorées ({{ ignored.length }})</summary>
          <FindingList :findings="ignored" @changed="refresh" />
        </details>
        <details v-if="fixed.length">
          <summary>Corrigées ces 90 derniers jours ({{ fixed.length }})</summary>
          <FindingList :findings="fixed" />
        </details>
      </div>
    </section>

    <section v-else-if="tab === 'components'" role="tabpanel" aria-labelledby="tab-components" class="tab-panel">
      <div class="toolbar">
        <div class="segmented" role="radiogroup" aria-label="Portée">
          <label>
            <input v-model="compScope" type="radio" name="comp-scope" value="direct" />
            <span>Directes · {{ directComponents.length }}</span>
          </label>
          <label>
            <input v-model="compScope" type="radio" name="comp-scope" value="all" />
            <span>Toutes · {{ data.components.length }}</span>
          </label>
        </div>
        <label class="searchbar">
          <Search :size="16" aria-hidden="true" />
          <input v-model="search" type="search" placeholder="Chercher un composant" aria-label="Chercher un composant" />
        </label>
        <button
          v-if="updatesCount || compFilter === 'updates'"
          class="pill"
          :aria-pressed="compFilter === 'updates'"
          @click="toggleFilter('updates')"
        >
          À mettre à jour · {{ updatesCount }}
        </button>
        <button
          v-if="untrackedCount || compFilter === 'untracked'"
          class="pill pill-dashed"
          :aria-pressed="compFilter === 'untracked'"
          title="Inconnus des bases de failles : ni sains ni vulnérables, à vérifier à la main"
          @click="toggleFilter('untracked')"
        >
          Non suivis · {{ untrackedCount }}
        </button>
      </div>
      <div class="panel table-wrap" tabindex="0" role="region" aria-labelledby="components-caption">
        <table class="table components">
          <caption id="components-caption" class="sr-only">Composants du site</caption>
          <thead>
            <tr>
              <th scope="col">Composant</th>
              <th scope="col">Type</th>
              <th scope="col">Installée</th>
              <th scope="col">Dernière</th>
              <th scope="col">Retard</th>
              <th scope="col">État</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in components" :key="`${c.ecosystem}|${c.name}|${c.version}`">
              <td>
                <span class="comp-name">{{ c.name }}</span>
                <span v-if="c.isDev" class="tag">dev</span>
                <div v-if="c.note" class="small subtle">{{ c.note }}</div>
              </td>
              <td class="muted">{{ ECOSYSTEM_LABELS[c.ecosystem] ?? c.ecosystem }}</td>
              <td class="mono">{{ c.version }}</td>
              <td class="mono" :class="c.lag ? 'latest' : 'subtle'">
                <span v-if="c.latest">{{ c.latest }}</span>
                <span v-else-if="c.direct" title="Version introuvable sur npm, Packagist ou wordpress.org">inconnue</span>
              </td>
              <td class="muted">{{ c.lag ? LAG_LABELS[c.lag] : '' }}</td>
              <td>
                <span v-if="c.state.label" class="tag" :class="c.state.tone">{{ c.state.label }}</span>
              </td>
            </tr>
            <tr v-if="!components.length">
              <td colspan="6" class="muted empty-row">Aucun composant ne correspond.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="showsOnlineVersion" class="small muted foot">
        « en ligne : … ? » : version annoncée par le readme.txt public de l’extension. C’est une indication, les failles
        restent calculées sur la copie locale.
      </p>
    </section>

    <section v-else-if="tab === 'perf'" role="tabpanel" aria-labelledby="tab-perf" class="tab-panel">
      <PageSpeedPanel :site-id="data.site.id" :url="data.site.url" :view="data.pagespeed" @changed="refresh" />
    </section>
    <section v-else-if="tab === 'http'" role="tabpanel" aria-labelledby="tab-http" class="tab-panel">
      <HttpSecurity
        :site-id="data.site.id"
        :url="data.site.url"
        :report="data.http"
        :local-versions="data.localVersions"
        :dkim-selector="data.site.dkimSelector"
        @changed="refresh"
      />
    </section>

    <section v-else role="tabpanel" aria-labelledby="tab-history" class="tab-panel">
      <div class="panel table-wrap" tabindex="0" role="region" aria-labelledby="history-caption">
        <table class="table history">
          <caption id="history-caption" class="sr-only">Historique des scans</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Résultat</th>
              <th scope="col" class="num">Nouveaux</th>
              <th scope="col" class="num">Corrigés</th>
              <th scope="col">HTTP</th>
              <th scope="col">Détail</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in data.scans" :key="s.id">
              <td class="date">{{ formatDate(s.at, 'short') }}</td>
              <td>
                <span class="result">
                  <Loader2 v-if="s.status === 'running'" :size="13" class="spin" aria-hidden="true" />
                  <StatusDot v-else :status="s.status === 'ok' ? 'ok' : 'critical'" decorative />
                  <span v-if="s.status === 'ok'">Terminé</span>
                  <span v-else-if="s.status === 'running'">En cours</span>
                  <span v-else class="critical-text">Erreur</span>
                </span>
              </td>
              <td class="num">
                <span v-if="s.opened == null" class="subtle">—</span>
                <span v-else :class="s.opened ? 'critical-text strong' : 'subtle'">{{ s.opened }}</span>
              </td>
              <td class="num">
                <span v-if="s.fixed == null" class="subtle">—</span>
                <span v-else :class="s.fixed ? 'ok-text strong' : 'subtle'">{{ s.fixed }}</span>
              </td>
              <td>
                <span v-if="s.httpGrade">{{ s.httpGrade }}</span>
                <span v-else class="subtle">—</span>
              </td>
              <td class="detail">{{ s.error }}</td>
            </tr>
            <tr v-if="!data.scans.length">
              <td colspan="6" class="muted empty-row">Ce site n’a jamais été scanné.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="small muted foot">Un scan en erreur ne marque aucune faille comme corrigée.</p>
    </section>

    <div v-if="!demo && confirmingDelete" class="panel confirm" role="alertdialog" aria-labelledby="confirm-title">
      <h2 id="confirm-title">Supprimer « {{ data.site.name }} » ?</h2>
      <p class="confirm-text">
        Ses scans, failles et inventaire seront effacés d’Argos. Le client {{ data.client.name }} et les fichiers du
        projet sont conservés : le site pourra être ajouté à nouveau.
      </p>
      <p v-if="deleteError" class="critical-text small" role="alert">{{ deleteError }}</p>
      <div class="confirm-actions">
        <button ref="cancelDeleteButton" class="btn" @click="cancelDelete">Annuler</button>
        <button class="btn btn-danger" :disabled="deleting" @click="removeSite">
          {{ deleting ? 'Suppression…' : 'Supprimer définitivement' }}
        </button>
      </div>
    </div>
    <section v-else-if="!demo" class="panel removal" aria-labelledby="removal-title">
      <div class="removal-text">
        <h2 id="removal-title" class="panel-title">Supprimer ce site d’Argos</h2>
        <p class="small muted">Les fichiers du projet sur cet ordinateur ne sont pas touchés.</p>
      </div>
      <button ref="deleteButton" class="btn btn-ghost delete" @click="askDelete">Supprimer…</button>
    </section>
  </div>
</template>

<style scoped>
.site {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.site-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 16px;
}
.head-main {
  display: flex;
  flex: 1 1 420px;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.stack {
  min-block-size: 1.5rem;
  padding: 0 10px;
  font-size: 0.78125rem;
  font-weight: 400;
}
.indicators {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
  color: var(--text-2);
  font-size: 0.84375rem;
}
.perf-running {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--accent);
}
.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* Encart de suppression en bas de la fiche ; la confirmation prend sa place, bordée de corail. */
.removal {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 18px 20px;
}
.removal-text {
  display: flex;
  flex: 1 1 300px;
  flex-direction: column;
  gap: 2px;
}
.delete {
  color: var(--critical);
  font-weight: 600;
}
.confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 22px 24px;
  border-color: var(--critical);
}
.confirm-text {
  max-width: 72ch;
  color: var(--text-2);
}
.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
/* Encarts d'état sous l'en-tête : scan en échec, site injoignable, copie locale ancienne. */
.alert {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 18px 20px;
}
.alert-critical {
  border-color: color-mix(in srgb, var(--critical) 40%, transparent);
}
.alert-warning {
  border-color: color-mix(in srgb, var(--warning) 40%, transparent);
}
.alert > .dot {
  margin-top: 6px;
}
.alert-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.alert-body h2 {
  font-size: 0.875rem;
  letter-spacing: 0;
}
.alert-body p {
  max-width: 90ch;
  font-size: 0.84375rem;
}
.alert-body p:not(.small) {
  color: var(--text-2);
}
.alert-body p.small {
  font-size: 0.78125rem;
}
.alert-body .mono {
  font-size: 0.78125rem;
}
.scan-error {
  overflow-wrap: anywhere;
}
.alert-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}
.move-form {
  flex-wrap: wrap;
  align-items: center;
}
.move-form .input {
  flex: 1 1 280px;
  min-width: 0;
}
.facts {
  grid-auto-flow: row;
  grid-template-columns: repeat(auto-fit, minmax(min(10.625rem, 100%), 1fr));
}
.facts dd {
  font-size: 0.875rem;
}
.cut {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.url {
  color: var(--accent);
}
.url:hover {
  text-decoration: underline;
}
.inline-edit {
  flex: none;
}
.php-control {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
}
.php-form {
  display: flex;
  gap: 6px;
}
.php-form .input {
  width: 90px;
  min-block-size: 2rem;
}
.tab-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tab-panel > .check {
  align-self: flex-start;
}
.more {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.more summary {
  width: fit-content;
  padding: 6px 0;
  color: var(--text-2);
  cursor: pointer;
}
.more summary:hover {
  color: var(--text);
}
.more details[open] summary {
  margin-bottom: 8px;
}
.waiting-help {
  max-width: 72ch;
  margin-bottom: 10px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.toolbar .searchbar {
  flex: 1 1 260px;
}
.components .comp-name {
  margin-right: 6px;
  font-weight: 600;
}
.latest {
  font-weight: 500;
}
.empty-row {
  padding: 24px 16px;
  text-align: center;
}
.foot {
  margin-top: -4px;
}
.history .date {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.result {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.strong {
  font-weight: 700;
}
.detail {
  color: var(--text-3);
}
</style>
