<script setup lang="ts">
type Status = 'critical' | 'warning' | 'ok' | 'unknown';

const props = defineProps<{
  indicators: { config: Status | null; deps: Status };
  /** Libellés longs avec l'état en toutes lettres (fiche site) ; sinon libellés courts et infobulles (liste). */
  detailed?: boolean;
}>();

const STATES: Record<Status, string> = {
  critical: 'action urgente',
  warning: 'à surveiller',
  ok: 'rien à faire',
  unknown: 'pas encore scanné',
};

const items = computed(() => [
  {
    key: 'config',
    short: 'Config.',
    long: 'Configuration',
    status: props.indicators.config ?? ('none' as const),
    state: props.indicators.config ? STATES[props.indicators.config] : 'non vérifiée (pas d’URL)',
    help: 'Site en ligne : HTTPS, certificat, fichiers exposés, domaine, e-mail',
  },
  {
    key: 'deps',
    short: 'Dépendances',
    long: 'Dépendances',
    status: props.indicators.deps,
    state: STATES[props.indicators.deps],
    help: 'Cœur, plugins, paquets et runtimes de la copie locale',
  },
]);
</script>

<template>
  <span class="indicators" :class="{ detailed }">
    <span v-for="i in items" :key="i.key" class="indicator" :title="`${i.long} : ${i.state}. ${i.help}.`">
      <StatusDot :status="i.status" :label="`${i.long} : ${i.state}`" />
      <span v-if="detailed">{{ i.long }} : <span class="state">{{ i.state }}</span></span>
      <span v-else class="subtle small" aria-hidden="true">{{ i.short }}</span>
    </span>
  </span>
</template>

<style scoped>
.indicators {
  display: inline-flex;
  flex-direction: column;
  gap: 6px;
}
.indicators.detailed {
  flex-direction: row;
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
