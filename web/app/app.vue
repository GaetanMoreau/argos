<script setup lang="ts">
import { LayoutGrid, Menu, ShieldCheck, X } from 'lucide-vue-next';
import { STATUS_ORDER } from '../../src/core/site-status.ts';

const { message } = useScan();
const route = useRoute();
const demo = Boolean(useRuntimeConfig().public.demo);

const { data: overview } = await useFetch('/api/overview');
const { data: schedule } = await useFetch('/api/schedule');

// Les fiches site font partie du parc.
const inParc = computed(() => route.path === '/' || route.path.startsWith('/sites/'));
const activeClient = computed(() => (route.path === '/' ? Number(route.query.client) || null : null));

/** Clients du plus grave au plus calme, puis par nom : ceux qui demandent une action d'abord. */
const clients = computed(() =>
  [...(overview.value?.clients ?? [])].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, 'fr'),
  ),
);

/** « aujourd'hui 09:00 » si l'heure n'est pas encore passée, sinon « demain 09:00 ». */
const nextRun = computed(() => {
  const at = schedule.value?.at;
  if (!at) return null;
  const [hour, minute] = at.split(':').map(Number);
  const now = new Date();
  const later = now.getHours() * 60 + now.getMinutes() < hour! * 60 + minute!;
  return `${later ? 'aujourd’hui' : 'demain'} ${at}`;
});

// Mobile : la navigation et les clients passent dans un menu, refermé à chaque changement de page.
const menuOpen = ref(false);
watch(
  () => route.fullPath,
  () => (menuOpen.value = false),
);
</script>

<template>
  <div class="shell">
    <aside class="sidebar no-print" @keydown.esc="menuOpen = false">
      <div class="sidebar-head">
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
        <button
          class="btn btn-ghost menu-toggle"
          :aria-expanded="menuOpen"
          aria-controls="menu"
          :aria-label="menuOpen ? 'Fermer le menu' : 'Ouvrir le menu'"
          @click="menuOpen = !menuOpen"
        >
          <X v-if="menuOpen" :size="20" aria-hidden="true" />
          <Menu v-else :size="20" aria-hidden="true" />
        </button>
      </div>

      <div id="menu" class="menu" :class="{ open: menuOpen }">
        <nav class="nav" aria-label="Navigation principale">
          <NuxtLink to="/" class="nav-link" :class="{ active: inParc }" :aria-current="inParc ? 'page' : undefined">
            <LayoutGrid :size="16" aria-hidden="true" />
            Parc
          </NuxtLink>
          <NuxtLink to="/failles" class="nav-link" active-class="active">
            <ShieldCheck :size="16" aria-hidden="true" />
            Failles
          </NuxtLink>
        </nav>

        <nav v-if="clients.length" class="clients" aria-labelledby="clients-title">
          <h2 id="clients-title" class="clients-title">Clients</h2>
          <NuxtLink
            v-for="c in clients"
            :key="c.id"
            :to="{ path: '/', query: { client: c.id } }"
            class="client-link"
            :class="{ active: activeClient === c.id }"
            :aria-current="activeClient === c.id ? 'page' : undefined"
          >
            <StatusDot :status="c.status" />
            {{ c.name }}
          </NuxtLink>
        </nav>

        <p v-if="schedule" class="schedule">
          <template v-if="schedule.active">
            Scan automatique quotidien.<br />
            Prochain passage <span class="mono schedule-at">{{ nextRun ?? 'à l’heure prévue' }}</span>
          </template>
          <template v-else>
            Pas de scan automatique.<br />
            Pour l’activer : <span class="mono schedule-at">argos schedule install</span>
          </template>
        </p>
      </div>
    </aside>

    <main class="page">
      <section v-if="demo" class="panel demo-banner no-print" aria-label="Mode démonstration">
        <p class="demo-strip">
          <span class="tag demo-pill">Démo</span>
          Données fictives, en lecture seule. Les scans et les modifications sont désactivés.
        </p>
        <p class="demo-hint">
          Pour suivre vos propres sites, relancez <span class="mono">argos serve</span> sans l’option
          <span class="mono">--demo</span>.
        </p>
      </section>
      <NuxtPage />
    </main>

    <div v-if="message" class="toast no-print" role="status">
      <span>{{ message }}</span>
      <button class="toast-close" aria-label="Fermer la notification" @click="message = null">
        <X :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  min-height: 100vh;
}
.sidebar {
  position: sticky;
  top: 0;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 26px;
  width: 240px;
  height: 100vh;
  padding: 22px 14px;
  overflow-y: auto;
  border-right: 1px solid var(--border-soft);
  background: var(--bg);
}
.sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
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
.menu-toggle {
  display: none;
  width: 40px;
  padding: 0;
  justify-content: center;
  color: var(--text);
}
.menu {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 26px;
}
.nav,
.clients {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nav-link,
.client-link {
  display: flex;
  align-items: center;
  gap: 10px;
  border-radius: var(--radius-pill);
  transition: background-color 150ms ease, color 150ms ease;
}
.nav-link {
  padding: 9px 12px;
  color: var(--text-3);
}
.client-link {
  padding: 7px 12px;
  color: var(--text-2);
  font-size: 13.5px;
  line-height: 1.3;
}
.nav-link:hover,
.client-link:hover {
  color: var(--text);
}
.nav-link.active,
.client-link.active {
  background: var(--border-soft);
  color: var(--text);
  font-weight: 600;
}
.clients-title {
  padding: 0 12px 8px;
  color: var(--text-4);
  font-size: 12px;
  font-weight: 400;
}
.schedule {
  margin-top: auto;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-3);
  font-size: 12.5px;
}
.schedule-at {
  color: var(--text);
}
.page {
  flex: 1;
  min-width: 0;
  padding: 26px 32px 48px;
}
.demo-banner {
  overflow: hidden;
  margin-bottom: 22px;
  font-size: 13.5px;
}
.demo-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px 20px;
  background: var(--text);
  color: var(--sheet);
}
.demo-pill {
  background: var(--gold);
  color: var(--text);
  font-weight: 700;
}
.demo-hint {
  padding: 14px 20px;
  color: var(--text-3);
}
.demo-hint .mono {
  color: var(--text);
}
.toast {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100vw - 48px);
  padding: 14px 14px 14px 18px;
  border-radius: var(--radius-md);
  background: var(--text);
  color: var(--sheet);
  box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 18%, transparent);
}
.toast-close {
  display: inline-flex;
  padding: 4px;
  border: 0;
  border-radius: var(--radius-pill);
  background: none;
  color: inherit;
  cursor: pointer;
}

/* Mobile : la barre latérale devient une barre du haut compacte, le reste passe dans le menu. */
@media (max-width: 720px) {
  .shell {
    flex-direction: column;
  }
  .sidebar {
    z-index: 10;
    width: auto;
    height: auto;
    padding: 12px 4px;
    overflow: visible;
    border-right: 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .menu-toggle {
    display: inline-flex;
  }
  .menu {
    display: none;
  }
  .menu.open {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    display: flex;
    max-height: calc(100vh - 64px);
    padding: 16px 14px 20px;
    overflow-y: auto;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg);
  }
  .page {
    padding: 20px 16px 40px;
  }
  .toast {
    right: 16px;
    bottom: 16px;
    max-width: calc(100vw - 32px);
  }
}
</style>
