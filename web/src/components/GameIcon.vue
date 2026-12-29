<script setup lang="ts">
// 统一渲染官方 PNG 图标或 Carbon 类名图标，供侧栏、底栏与页头复用。
defineOptions({ inheritAttrs: false })
defineProps<{ icon: string; alt?: string }>()
</script>

<template>
  <img
    v-if="icon.startsWith('/')"
    :src="icon"
    :class="$attrs.class"
    :alt="alt || ''"
    aria-hidden="true"
  >
  <span v-else :class="[icon, $attrs.class]" aria-hidden="true" />
</template>
