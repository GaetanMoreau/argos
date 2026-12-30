<script setup lang="ts">
import type { Issuer } from '../../../src/core/settings.ts';

/** En-tête du rapport client : l'émetteur à gauche s'il est renseigné, le titre et le numéro à droite. */
const props = defineProps<{ issuer: Issuer; number: string; date?: string }>();

/** SIRET lisible et insécable : 123 456 789 00012. */
const contact = computed(() =>
  [props.issuer.email, props.issuer.siret && `SIRET\u00a0${props.issuer.siret.replace(/^(\d{3})(\d{3})(\d{3})(\d{5})$/, '$1\u00a0$2\u00a0$3\u00a0$4')}`]
    .filter(Boolean)
    .join(' · '),
);
</script>

<template>
  <header class="report-head">
    <div v-if="issuer.name" class="issuer">
      <img v-if="issuer.logo" :src="issuer.logo" alt="" class="logo" />
      <div>
        <p class="title">{{ issuer.name }}</p>
        <p v-if="issuer.activity || issuer.city">{{ [issuer.activity, issuer.city].filter(Boolean).join(' · ') }}</p>
        <p v-if="contact" class="contact">{{ contact }}</p>
      </div>
    </div>
    <div class="number">
      <h1 class="title">Rapport de maintenance</h1>
      <p><span class="mono">n° {{ number }}</span><template v-if="date"> · {{ date }}</template></p>
    </div>
  </header>
</template>

<style scoped>
.report-head {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  padding-bottom: 14px;
  border-bottom: 2px solid var(--text);
  line-height: 1.5;
}
/* Logo au-dessus du nom, comme un papier à en-tête. */
.issuer {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.logo {
  max-width: 160px;
  max-height: 44px;
}
p {
  margin: 0;
  color: var(--text-3);
}
.title {
  margin: 0;
  color: var(--text);
  font-size: 1.0625rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.5;
}
.contact,
.number p {
  font-size: 0.75rem;
}
.number {
  flex: none;
  margin-left: auto;
  text-align: right;
  white-space: nowrap;
}
</style>
