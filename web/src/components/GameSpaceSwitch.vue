<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SPACE_ENTER_MS, SPACE_LEAVE_MS, spaceTransition } from '@/components/space-transition'
import { getSpaceMenu, spaceOfMeta } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'
import { useRestaurantStore } from '@/stores/restaurant'

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MIN_HOLD_MS = 320
const MAX_HOLD_MS = 1200
const SPACE_ORDER: GameSpace[] = ['farm', 'ranch', 'restaurant']
const SPACE_PREFIX: Record<GameSpace, string> = { farm: '', ranch: 'ranch-', restaurant: 'restaurant-' }
const SPACE_PATH: Record<GameSpace, string> = { farm: '', ranch: 'ranch', restaurant: 'restaurant' }
const SPACE_ENTER_LABEL: Record<GameSpace, string> = { farm: '去农场', ranch: '去牧场', restaurant: '去餐厅' }
const SPACE_ICON: Record<GameSpace, string> = { farm: 'i-carbon-sprout', ranch: 'i-fa-solid-paw', restaurant: 'i-carbon-restaurant' }

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const restaurant = useRestaurantStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const currentSpace = computed<GameSpace>(() => spaceOfMeta(route.meta))
const otherSpaces = computed<GameSpace[]>(() => SPACE_ORDER.filter(space => space !== currentSpace.value))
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

/** 目标空间页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可。 */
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

function destinationOf(target: GameSpace) {
  const baseName = String(route.name || 'dashboard').replace(/^(ranch|restaurant)-/, '')
  const targetName = `${SPACE_PREFIX[target]}${baseName}`
  const item = getSpaceMenu(target).find(entry => entry.name === targetName)
  return `/${item?.path ?? SPACE_PATH[target]}`
}

async function switchSpace(target: GameSpace) {
  if (locked.value)
    return
  const destination = destinationOf(target)
  app.spaceSwitching = true
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await router.push(destination)
      await nextTick()
    }
    else {
      spaceTransition.value = { target, phase: 'leave' }
      await sleep(SPACE_LEAVE_MS)
      spaceTransition.value = { target, phase: 'hold' }
      const holdStart = performance.now()
      // 路由失败时照常恢复显示，页面停在原处。
      await router.push(destination).catch(() => undefined)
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
  <div class="game-space-switch">
    <NButton
      v-for="target in otherSpaces"
      :key="target"
      quaternary
      :disabled="locked"
      :title="SPACE_ENTER_LABEL[target]"
      :aria-label="SPACE_ENTER_LABEL[target]"
      @click="switchSpace(target)"
    >
      <template #icon>
        <span class="text-xl" :class="SPACE_ICON[target]" aria-hidden="true" />
      </template>
      {{ SPACE_ENTER_LABEL[target] }}
    </NButton>
  </div>
</template>
<style scoped>
.game-space-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
</style>
