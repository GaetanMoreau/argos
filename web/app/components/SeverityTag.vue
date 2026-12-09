<script setup lang="ts">
import { formatEpss, isNotableEpss } from '../../../src/core/vulns/epss-format.ts';

const props = defineProps<{ severity: string; kev?: boolean; epss?: number | null; epssPercentile?: number | null }>();

const epssTitle = computed(() => {
  if (props.epss == null) return '';
  const rank = props.epssPercentile == null ? '' : `, plus élevée que ${Math.floor(props.epssPercentile * 100)} % des failles notées`;
  return `Probabilité d’exploitation dans les 30 jours (EPSS, FIRST) : ${formatEpss(props.epss)}${rank}`;
});

const tone = computed(() =>
  props.severity === 'critical' || props.severity === 'high'
    ? 'tag-critical'
    : props.severity === 'medium'
      ? 'tag-warning'
      : props.severity === 'low'
        ? ''
        : 'tag-unknown', // inconnue ≠ faible : jamais présentée comme rassurante
);
</script>

<template>
  <span class="wrap">
    <span v-if="kev" class="tag tag-kev" title="Activement exploitée (catalogue CISA KEV)">Exploitée</span>
    <span class="tag" :class="tone">{{ SEVERITY_LABELS[severity] ?? severity }}</span>
    <span v-if="epss != null" class="tag" :class="{ 'tag-warning': isNotableEpss(epss) }" :title="epssTitle">
      EPSS {{ formatEpss(epss) }}
    </span>
  </span>
</template>

<style scoped>
.wrap {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
