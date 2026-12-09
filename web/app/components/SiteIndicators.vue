<script setup lang="ts">
type Status = 'critical' | 'warning' | 'ok' | 'unknown';

const props = defineProps<{ indicators: { config: Status | null; deps: Status } }>();

const items = computed(() => [
  {
    key: 'config',
    label: 'Configuration',
    status: props.indicators.config ?? ('none' as const),
    state: indicatorState(props.indicators.config),
    help: 'Site en ligne : HTTPS, certificat, fichiers exposés, domaine, e-mail',
  },
  {
    key: 'deps',
    label: 'Dépendances',
    status: props.indicators.deps,
    state: indicatorState(props.indicators.deps),
    help: 'Cœur, plugins, paquets et runtimes de la copie locale',
  },
]);
</script>

<template>
  <span class="indicators">
    <span v-for="i in items" :key="i.key" class="indicator" :title="`${i.label} : ${i.state}. ${i.help}.`">
      <StatusDot :status="i.status" :label="`${i.label} : ${i.state}`" />
      <span>{{ i.label }} : <span class="state">{{ i.state }}</span></span>
    </span>
  </span>
</template>

<style scoped>
.indicators {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px 20px;
}
.indicator {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.state {
  color: var(--text);
}
</style>
