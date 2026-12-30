<script setup lang="ts">
/** `none` : rien de vérifié (ex. configuration d'un site sans URL), à ne pas confondre avec « à jour ». */
/** `decorative` : l'état est déjà écrit à côté du point, il n'est pas répété aux lecteurs d'écran. */
const props = defineProps<{ status: 'critical' | 'warning' | 'ok' | 'unknown' | 'none'; label?: string; decorative?: boolean }>();

const LABELS = {
  critical: 'Action urgente',
  warning: 'À planifier',
  ok: 'Rien à faire',
  unknown: 'Non scanné',
  none: 'Non vérifié',
};
const text = computed(() => props.label ?? LABELS[props.status]);
</script>

<template>
  <span v-if="decorative" class="dot" :class="status" aria-hidden="true" />
  <span v-else class="dot" :class="status" :title="text" role="img" :aria-label="text" />
</template>

<style scoped>
.dot {
  display: inline-block;
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.critical,
.warning,
.ok {
  background: currentColor;
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 18%, transparent);
}
.critical {
  color: var(--critical);
}
.warning {
  color: var(--warning);
}
.ok {
  color: var(--ok);
}
/* Inconnu (jamais scanné, en erreur) ou non vérifié : contour pointillé, jamais un aplat rassurant. */
.unknown,
.none {
  background: transparent;
  border: 1.5px dashed var(--unknown);
}
/* Couleurs forcées : le point plein n'est qu'un fond et disparaîtrait. Sa couleur est l'information
   (colonnes du Parc, liste des clients), on la garde, cerclée de CanvasText pour rester visible sur un
   fond système clair comme sombre. Le pointillé de l'inconnu, une bordure, reste visible seul. */
@media (forced-colors: active) {
  .critical,
  .warning,
  .ok {
    forced-color-adjust: none;
    border: 1px solid CanvasText;
  }
}
</style>
