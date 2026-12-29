<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { allMenuRoutes, spaceOfRoute } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const SPACE_HEADER: Record<'farm' | 'ranch' | 'restaurant', { name: string, logo: string }> = {
  farm: { name: 'QQ农场', logo: '/game-icons/farm.png' },
  ranch: { name: 'QQ牧场', logo: '/game-icons/ranch.png' },
  restaurant: { name: 'QQ餐厅', logo: '/game-icons/restaurant-logo.png' },
}

const route = useRoute()
const appStore = useAppStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const headerSpace = computed(() => SPACE_HEADER[spaceOfRoute(route.meta)])
const headingTitle = computed(() => `${headerSpace.value.name} · ${currentPage.value?.label || '概览'}`)
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <div class="page-heading min-w-0">
      <img class="page-heading__logo" :src="headerSpace.logo" :alt="headerSpace.name" aria-hidden="true">
      <h1 class="page-heading__title" tabindex="-1">
        {{ headingTitle }}
      </h1>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <NButton quaternary circle aria-controls="app-sidebar" :aria-expanded="navigationExpanded" :aria-label="navigationToggleLabel" :title="navigationToggleLabel" @click="toggleNavigation">
        <div class="text-xl" :class="navigationIcon" />
      </NButton>
      <ThemeSwitcher />
      <GameSpaceSwitch />
    </div>
  </header>
</template>

<style scoped>
.page-header {
  min-height: 44px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}

.page-heading__icon {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-size: 22px;
}

.page-heading__logo {
  flex-shrink: 0;
  width: 44px;
  height: 30px;
  object-fit: contain;
}

.page-heading__title {
  overflow: hidden;
  margin: 0;
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1023px) {
  .page-heading__title {
    font-size: 19px;
  }
}
</style>
