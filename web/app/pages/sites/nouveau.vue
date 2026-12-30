<script setup lang="ts">
import { AlertCircle, Check, FolderSearch } from 'lucide-vue-next';
import type { FolderSummary } from '../../../../src/core/folder.ts';

useHead({ title: 'Ajouter un site · Argos' });

const demo = Boolean(useRuntimeConfig().public.demo);
const route = useRoute();
const { data: clients } = await useFetch('/api/clients', { key: 'clients' });
const { data: system } = await useFetch('/api/system', { key: 'system' });

// Client : existant (présélectionné depuis le Parc filtré sur un client) ou créé avec le site.
const clientMode = ref<'existing' | 'new'>(clients.value?.length ? 'existing' : 'new');
const preselected = clients.value?.find((c) => c.id === Number(route.query.client));
const clientId = ref(preselected ? String(preselected.id) : '');
const newClient = ref('');

const path = ref('');
const name = ref('');
const nameTouched = ref(false);
const url = ref('');
const hosting = ref('');
const phpVersion = ref('');
const dkimSelector = ref('');
const scanAfter = ref(true);

interface Inspection {
  path: string;
  exists: boolean;
  stack: string[];
  registered: boolean;
  suggestions: string[];
  defaultName: string;
  workspaces: { path: string; stack: string[]; registered: boolean }[];
  folder: FolderSummary | null;
}
const inspection = ref<Inspection | null>(null);
const checking = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(path, (value) => {
  clearTimeout(timer);
  if (!value.trim()) return (inspection.value = null);
  checking.value = true;
  timer = setTimeout(async () => {
    try {
      inspection.value = await $fetch<Inspection>('/api/inspect', { query: { path: value } });
      // Nom proposé d'après le dossier, tant que l'utilisateur ne l'a pas saisi lui-même.
      if (!nameTouched.value && inspection.value.exists) name.value = inspection.value.defaultName;
    } finally {
      checking.value = false;
    }
  }, 250);
});

const stackNames = (ids: string[]) => ids.map((s) => STACK_LABELS[s] ?? s).join(' + ');
const pathState = computed(() => {
  const i = inspection.value;
  if (!i || checking.value) return null;
  // Chemin en cours de saisie : on oriente au lieu d'alarmer.
  if (!i.exists && i.suggestions.length) {
    return { tone: 'neutral', text: plural(i.suggestions.length, 'dossier correspond', 'dossiers correspondent') };
  }
  if (!i.exists) return { tone: 'critical', text: 'Dossier introuvable' };
  if (i.registered) return { tone: 'critical', text: 'Ce dossier est déjà suivi' };
  if (!i.stack.length && i.workspaces.length) {
    return { tone: 'neutral', text: 'Monorepo : chaque projet est suivi comme un site à part. Choisissez-en un :' };
  }
  if (!i.stack.length) {
    return { tone: 'warning', text: 'Aucune stack reconnue : Argos lit les projets WordPress, Kirby, Composer et JavaScript' };
  }
  if (i.folder?.problem) return { tone: 'warning', text: `Le scan échouera : ${i.folder.problem}` };
  const lockfile = i.folder?.lockfiles.length ? ', lockfile trouvé' : '';
  return { tone: 'ok', text: `Projet ${stackNames(i.stack)} reconnu${lockfile}` };
});

const RUNTIMES: Record<string, string> = { nodejs: 'Node', php: 'PHP' };
const folder = computed(() => (inspection.value?.exists && !checking.value ? inspection.value.folder : null));

/** Refus du dossier à la soumission (le bouton reste actif, voir checkForm). */
const pathProblem = computed(() => {
  if (!path.value.trim()) return 'Indiquez le dossier du projet.';
  if (checking.value || !inspection.value) return 'Vérification du dossier en cours, réessayez dans un instant.';
  if (!inspection.value.exists) return 'Dossier introuvable : vérifiez le chemin.';
  if (inspection.value.registered) return 'Ce dossier est déjà suivi.';
  return null;
});

const saving = ref(false);
const failure = ref<string | null>(null);
const { run } = useScan();

async function submit(event: Event) {
  if (demo) return;
  const ok = checkForm(event.currentTarget as HTMLFormElement, [
    [document.getElementById('site-path') as HTMLInputElement, pathProblem.value],
    [
      document.getElementById('site-new-client') as HTMLInputElement | null,
      clientMode.value === 'new' ? blankMessage(newClient.value, 'Indiquez le nom du client.') : null,
    ],
  ]);
  if (!ok) return;
  saving.value = true;
  failure.value = null;
  try {
    const site = await $fetch('/api/sites', {
      method: 'POST',
      body: {
        path: path.value,
        clientId: clientMode.value === 'existing' ? Number(clientId.value) : undefined,
        newClient: clientMode.value === 'new' ? newClient.value : undefined,
        name: name.value,
        url: url.value,
        hosting: hosting.value,
        phpVersion: phpVersion.value,
        dkimSelector: dkimSelector.value,
      },
    });
    await refreshNuxtData(['clients']);
    await navigateTo(`/sites/${site.id}`);
    if (scanAfter.value) await run(site.id);
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible d’ajouter ce site';
  } finally {
    saving.value = false;
  }
}

onMounted(() => document.getElementById('site-path')?.focus());
</script>

<template>
  <div class="add">
    <nav class="crumbs" aria-label="Fil d’Ariane">
      <ol>
        <li><NuxtLink to="/">Parc</NuxtLink></li>
        <!-- Lien vers la page même : NuxtLink y pose aria-current="page". -->
        <li><NuxtLink to="/sites/nouveau">Ajouter un site</NuxtLink></li>
      </ol>
    </nav>
    <header class="page-head">
      <h1>Ajouter un site</h1>
      <p class="muted">Collez le chemin du dossier du projet sur cet ordinateur. Argos lit ses fichiers sans rien installer ni exécuter.</p>
    </header>

    <div class="layout">
      <form class="panel form" novalidate @submit.prevent="submit" @input="clearFieldError">
        <div class="field">
          <label for="site-path">Dossier du projet</label>
          <input
            id="site-path"
            v-model="path"
            class="input mono"
            :class="pathState && `input-${pathState.tone}`"
            list="path-suggestions"
            aria-describedby="site-path-state"
            :placeholder="system?.pathPlaceholder"
            autocomplete="off"
            spellcheck="false"
            required
          />
          <datalist id="path-suggestions">
            <option v-for="s in inspection?.suggestions ?? []" :key="s" :value="s" />
          </datalist>
          <p v-if="checking" class="hint subtle"><FolderSearch :size="13" aria-hidden="true" /> Vérification…</p>
          <p v-else-if="pathState" id="site-path-state" class="hint" :class="`hint-${pathState.tone}`" role="status">
            <Check v-if="pathState.tone === 'ok'" :size="14" aria-hidden="true" />
            <FolderSearch v-else-if="pathState.tone === 'neutral'" :size="14" aria-hidden="true" />
            <AlertCircle v-else :size="14" aria-hidden="true" />
            {{ pathState.text }}
          </p>
          <div v-if="!checking && inspection?.workspaces.length" class="workspaces">
            <button
              v-for="w in inspection.workspaces"
              :key="w.path"
              type="button"
              class="btn btn-sm"
              :disabled="w.registered"
              :title="w.registered ? 'Déjà suivi' : w.path"
              @click="path = w.path"
            >
              {{ lastSegment(w.path) }}
              <span class="subtle">{{ w.registered ? 'déjà suivi' : stackNames(w.stack) }}</span>
            </button>
          </div>
        </div>

        <fieldset class="client">
          <legend class="field-label">Client</legend>
          <div class="client-row">
            <div class="segmented" role="radiogroup" aria-label="Type de client">
              <label>
                <input v-model="clientMode" type="radio" name="client-mode" value="existing" :disabled="!clients?.length" />
                <span>Existant</span>
              </label>
              <label>
                <input v-model="clientMode" type="radio" name="client-mode" value="new" />
                <span>Nouveau</span>
              </label>
            </div>
            <template v-if="clientMode === 'existing'">
              <label for="site-client" class="sr-only">Client existant</label>
              <select id="site-client" v-model="clientId" class="select client-input" :class="{ 'select-empty': !clientId }" required>
                <option value="" disabled>Choisir un client…</option>
                <option v-for="c in clients ?? []" :key="c.id" :value="String(c.id)">{{ c.name }}</option>
              </select>
            </template>
            <template v-else>
              <label for="site-new-client" class="sr-only">Nom du nouveau client</label>
              <input id="site-new-client" v-model="newClient" class="input client-input" placeholder="Nom du client" required />
            </template>
          </div>
        </fieldset>

        <div class="field-grid">
          <div class="field">
            <label for="site-name">Nom du site</label>
            <input
              id="site-name"
              v-model="name"
              class="input"
              placeholder="Nom du dossier"
              aria-describedby="site-name-hint"
              @input="nameTouched = true"
            />
            <p v-if="!nameTouched && name" id="site-name-hint" class="small subtle">Proposé d’après le nom du dossier</p>
          </div>
          <div class="field">
            <label for="site-hosting">Hébergement <span class="optional">facultatif</span></label>
            <input id="site-hosting" v-model="hosting" class="input" placeholder="OVH, o2switch, VPS…" />
          </div>
        </div>

        <div class="field">
          <label for="site-url">Adresse du site en ligne <span class="optional">facultatif</span></label>
          <input
            id="site-url"
            v-model="url"
            class="input"
            type="text"
            inputmode="url"
            placeholder="https://mon-site.fr"
            aria-describedby="site-url-hint"
            spellcheck="false" autocapitalize="none" autocorrect="off"
          />
          <p id="site-url-hint" class="small subtle">
            Ajoute les vérifications en ligne : HTTPS et certificat, en-têtes, fichiers exposés, nom de domaine, e-mail et
            vitesse.
          </p>
        </div>

        <details class="advanced">
          <summary>Options avancées : version de PHP en production, sélecteur DKIM</summary>
          <div class="field-grid">
            <div class="field">
              <label for="site-php">Version de PHP en production <span class="optional">facultatif</span></label>
              <input
                id="site-php"
                v-model="phpVersion"
                class="input mono"
                inputmode="decimal"
                placeholder="8.3"
                aria-describedby="site-php-hint"
                spellcheck="false"
              />
              <p id="site-php-hint" class="small subtle">Vide : Argos l’estime au scan.</p>
            </div>
            <div class="field">
              <label for="site-dkim">Sélecteur DKIM <span class="optional">facultatif</span></label>
              <input
                id="site-dkim"
                v-model="dkimSelector"
                class="input mono"
                placeholder="s2024"
                aria-describedby="site-dkim-hint"
                spellcheck="false" autocapitalize="none" autocorrect="off"
              />
              <p id="site-dkim-hint" class="small subtle">Le nom avant « ._domainkey ». Vide : sélecteurs courants.</p>
            </div>
          </div>
        </details>

        <div class="footer">
          <label class="check">
            <input v-model="scanAfter" type="checkbox" />
            Lancer un scan juste après
          </label>
          <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
          <div class="actions">
            <NuxtLink to="/" class="btn btn-ghost">Annuler</NuxtLink>
            <button
              type="submit"
              class="btn"
              :class="{ 'btn-primary': !demo }"
              :disabled="demo || saving"
              :title="demo ? 'Démonstration : lecture seule' : undefined"
            >
              {{ saving ? 'Ajout…' : 'Ajouter le site' }}
            </button>
          </div>
        </div>
      </form>

      <aside class="panel folder" aria-labelledby="folder-title">
        <h2 id="folder-title" class="panel-title">Dans ce dossier</h2>
        <template v-if="folder">
          <dl class="folder-facts">
            <template v-if="folder.stack.length">
              <dt>Stack</dt>
              <dd>{{ folder.stack.join(' + ') }}</dd>
            </template>
            <template v-for="r in folder.runtimes" :key="r.name">
              <dt>{{ RUNTIMES[r.name] ?? r.name }}</dt>
              <dd class="mono">{{ r.version }}</dd>
            </template>
            <template v-if="folder.lockfiles.length">
              <dt>Lockfile</dt>
              <dd class="mono">{{ folder.lockfiles.join(', ') }}</dd>
            </template>
            <template v-if="folder.extensions">
              <dt>Extensions</dt>
              <dd>{{ plural(folder.extensions, 'extension ou thème', 'extensions et thèmes') }}</dd>
            </template>
            <template v-if="folder.packages.total">
              <dt>Dépendances</dt>
              <dd>{{ folder.packages.total }}, dont {{ plural(folder.packages.direct, 'directe', 'directes') }}</dd>
            </template>
            <template v-if="folder.packages.dev">
              <dt>Dev</dt>
              <dd>{{ plural(folder.packages.dev, 'dépendance de développement', 'dépendances de développement') }}</dd>
            </template>
            <template v-if="folder.modifiedAt">
              <dt>Modifié</dt>
              <dd :title="formatDate(folder.modifiedAt)">{{ fromNow(folder.modifiedAt) }}</dd>
            </template>
          </dl>
          <p class="folder-note">
            {{
              inspection?.registered
                ? 'Ce dossier est déjà suivi : ouvrez sa fiche depuis le Parc.'
                : 'Ce dossier n’est encore suivi par aucun site. Le premier scan prend en général moins d’une minute.'
            }}
          </p>
        </template>
        <p v-else class="small muted">
          Choisissez un dossier : Argos indique ici la stack, les lockfiles et le nombre de dépendances qu’il y trouve.
        </p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.add {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.layout {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 22px;
}
.form {
  flex: 3 1 520px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 28px;
}
.input-ok {
  border-color: var(--ok);
}
.input-critical {
  border-color: var(--critical);
}
/* Flèche native de la datalist : les suggestions apparaissent à la saisie. */
#site-path::-webkit-calendar-picker-indicator {
  display: none !important;
}
.hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78125rem;
}
.hint-ok {
  color: var(--ok);
}
.hint-neutral {
  color: var(--text-4);
}
.hint-warning {
  color: var(--warning);
}
.hint-critical {
  color: var(--critical);
}
.workspaces {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.client {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}
.client legend {
  padding: 0;
  margin-bottom: 8px;
}
.client-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.client-input {
  flex: 1 1 220px;
  min-width: 0;
}
.select-empty {
  color: var(--text-4);
}
.select option {
  color: var(--text);
}
.advanced summary {
  color: var(--text-2);
  font-size: 0.84375rem;
  cursor: pointer;
}
.advanced[open] summary {
  margin-bottom: 16px;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding-top: 18px;
  border-top: 1px solid var(--border-soft);
}
.footer .check {
  gap: 8px;
  font-size: 0.84375rem;
}
.actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
.folder {
  flex: 2 1 300px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px 24px;
}
.folder-facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 10px 16px;
  margin: 0;
  font-size: 0.84375rem;
}
.folder-facts dt {
  color: var(--text-4);
}
.folder-facts dd {
  margin: 0;
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.folder-note {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  color: var(--text-3);
  font-size: 0.78125rem;
}
@media (max-width: 45em) {
  .form {
    padding: 20px;
  }
  .actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
