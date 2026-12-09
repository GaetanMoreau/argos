<script setup lang="ts">
const props = defineProps<{ score: number | null | undefined; large?: boolean }>();

const tone = computed(() => (props.score == null ? '' : `tag-${scoreStatus(props.score)}`));
</script>

<template>
  <span v-if="score != null" class="tag score" :class="[tone, { large }]">{{ score }}</span>
  <span v-else class="subtle">—</span>
</template>

<style scoped>
.score {
  justify-content: center;
  min-width: 30px;
  font-weight: 700;
}
.large {
  height: 28px;
  min-width: 44px;
  font-size: 16px;
}
</style>
