<script setup lang="ts">
import { Check, CircleAlert, Minus, X } from 'lucide-vue-next';

/** Une vérification de la sécurité en ligne : son état, son nom, la valeur relevée et une précision facultative. */
defineProps<{
  tone: 'ok' | 'warning' | 'critical' | 'neutral';
  label: string;
  value?: string | null;
  /** Valeur technique brute (en-tête, enregistrement DNS, version) : en police à chasse fixe. */
  code?: boolean;
  /** Libellé technique (chemin, nom d'en-tête) : en police à chasse fixe. */
  codeLabel?: boolean;
}>();

const ICONS = { ok: Check, warning: CircleAlert, critical: X, neutral: Minus };
const STATES = { ok: 'Correct', warning: 'À revoir', critical: 'Problème', neutral: 'Sans incidence' };
</script>

<template>
  <div class="row">
    <component :is="ICONS[tone]" :size="15" class="icon" :class="tone" role="img" :aria-label="STATES[tone]" />
    <div class="content">
      <div class="line">
        <span :class="{ mono: codeLabel }">{{ label }}</span>
        <span v-if="value" class="value" :class="{ mono: code }" :title="value">{{ value }}</span>
      </div>
      <div v-if="$slots.default" class="sub">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  gap: 12px;
  padding: 11px 0;
  border-top: 1px solid var(--border-soft);
}
.icon {
  flex: none;
  margin-top: 2px;
}
.ok {
  color: var(--ok);
}
.warning {
  color: var(--warning);
}
.critical {
  color: var(--critical);
}
.neutral {
  color: var(--text-4);
}
.content {
  flex: 1;
  min-width: 0;
}
/* Sur un écran étroit, la valeur passe sous le libellé plutôt que de le couper. */
.line {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 12px;
}
.value {
  max-width: 100%;
  margin-left: auto;
  overflow: hidden;
  color: var(--text-2);
  font-size: 0.8125rem;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub {
  margin-top: 2px;
  color: var(--text-4);
  font-size: 0.78125rem;
}
</style>
