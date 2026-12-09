<script setup lang="ts">
import { ArrowRight, ExternalLink } from 'lucide-vue-next';
import type { listFindings } from '../../../src/core/queries.ts';
import { compareVersions } from '../../../src/core/version.ts';

type FindingItem = ReturnType<typeof listFindings>[number];

const props = defineProps<{
  findings: FindingItem[];
  /** Une carte par composant (fiche site) ; sinon liste à plat avec le nom du site. */
  grouped?: boolean;
}>();
const emit = defineEmits<{ changed: [] }>();

const COLLAPSED = 4;
const expanded = ref(new Set<string>());

const groups = computed(() => {
  if (!props.grouped) return [{ key: 'all', items: props.findings, head: null }];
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

// Seuls les groupes d'un même composant se replient ; la liste globale reste complète.
const collapsible = (items: FindingItem[]) => props.grouped && items.length > COLLAPSED;
const visible = (key: string, items: FindingItem[]) =>
  collapsible(items) && !expanded.value.has(key) ? items.slice(0, COLLAPSED) : items;

function expand(key: string) {
  expanded.value = new Set([...expanded.value, key]);
}

// Certaines sources livrent une description complète en guise de titre : deux lignes, puis clic pour tout lire.
const fullText = ref(new Set<number>());
function showFull(id: number) {
  fullText.value = new Set([...fullText.value, id]);
}

const copied = ref<string | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;
async function copy(command: string) {
  await navigator.clipboard.writeText(command);
  copied.value = command;
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => (copied.value = null), 2000);
}
onBeforeUnmount(() => clearTimeout(copiedTimer));

const editing = ref<number | null>(null);
const note = ref('');
const saving = ref(false);
const failure = ref<string | null>(null);

function startIgnore(id: number) {
  editing.value = id;
  note.value = '';
  failure.value = null;
  nextTick(() => document.getElementById(`note-${id}`)?.focus());
}

async function update(id: number, status: 'open' | 'ignored') {
  saving.value = true;
  failure.value = null;
  try {
    await $fetch(`/api/findings/${id}`, { method: 'PATCH', body: { status, note: note.value } });
    editing.value = null;
    emit('changed');
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="list" :class="{ grouped }">
    <section v-for="group in groups" :key="group.key" class="group" :class="{ panel: grouped }">
      <template v-if="group.head">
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
            <button
              type="button"
              class="copy"
              @click="copy(UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component)!)"
            >
              {{ copied === UPDATE_COMMANDS[group.head.fixPath.manager](group.head.component) ? 'Copié' : 'Copier' }}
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
      </template>

      <ul class="items">
        <li v-for="f in visible(group.key, group.items)" :key="f.id" class="item" :class="{ dim: f.status !== 'open' }">
          <SeverityTag :severity="f.severity" :kev="f.isKev" class="sev" />
          <div class="body">
            <div v-if="!grouped" class="where small">
              <NuxtLink :to="`/sites/${f.siteId}`" class="site">{{ f.siteName }}</NuxtLink>
              <span class="subtle">·</span>
              <span class="mono">{{ f.component }}@{{ f.version }}</span>
              <span v-if="f.isDev" class="tag">dev</span>
              <template v-if="f.fixedIn">
                <ArrowRight :size="12" class="subtle" aria-hidden="true" />
                <span class="mono">{{ f.fixedIn }}</span>
              </template>
            </div>
            <p
              class="summary"
              :class="{ clamped: !fullText.has(f.id) }"
              :title="fullText.has(f.id) ? undefined : 'Cliquer pour lire en entier'"
              @click="showFull(f.id)"
            >
              {{ f.summary ?? f.vulnId }}
            </p>
            <p class="meta small subtle">
              <a v-if="f.url" :href="f.url" target="_blank" rel="noopener" class="link mono">
                {{ f.vulnId }} <ExternalLink :size="11" aria-hidden="true" />
              </a>
              <span v-else class="mono">{{ f.vulnId }}</span>
              <span v-if="grouped && f.fixedIn">corrigé en {{ f.fixedIn }}</span>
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

            <form v-if="editing === f.id" class="ignore-form" @submit.prevent="update(f.id, 'ignored')">
              <label :for="`note-${f.id}`" class="ignore-label">Pourquoi ignorer cette faille ?</label>
              <textarea
                :id="`note-${f.id}`"
                v-model="note"
                class="input"
                rows="3"
                placeholder="ex. fonctionnalité non utilisée sur ce site"
                required
                @keydown.esc="editing = null"
              />
              <p class="small subtle">La raison reste visible sur la fiche. Les autres failles du composant restent signalées.</p>
              <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
              <div class="ignore-actions">
                <button class="btn btn-ghost" type="button" @click="editing = null">Annuler</button>
                <button class="btn btn-primary" type="submit" :disabled="saving || !note.trim()">Ignorer la faille</button>
              </div>
            </form>
          </div>
          <button
            v-if="f.status === 'open' && editing !== f.id"
            class="btn btn-ghost btn-sm"
            @click="startIgnore(f.id)"
          >
            Ignorer
          </button>
          <button v-else-if="f.status === 'ignored'" class="btn btn-sm" :disabled="saving" @click="update(f.id, 'open')">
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
.list.grouped {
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
  font-size: 13.5px;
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
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, currentColor 14%, transparent);
  color: inherit;
  font: 400 13px/1 var(--font);
  cursor: pointer;
}
.copy:hover {
  background: color-mix(in srgb, currentColor 22%, transparent);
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
.grouped .item,
.item + .item {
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
.where {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 2px;
}
.site {
  font-weight: 600;
}
.site:hover {
  color: var(--accent);
}
.summary {
  font-size: 14.5px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.summary.clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  cursor: pointer;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  margin-top: 4px;
}
.meta > * + *::before {
  content: '·';
  margin: 0 6px;
  color: var(--text-4);
}
.meta a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.note {
  margin-top: 6px;
  color: var(--text-3);
  font-style: italic;
}
.ignore-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.ignore-label {
  font-weight: 600;
}
.ignore-form textarea {
  height: auto;
  padding: 10px 14px;
  line-height: 1.5;
  resize: vertical;
}
.ignore-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.more {
  margin: 0 20px 14px calc(20px + 86px + 16px);
  font-weight: 500;
}
@media (max-width: 720px) {
  .summary.clamped {
    -webkit-line-clamp: 4;
  }
  .more {
    margin-left: 20px;
  }
}
</style>
