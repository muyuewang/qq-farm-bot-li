<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { storeToRefs } from 'pinia'
import { computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SPACE_ENTER_MS, SPACE_LEAVE_MS, spaceTransition } from '@/components/space-transition'
import { getSpaceMenu, spaceOfRoute } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'
import { useRestaurantStore } from '@/stores/restaurant'

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MIN_HOLD_MS = 320
const MAX_HOLD_MS = 1200

const SPACES: Array<{ id: GameSpace; label: string; icon: string }> = [
  { id: 'farm', label: '农场', icon: '/game-icons/farm.png' },
  { id: 'ranch', label: '牧场', icon: '/game-icons/ranch.png' },
  { id: 'restaurant', label: '餐厅', icon: '/game-icons/restaurant.png' },
]

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const restaurant = useRestaurantStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const currentSpace = computed(() => spaceOfRoute(route.meta))
const locked = computed(() => app.spaceSwitching || ranch.busy || restaurant.busy)

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))
const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

function waitUntil(ready: () => boolean, timeout: number) {
  return new Promise<void>((resolve) => {
    if (ready())
      return resolve()
    const timer = window.setTimeout(done, timeout)
    const stop = watch(ready, ok => ok && done())
    function done() {
      window.clearTimeout(timer)
      stop()
      resolve()
    }
  })
}

/** 牧场/餐厅页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可。 */
async function waitForDestination(target: GameSpace) {
  if (target === 'ranch') {
    await waitUntil(() => !ranch.loading && !ranch.busy && (!!ranch.state || !!ranch.error || !currentAccountId.value), MAX_HOLD_MS)
    return
  }
  if (target === 'restaurant') {
    await waitUntil(() => !restaurant.loading && !restaurant.busy && (!!restaurant.state || !!restaurant.error || !currentAccountId.value), MAX_HOLD_MS)
    return
  }
  await frame()
  await frame()
}

const ENTRY_NAME: Record<GameSpace, string> = {
  farm: 'dashboard',
  ranch: 'ranch-dashboard',
  restaurant: 'restaurant-overview',
}

function destinationOf(target: GameSpace) {
  const from = currentSpace.value
  if (from === target)
    return route.path

  // 农场 ↔ 牧场沿用原来的页面对应关系；餐厅与任一空间互切时回到目标空间概览。
  if (from === 'restaurant' || target === 'restaurant') {
    const entry = getSpaceMenu(target).find(item => item.name === ENTRY_NAME[target])
    return `/${entry?.path ?? ''}`
  }
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target).find(entry => entry.name === targetName)
  return `/${item?.path ?? (target === 'ranch' ? 'ranch' : '')}`
}

async function switchSpace(target: GameSpace) {
  if (locked.value || target === currentSpace.value)
    return
  const destination = destinationOf(target)
  const query = route.query.account ? { account: String(route.query.account) } : {}
  app.spaceSwitching = true
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await router.push({ path: destination, query })
      await nextTick()
    }
    else {
      spaceTransition.value = { target, phase: 'leave' }
      await sleep(SPACE_LEAVE_MS)
      spaceTransition.value = { target, phase: 'hold' }
      const holdStart = performance.now()
      // 路由失败时照常恢复显示，页面停在原处。
      await router.push({ path: destination, query }).catch(() => undefined)
      await nextTick()
      await waitForDestination(target)
      await sleep(Math.max(0, MIN_HOLD_MS - (performance.now() - holdStart)))
      spaceTransition.value = { target, phase: 'enter' }
      await sleep(SPACE_ENTER_MS)
    }
  }
  finally {
    spaceTransition.value = null
    app.spaceSwitching = false
  }
  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="game-space-switch" role="group" aria-label="玩法空间切换">
    <button
      v-for="space in SPACES"
      :key="space.id"
      type="button"
      class="game-space-switch__btn"
      :class="{ 'game-space-switch__btn--active': currentSpace === space.id }"
      :disabled="locked || currentSpace === space.id"
      :aria-current="currentSpace === space.id ? 'page' : undefined"
      :title="space.label"
      :aria-label="space.label"
      @click="switchSpace(space.id)"
    >
      <img class="game-space-switch__icon" :src="space.icon" :alt="space.label" aria-hidden="true">
      <span class="game-space-switch__label">{{ space.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.game-space-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 16%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-bg) 72%, transparent);
}

.game-space-switch__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.game-space-switch__btn:hover:not(:disabled) {
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-primary) 10%, transparent);
}

.game-space-switch__btn:disabled {
  cursor: default;
}

.game-space-switch__btn--active {
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-primary) 22%, transparent);
}

.game-space-switch__icon {
  display: block;
  width: 28px;
  height: 24px;
  object-fit: contain;
  flex: none;
}

.game-space-switch__label {
  white-space: nowrap;
}

@media (max-width: 640px) {
  .game-space-switch__btn {
    padding: 0 5px;
  }

  .game-space-switch__label {
    display: none;
  }

  .game-space-switch__icon {
    width: 26px;
    height: 22px;
  }
}
</style>
