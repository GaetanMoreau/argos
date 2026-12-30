<script setup lang="ts">
import { ExternalLink, KeyRound, Lock } from 'lucide-vue-next';
import type { Issuer } from '../../../src/core/settings.ts';

useHead({ title: 'Réglages · Argos' });

const demo = Boolean(useRuntimeConfig().public.demo);
const { message } = useScan();
const { data: settings, error } = await useFetch('/api/settings');
const { data: key } = await useFetch('/api/pagespeed/key', { key: 'pagespeed-key' });
const { data: system } = await useFetch('/api/system', { key: 'system' });

const errorOf = (err: any, fallback: string) => err?.data?.statusMessage ?? fallback;

// Formulaire : copie des réglages enregistrés, comparée à eux pour activer Enregistrer et Annuler.
const issuer = ref<Issuer>({ ...settings.value!.issuer });

const dirty = computed(() => JSON.stringify(issuer.value) !== JSON.stringify(settings.value?.issuer));

function reset() {
  issuer.value = { ...settings.value!.issuer };
  failure.value = null;
}

const saving = ref(false);
const failure = ref<string | null>(null);
async function save(event: Event) {
  if (demo || !dirty.value || !checkForm(event.currentTarget as HTMLFormElement)) return;
  saving.value = true;
  failure.value = null;
  try {
    const saved = await $fetch('/api/settings', {
      method: 'PATCH',
      body: { issuer: issuer.value },
    });
    settings.value = { ...settings.value!, ...saved };
    issuer.value = { ...saved.issuer };
    message.value = { text: 'Réglages enregistrés', tone: 'ok' };
  } catch (err) {
    failure.value = errorOf(err, 'Impossible d’enregistrer les réglages');
  } finally {
    saving.value = false;
  }
}

// Logo : lu dans le navigateur en data URL ; le serveur vérifie le format et la taille.
const MAX_LOGO = 200 * 1024;
const logoInput = ref<HTMLInputElement | null>(null);
const logoError = ref<string | null>(null);
function pickLogo(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  logoError.value = null;
  if (!file) return;
  if (!['image/png', 'image/svg+xml'].includes(file.type)) logoError.value = 'Fichier SVG ou PNG attendu';
  else if (file.size > MAX_LOGO) logoError.value = 'Logo : 200 Ko au plus';
  else {
    const reader = new FileReader();
    reader.onload = () => (issuer.value.logo = reader.result as string);
    reader.readAsDataURL(file);
  }
  (event.target as HTMLInputElement).value = '';
}

const previewNumber = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
})();

// Clé PageSpeed : remplacée ou supprimée tout de suite, dans le fichier de clé (sauf si elle vient de l'environnement).
const replacing = ref(false);
const confirmDelete = ref(false);
const keyInput = ref('');
const fromEnv = computed(() => key.value?.source === 'env');
const keyBusy = ref(false);
const keyError = ref<string | null>(null);
async function sendKey(method: 'POST' | 'DELETE', event?: Event) {
  if (event) {
    const form = event.currentTarget as HTMLFormElement;
    if (!checkForm(form, [[form.querySelector('input'), blankMessage(keyInput.value, 'Collez la clé API PageSpeed.')]])) return;
  }
  keyBusy.value = true;
  keyError.value = null;
  try {
    key.value = await $fetch('/api/pagespeed/key', { method, body: method === 'POST' ? { key: keyInput.value } : undefined });
    keyInput.value = '';
    replacing.value = false;
    confirmDelete.value = false;
  } catch (err) {
    keyError.value = errorOf(err, 'Impossible de modifier la clé');
  } finally {
    keyBusy.value = false;
  }
}
</script>

<template>
  <div v-if="error || !settings" class="panel notice">
    <h1>Erreur de chargement</h1>
    <p class="muted">Les réglages n’ont pas pu être lus.</p>
  </div>

  <div v-else class="settings">
    <header class="page-head">
      <h1>Réglages</h1>
      <p class="muted">Enregistrés dans la base locale d’Argos, sur cet ordinateur. La clé PageSpeed est rangée à part, jamais dans la base.</p>
    </header>

    <section class="panel block" aria-labelledby="issuer-title">
      <div class="block-head">
        <h2 id="issuer-title">Émetteur des rapports</h2>
        <p class="small subtle">Apparaît en tête de chaque rapport de maintenance envoyé à vos clients.</p>
      </div>
      <div class="issuer">
        <!-- Le bouton « Enregistrer », en bas de page, est relié à ce formulaire par son attribut form : Entrée enregistre. -->
        <form id="issuer-form" class="issuer-form" novalidate @submit.prevent="save" @input="clearFieldError">
          <div class="field-grid">
            <div class="field">
              <label for="issuer-name">Nom ou raison sociale</label>
              <input id="issuer-name" v-model="issuer.name" class="input" autocomplete="organization" />
            </div>
            <div class="field">
              <label for="issuer-activity">Activité</label>
              <input id="issuer-activity" v-model="issuer.activity" class="input" />
            </div>
            <div class="field">
              <label for="issuer-city">Ville</label>
              <input id="issuer-city" v-model="issuer.city" class="input" autocomplete="address-level2" />
            </div>
            <div class="field">
              <label for="issuer-email">E-mail de contact <span class="optional">facultatif</span></label>
              <input id="issuer-email" v-model="issuer.email" class="input" type="email" placeholder="contact@exemple.fr" autocomplete="email" />
            </div>
            <div class="field">
              <label for="issuer-siret">SIRET <span class="optional">facultatif</span></label>
              <input id="issuer-siret" v-model="issuer.siret" class="input mono" inputmode="numeric" placeholder="14 chiffres" spellcheck="false" />
            </div>
            <div class="field">
              <span id="issuer-logo" class="field-label">Logo <span class="optional">facultatif</span></span>
              <div v-if="issuer.logo" class="logo">
                <img :src="issuer.logo" alt="Logo actuel" />
                <button type="button" class="btn btn-ghost btn-sm" @click="issuer.logo = null">Retirer</button>
              </div>
              <button v-else type="button" class="logo-pick" aria-describedby="issuer-logo" @click="logoInput?.click()">
                Choisir un fichier SVG ou PNG
              </button>
              <input ref="logoInput" type="file" accept="image/png,image/svg+xml" hidden @change="pickLogo" />
              <p v-if="logoError" class="small critical-text" role="alert">{{ logoError }}</p>
            </div>
          </div>
          <label class="check">
            <input v-model="issuer.mentionArgos" type="checkbox" />
            Mentionner Argos en pied de rapport
          </label>
        </form>

        <div class="preview">
          <p class="small subtle">Aperçu de l’en-tête</p>
          <div class="preview-sheet" aria-hidden="true">
            <ReportHeader class="preview-head" :issuer="issuer" :number="previewNumber" />
            <span class="preview-line" />
            <span class="preview-line" />
            <span class="preview-line" />
          </div>
        </div>
      </div>
    </section>

    <div class="pair">
      <section class="panel block" aria-labelledby="pagespeed-title">
        <div class="block-head">
          <h2 id="pagespeed-title">Google PageSpeed Insights</h2>
          <p class="small subtle">Clé gratuite, nécessaire pour mesurer la vitesse sur mobile.</p>
        </div>
        <template v-if="key?.configured && !replacing">
          <div class="key">
            <Lock :size="18" class="ok-text" aria-hidden="true" />
            <div>
              <p class="key-title">
                {{ key.source === 'env' ? 'Clé donnée par la variable ARGOS_PAGESPEED_KEY' : 'Clé enregistrée dans le dossier de données' }}
              </p>
              <p class="mono small subtle">••••••••••••{{ key.last4 }}</p>
            </div>
          </div>
          <div class="key-actions">
            <template v-if="confirmDelete">
              <button type="button" class="btn btn-danger" :disabled="keyBusy" @click="sendKey('DELETE')">Supprimer la clé</button>
              <button type="button" class="btn btn-ghost" @click="confirmDelete = false">Annuler</button>
            </template>
            <template v-else>
              <button type="button" class="btn" :disabled="demo || fromEnv" @click="replacing = true">Remplacer</button>
              <button type="button" class="btn btn-ghost critical-text" :disabled="demo || fromEnv" @click="confirmDelete = true">
                Supprimer
              </button>
            </template>
          </div>
          <p v-if="fromEnv" class="small muted">Pour la changer, modifiez la variable là où elle est définie, puis relancez Argos.</p>
          <p v-if="confirmDelete" class="small muted">Sans clé, les analyses PageSpeed ne peuvent plus être lancées.</p>
        </template>
        <template v-else>
          <p v-if="!key?.configured" class="key">
            <KeyRound :size="18" class="subtle" aria-hidden="true" />
            <span>
              Aucune clé enregistrée.
              <a href="https://developers.google.com/speed/docs/insights/v5/get-started" target="_blank" rel="noopener" class="link">
                Obtenir une clé <ExternalLink :size="11" aria-hidden="true" />
              </a>
            </span>
          </p>
          <form class="key-form" novalidate @submit.prevent="sendKey('POST', $event)" @input="clearFieldError">
            <input
              v-model="keyInput"
              class="input mono"
              placeholder="AIza…"
              aria-label="Clé API PageSpeed"
              autocomplete="off"
              spellcheck="false" autocapitalize="none" autocorrect="off"
              required
            />
            <button class="btn btn-primary" type="submit" :disabled="demo || keyBusy">Enregistrer la clé</button>
            <button v-if="replacing" type="button" class="btn btn-ghost" @click="replacing = false">Annuler</button>
          </form>
        </template>
        <p v-if="keyError" class="small critical-text" role="alert">{{ keyError }}</p>

        <div class="data">
          <p class="field-label">Données</p>
          <p class="data-text">
            Base locale <span class="mono">{{ settings.database }}</span>, {{ system?.dataPrivacy }}.
          </p>
        </div>
      </section>
    </div>

    <div class="footer">
      <p v-if="failure" class="small critical-text" role="alert">{{ failure }}</p>
      <button type="button" class="btn btn-ghost" :disabled="!dirty || saving" @click="reset">Annuler</button>
      <button type="submit" form="issuer-form" class="btn btn-primary" :disabled="demo || !dirty || saving">
        {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.settings {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.block {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 26px 28px;
}
.block-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.issuer {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 28px;
}
.issuer-form {
  flex: 3 1 460px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.check {
  gap: 8px;
  font-size: 0.84375rem;
}
.logo-pick {
  min-block-size: 2.625rem;
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 0.84375rem;
  cursor: pointer;
}
.logo-pick:hover {
  border-color: var(--accent);
  color: var(--text);
}
.logo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-block-size: 2.625rem;
  padding: 0 4px 0 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--sheet);
}
.logo img {
  max-width: 120px;
  max-height: 30px;
}
.preview {
  flex: 2 1 280px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.preview-sheet {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px 24px 18px;
  background: var(--sheet);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--text) 12%, transparent);
}
/* L'en-tête du rapport à l'échelle de l'aperçu (17 px → 13 px). */
.preview-head {
  zoom: 0.76;
}
.preview-line {
  height: 6px;
  width: 70%;
  background: var(--border-soft);
}
.preview-line:nth-of-type(2) {
  width: 90%;
}
.preview-line:nth-of-type(3) {
  width: 55%;
}
.pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
  gap: 22px;
}
.key {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 0.84375rem;
}
.key-title {
  font-weight: 600;
}
.key-actions {
  display: flex;
  gap: 8px;
}
.data {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--border-soft);
}
.data-text {
  color: var(--text-2);
  font-size: 0.84375rem;
}
.data-text .mono {
  font-size: 0.78125rem;
}
.footer {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
}
.footer p {
  margin-right: auto;
}
@media (max-width: 45em) {
  .block {
    padding: 20px;
  }
}
</style>
