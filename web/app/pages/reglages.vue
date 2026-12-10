<script setup lang="ts">
import { ExternalLink, KeyRound, Lock } from 'lucide-vue-next';
import type { Issuer, NotificationMode } from '../../../src/core/settings.ts';

useHead({ title: 'Réglages · Argos' });

const demo = Boolean(useRuntimeConfig().public.demo);
const { message } = useScan();
const { data: settings, error } = await useFetch('/api/settings');
const { data: schedule } = await useFetch('/api/schedule', { key: 'schedule' });
const { data: key } = await useFetch('/api/pagespeed/key', { key: 'pagespeed-key' });

const errorOf = (err: any, fallback: string) => err?.data?.statusMessage ?? fallback;

// Formulaire : copie des réglages enregistrés, comparée à eux pour activer Enregistrer et Annuler.
const issuer = ref<Issuer>({ ...settings.value!.issuer });
const notifications = ref<NotificationMode>(settings.value!.notifications);
const at = ref(schedule.value?.at ?? '09:00');

const issuerChanged = computed(() => JSON.stringify(issuer.value) !== JSON.stringify(settings.value?.issuer));
const atChanged = computed(() => Boolean(schedule.value?.active) && at.value.trim() !== schedule.value?.at);
const dirty = computed(
  () => issuerChanged.value || notifications.value !== settings.value?.notifications || atChanged.value,
);

function reset() {
  issuer.value = { ...settings.value!.issuer };
  notifications.value = settings.value!.notifications;
  at.value = schedule.value?.at ?? '09:00';
  failure.value = null;
}

const saving = ref(false);
const failure = ref<string | null>(null);
async function save() {
  saving.value = true;
  failure.value = null;
  try {
    const saved = await $fetch('/api/settings', {
      method: 'PATCH',
      body: { issuer: issuer.value, notifications: notifications.value },
    });
    settings.value = { ...settings.value!, ...saved };
    issuer.value = { ...saved.issuer };
    if (atChanged.value) schedule.value = await $fetch('/api/schedule', { method: 'PUT', body: { at: at.value } });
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

// Scan quotidien : installer et désinstaller agissent tout de suite, comme `argos schedule`.
const scheduling = ref(false);
const scheduleError = ref<string | null>(null);
async function setSchedule(method: 'PUT' | 'DELETE') {
  scheduling.value = true;
  scheduleError.value = null;
  try {
    schedule.value = await $fetch('/api/schedule', { method, body: method === 'PUT' ? { at: at.value } : undefined });
    at.value = schedule.value.at ?? at.value;
  } catch (err) {
    scheduleError.value = errorOf(err, 'Impossible de modifier le scan quotidien');
  } finally {
    scheduling.value = false;
  }
}

const NOTIFICATIONS: [NotificationMode, string][] = [
  ['all', 'Urgences tout de suite, le reste en un résumé'],
  ['urgent', 'Urgences seulement'],
  ['none', 'Aucune'],
];

// Clé PageSpeed : remplacée ou supprimée tout de suite, dans le trousseau.
const replacing = ref(false);
const confirmDelete = ref(false);
const keyInput = ref('');
const keyBusy = ref(false);
const keyError = ref<string | null>(null);
async function sendKey(method: 'POST' | 'DELETE') {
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
    <h2>Erreur de chargement</h2>
    <p class="muted">Les réglages n’ont pas pu être lus.</p>
  </div>

  <div v-else class="settings">
    <header class="page-head">
      <h1>Réglages</h1>
      <p class="muted">Enregistrés dans la base locale d’Argos, sur ce Mac. La clé PageSpeed reste dans le trousseau.</p>
    </header>

    <section class="panel block" aria-labelledby="issuer-title">
      <div class="block-head">
        <h2 id="issuer-title">Émetteur des rapports</h2>
        <p class="small subtle">Apparaît en tête de chaque rapport de maintenance envoyé à vos clients.</p>
      </div>
      <div class="issuer">
        <div class="issuer-form">
          <div class="grid">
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
              <input id="issuer-siret" v-model="issuer.siret" class="input mono" inputmode="numeric" placeholder="14 chiffres" />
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
              <p v-if="logoError" class="small critical-text">{{ logoError }}</p>
            </div>
          </div>
          <label class="check">
            <input v-model="issuer.mentionArgos" type="checkbox" />
            Mentionner Argos en pied de rapport
          </label>
        </div>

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
      <section class="panel block" aria-labelledby="schedule-title">
        <div class="block-head">
          <h2 id="schedule-title">Scan quotidien</h2>
          <p class="small subtle">Lancé par macOS (launchd), rattrapé au réveil si le Mac dormait.</p>
        </div>
        <div class="schedule">
          <div class="field schedule-at">
            <label for="schedule-at">Heure</label>
            <input id="schedule-at" v-model="at" class="input mono" inputmode="numeric" placeholder="09:00" />
          </div>
          <span v-if="schedule?.needsReinstall" class="state warning-text">
            <span class="state-dot" aria-hidden="true" />À réinstaller
          </span>
          <span v-else-if="schedule?.active" class="state ok-text"><span class="state-dot" aria-hidden="true" />Installé</span>
          <span v-else class="state subtle"><span class="state-dot state-dot-off" aria-hidden="true" />Inactif</span>
          <button
            v-if="schedule?.active && !schedule.needsReinstall"
            type="button"
            class="btn schedule-action"
            :disabled="demo || scheduling"
            @click="setSchedule('DELETE')"
          >
            Désinstaller
          </button>
          <button v-else type="button" class="btn btn-primary schedule-action" :disabled="demo || scheduling" @click="setSchedule('PUT')">
            {{ schedule?.needsReinstall ? 'Réinstaller' : 'Installer' }}
          </button>
        </div>
        <p v-if="schedule?.needsReinstall" class="small muted">
          La version de Node enregistrée dans l’agent n’existe plus : le scan quotidien échoue jusqu’à la réinstallation.
        </p>
        <p v-else-if="!schedule?.active" class="small muted">
          À l’installation, macOS signale un élément d’arrière-plan ajouté : c’est cet agent.
        </p>
        <p v-if="scheduleError" class="small critical-text" role="alert">{{ scheduleError }}</p>

        <fieldset class="notifications">
          <legend class="field-label">Notifications macOS</legend>
          <label v-for="[value, label] in NOTIFICATIONS" :key="value" class="check">
            <input v-model="notifications" type="radio" name="notifications" :value="value" />
            {{ label }}
          </label>
        </fieldset>
      </section>

      <section class="panel block" aria-labelledby="pagespeed-title">
        <div class="block-head">
          <h2 id="pagespeed-title">Google PageSpeed Insights</h2>
          <p class="small subtle">Clé gratuite, nécessaire pour mesurer la vitesse sur mobile.</p>
        </div>
        <template v-if="key?.configured && !replacing">
          <div class="key">
            <Lock :size="18" class="ok-text" aria-hidden="true" />
            <div>
              <p class="key-title">Clé enregistrée dans le trousseau</p>
              <p class="mono small subtle">{{ key.masked }}</p>
            </div>
          </div>
          <div class="key-actions">
            <template v-if="confirmDelete">
              <button type="button" class="btn btn-danger" :disabled="keyBusy" @click="sendKey('DELETE')">Supprimer la clé</button>
              <button type="button" class="btn btn-ghost" @click="confirmDelete = false">Annuler</button>
            </template>
            <template v-else>
              <button type="button" class="btn" :disabled="demo" @click="replacing = true">Remplacer</button>
              <button type="button" class="btn btn-ghost critical-text" :disabled="demo" @click="confirmDelete = true">Supprimer</button>
            </template>
          </div>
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
          <form class="key-form" @submit.prevent="sendKey('POST')">
            <input v-model="keyInput" class="input mono" placeholder="AIza…" aria-label="Clé API PageSpeed" autocomplete="off" required />
            <button class="btn btn-primary" type="submit" :disabled="demo || keyBusy || !keyInput.trim()">Enregistrer la clé</button>
            <button v-if="replacing" type="button" class="btn btn-ghost" @click="replacing = false">Annuler</button>
          </form>
        </template>
        <p v-if="keyError" class="small critical-text" role="alert">{{ keyError }}</p>

        <div class="data">
          <p class="field-label">Données</p>
          <p class="data-text">
            Base locale <span class="mono">{{ settings.database }}</span>, lisible par votre seul compte.
          </p>
        </div>
      </section>
    </div>

    <div class="footer">
      <p v-if="failure" class="small critical-text" role="alert">{{ failure }}</p>
      <button type="button" class="btn btn-ghost" :disabled="!dirty || saving" @click="reset">Annuler</button>
      <button type="button" class="btn btn-primary" :disabled="demo || !dirty || saving" @click="save">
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
.page-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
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
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.check {
  gap: 8px;
  font-size: 13.5px;
}
.logo-pick {
  height: 42px;
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 13.5px;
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
  height: 42px;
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
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 22px;
}
.schedule {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}
.schedule-at {
  width: 120px;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  font-size: 13.5px;
}
.state-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: currentColor;
}
.state-dot-off {
  background: transparent;
  border: 1.5px dashed var(--unknown);
}
.schedule-action {
  margin-left: auto;
}
.notifications {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 14px 0 0;
  border: 0;
  border-top: 1px solid var(--border-soft);
}
.notifications legend {
  float: left;
  padding: 0;
  margin-bottom: 4px;
}
.notifications legend + .check {
  clear: both;
}
.key {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 13.5px;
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
  font-size: 13.5px;
}
.data-text .mono {
  font-size: 12.5px;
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
@media (max-width: 720px) {
  .block {
    padding: 20px;
  }
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
