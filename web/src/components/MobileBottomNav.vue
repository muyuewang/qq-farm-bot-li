<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import GameIcon from '@/components/GameIcon.vue'
import { getSpaceMenu, spaceOfRoute } from '@/router/menu'

const route = useRoute()

// 与侧栏使用同一份名称和官方图标，底栏只放最常用的入口；其余都在侧栏。
const MOBILE_ITEMS: Record<GameSpace, Array<[string, string?]>> = {
  farm: [['dashboard'], ['personal'], ['activity-center'], ['game-mall', '商城'], ['Settings']],
  ranch: [['ranch-dashboard', '概览'], ['ranch-personal', '个人'], ['ranch-activity-center', '活动'], ['ranch-game-mall', '商城'], ['ranch-Settings', '设置']],
  restaurant: [['restaurant-overview', '概览'], ['restaurant-personal', '个人'], ['restaurant-activity', '活动'], ['restaurant-mall', '商城'], ['restaurant-settings', '设置']],
}
const items = computed(() => {
  const space = spaceOfRoute(route.meta)
  return MOBILE_ITEMS[space].flatMap(([name, shortLabel]) => {
    const item = getSpaceMenu(space).find(item => item.name === name)
    return item ? [{ path: `/${item.path}`, label: shortLabel || item.label, icon: item.icon, name: item.name }] : []
  })
})
const isActivityPath = (path: string) => ['/restaurant/activity', '/restaurant/opening', '/restaurant/battlepass'].includes(path)
function isActive(path: string): boolean {
  if (path === '/restaurant/activity' && isActivityPath(route.path))
    return true
  return route.path === path
}
</script>

<template>
  <nav class="mobile-bottom-nav lg:hidden" :style="{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }" aria-label="主要导航">
    <!-- 底栏「活动」点击直达活动页，有什么活动直接展示在活动页内 -->
    <RouterLink
      v-for="item in items"
      :key="item.path"
      :to="item.path"
      class="mobile-bottom-nav__item"
      :class="{ 'mobile-bottom-nav__item--active': isActive(item.path) }"
    >
      <GameIcon :icon="item.icon" class="mobile-bottom-nav__icon" />
      <span>{{ item.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.mobile-bottom-nav {
  position: fixed;
  z-index: 35;
  right: max(14px, env(safe-area-inset-right));
  bottom: max(12px, env(safe-area-inset-bottom));
  left: max(14px, env(safe-area-inset-left));
  display: none;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  min-height: 66px;
  padding: 7px 8px;
  border: 1px solid rgba(58, 86, 68, 0.12);
  border-radius: 24px;
  background: var(--ui-bg);

  background: color-mix(in srgb, var(--ui-bg) 84%, transparent);
  box-shadow:
    0 16px 42px rgba(55, 75, 61, 0.16),
    inset 0 1px 0 var(--glass-highlight);
  -webkit-backdrop-filter: blur(22px) saturate(135%);
  backdrop-filter: blur(22px) saturate(135%);
}

@media (max-width: 1023px) {
  .mobile-bottom-nav {
    display: grid;
  }
}

.mobile-bottom-nav__item {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 3px;
  border: 0;
  border-radius: 17px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.1;
  text-decoration: none;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;
}

.mobile-bottom-nav__icon {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.mobile-bottom-nav__item--active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  box-shadow: none !important;
}
</style>
