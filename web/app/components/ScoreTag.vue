<script setup lang="ts">
const props = defineProps<{ score: number | null | undefined }>();

const tone = computed(() => (props.score == null ? '' : `tag-${scoreStatus(props.score)}`));
</script>

<template>
  <span v-if="score != null" class="tag score" :class="tone">{{ score }}</span>
  <span v-else class="subtle">—</span>
</template>

<style scoped>
.score {
  justify-content: center;
  min-width: 30px;
  font-weight: 700;
}
</style>
