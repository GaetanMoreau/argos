<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next';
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
async function saveUrl(event: Event) {
  const form = event.currentTarget as HTMLFormElement;
  if (!checkForm(form, [[form.querySelector('input'), blankMessage(urlInput.value, 'Indiquez l’adresse du site.')]])) return;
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

type Tone = 'ok' | 'warning' | 'critical' | 'neutral';

/** « A, B et C » */
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items.at(-1)}` : (items[0] ?? ''));

// Note des en-têtes : ce qui manque, puis ce qui est à renforcer.
const gradeTone = computed(() => {
  const grade = props.report?.grade;
  if (!grade) return '';
  return grade.startsWith('A') ? 'ok' : grade === 'B' || grade === 'C' ? 'warning' : 'critical';
});
const presentHeaders = computed(() => props.report?.headers?.filter((h) => h.status !== 'missing').length ?? 0);
const headerSummary = computed(() => {
  const headers = props.report?.headers ?? [];
  const missing = headers.filter((h) => h.status === 'missing').map((h) => h.name);
  const weak = headers.filter((h) => h.status === 'warn').map((h) => h.name);
  return [
    missing.length && `${missing.length > 1 ? 'Manquent' : 'Manque'} : ${list(missing)}.`,
    weak.length && `À renforcer : ${list(weak)}.`,
  ]
    .filter(Boolean)
    .join(' ');
});
const securityHeadersUrl = computed(() =>
  props.url ? `https://securityheaders.com/?q=${encodeURIComponent(props.url)}&followRedirects=on` : null,
);
const HEADER_TONES: Record<string, Tone> = { ok: 'ok', warn: 'warning', missing: 'critical' };

// HTTPS et certificat.
const redirect = computed(() => {
  const r = props.report?.httpsRedirect;
  if (r == null) return { tone: 'neutral' as Tone, value: 'non vérifié' };
  return r ? { tone: 'ok' as Tone, value: 'oui' } : { tone: 'warning' as Tone, value: 'non' };
});
const daysLeft = computed(() => daysUntil(props.report?.cert?.validTo));
const cert = computed(() => {
  const c = props.report?.cert;
  if (!c) return null;
  const days = daysLeft.value ?? 0;
  const tone: Tone = !c.trusted || days <= 7 ? 'critical' : days <= 30 ? 'warning' : 'ok';
  const note = days < 0 ? 'Expiré.' : !c.trusted ? 'Refusé par les navigateurs.' : `Expire dans ${plural(days, 'jour', 'jours')}.`;
  return { tone, label: c.issuer ? `Certificat ${c.issuer}` : 'Certificat', note };
});

// Fichiers sensibles : les adresses accessibles ou muettes sont détaillées, les autres regroupées.
const pathOf = (url: string) => new URL(url).pathname;
const flaggedExposures = computed(() => props.report?.exposures?.filter((e) => e.status !== 'ok') ?? []);
const protectedExposures = computed(() => props.report?.exposures?.filter((e) => e.status === 'ok') ?? []);

// Versions en ligne : techno détectée et extensions lues dans leur readme.txt.
const tech = computed(() => props.report?.tech ?? null);
const localVersion = computed(() => (tech.value ? (props.localVersions[tech.value.name.toLowerCase()] ?? null) : null));
const versionMismatch = computed(() => Boolean(tech.value?.version && localVersion.value && tech.value.version !== localVersion.value));
const onlineGaps = computed(() => (props.report?.wpPlugins ? versionGaps(props.report.wpPlugins).length : 0));

// Domaine et e-mail.
const domainDays = computed(() => daysUntil(props.report?.domain?.expiresAt));
const domainTone = computed<Tone>(() =>
  domainDays.value == null ? 'neutral' : domainDays.value <= 7 ? 'critical' : domainDays.value <= 30 ? 'warning' : 'ok',
);
const caa = computed(() => {
  const { caa, cert } = props.report ?? {};
  if (!caa) return null;
  if (caa.error) return { tone: 'neutral' as Tone, value: 'non vérifié', note: caa.error };
  if (caa.issue && cert?.issuer && caaAllows([cert.issuer], caa.issue) === false) {
    return { tone: 'warning' as Tone, value: caa.issue.join(', '), note: `N’autorise pas ${cert.issuer}, l’émetteur du certificat actuel.` };
  }
  if (caa.issue?.length) return { tone: 'ok' as Tone, value: caa.issue.join(', '), note: null };
  if (caa.issue) return { tone: 'warning' as Tone, value: 'aucune autorité', note: 'Aucune autorité n’est autorisée à émettre un certificat.' };
  return { tone: 'neutral' as Tone, value: 'absent', note: null };
});
const email = computed(() => (props.report?.email && !props.report.email.error ? props.report.email : null));
const spf = computed(() => {
  const e = email.value!;
  if (!e.spf) return { tone: (e.mx ? 'warning' : 'neutral') as Tone, value: 'absent' };
  if (/\+all\b/.test(e.spf)) return { tone: 'critical' as Tone, value: '+all' };
  return { tone: 'ok' as Tone, value: e.spf.match(/[~?-]all\b/)?.[0] ?? 'présent' };
});
const DMARC_NOTES: Record<string, string> = {
  reject: 'Les e-mails usurpés sont rejetés.',
  quarantine: 'Les e-mails usurpés sont classés en spam.',
  none: 'Surveillance seule : les e-mails usurpés passent encore.',
};
const dmarc = computed(() => {
  const e = email.value!;
  if (!e.dmarc) return { tone: (e.mx ? 'warning' : 'neutral') as Tone, value: 'absent', note: null };
  const policy = e.dmarc.policy ?? '?';
  return { tone: (policy === 'none' ? 'warning' : 'ok') as Tone, value: `p=${policy}`, note: DMARC_NOTES[policy] ?? null };
});
const dkim = computed(() => {
  const e = email.value!;
  if (e.selector) {
    return e.selector.found
      ? { tone: 'ok' as Tone, value: e.selector.name }
      : { tone: 'warning' as Tone, value: `${e.selector.name} introuvable` };
  }
  return e.dkim.length ? { tone: 'ok' as Tone, value: e.dkim.join(', ') } : { tone: 'neutral' as Tone, value: 'non trouvé' };
});
const MTA_STS_MODES: Record<string, string> = { enforce: 'chiffrement obligatoire', testing: 'mode test', none: 'désactivée' };
const mtaSts = computed(() => {
  const m = email.value?.mtaSts;
  if (!m) return null;
  if (m.status === 'ok') return { tone: (m.mode === 'enforce' ? 'ok' : 'neutral') as Tone, value: MTA_STS_MODES[m.mode ?? 'none'], note: null };
  if (m.status === 'broken') return { tone: 'warning' as Tone, value: 'invalide', note: m.problem };
  if (m.status === 'absent') return { tone: 'neutral' as Tone, value: 'absent', note: null };
  return { tone: 'neutral' as Tone, value: 'non vérifiable', note: null };
});
</script>

<template>
  <div v-if="!url" class="panel notice">
    <h2>Pas d’URL pour ce site</h2>
    <p class="muted">Indiquez l’adresse du site en production : Argos vérifiera HTTPS, le certificat et les en-têtes de sécurité à chaque scan.</p>
    <form class="url-form" novalidate @submit.prevent="saveUrl" @input="clearFieldError">
      <input
        v-model="urlInput"
        class="input"
        placeholder="mon-site.fr"
        inputmode="url"
        aria-label="URL du site"
        spellcheck="false" autocapitalize="none" autocorrect="off"
        required
      />
      <button class="btn btn-primary" type="submit" :disabled="saving || running">
        {{ saving || running ? 'Vérification…' : 'Enregistrer et vérifier' }}
      </button>
    </form>
    <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
  </div>

  <div v-else-if="!report" class="panel notice">
    <h2>Pas encore vérifié</h2>
    <p class="muted">Le prochain scan de ce site vérifiera {{ displayUrl(url) }}.</p>
  </div>

  <div v-else class="security">
    <div v-if="report.error" class="panel notice">
      <h2>{{ report.cert ? 'Certificat refusé' : 'Site injoignable lors du dernier scan' }}</h2>
      <p class="muted">{{ report.error }}</p>
      <p class="small subtle">Vérifié {{ dayTime(report.checkedAt) }}</p>
    </div>

    <section v-if="report.headers" class="panel grade-card">
      <span class="grade" :class="gradeTone" :title="`Note des en-têtes de sécurité : ${report.grade}`">{{ report.grade }}</span>
      <div class="grade-text">
        <h2>{{ presentHeaders }} en-têtes de sécurité sur {{ report.headers.length }}</h2>
        <p>{{ headerSummary }} Les en-têtes manquants n’alertent pas, ils baissent seulement la note.</p>
        <a v-if="securityHeadersUrl" :href="securityHeadersUrl" target="_blank" rel="noopener" class="link small">
          Comparer sur securityheaders.com <ExternalLink :size="11" aria-hidden="true" />
        </a>
      </div>
      <p class="checked-at">
        Vérifié {{ dayTime(report.checkedAt) }}<template v-if="report.finalUrl"><br />sur {{ displayUrl(report.finalUrl) }}</template>
      </p>
    </section>

    <div class="blocks">
      <section v-if="report.finalUrl" class="panel block">
        <h2>HTTPS et certificat</h2>
        <CheckRow :tone="report.https ? 'ok' : 'critical'" label="Site servi en HTTPS" :value="report.https ? 'oui' : 'non'" />
        <CheckRow v-if="report.https" :tone="redirect.tone" label="http:// redirige vers https://" :value="redirect.value" />
        <CheckRow v-if="cert" :tone="cert.tone" :label="cert.label" :value="`expire le ${formatDay(report.cert!.validTo)}`">
          {{ cert.note }}
        </CheckRow>
      </section>

      <section v-if="report.headers" class="panel block">
        <h2>En-têtes</h2>
        <CheckRow
          v-for="h in report.headers"
          :key="h.id"
          :tone="HEADER_TONES[h.status] ?? 'neutral'"
          :label="h.name"
          :value="h.value ?? 'absent'"
          :code="Boolean(h.value)"
          :title="h.status === 'ok' ? h.note : undefined"
        >
          <template v-if="h.status !== 'ok'">{{ h.note }}</template>
        </CheckRow>
        <CheckRow
          v-if="report.leaks?.length"
          tone="warning"
          label="Versions exposées"
          :value="report.leaks.map((l) => `${l.header}: ${l.value}`).join(', ')"
          code
        >
          La version du serveur ou du langage est visible publiquement : mieux vaut la masquer.
        </CheckRow>
      </section>

      <section v-if="report.exposures" class="panel block">
        <h2>Fichiers sensibles</h2>
        <p class="block-help">
          {{ plural(report.exposures.length, 'adresse demandée', 'adresses demandées') }} en lecture seule, sans suivre les
          redirections.
        </p>
        <CheckRow
          v-for="e in flaggedExposures"
          :key="e.id"
          :tone="e.status === 'exposed' ? 'critical' : 'neutral'"
          :label="pathOf(e.url)"
          code-label
          :value="e.status === 'exposed' ? 'accessible' : 'sans réponse'"
        >
          {{ e.title }}
          <a v-if="e.status === 'exposed'" :href="e.url" target="_blank" rel="noopener" class="link">Ouvrir</a>
        </CheckRow>
        <CheckRow
          v-if="protectedExposures.length"
          tone="ok"
          :label="plural(protectedExposures.length, 'adresse protégée', 'adresses protégées')"
        >
          <details class="checked">
            <summary>Voir la liste</summary>
            <ul>
              <li v-for="e in protectedExposures" :key="e.id" :title="e.title" class="mono">{{ pathOf(e.url) }}</li>
            </ul>
          </details>
        </CheckRow>
      </section>

      <section v-if="tech || report.wpPlugins" class="panel block">
        <h2>Versions en ligne</h2>
        <CheckRow
          v-if="tech"
          :tone="versionMismatch ? 'warning' : tech.version && localVersion ? 'ok' : 'neutral'"
          :label="tech.name"
          :value="tech.version ?? 'version masquée'"
          :code="Boolean(tech.version)"
          :title="`Détecté via : ${tech.evidence}`"
        >
          <template v-if="versionMismatch">Copie locale en <span class="mono">{{ localVersion }}</span> : l’une des deux n’est pas à jour.</template>
          <template v-else-if="tech.version && localVersion">Identique à la copie locale.</template>
          <template v-else-if="localVersion">Copie locale en <span class="mono">{{ localVersion }}</span>.</template>
        </CheckRow>
        <CheckRow
          v-if="report.wpPlugins"
          :tone="onlineGaps ? 'warning' : 'neutral'"
          label="Extensions (readme.txt public)"
          :value="`${report.wpPlugins.plugins.length} lues sur ${report.wpPlugins.checked}`"
        >
          <template v-if="!report.wpPlugins.plugins.length">Aucun readme.txt lisible : versions en ligne non vérifiables.</template>
          <template v-else-if="onlineGaps">
            {{ plural(onlineGaps, 'écart possible', 'écarts possibles') }} avec la copie locale, signalés dans Composants.
          </template>
          <template v-else>Mêmes versions que la copie locale.</template>
        </CheckRow>
      </section>

      <section v-if="report.domain" class="panel block">
        <h2>Domaine et e-mail</h2>
        <CheckRow
          :tone="report.domain.expiresAt ? domainTone : 'neutral'"
          label="Nom de domaine"
          :value="report.domain.expiresAt ? `jusqu’au ${formatDay(report.domain.expiresAt)}` : 'date non publiée'"
        >
          {{ report.domain.domain }}<template v-if="report.domain.registrar"> · {{ report.domain.registrar }}</template>
          <template v-if="domainDays != null && domainDays <= 30">
            · {{ domainDays < 0 ? 'expiré' : `expire dans ${plural(domainDays, 'jour', 'jours')}` }}
          </template>
          <template v-if="report.domain.error"> · {{ report.domain.error }}</template>
        </CheckRow>
        <CheckRow
          v-if="!report.domain.error"
          :tone="report.domain.dnssec ? 'ok' : 'neutral'"
          label="DNSSEC"
          :value="report.domain.dnssec ? 'activé' : report.domain.dnssec === false ? 'non activé' : 'non indiqué'"
          title="Signature des réponses DNS du domaine"
        />
        <CheckRow v-if="caa" :tone="caa.tone" label="Enregistrement CAA" :value="caa.value">
          <template v-if="caa.note">{{ caa.note }}</template>
          <template v-else-if="report.caa?.domain && report.caa.domain !== report.domain.domain">Hérité de {{ report.caa.domain }}.</template>
        </CheckRow>
        <template v-if="email">
          <CheckRow :tone="spf.tone" label="SPF" :value="spf.value" :code="spf.value !== 'absent'" :title="email.spf ?? undefined">
            <template v-if="!email.spf">{{ email.mx ? 'Le domaine reçoit des e-mails.' : 'Le domaine ne reçoit pas d’e-mails.' }}</template>
            <template v-else-if="spf.tone === 'critical'">N’importe quel serveur peut envoyer des e-mails au nom du domaine.</template>
          </CheckRow>
          <CheckRow :tone="dmarc.tone" label="DMARC" :value="dmarc.value" :code="dmarc.value !== 'absent'" :title="email.dmarc?.record">
            <template v-if="dmarc.note">{{ dmarc.note }}</template>
          </CheckRow>
          <CheckRow :tone="dkim.tone" label="DKIM" :value="dkim.value" :code="dkim.value !== 'non trouvé'">
            <template v-if="!editingDkim">
              {{ email.selector ? 'Sélecteur indiqué pour le site.' : 'Cherché parmi les sélecteurs courants.' }}
              <template v-if="email.selector && !email.selector.found && email.dkim.length">
                Trouvé parmi les courants : {{ email.dkim.join(', ') }}.
              </template>
              <template v-if="dkimSelector && !email.selector">« {{ dkimSelector }} » sera vérifié au prochain scan.</template>
              <button class="link" :disabled="running" @click="startDkimEdit">
                {{ dkimSelector ? 'Modifier' : 'Indiquer le sélecteur' }}
              </button>
            </template>
            <template v-else>
              <form class="dkim-form" @submit.prevent="saveDkim">
                <input
                  id="dkim-selector"
                  v-model="dkimInput"
                  class="input mono"
                  placeholder="s2024"
                  aria-label="Sélecteur DKIM du domaine"
                  spellcheck="false" autocapitalize="none" autocorrect="off"
                  @keydown.esc="editingDkim = false"
                />
                <button class="btn btn-primary btn-sm" type="submit" :disabled="savingDkim">OK</button>
              </form>
              <p>Le nom avant « ._domainkey ». Vide : sélecteurs courants.</p>
              <p v-if="dkimError" class="critical-text" role="alert">{{ dkimError }}</p>
            </template>
          </CheckRow>
          <CheckRow v-if="mtaSts" :tone="mtaSts.tone" label="MTA-STS" :value="mtaSts.value" title="Chiffrement des e-mails reçus">
            <template v-if="mtaSts.note">{{ mtaSts.note }}</template>
          </CheckRow>
        </template>
        <CheckRow v-else-if="report.email?.error" tone="neutral" label="E-mail" value="non vérifié">
          {{ report.email.error }}
        </CheckRow>
      </section>
    </div>
  </div>
</template>

<style scoped>
.security {
  display: flex;
  flex-direction: column;
  gap: 16px;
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
.grade-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 24px;
  padding: 22px 24px;
}
.grade {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-inline-size: 84px;
  min-block-size: 84px;
  border-radius: var(--radius);
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-size: 2.75rem;
  font-weight: 700;
  letter-spacing: -0.03em;
}
.grade.ok {
  color: var(--ok);
}
.grade.warning {
  color: var(--warning);
}
.grade.critical {
  color: var(--critical);
}
.grade-text {
  display: flex;
  flex: 1 1 360px;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.grade-text h2 {
  font-size: 1.125rem;
}
.grade-text p {
  color: var(--text-3);
  font-size: 0.84375rem;
}
.grade-text a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.checked-at {
  color: var(--text-4);
  font-size: 0.78125rem;
}
.blocks {
  columns: 2 380px;
  column-gap: 16px;
}
.block {
  display: flex;
  flex-direction: column;
  margin: 0 0 16px;
  padding: 18px 22px;
  break-inside: avoid;
}
.block h2 {
  margin-bottom: 8px;
  font-size: 1rem;
}
.block-help {
  margin: -4px 0 8px;
  color: var(--text-4);
  font-size: 0.78125rem;
}
.checked summary {
  width: fit-content;
  cursor: pointer;
}
.checked summary:hover {
  color: var(--text);
}
.checked ul {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
.dkim-form {
  display: flex;
  gap: 6px;
  margin: 6px 0 4px;
}
.dkim-form .input {
  width: 140px;
  min-block-size: 2rem;
}
@media (max-width: 45em) {
  .url-form {
    flex-direction: column;
  }
}
</style>
