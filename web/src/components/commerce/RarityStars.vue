<script setup lang="ts">
// 品质星级（本地补丁）：按 rarity(1-5) 显示实心星，颜色用官方 rarity_color。
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  rarity?: number
  color?: string
  max?: number
  size?: number
}>(), { rarity: 0, color: '', max: 5, size: 11 })

const stars = computed(() => Array.from({ length: Math.min(props.max, 5) }, (_, i) => i < Number(props.rarity) || false))
const starColor = computed(() => props.color || '#e0a33e')
</script>

<template>
  <span v-if="rarity > 0" class="rarity-stars" :title="`品质 ${rarity}`" :style="{ color: starColor, fontSize: `${size}px` }">
    <span v-for="(on, i) in stars" :key="i" class="rarity-star" :class="{ 'is-on': on, 'is-off': !on }">★</span>
  </span>
</template>

<style scoped>
.rarity-stars { display: inline-flex; gap: 1px; line-height: 1; vertical-align: middle; }
.rarity-star.is-on { color: inherit; }
.rarity-star.is-off { color: var(--ui-subtle, rgba(128,128,128,0.35)); }
</style>
