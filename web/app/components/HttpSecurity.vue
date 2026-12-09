<script setup lang="ts">
import { AlertTriangle, Check, ExternalLink, X } from 'lucide-vue-next';
import type { HttpReport } from '../../../src/core/web/check.ts';
import { caaAllows } from '../../../src/core/web/caa-authorities.ts';
import { versionGaps } from '../../../src/core/web/wp-version-gaps.ts';

const props = defineProps<{
  siteId: number;
  url: string | null;
  report: HttpReport | null;
  /** Versions de la copie locale par techno (wordpress, nuxt, kirby). */
  localVersions: Record<string, string>;
  /** Sélecteur DKIM indiqué pour le site, essayé avant les sélecteurs courants. */
  dkimSelector: string | null;
}>();
const emit = defineEmits<{ changed: [] }>();

const { running, run } = useScan();

// Sélecteur DKIM : saisie en place, puis nouveau scan pour vérifier la clé.
const editingDkim = ref(false);
const dkimInput = ref('');
const savingDkim = ref(false);
const dkimError = ref<string | null>(null);
function startDkimEdit() {
  dkimInput.value = props.dkimSelector ?? '';
  dkimError.value = null;
  editingDkim.value = true;
  nextTick(() => document.getElementById('dkim-selector')?.focus());
}
async function saveDkim() {
  savingDkim.value = true;
  dkimError.value = null;
  try {
    await $fetch(`/api/sites/${props.siteId}`, { method: 'PATCH', body: { dkimSelector: dkimInput.value } });
    editingDkim.value = false;
    await run(props.siteId);
    emit('changed');
  } catch (err: any) {
    dkimError.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer le sélecteur';
  } finally {
    savingDkim.value = false;
  }
}

// Site sans URL : saisie en place, puis vérification immédiate.
const urlInput = ref('');
const saving = ref(false);
const failure = ref<string | null>(null);
async function saveUrl() {
  saving.value = true;
  failure.value = null;
  try {
    await $fetch(`/api/sites/${props.siteId}`, { method: 'PATCH', body: { url: urlInput.value } });
    await run(props.siteId);
    emit('changed');
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer l’URL';
  } finally {
    saving.value = false;
  }
}

const daysLeft = computed(() => daysUntil(props.report?.cert?.validTo));
const certTone = computed(() => {
  const c = props.report?.cert;
  if (!c) return '';
  if (!c.trusted || (daysLeft.value ?? 0) <= 7) return 'critical';
  return (daysLeft.value ?? 0) <= 30 ? 'warning' : 'ok';
});
const tech = computed(() => props.report?.tech ?? null);
const pathOf = (url: string) => new URL(url).pathname;
const onlineGaps = computed(() => (props.report?.wpPlugins ? versionGaps(props.report.wpPlugins).length : 0));
const caaMismatch = computed(() => {
  const { caa, cert } = props.report ?? {};
  return Boolean(caa?.issue && cert?.issuer && caaAllows([cert.issuer], caa.issue) === false);
});
const exposed = computed(() => props.report?.exposures?.filter((e) => e.status === 'exposed') ?? []);
const domainDays = computed(() => daysUntil(props.report?.domain?.expiresAt));
const domainTone = computed(() =>
  domainDays.value == null ? '' : domainDays.value <= 7 ? 'critical-text' : domainDays.value <= 30 ? 'warning-text' : 'ok-text',
);
const localVersion = computed(() => (tech.value ? (props.localVersions[tech.value.name.toLowerCase()] ?? null) : null));
const versionMismatch = computed(
  () => tech.value?.version && localVersion.value && tech.value.version !== localVersion.value,
);
const securityHeadersUrl = computed(() =>
  props.url ? `https://securityheaders.com/?q=${encodeURIComponent(props.url)}&followRedirects=on` : null,
);
</script>

<template>
  <div v-if="!url" class="panel notice">
    <h2>Pas d’URL pour ce site</h2>
    <p class="muted">Indiquez l’adresse du site en production : Argos vérifiera HTTPS, le certificat et les en-têtes de sécurité à chaque scan.</p>
    <form class="url-form" @submit.prevent="saveUrl">
      <input v-model="urlInput" class="input" placeholder="mon-site.fr" inputmode="url" aria-label="URL du site" required />
      <button class="btn btn-primary" type="submit" :disabled="saving || running || !urlInput.trim()">
        {{ saving || running ? 'Vérification…' : 'Enregistrer et vérifier' }}
      </button>
    </form>
    <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
  </div>

  <div v-else-if="!report" class="panel notice">
    <h2>Pas encore vérifié</h2>
    <p class="muted">Le prochain scan de ce site vérifiera {{ displayUrl(url) }}.</p>
  </div>

  <template v-else>
    <div v-if="report.error" class="panel notice">
      <h2>{{ report.cert ? 'Certificat refusé' : 'Site injoignable lors du dernier scan' }}</h2>
      <p class="muted">{{ report.error }}</p>
    </div>

    <dl v-if="report.finalUrl" class="panel facts">
      <div>
        <dt>Note des en-têtes</dt>
        <dd><GradeTag :grade="report.grade" large /></dd>
      </div>
      <div>
        <dt>HTTPS</dt>
        <dd>
          <span v-if="!report.https" class="critical-text">Non servi en HTTPS</span>
          <span v-else-if="report.httpsRedirect === false" class="warning-text">http:// ne redirige pas</span>
          <span v-else-if="report.httpsRedirect == null" class="muted">Actif (redirection non vérifiée)</span>
          <span v-else class="ok-text">Actif, http:// redirigé</span>
        </dd>
      </div>
      <div>
        <dt>Certificat</dt>
        <dd v-if="report.cert" :class="`${certTone}-text`">
          <template v-if="(daysLeft ?? 0) < 0">Expiré</template>
          <template v-else-if="!report.cert.trusted">Refusé par les navigateurs</template>
          <template v-else>Expire dans {{ plural(daysLeft ?? 0, 'jour', 'jours') }}</template>
          <div class="subtle small">
            {{ formatDay(report.cert.validTo) }}
            <template v-if="report.cert.issuer"> · {{ report.cert.issuer }}</template>
          </div>
        </dd>
        <dd v-else class="subtle">—</dd>
      </div>
      <div>
        <dt>En production</dt>
        <dd v-if="tech" :title="`Détecté via : ${tech.evidence}`">
          {{ tech.name }} <span v-if="tech.version" class="mono">{{ tech.version }}</span>
          <div v-if="versionMismatch" class="warning-text small">copie locale : <span class="mono">{{ localVersion }}</span></div>
          <div v-else-if="tech.version && localVersion" class="subtle small">identique à la copie locale</div>
          <div v-else-if="!tech.version" class="subtle small">
            version non exposée<template v-if="localVersion">
              · <span class="nowrap">copie locale : <span class="mono">{{ localVersion }}</span></span></template>
          </div>
        </dd>
        <dd v-else class="subtle">Techno non détectée</dd>
      </div>
    </dl>

    <section v-if="report.exposures" class="block">
      <h3>Fichiers sensibles</h3>
      <p v-if="!exposed.length" class="small muted">
        <Check :size="13" class="ok-text inline-icon" aria-hidden="true" />
        {{ plural(report.exposures.length, 'vérification', 'vérifications') }} : aucun fichier sensible accessible.
        <template v-if="report.exposures.some((e) => e.status === 'unknown')"> Certaines adresses n’ont pas répondu.</template>
      </p>
      <div v-else class="panel">
        <article v-for="e in exposed" :key="e.id" class="exposure">
          <SeverityTag :severity="e.severity" />
          <div>
            <p>{{ e.title }}</p>
            <a :href="e.url" target="_blank" rel="noopener" class="link mono small">{{ e.url }}</a>
          </div>
        </article>
      </div>
      <details class="checked small">
        <summary>Ce qui est vérifié</summary>
        <ul>
          <li v-for="e in report.exposures" :key="e.id">
            <X v-if="e.status === 'exposed'" :size="13" class="critical-text" aria-label="Exposé" />
            <Check v-else-if="e.status === 'ok'" :size="13" class="ok-text" aria-label="Protégé" />
            <span v-else class="subtle" aria-label="Non vérifié">?</span>
            <span class="mono">{{ pathOf(e.url) }}</span>
            <span class="muted">{{ e.title }}</span>
          </li>
        </ul>
      </details>
    </section>

    <section v-if="report.wpPlugins" class="block">
      <h3>Versions en ligne</h3>
      <p v-if="!report.wpPlugins.plugins.length" class="small muted">
        Aucun readme.txt de plugin lisible sur le site : versions en ligne non vérifiables.
      </p>
      <p v-else class="small muted" title="D’après le champ « Stable tag » des readme.txt publics : une indication, pas une certitude.">
        {{ plural(report.wpPlugins.plugins.length, 'plugin lu', 'plugins lus') }} sur {{ report.wpPlugins.checked }} :
        <template v-if="onlineGaps">{{ plural(onlineGaps, 'écart possible', 'écarts possibles') }} avec la copie locale (voir l’inventaire).</template>
        <template v-else>mêmes versions que la copie locale.</template>
      </p>
    </section>

    <section v-if="report.domain" class="block">
      <h3>Nom de domaine et e-mail</h3>
      <dl class="panel facts">
        <div>
          <dt>{{ report.domain.domain }}</dt>
          <dd v-if="report.domain.expiresAt" :class="domainTone">
            {{ domainDays! < 0 ? 'Expiré' : `Expire dans ${plural(domainDays!, 'jour', 'jours')}` }}
            <div class="subtle small">
              {{ formatDay(report.domain.expiresAt) }}
              <template v-if="report.domain.registrar"> · {{ report.domain.registrar }}</template>
            </div>
          </dd>
          <dd v-else class="subtle small">{{ report.domain.error ?? 'Date non publiée par le registre' }}</dd>
        </div>
        <div v-if="!report.domain.error">
          <dt>DNSSEC</dt>
          <dd>
            <span v-if="report.domain.dnssec" class="ok-text">Activé</span>
            <span v-else-if="report.domain.dnssec === false" class="muted">Absent</span>
            <span v-else class="subtle">Non indiqué par le registre</span>
            <div class="subtle small">signature des réponses DNS du domaine</div>
          </dd>
        </div>
        <div v-if="report.caa">
          <dt>CAA</dt>
          <dd>
            <span v-if="report.caa.error" class="subtle small">{{ report.caa.error }}</span>
            <span v-else-if="caaMismatch" class="warning-text">N’autorise pas {{ report.cert?.issuer }}</span>
            <span v-else-if="report.caa.issue?.length" class="ok-text">{{ report.caa.issue.join(', ') }}</span>
            <span v-else-if="report.caa.issue" class="warning-text">Aucune autorité autorisée</span>
            <span v-else class="muted">Absent</span>
            <div class="subtle small">
              autorités autorisées à émettre un certificat<template v-if="report.caa.domain && report.caa.domain !== report.domain.domain">
                (via {{ report.caa.domain }})</template>
            </div>
          </dd>
        </div>
        <template v-if="report.email && !report.email.error">
          <div>
            <dt>SPF</dt>
            <dd :title="report.email.spf ?? undefined">
              <span v-if="!report.email.spf" :class="report.email.mx ? 'warning-text' : 'muted'">Absent</span>
              <span v-else-if="/\+all\b/.test(report.email.spf)" class="critical-text">Tout le monde autorisé (+all)</span>
              <span v-else class="ok-text">Présent</span>
              <div class="subtle small">{{ report.email.mx ? 'Le domaine reçoit des e-mails' : 'Le domaine ne reçoit pas d’e-mails' }}</div>
            </dd>
          </div>
          <div>
            <dt>DMARC</dt>
            <dd :title="report.email.dmarc?.record">
              <span v-if="!report.email.dmarc" :class="report.email.mx ? 'warning-text' : 'muted'">Absent</span>
              <span v-else :class="report.email.dmarc.policy === 'none' ? 'warning-text' : 'ok-text'">
                p={{ report.email.dmarc.policy ?? '?' }}
              </span>
              <div class="subtle small">
                {{ { reject: 'e-mails usurpés rejetés', quarantine: 'e-mails usurpés en spam', none: 'surveillance seule' }[report.email.dmarc?.policy ?? ''] ?? 'aucune politique' }}
              </div>
            </dd>
          </div>
          <div>
            <dt>DKIM</dt>
            <dd v-if="!editingDkim">
              <template v-if="report.email.selector">
                <span v-if="report.email.selector.found" class="ok-text">Trouvé ({{ report.email.selector.name }})</span>
                <span v-else class="warning-text">Sélecteur « {{ report.email.selector.name }} » introuvable</span>
              </template>
              <template v-else>
                <span v-if="report.email.dkim.length" class="ok-text">Trouvé ({{ report.email.dkim.join(', ') }})</span>
                <span v-else class="muted">Non trouvé</span>
              </template>
              <button class="inline-edit link small" :disabled="running" @click="startDkimEdit">
                {{ dkimSelector ? 'Modifier' : 'Indiquer le sélecteur' }}
              </button>
              <div v-if="report.email.selector" class="subtle small">
                sélecteur du site
                <template v-if="!report.email.selector.found && report.email.dkim.length">
                  ; trouvé parmi les courants : {{ report.email.dkim.join(', ') }}
                </template>
              </div>
              <div v-else class="subtle small">parmi les sélecteurs courants</div>
              <div v-if="dkimSelector && !report.email.selector" class="subtle small">
                « {{ dkimSelector }} » sera vérifié au prochain scan
              </div>
            </dd>
            <dd v-else>
              <form class="dkim-form" @submit.prevent="saveDkim">
                <input
                  id="dkim-selector"
                  v-model="dkimInput"
                  class="input mono"
                  placeholder="s2024"
                  aria-label="Sélecteur DKIM du domaine"
                  @keydown.esc="editingDkim = false"
                />
                <button class="btn btn-primary btn-sm" type="submit" :disabled="savingDkim">OK</button>
              </form>
              <p class="small subtle">Le nom avant « ._domainkey ». Vide = sélecteurs courants.</p>
              <p v-if="dkimError" class="critical-text small" role="alert">{{ dkimError }}</p>
            </dd>
          </div>
          <div v-if="report.email.mtaSts">
            <dt>MTA-STS</dt>
            <dd>
              <template v-if="report.email.mtaSts.status === 'ok'">
                <span :class="report.email.mtaSts.mode === 'enforce' ? 'ok-text' : 'muted'">
                  {{ { enforce: 'Chiffrement obligatoire', testing: 'Mode test', none: 'Désactivée' }[report.email.mtaSts.mode ?? 'none'] }}
                </span>
              </template>
              <span v-else-if="report.email.mtaSts.status === 'broken'" class="warning-text">{{ report.email.mtaSts.problem }}</span>
              <span v-else-if="report.email.mtaSts.status === 'absent'" class="muted">Absent</span>
              <span v-else class="subtle">Non vérifiable</span>
              <div class="subtle small">chiffrement des e-mails reçus</div>
            </dd>
          </div>
        </template>
        <div v-else-if="report.email?.error">
          <dt>E-mail</dt>
          <dd class="subtle small">{{ report.email.error }}</dd>
        </div>
      </dl>
    </section>

    <h3 v-if="report.headers" class="block-title">En-têtes de sécurité</h3>
    <div v-if="report.headers" class="panel table-wrap headers">
      <table class="table">
        <thead>
          <tr>
            <th style="width: 36px"><span class="sr-only">État</span></th>
            <th>En-tête</th>
            <th class="hide-sm">Rôle ou problème</th>
            <th class="hide-sm">Valeur</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="h in report.headers" :key="h.id">
            <td>
              <Check v-if="h.status === 'ok'" :size="15" class="ok-text" aria-label="Présent" />
              <AlertTriangle v-else-if="h.status === 'warn'" :size="15" class="warning-text" aria-label="À améliorer" />
              <X v-else :size="15" class="critical-text" aria-label="Absent" />
            </td>
            <td>
              <span class="mono nowrap">{{ h.name }}</span>
              <p class="show-sm small" :class="h.status === 'ok' ? 'muted' : ''">{{ h.note }}</p>
            </td>
            <td class="hide-sm" :class="h.status === 'ok' ? 'muted' : ''">{{ h.note }}</td>
            <td class="hide-sm mono value" :title="h.value ?? undefined">
              <span v-if="h.value">{{ h.value }}</span>
              <span v-else class="subtle">absent</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="report.leaks?.length" class="panel leaks">
      <h3>Versions exposées</h3>
      <p class="muted small">Ces en-têtes indiquent publiquement la version du serveur ou du langage : mieux vaut les masquer.</p>
      <ul>
        <li v-for="l in report.leaks" :key="l.header" class="mono">{{ l.header }}: {{ l.value }}</li>
      </ul>
    </div>

    <p class="foot small subtle">
      Vérifié {{ fromNow(report.checkedAt) }}<template v-if="report.finalUrl"> sur {{ report.finalUrl }}</template>
      · Les en-têtes manquants n’alertent pas ; HTTPS, certificat, fichiers exposés, domaine et e-mail, si.
      <a v-if="securityHeadersUrl" :href="securityHeadersUrl" target="_blank" rel="noopener" class="link">
        Comparer sur securityheaders.com <ExternalLink :size="11" aria-hidden="true" />
      </a>
    </p>
  </template>
</template>

<style scoped>
.inline-edit {
  margin-left: 8px;
}
.dkim-form {
  display: flex;
  gap: 6px;
}
.dkim-form .input {
  width: 140px;
  height: 26px;
}
.notice + .facts {
  margin-top: 16px;
}
.url-form {
  display: flex;
  gap: 8px;
  max-width: 520px;
  margin-top: 8px;
}
.url-form .input {
  flex: 1 1 auto;
  min-width: 0;
}
.headers,
.leaks {
  margin-top: 16px;
}
.block h3,
.block-title {
  margin-bottom: 10px;
}
.block-title {
  margin-top: 24px;
}
.inline-icon {
  vertical-align: -2px;
}
.exposure {
  display: grid;
  grid-template-columns: 104px 1fr;
  gap: 12px;
  align-items: start;
  padding: 12px 20px;
}
.exposure + .exposure {
  border-top: 1px solid var(--border);
}
.exposure a {
  overflow-wrap: anywhere;
}
.checked {
  margin-top: 10px;
}
.checked summary {
  width: fit-content;
  color: var(--text-2);
  cursor: pointer;
}
.checked ul {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.checked li {
  display: grid;
  grid-template-columns: 16px minmax(0, 220px) 1fr;
  gap: 8px;
  align-items: baseline;
}
.value {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
}
.leaks {
  padding: 16px 20px;
}
.leaks ul {
  margin: 8px 0 0;
  padding-left: 18px;
}
.foot {
  margin-top: 12px;
}
.foot a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 4px;
}
@media (max-width: 720px) {
  .url-form {
    flex-direction: column;
  }
}
.facts {
  margin: 0;
}
.show-sm {
  margin-top: 2px;
}
</style>
