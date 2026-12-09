<template>
  <span class="brand-mark">
    <!-- Œil de plume de paon : goutte paon, cœur doré. Le trou laisse voir le fond. -->
    <svg viewBox="3.6 1.3 20.8 27.5" aria-hidden="true">
      <path
        class="drop"
        fill-rule="evenodd"
        d="M14 1.5C21.5 9 24.2 14.6 24.2 18.4a10.2 10.2 0 0 1-20.4 0C3.8 14.6 6.5 9 14 1.5Z M14 12.2a6.2 6.4 0 1 0 0 12.8a6.2 6.4 0 1 0 0-12.8Z"
      />
      <circle class="heart" cx="14" cy="18.8" r="3" />
    </svg>
    <span class="wordmark">argos</span>
  </span>
</template>

<style scoped>
/* Le mot est collé au symbole et aligné sur sa base ; tout suit la taille de texte du parent. */
.brand-mark {
  display: inline-flex;
  align-items: flex-end;
  gap: 0.17em;
}
svg {
  height: 1.17em;
  width: auto;
}
.drop {
  fill: var(--accent);
}
.heart {
  fill: var(--gold);
}
.wordmark {
  font-weight: 800;
  letter-spacing: -0.045em;
  line-height: 0.82;
}
</style>
