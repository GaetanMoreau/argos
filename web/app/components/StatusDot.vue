<script setup lang="ts">
/** `none` : rien de vérifié (ex. configuration d'un site sans URL), à ne pas confondre avec « à jour ». */
const props = defineProps<{ status: 'critical' | 'warning' | 'ok' | 'unknown' | 'none'; label?: string }>();

const LABELS = {
  critical: 'Action urgente',
  warning: 'À surveiller',
  ok: 'À jour',
  unknown: 'Non scanné',
  none: 'Non vérifié',
};
const text = computed(() => props.label ?? LABELS[props.status]);
</script>

<template>
  <span class="dot" :class="status" :title="text" role="img" :aria-label="text" />
</template>

<style scoped>
.dot {
  display: inline-block;
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.critical {
  background: var(--critical);
  box-shadow: 0 0 0 3px var(--critical-soft);
}
.warning {
  background: var(--warning-dot);
  box-shadow: 0 0 0 3px var(--warning-soft);
}
.ok {
  background: var(--ok);
  box-shadow: 0 0 0 3px var(--ok-soft);
}
.unknown {
  background: transparent;
  border: 1.5px solid var(--unknown);
}
.none {
  background: transparent;
  border: 1.5px dashed var(--unknown);
}
</style>
