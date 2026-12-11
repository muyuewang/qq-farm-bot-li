<script setup lang="ts">
import { ref } from 'vue'
import PetPanel from '@/components/PetPanel.vue'
import PetTravelPanel from '@/components/pet/PetTravelPanel.vue'

type PetSubTab = 'guard' | 'travel'

/** 「个人 → 宠物」下的两个子页：看护（原宠物内容）与旅行（宠物旅行长期玩法）。 */
const currentTab = ref<PetSubTab>('guard')
const visited = ref<PetSubTab[]>(['guard'])
const tabs: Array<{ key: PetSubTab, label: string, icon: string }> = [
  { key: 'guard', label: '看护', icon: 'i-carbon-security' },
  { key: 'travel', label: '旅行', icon: 'i-carbon-dog-walker' },
]

function selectTab(tab: PetSubTab) {
  currentTab.value = tab
  if (!visited.value.includes(tab))
    visited.value.push(tab)
}
</script>

<template>
  <div class="pet-host">
    <nav class="pet-host__tabs" role="tablist" aria-label="宠物功能">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        role="tab"
        class="pet-host__tab"
        :class="{ 'pet-host__tab--on': currentTab === tab.key }"
        :aria-selected="currentTab === tab.key"
        @click="selectTab(tab.key)"
      >
        <span :class="tab.icon" aria-hidden="true" />
        {{ tab.label }}
      </button>
    </nav>

    <div class="pet-host__content">
      <div v-for="tab in visited" v-show="tab === currentTab" :key="tab">
        <PetPanel v-if="tab === 'guard'" />
        <PetTravelPanel v-else />
      </div>
    </div>
  </div>
</template>

<style scoped>
.pet-host {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}
.pet-host__tabs {
  display: inline-flex;
  align-self: flex-start;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
}
.pet-host__tab {
  display: inline-flex;
  min-width: 92px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 16px;
  border: none;
  border-radius: 999px;
  font-size: 13px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  transition: color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
}
.pet-host__tab > [class^='i-carbon'] {
  font-size: 15px;
}
.pet-host__tab:hover {
  color: var(--ui-ink);
}
.pet-host__tab--on {
  color: var(--ui-ink);
  font-weight: var(--fw-650);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.pet-host__content {
  min-width: 0;
}
@media (max-width: 640px) {
  .pet-host {
    gap: 12px;
  }
  .pet-host__tab {
    flex: 1;
    min-width: 0;
  }
  .pet-host__tabs {
    align-self: stretch;
  }
}
@media (prefers-reduced-motion: reduce) {
  .pet-host__tab {
    transition: none;
  }
}
</style>
