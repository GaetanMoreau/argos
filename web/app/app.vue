<script setup lang="ts">
import { RefreshCw } from 'lucide-vue-next';

const { running, message, run } = useScan();
const route = useRoute();
// Les fiches site font partie de la liste des sites (le fil d'Ariane le dit aussi).
const inSites = computed(() => route.path === '/' || route.path.startsWith('/sites/'));
const demo = Boolean(useRuntimeConfig().public.demo);
</script>

<template>
  <header class="topbar">
    <div class="container bar">
      <NuxtLink to="/" class="brand" aria-label="Argos, accueil">
        <!-- Œil de plume de paon : goutte paon, cœur doré. Le trou laisse voir le fond. -->
        <svg width="21" height="28" viewBox="3.6 1.3 20.8 27.5" aria-hidden="true">
          <path
            class="drop"
            fill-rule="evenodd"
            d="M14 1.5C21.5 9 24.2 14.6 24.2 18.4a10.2 10.2 0 0 1-20.4 0C3.8 14.6 6.5 9 14 1.5Z M14 12.2a6.2 6.4 0 1 0 0 12.8a6.2 6.4 0 1 0 0-12.8Z"
          />
          <circle class="heart" cx="14" cy="18.8" r="3" />
        </svg>
        <span class="wordmark">argos</span>
      </NuxtLink>
      <span v-if="demo" class="tag demo" title="Base de démonstration : clients, sites et failles fictifs, en lecture seule">
        Démonstration
      </span>
      <nav class="nav">
        <NuxtLink to="/" class="nav-link" :class="{ active: inSites }" :aria-current="inSites ? 'page' : undefined">
          Sites
        </NuxtLink>
        <NuxtLink to="/failles" class="nav-link" active-class="active">Failles</NuxtLink>
      </nav>
      <div class="actions">
        <span class="small muted scan-message" aria-live="polite">{{ running ? 'Scan en cours…' : message }}</span>
        <button
          class="btn"
          :disabled="running || demo"
          aria-label="Tout scanner"
          :title="demo ? 'Démonstration : lecture seule' : undefined"
          @click="run()"
        >
          <RefreshCw :size="14" :class="{ spin: running }" aria-hidden="true" />
          <span class="hide-sm">Tout scanner</span>
        </button>
      </div>
    </div>
  </header>
  <main class="container page">
    <NuxtPage />
  </main>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  backdrop-filter: saturate(1.4) blur(8px);
  border-bottom: 1px solid var(--border);
}
.bar {
  display: flex;
  align-items: center;
  gap: 28px;
  height: 56px;
}
.demo {
  margin-left: -16px;
}
/* Le mot est collé au symbole et aligné sur sa base. */
.brand {
  display: flex;
  align-items: flex-end;
  gap: 4px;
}
.drop {
  fill: var(--accent);
}
.heart {
  fill: var(--gold);
}
.wordmark {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.045em;
  line-height: 0.82;
}
.nav {
  display: flex;
  gap: 4px;
}
.nav-link {
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  color: var(--text-3);
  font-weight: 500;
  transition: color 150ms ease, background-color 150ms ease;
}
.nav-link:hover {
  color: var(--text);
}
.nav-link.active {
  color: var(--text);
  background: var(--surface-2);
}
.actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
.page {
  padding-top: 32px;
  padding-bottom: 64px;
}
@media (max-width: 720px) {
  .bar {
    gap: 12px;
  }
  .scan-message {
    display: none;
  }
}
</style>
