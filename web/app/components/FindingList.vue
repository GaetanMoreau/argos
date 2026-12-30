<script setup lang="ts">
import { ArrowRight, ExternalLink } from 'lucide-vue-next';
import type { ComponentPublicInstance } from 'vue';
import type { listFindings } from '../../../src/core/queries.ts';
import { compareVersions } from '../../../src/core/version.ts';

type FindingItem = ReturnType<typeof listFindings>[number];

/** Failles d'un site, une carte par composant. */
const props = defineProps<{ findings: FindingItem[] }>();
const emit = defineEmits<{ changed: [] }>();

const COLLAPSED = 4;
const expanded = ref(new Set<string>());

const groups = computed(() => {
  const map = new Map<string, FindingItem[]>();
  for (const f of props.findings) {
    const key = `${f.ecosystem}|${f.component}`;
    map.set(key, [...(map.get(key) ?? []), f]);
  }
  return [...map.entries()].map(([key, items]) => ({
    key,
    items,
    head: {
      component: items[0].component,
      version: items[0].version,
      ecosystem: items[0].ecosystem,
      isDev: items[0].isDev,
      target: highestVersion(items.map((i) => i.fixedIn)),
      fixPath: fixPathOf(items),
    },
  }));
});

/** Indication de la faille ouverte qui demande la version la plus haute : c'est elle qui décide. */
function fixPathOf(items: FindingItem[]) {
  const target = highestVersion(items.filter((i) => i.status === 'open').map((i) => i.fixedIn));
  return items.find((i) => i.status === 'open' && i.fixedIn === target)?.fixPath ?? null;
}

type FixPath = NonNullable<FindingItem['fixPath']>;
const UPDATE_COMMANDS: Record<FixPath['manager'], (name: string) => string | null> = {
  npm: (name) => `npm update ${name}`,
  pnpm: (name) => `pnpm update ${name}`,
  yarn: (name) => `yarn up -R ${name}`,
  'yarn-classic': () => null,
};
const OVERRIDES: Record<FixPath['manager'], string> = {
  npm: 'overrides',
  pnpm: 'pnpm.overrides',
  yarn: 'resolutions',
  'yarn-classic': 'resolutions',
};

function highestVersion(versions: (string | null)[]): string | null {
  return versions.filter((v): v is string => Boolean(v)).sort(compareVersions).at(-1) ?? null;
}

const collapsible = (items: FindingItem[]) => items.length > COLLAPSED;
const visible = (key: string, items: FindingItem[]) =>
  collapsible(items) && !expanded.value.has(key) ? items.slice(0, COLLAPSED) : items;

function expand(key: string) {
  expanded.value = new Set([...expanded.value, key]);
}

// Certaines sources livrent une description complète en guise de titre : deux lignes, puis un bouton pour tout lire.
// Le bouton n'apparaît que si le texte est vraiment coupé : un ResizeObserver compare la hauteur du texte
// à celle de sa boîte, au montage puis à chaque changement de largeur.
const fullText = ref(new Set<number>());
const truncated = ref(new Set<number>());
function toggleFull(id: number) {
  const next = new Set(fullText.value);
  if (!next.delete(id)) next.add(id);
  fullText.value = next;
}
let summaryObserver: ResizeObserver | undefined;
function observeSummary(el: Element | ComponentPublicInstance | null) {
  if (!(el instanceof HTMLElement)) return;
  summaryObserver ??= new ResizeObserver((entries) => {
    const next = new Set(truncated.value);
    for (const { target } of entries) {
      const box = target as HTMLElement;
      const id = Number(box.dataset.id);
      if (box.scrollHeight > box.clientHeight + 1) next.add(id);
      else next.delete(id);
    }
    truncated.value = next;
  });
  summaryObserver.observe(el);
}
onBeforeUnmount(() => summaryObserver?.disconnect());

// Résultat de la copie, écrit dans une région live à côté du bouton (pas dedans : le contenu d'un bouton
// n'est pas annoncé de façon fiable). Le presse-papiers peut être refusé : l'échec s'affiche aussi.
const copied = ref<{ command: string; ok: boolean } | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;
async function copy(command: string) {
  let ok = true;
  try {
    await navigator.clipboard.writeText(command);
  } catch {
    ok = false;
  }
  clearTimeout(copiedTimer);
  // Vidée puis remplie : deux copies de suite sont annoncées deux fois.
  copied.value = null;
  await nextTick();
  copied.value = { command, ok };
  copiedTimer = setTimeout(() => (copied.value = null), ok ? 2000 : 5000);
}
const copyStatus = (command: string) =>
  copied.value?.command === command ? (copied.value.ok ? 'Copié' : 'Échec de la copie') : '';
onBeforeUnmount(() => clearTimeout(copiedTimer));

const editing = ref<number | null>(null);
function ignored() {
  editing.value = null;
  emit('changed');
}
const { reactivating, reactivate } = useReactivate(() => emit('changed'));
</script>

<template>
  <div class="list">
    <section v-for="group in groups" :key="group.key" class="panel">
      <header class="group-head">
          <span class="name">{{ group.head.component }}</span>
          <span v-if="group.head.ecosystem !== 'web'" class="mono subtle">{{ group.head.version }}</span>
          <span class="tag">{{ ECOSYSTEM_LABELS[group.head.ecosystem] ?? group.head.ecosystem }}</span>
          <span v-if="group.head.isDev" class="tag">dev</span>
          <span v-if="group.head.target" class="target">
            Mettre à jour <ArrowRight :size="13" aria-hidden="true" />
            <span class="mono">{{ group.head.target }}</span>
          </span>
          <span v-else-if="group.head.ecosystem === 'web'" class="target">Corriger la configuration</span>
        </header>

        <div v-if="group.head.fixPath?.by === 'update'" class="fix-path">
          <p class="small">
            Dépendance indirecte : une simple mise à jour suffit, le paquet parent accepte déjà la version corrigée.
          </p>
          <div v-if="UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component)" class="command">
            <code>{{ UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component) }}</code>
            <span class="copy-status" role="status">
              {{ copyStatus(UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component)!) }}
            </span>
            <button
              type="button"
              class="copy"
              @click="copy(UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component)!)"
            >
              Copier
            </button>
          </div>
          <p v-else class="small">
            Supprimer l’entrée {{ group.head.component }} du yarn.lock, puis <code>yarn install</code>.
          </p>
        </div>
        <p v-else-if="group.head.fixPath?.by === 'parent'" class="fix-path small">
          Dépendance indirecte : nécessite une mise à jour de
          <template v-for="(b, i) in group.head.fixPath.blockers" :key="b.name + b.range">
            <template v-if="i">, </template><strong>{{ b.name }}</strong> (demande <span class="mono">{{ b.range }}</span>)
          </template>
          ou un forçage de version (<code>{{ OVERRIDES[group.head.fixPath.manager] }}</code> dans package.json).
        </p>

      <ul class="items">
        <li v-for="f in visible(group.key, group.items)" :key="f.id" class="item" :class="{ dim: f.status !== 'open' }">
          <SeverityTag :severity="f.severity" :kev="f.isKev" class="sev" />
          <div class="body">
            <p :ref="observeSummary" class="summary" :class="{ clamped: !fullText.has(f.id) }" :data-id="f.id">
              {{ f.summary ?? f.vulnId }}
            </p>
            <button
              v-if="truncated.has(f.id) || fullText.has(f.id)"
              type="button"
              class="link small read-more"
              :aria-expanded="fullText.has(f.id)"
              @click="toggleFull(f.id)"
            >
              {{ fullText.has(f.id) ? 'Réduire' : 'Lire en entier' }}
            </button>
            <p class="meta dot-list small subtle">
              <a v-if="f.url" :href="f.url" target="_blank" rel="noopener" class="link mono">
                {{ f.vulnId }} <ExternalLink :size="11" aria-hidden="true" />
              </a>
              <span v-else class="mono">{{ f.vulnId }}</span>
              <span v-if="f.fixedIn">corrigé en {{ f.fixedIn }}</span>
              <span
                v-if="f.epss != null"
                :class="{ 'warning-text': isNotableEpss(f.epss) }"
                :title="epssTitle(f.epss, f.epssPercentile)"
              >
                EPSS {{ formatEpss(f.epss) }}
              </span>
              <span>vu {{ fromNow(f.firstSeenAt) }}</span>
              <span v-if="f.status === 'fixed'" class="ok-text">corrigé</span>
            </p>
            <p v-if="f.status === 'ignored' && f.note" class="note small">« {{ f.note }} »</p>

            <IgnoreForm v-if="editing === f.id" :finding-id="f.id" @saved="ignored" @cancel="editing = null" />
          </div>
          <button
            v-if="f.status === 'open' && editing !== f.id"
            class="btn btn-ghost btn-sm"
            @click="editing = f.id"
          >
            Ignorer
          </button>
          <button v-else-if="f.status === 'ignored'" class="btn btn-sm" :disabled="reactivating" @click="reactivate(f.id)">
            Réactiver
          </button>
        </li>
      </ul>

      <button
        v-if="collapsible(group.items) && !expanded.has(group.key)"
        class="more link small"
        @click="expand(group.key)"
      >
        Voir les {{ group.items.length - COLLAPSED }} autres
      </button>
    </section>
  </div>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.group-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 20px;
}
.name {
  font-weight: 600;
}
.target {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  font-size: 0.84375rem;
  font-weight: 600;
}
.target .mono {
  font-weight: 500;
}
.fix-path {
  max-width: 80ch;
  margin: 0;
  padding: 0 20px 14px;
  color: var(--text-2);
}
.fix-path code {
  font-size: 0.95em;
}
.command {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding: 10px 10px 10px 16px;
  border-radius: var(--radius-md);
  background: var(--text);
  color: var(--sheet);
}
.command code {
  overflow-wrap: anywhere;
}
.copy {
  flex: none;
  min-block-size: 1.75rem;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, currentColor 14%, transparent);
  color: inherit;
  font: 400 0.8125rem/1 var(--font);
  cursor: pointer;
}
.copy:hover {
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.copy-status {
  margin-left: auto;
  font-size: 0.8125rem;
}
.items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.item {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px 16px;
  padding: 14px 20px;
}
.item {
  border-top: 1px dashed var(--border);
}
.sev {
  width: 86px;
}
.sev :deep(.tag) {
  min-width: 86px;
  justify-content: center;
}
.body {
  flex: 1 1 360px;
  min-width: 0;
}
.item.dim .summary,
.item.dim .sev {
  opacity: 0.6;
}
.summary {
  font-size: 0.90625rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.summary.clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.read-more {
  margin-top: 2px;
}
.meta {
  margin-top: 4px;
}
.meta a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.note {
  margin-top: 6px;
}
.more {
  margin: 0 20px 14px calc(20px + 86px + 16px);
  font-weight: 500;
}
@media (max-width: 45em) {
  .summary.clamped {
    -webkit-line-clamp: 4;
  }
  .more {
    margin-left: 20px;
  }
}
</style>
