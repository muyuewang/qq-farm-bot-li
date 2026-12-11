import type { ActivityGameplayModule } from '../types'

export { default as ChuanshuMemoryTab } from './ChuanshuMemoryTab.vue'
export { default as ChuanshuMapTab } from './ChuanshuMapTab.vue'
export { default as ChuanshuPassTab } from './ChuanshuPassTab.vue'
export { default as ChuanshuTripTab } from './ChuanshuTripTab.vue'

export const chuanshuGameplay = {
  key: 'chuanshu',
  defaultTab: 'trip',
  tabs: ['trip', 'pass', 'map', 'memory'],
} as const satisfies ActivityGameplayModule
