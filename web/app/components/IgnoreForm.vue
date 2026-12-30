<script setup lang="ts">
/** Ignorer une faille : la raison est obligatoire et reste affichée avec la faille. */
const props = defineProps<{ findingId: number }>();
const emit = defineEmits<{ saved: []; cancel: [] }>();

const note = ref('');
const saving = ref(false);
const failure = ref<string | null>(null);
const field = ref<HTMLTextAreaElement | null>(null);
onMounted(() => field.value?.focus());

async function save(event: Event) {
  const reason = blankMessage(note.value, 'Indiquez pourquoi vous ignorez cette faille.');
  if (!checkForm(event.currentTarget as HTMLFormElement, [[field.value, reason]])) return;
  saving.value = true;
  failure.value = null;
  try {
    await $fetch(`/api/findings/${props.findingId}`, { method: 'PATCH', body: { status: 'ignored', note: note.value } });
    emit('saved');
  } catch (err: any) {
    failure.value = err?.data?.statusMessage ?? 'Impossible d’enregistrer';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="ignore-form" novalidate @submit.prevent="save" @input="clearFieldError">
    <label :for="`note-${findingId}`" class="label">Pourquoi ignorer cette faille ?</label>
    <textarea
      :id="`note-${findingId}`"
      ref="field"
      v-model="note"
      class="input"
      :aria-describedby="`note-help-${findingId}`"
      rows="3"
      placeholder="ex. fonctionnalité non utilisée sur ce site"
      required
      @keydown.esc="emit('cancel')"
    />
    <p :id="`note-help-${findingId}`" class="small subtle">La raison reste visible avec la faille. Les autres failles du composant restent signalées.</p>
    <p v-if="failure" class="critical-text small" role="alert">{{ failure }}</p>
    <div class="actions">
      <button class="btn btn-ghost" type="button" @click="emit('cancel')">Annuler</button>
      <button class="btn btn-primary" type="submit" :disabled="saving">Ignorer la faille</button>
    </div>
  </form>
</template>

<style scoped>
.ignore-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.label {
  font-weight: 600;
}
textarea {
  height: auto;
  padding: 10px 14px;
  line-height: 1.5;
  resize: vertical;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
