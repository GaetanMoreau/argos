<script setup lang="ts">
import { LayoutGrid, Menu, Settings, ShieldCheck, X } from 'lucide-vue-next';
import { STATUS_ORDER } from '../../src/core/site-status.ts';

const { message } = useScan();
const route = useRoute();
const demo = Boolean(useRuntimeConfig().public.demo);

const { data: overview } = await useFetch('/api/overview');
const lastScanAt = computed(() => overview.value?.totals.lastScanAt ?? null);

// Les fiches site font partie du parc.
const inParc = computed(() => route.path === '/' || route.path.startsWith('/sites/'));
const activeClient = computed(() => (route.path === '/' ? Number(route.query.client) || null : null));

/** Clients du plus grave au plus calme, puis par nom : ceux qui demandent une action d'abord. */
const clients = computed(() =>
  [...(overview.value?.clients ?? [])].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, 'fr'),
  ),
);

/** Argos ne planifie rien lui-même : `argos scan` est lancé par cron, systemd ou le Planificateur de tâches. */
const SCHEDULE_DOC = 'https://github.com/GaetanMoreau/argos#planifier-un-scan-quotidien';

// Mobile : la navigation et les clients passent dans un menu, refermé à chaque changement de page.
const menuOpen = ref(false);
watch(
  () => route.fullPath,
  () => (menuOpen.value = false),
);
</script>

<template>
  <div class="shell">
    <a href="#contenu" class="skip-link no-print">Aller au contenu</a>
    <aside class="sidebar no-print" @keydown.esc="menuOpen = false">
      <div class="sidebar-head">
        <NuxtLink to="/" class="brand" aria-label="Argos, accueil"><BrandMark /></NuxtLink>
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
        <nav class="nav" aria-label="Principale">
          <NuxtLink to="/" class="nav-link" :class="{ active: inParc }" :aria-current="inParc ? 'page' : undefined">
            <LayoutGrid :size="16" aria-hidden="true" />
            Parc
          </NuxtLink>
          <NuxtLink to="/failles" class="nav-link" active-class="active">
            <ShieldCheck :size="16" aria-hidden="true" />
            Failles
          </NuxtLink>
          <NuxtLink to="/reglages" class="nav-link" active-class="active">
            <Settings :size="16" aria-hidden="true" />
            Réglages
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

        <p v-if="overview" class="last-scan">
          Dernier scan : <span class="last-scan-at">{{ lastScanAt ? fromNow(lastScanAt) : 'aucun' }}</span>
          <!-- Démonstration : ses dates sont figées et rien n'y est à planifier. -->
          <template v-if="!demo && scanOverdue(lastScanAt)">
            <br />
            <a :href="SCHEDULE_DOC" target="_blank" rel="noopener" class="link">Planifier un scan quotidien</a>
          </template>
        </p>
      </div>
    </aside>

    <main id="contenu" class="page" tabindex="-1">
      <div v-if="demo" class="panel demo-banner no-print">
        <p class="demo-strip">
          <span class="tag demo-pill">Démo</span>
          Données fictives, en lecture seule. Les scans et les modifications sont désactivés.
        </p>
        <p class="demo-hint">
          Pour suivre vos propres sites, relancez <span class="mono">argos serve</span> sans l’option
          <span class="mono">--demo</span>.
        </p>
      </div>
      <NuxtPage />
    </main>

    <!-- Région live présente dès le chargement : une région créée en même temps que son texte n'est souvent pas lue.
         La notification visible, elle, n'apparaît qu'avec un message. -->
    <div class="sr-only" role="status">{{ message?.text }}</div>
    <div v-if="message" class="toast no-print">
      <span class="toast-dot" :class="`toast-dot-${message.tone}`" aria-hidden="true" />
      <span>{{ message.text }}</span>
      <NuxtLink v-if="message.to && message.to !== route.fullPath" :to="message.to" class="toast-link" @click="message = null">
        Voir
      </NuxtLink>
      <button class="toast-close" aria-label="Fermer la notification" @click="message = null">
        <X :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  /* dvh : la hauteur visible, barre d'adresse mobile comprise ou non. */
  min-height: 100dvh;
}
.sidebar {
  position: sticky;
  top: 0;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 26px;
  width: 240px;
  height: 100dvh;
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
.brand {
  display: flex;
  font-size: 1.5rem;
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
  font-size: 0.84375rem;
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
/* Couleurs forcées : le fond de la page courante disparaîtrait, elle prend la paire de sélection du système. */
@media (forced-colors: active) {
  .nav-link.active,
  .client-link.active {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
  }
}
.clients-title {
  padding: 0 12px 8px;
  color: var(--text-4);
  font-size: 0.75rem;
  font-weight: 400;
}
.last-scan {
  margin-top: auto;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-3);
  font-size: 0.78125rem;
}
.last-scan-at {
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
  font-size: 0.84375rem;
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
/* Couleurs forcées : sans fond encre ni ombre, la notification se confondrait avec la page. */
@media (forced-colors: active) {
  .toast {
    outline: 1px solid CanvasText;
  }
}
/* Sur le fond encre, les couleurs d'état et de lien sont éclaircies pour rester lisibles. */
.toast-dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.toast-dot-ok {
  background: color-mix(in srgb, var(--ok) 75%, var(--sheet));
}
.toast-dot-warning {
  background: color-mix(in srgb, var(--warning) 75%, var(--sheet));
}
.toast-dot-critical {
  background: color-mix(in srgb, var(--critical) 75%, var(--sheet));
}
.toast-link {
  color: color-mix(in srgb, var(--accent) 45%, var(--sheet));
  font-weight: 600;
  text-decoration: underline;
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
@media (max-width: 45em) {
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
    max-height: calc(100dvh - 64px);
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
