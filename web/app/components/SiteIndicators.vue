<script setup lang="ts">
type Status = 'critical' | 'warning' | 'ok' | 'unknown';
type Counts = { urgent: number; action: number; info: number; kev: number };

const props = defineProps<{
  indicators: { config: Status | null; deps: Status };
  counts: { config: Counts; deps: Counts };
}>();

/** Le détail des failles quand l'indicateur a été vérifié, sinon son état (pas d'URL, pas encore scanné). */
function stateOf(status: Status | null, counts: Counts) {
  return status && status !== 'unknown' ? todoSummary(counts) || indicatorState(status) : indicatorState(status);
}

const items = computed(() => [
  {
    key: 'config',
    label: 'Configuration',
    status: props.indicators.config ?? ('none' as const),
    state: stateOf(props.indicators.config, props.counts.config),
    help: 'Site en ligne : HTTPS, certificat, fichiers exposés, domaine, e-mail',
  },
  {
    key: 'deps',
    label: 'Dépendances',
    status: props.indicators.deps,
    state: stateOf(props.indicators.deps, props.counts.deps),
    help: 'Cœur, extensions, paquets et runtimes de la copie locale',
  },
]);
</script>

<template>
  <span v-for="i in items" :key="i.key" class="indicator" :title="`${i.help}.`">
    <StatusDot :status="i.status" decorative />
    <span>{{ i.label }} : {{ i.state }}</span>
  </span>
</template>

<style scoped>
.indicator {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
</style>
