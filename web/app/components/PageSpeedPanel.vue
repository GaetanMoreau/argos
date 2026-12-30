<script setup lang="ts">
import { ExternalLink, Loader2 } from 'lucide-vue-next';
import type { pageSpeedView } from '../../../src/core/queries.ts';

const props = defineProps<{ siteId: number; url: string | null; view: ReturnType<typeof pageSpeedView> }>();
const emit = defineEmits<{ changed: [] }>();

const { data: key, refresh: refreshKey } = await useFetch('/api/pagespeed/key', { key: 'pagespeed-key' });
const { data: system } = await useFetch('/api/system', { key: 'system' });

const starting = ref(false);
const failure = ref<string | null>(null);
async function analyze() {
  starting.value = true;
  failure.value = null;
  try {
    await $fetch(`/api/sites/${props.siteId}/pagespeed`, { method: 'POST', body: {} });
    emit('changed');
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible de lancer l’analyse';
  } finally {
    starting.value = false;
  }
}

const keyInput = ref('');
const savingKey = ref(false);
async function saveKey(event: Event) {
  const form = event.currentTarget as HTMLFormElement;
  if (!checkForm(form, [[form.querySelector('input'), blankMessage(keyInput.value, 'Collez la clé API PageSpeed.')]])) return;
  savingKey.value = true;
  failure.value = null;
  try {
    await $fetch('/api/pagespeed/key', { method: 'POST', body: { key: keyInput.value } });
    keyInput.value = '';
    await refreshKey();
    if (props.url) await analyze();
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer la clé';
  } finally {
    savingKey.value = false;
  }
}

const result = computed(() => props.view?.result ?? null);
const running = computed(() => props.view?.status === 'running');
const reportUrl = computed(() =>
  props.url ? `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(props.url)}&form_factor=mobile` : null,
);

const SCORES = [
  ['performance', 'Performance'],
  ['accessibility', 'Accessibilité'],
  ['bestPractices', 'Bonnes pratiques'],
  ['seo', 'SEO'],
] as const;
const CATEGORY_LABELS = Object.fromEntries(SCORES) as Record<string, string>;
const LAB = [
  ['lcp', 'LCP', 'Largest Contentful Paint : temps d’affichage du plus gros élément visible'],
  ['cls', 'CLS', 'Cumulative Layout Shift : décalages de mise en page pendant le chargement'],
  ['tbt', 'TBT', 'Total Blocking Time : temps pendant lequel la page ne répond pas'],
  ['fcp', 'FCP', 'First Contentful Paint : premier contenu affiché'],
  ['speedIndex', 'Speed Index', 'Vitesse de remplissage visuel de la page'],
] as const;
const FIELD = [
  ['lcp', 'LCP', 'Largest Contentful Paint'],
  ['inp', 'INP', 'Interaction to Next Paint'],
  ['cls', 'CLS', 'Cumulative Layout Shift'],
] as const;
/** Problèmes dans l'ordre des notes : performance d'abord. */
const issues = computed(() =>
  SCORES.flatMap(([id]) => (result.value?.issues ?? []).filter((i) => i.category === id)),
);
const decimal = (n: number) => n.toFixed(1).replace('.', ',');
/** Gain estimé, en temps de préférence, sinon en poids : « −1,2 s », « −640 Kio ». */
const savings = (ms: number | null, bytes: number | null) =>
  ms ? `−${ms >= 1000 ? `${decimal(ms / 1000)} s` : `${ms} ms`}` : bytes ? `−${Math.round(bytes / 1024)} Kio` : null;
const RATING_TONES: Record<string, string> = { good: 'ok-text', average: 'warning-text', poor: 'critical-text' };
</script>

<template>
  <div v-if="!url" class="panel notice">
    <h2>Pas d’URL pour ce site</h2>
    <p class="muted">PageSpeed analyse le site en ligne : renseignez son adresse dans l’onglet Sécurité en ligne.</p>
  </div>

  <div v-else class="perf">
    <div v-if="!key?.configured" class="panel notice">
      <h2>Clé API Google nécessaire</h2>
      <p class="muted">
        Sans clé, Google refuse les analyses. La clé est gratuite et rangée dans le dossier de données d’Argos, {{ system?.dataPrivacy }}.
        <a href="https://developers.google.com/speed/docs/insights/v5/get-started" target="_blank" rel="noopener" class="link">
          Obtenir une clé <ExternalLink :size="11" aria-hidden="true" />
        </a>
      </p>
      <form class="key-form" novalidate @submit.prevent="saveKey" @input="clearFieldError">
        <input
          v-model="keyInput"
          class="input mono"
          placeholder="AIza…"
          aria-label="Clé API PageSpeed"
          autocomplete="off"
          spellcheck="false" autocapitalize="none" autocorrect="off"
          required
        />
        <button class="btn btn-primary" type="submit" :disabled="savingKey">
          {{ savingKey ? 'Enregistrement…' : 'Enregistrer et analyser' }}
        </button>
      </form>
    </div>

    <div v-if="running" class="panel running" role="status">
      <p class="running-head">
        <Loader2 :size="16" class="spin" aria-hidden="true" />
        <strong>Analyse PageSpeed en cours</strong>
        <span class="subtle">15 à 40 secondes, la page se met à jour seule</span>
      </p>
      <template v-if="!result">
        <div class="running-scores">
          <div v-for="i in 4" :key="i" class="skeleton" />
        </div>
        <div class="skeleton running-line" />
      </template>
    </div>

    <div v-else-if="!result && key?.configured" class="panel notice">
      <h2>{{ view?.status === 'error' ? 'L’analyse a échoué' : 'Pas encore analysé' }}</h2>
      <p class="muted">
        {{
          view?.status === 'error'
            ? view.error
            : 'PageSpeed mesure la vitesse du site sur mobile et note son accessibilité, ses bonnes pratiques et son SEO.'
        }}
      </p>
      <div>
        <button class="btn btn-primary" :disabled="starting" @click="analyze">
          {{ starting ? 'Lancement…' : 'Analyser maintenant' }}
        </button>
      </div>
    </div>

    <template v-if="result">
      <p v-if="view?.status === 'error'" class="panel inline-error critical-text small" role="alert">
        Dernière analyse en échec : {{ view.error }}. Résultats précédents ci-dessous.
      </p>

      <section class="panel summary" :class="{ stale: running }">
        <header class="summary-head">
          <h2>Google PageSpeed Insights, mobile</h2>
          <span class="subtle small">
            analysé le {{ formatDay(view?.finishedAt ?? view?.startedAt, 'long') }}
            <template v-if="result.finalUrl"> sur {{ displayUrl(result.finalUrl) }}</template>
          </span>
          <button class="btn relaunch" :disabled="running || starting || !key?.configured" @click="analyze">
            {{ running || starting ? 'Analyse en cours…' : 'Relancer l’analyse' }}
          </button>
        </header>
        <dl class="scores">
          <div v-for="[id, label] in SCORES" :key="id">
            <dd :class="`${scoreStatus(result.scores[id])}-text`">{{ result.scores[id] }}</dd>
            <dt>{{ label }}</dt>
          </div>
        </dl>
        <div class="metrics">
          <span v-for="[id, short, hint] in LAB" :key="id" :title="`${hint}. ${RATING_LABELS[result.lab[id].rating]}.`">
            <span class="subtle">{{ short }}</span>
            <span class="value" :class="RATING_TONES[result.lab[id].rating]">{{ result.lab[id].display }}</span>
            <span class="sr-only">, {{ RATING_LABELS[result.lab[id].rating] }}</span>
          </span>
          <span v-if="!result.field" class="subtle">Mesures réelles Chrome : pas assez de trafic sur 28 jours.</span>
        </div>
        <div v-if="result.field" class="metrics">
          <span class="subtle">Visiteurs Chrome sur 28 jours :</span>
          <template v-for="[id, short, name] in FIELD" :key="id">
            <span v-if="result.field[id]" :title="`${name}. ${RATING_LABELS[result.field[id]!.rating]}.`">
              <span class="subtle">{{ short }}</span>
              <span class="value" :class="RATING_TONES[result.field[id]!.rating]">{{ result.field[id]!.display }}</span>
              <span class="sr-only">, {{ RATING_LABELS[result.field[id]!.rating] }}</span>
            </span>
          </template>
          <span :class="RATING_TONES[result.field.overall]">{{ RATING_LABELS[result.field.overall] }} dans l’ensemble</span>
        </div>
        <div v-if="result.lcpElement || result.totalWeight" class="metrics notes">
          <span v-if="result.lcpElement">
            <span class="subtle">Élément LCP</span>
            {{ result.lcpElement.label }}
            <code v-if="result.lcpElement.selector">{{ result.lcpElement.selector }}</code>
          </span>
          <span v-if="result.totalWeight">
            <span class="subtle">Poids de la page</span>
            {{ result.totalWeight.replace(/^La taille totale était de /, '') }}
          </span>
        </div>
      </section>

      <section class="panel issues" :class="{ stale: running }">
        <h2>À corriger</h2>
        <p v-if="!issues.length" class="issue muted">Aucun contrôle Lighthouse en échec.</p>
        <p
          v-else-if="result.scores.performance < 90 && !issues.some((i) => i.category === 'performance')"
          class="issue muted"
        >
          Aucune recommandation de performance en échec : la note vient des mesures, simulées sur un mobile lent.
        </p>
        <article v-for="issue in issues" :key="issue.id" class="issue">
          <span class="tag category">{{ CATEGORY_LABELS[issue.category] }}</span>
          <div class="body">
            <h3>{{ issue.title }}</h3>
            <p v-if="issue.description" class="description">
              {{ issue.description }}
              <a v-if="issue.learnMore" :href="issue.learnMore" target="_blank" rel="noopener" class="link">
                En savoir plus <ExternalLink :size="11" aria-hidden="true" />
              </a>
            </p>
            <p v-if="issue.displayValue || (!issue.weight && issue.category !== 'performance')" class="small subtle">
              {{ issue.displayValue }}<template v-if="issue.displayValue && !issue.weight && issue.category !== 'performance'"> · </template>
              <template v-if="!issue.weight && issue.category !== 'performance'">sans effet sur la note</template>
            </p>
            <details v-if="issue.items.length" class="elements">
              <summary class="small">{{ plural(issue.itemCount, 'élément concerné', 'éléments concernés') }}</summary>
              <ul>
                <li v-for="(item, i) in issue.items" :key="i">
                  <span v-if="item.label" class="el-label">{{ item.label }}</span>
                  <code v-if="item.selector">{{ item.selector }}</code>
                  <code v-if="item.snippet" class="subtle">{{ item.snippet }}</code>
                  <code v-if="item.url">{{ item.url }}</code>
                </li>
              </ul>
              <p v-if="issue.itemCount > issue.items.length" class="small subtle">
                … et {{ issue.itemCount - issue.items.length }} autres dans le rapport complet.
              </p>
            </details>
          </div>
          <span v-if="savings(issue.savingsMs, issue.savingsBytes)" class="saving" title="Gain estimé">
            {{ savings(issue.savingsMs, issue.savingsBytes) }}
          </span>
        </article>
      </section>

      <p v-if="reportUrl" class="small">
        <a :href="reportUrl" target="_blank" rel="noopener" class="link external">
          Rapport complet sur PageSpeed Insights <ExternalLink :size="11" aria-hidden="true" />
        </a>
      </p>
    </template>

    <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
  </div>
</template>

<style scoped>
.perf {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.key-form {
  margin-top: 8px;
}
.running {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 22px;
}
.running-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.running-head svg {
  color: var(--accent);
}
.running-head .subtle {
  font-size: 0.8125rem;
}
.running-scores {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(7.5rem, 100%), 1fr));
  gap: 10px;
}
.running-scores .skeleton {
  height: 46px;
}
.running-line {
  width: 70%;
  height: 10px;
}
.inline-error {
  padding: 12px 20px;
}
.stale {
  opacity: 0.55;
  transition: opacity 150ms ease;
}
.summary {
  overflow: hidden;
}
.summary-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 14px 22px;
  border-bottom: 1px solid var(--border-soft);
}
.summary-head h2 {
  font-size: 0.875rem;
}
.relaunch {
  margin-left: auto;
}
.scores {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(9.375rem, 100%), 1fr));
  margin: 0;
}
.scores > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 16px 22px;
  border-left: 1px solid var(--border-soft);
}
.scores > div:first-child {
  border-left: 0;
}
.scores dd {
  order: -1;
  margin: 0;
  font-size: 1.625rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.scores dt {
  color: var(--text-3);
  font-size: 0.8125rem;
}
.metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 28px;
  padding: 14px 22px;
  border-top: 1px solid var(--border-soft);
  font-size: 0.8125rem;
}
.metrics .value {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}
.notes code {
  margin-left: 4px;
}
.issues h2 {
  padding: 16px 22px;
  font-size: 0.875rem;
}
.issue {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px 16px;
  padding: 14px 22px;
  border-top: 1px dashed var(--border);
}
.category {
  justify-content: center;
  min-width: 120px;
}
.body {
  display: flex;
  flex: 1 1 380px;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.body h3 {
  font-size: 0.90625rem;
  font-weight: 600;
}
.description {
  color: var(--text-2);
  font-size: 0.8125rem;
}
.body a,
.external {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.saving {
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.elements summary {
  width: fit-content;
  color: var(--text-3);
  cursor: pointer;
}
.elements summary:hover {
  color: var(--text);
}
.elements ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.elements li {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
.elements code {
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}
.el-label {
  font-weight: 500;
}
@media (max-width: 45em) {
  .scores > div:nth-child(odd) {
    border-left: 0;
  }
  .scores > div:nth-child(n + 3) {
    border-top: 1px solid var(--border-soft);
  }
}
</style>
