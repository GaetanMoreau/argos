<script setup lang="ts">
import { ChevronLeft, Printer } from 'lucide-vue-next';

const route = useRoute();
const days = ref(Number(route.query.days) || 30);
const { data, error } = await useFetch(() => `/api/sites/${route.params.id}/report`, { query: { days } });
watch(days, (d) => navigateTo({ query: { days: d === 30 ? undefined : d } }, { replace: true }));

useHead({ title: () => `Rapport ${data.value?.site.name ?? ''} · Argos` });

const PERIODS = [
  [30, '30 jours'],
  [90, '3 mois'],
  [365, '12 mois'],
] as const;

/** « 9 novembre », avec l'année seulement si elle diffère de celle de `ref`. */
const dayMonth = (iso: string, ref: string) =>
  new Date(iso).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: new Date(iso).getFullYear() === new Date(ref).getFullYear() ? undefined : 'numeric',
  });

const site = computed(() => data.value?.site);
const period = computed(() => {
  if (!data.value) return '';
  const end = data.value.generatedAt;
  const start = new Date(Date.parse(end) - data.value.days * 86_400_000).toISOString();
  return `${dayMonth(start, end)} au ${formatDay(end, 'long')}`;
});
const print = () => window.print();
</script>

<template>
  <div v-if="error" class="panel notice">
    <h2>{{ error.statusCode === 404 ? 'Ce site n’existe pas' : 'Erreur de chargement' }}</h2>
    <NuxtLink to="/" class="link">Retour aux sites</NuxtLink>
  </div>

  <template v-else-if="data && site">
    <div class="toolbar no-print">
      <NuxtLink :to="`/sites/${site.id}`" class="back">
        <ChevronLeft :size="14" aria-hidden="true" /> {{ site.name }}
      </NuxtLink>
      <div class="segmented" role="radiogroup" aria-label="Période">
        <button v-for="[value, label] in PERIODS" :key="value" role="radio" :aria-checked="days === value" @click="days = value">
          {{ label }}
        </button>
      </div>
      <button class="btn btn-primary" @click="print">
        <Printer :size="14" aria-hidden="true" />
        Imprimer ou enregistrer en PDF
      </button>
    </div>

    <article class="sheet">
      <header class="sheet-head">
        <h1>Rapport de maintenance</h1>
        <p><span class="mono">n° {{ data.number }}</span> · {{ formatDay(data.generatedAt, 'long') }}</p>
      </header>

      <dl class="info">
        <dt>Client</dt>
        <dd class="client">{{ data.client.name }}</dd>
        <dt>Période</dt>
        <dd>{{ period }}</dd>
        <dt>Site</dt>
        <dd>{{ site.url ? displayUrl(site.url) : site.name }}</dd>
      </dl>

      <section>
        <h2>1. En bref</h2>
        <p>{{ site.brief }}</p>
      </section>

      <section>
        <h2>2. État du site{{ site.lastScanAt ? ` au ${dayMonth(site.lastScanAt, data.generatedAt)}` : '' }}</h2>
        <table v-if="site.state.length">
          <thead>
            <tr>
              <th class="col-label">Élément</th>
              <th class="col-state">État</th>
              <th>Détail</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in site.state" :key="row.label">
              <td>{{ row.label }}</td>
              <td class="state" :class="`tone-${row.tone}`">{{ row.state }}</td>
              <td>{{ row.detail }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="empty">Aucune vérification réussie pour ce site.</p>
      </section>

      <section>
        <h2>3. Interventions de la période</h2>
        <table v-if="site.interventions.length">
          <thead>
            <tr>
              <th class="col-date">Date</th>
              <th>Intervention</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, i) in site.interventions" :key="i">
              <td class="date">{{ item.date ? formatDay(item.date, 'short') : '' }}</td>
              <td>{{ item.text }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="empty">Aucune correction relevée sur la période.</p>
      </section>

      <section>
        <h2>4. À prévoir</h2>
        <template v-if="site.todo.length">
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th class="col-due">Échéance</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in site.todo" :key="item.action">
                <td class="action">
                  <span class="mark" :class="item.priority ? 'mark-priority' : 'mark-planned'" aria-hidden="true" />
                  <span class="sr-only">{{ item.priority ? 'À faire en priorité : ' : 'À planifier : ' }}</span>{{ item.action }}
                </td>
                <td :class="{ due: item.priority }">{{ item.due }}</td>
              </tr>
            </tbody>
          </table>
          <p class="legend" aria-hidden="true">
            <span><span class="mark mark-priority" />à faire en priorité</span>
            <span><span class="mark mark-planned" />à planifier</span>
          </p>
        </template>
        <p v-else class="empty">Rien à prévoir pour le moment.</p>
      </section>

      <footer class="sheet-foot">
        <span class="method">
          Vérifications automatiques<template v-if="site.lastScanAt"> du {{ formatDay(site.lastScanAt, 'long') }}</template> : versions
          installées comparées aux bases publiques de failles (OSV, WPVulnerability, catalogue CISA) et aux calendriers de fin de
          support<template v-if="site.url"> ; site en ligne, nom de domaine, e-mail et vitesse mobile</template>.
        </span>
        <BrandMark class="mark-argos" />
      </footer>
    </article>
  </template>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}
.toolbar .btn {
  margin-left: auto;
}
.back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-3);
}
.back:hover {
  color: var(--text);
}

/* Feuille A4 (794 px à 96 dpi) : un document, sans carte ni pastille. */
.sheet {
  width: 794px;
  max-width: 100%;
  margin: 0 auto;
  padding: 56px 64px 40px;
  display: flex;
  flex-direction: column;
  gap: 28px;
  background: var(--sheet);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--text) 12%, transparent);
  font-size: 13px;
  line-height: 1.5;
}
.sheet-head {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  padding-bottom: 14px;
  border-bottom: 2px solid var(--text);
}
.sheet-head h1 {
  font-size: 17px;
  letter-spacing: -0.01em;
  line-height: 1.5;
}
.sheet-head p {
  margin: 0;
  color: var(--text-3);
  font-size: 12px;
}
.info {
  margin: 0;
  display: grid;
  grid-template-columns: 110px 1fr 110px 1fr;
  gap: 4px 12px;
}
.info dt {
  color: var(--text-4);
}
.info dd {
  margin: 0;
}
.info .client {
  font-weight: 600;
}
section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
section h2 {
  font-size: 14px;
  letter-spacing: 0;
}
section p {
  margin: 0;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th {
  padding: 8px 10px 8px 0;
  border-bottom: 1.5px solid var(--text);
  color: var(--text-4);
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
}
td {
  padding: 9px 10px 9px 0;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
.col-label {
  width: 30%;
}
.col-state {
  width: 22%;
}
.col-date {
  width: 16%;
}
.col-due {
  width: 28%;
}
.state,
.due {
  font-weight: 600;
}
.tone-critical {
  color: var(--critical);
}
.tone-warning {
  color: var(--warning);
}
.tone-ok {
  color: var(--ok);
}
.date {
  font-variant-numeric: tabular-nums;
}
.empty {
  color: var(--text-3);
}
/* Carré plein : à faire en priorité ; carré vide : à planifier. */
.mark {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 10px;
}
.mark-priority {
  background: var(--critical);
}
.mark-planned {
  border: 1.5px solid var(--warning);
}
/* Retrait suspendu : une action sur deux lignes reste alignée à droite du carré. */
.action {
  padding-left: 18px;
  text-indent: -18px;
}
.legend {
  display: flex;
  gap: 16px;
  color: var(--text-4);
  font-size: 11.5px;
}
.legend .mark {
  margin-right: 6px;
}
.sheet-foot {
  margin-top: 8px;
  padding-top: 10px;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 24px;
  border-top: 1px solid var(--border);
  color: var(--text-4);
  font-size: 11px;
}
.method {
  max-width: 520px;
}
.mark-argos {
  flex: none;
  color: var(--text-3);
  font-size: 12px;
}
@media (max-width: 720px) {
  .sheet {
    padding: 28px 20px;
  }
  .info {
    grid-template-columns: 80px 1fr;
  }
  .toolbar .btn {
    margin-left: 0;
  }
}
@media print {
  .sheet {
    width: auto;
    padding: 0;
    box-shadow: none;
  }
  section h2 {
    break-after: avoid;
  }
  tr {
    break-inside: avoid;
  }
}
</style>
