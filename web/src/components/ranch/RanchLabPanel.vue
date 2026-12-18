<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('lab')
const { disabled, request } = useRanchActions()

const labFacility = computed<any>(() => (state.value?.facilities || [])
  .find((facility: any) => Number(facility.moduleType) === 10))
const lab = computed<any>(() => state.value?.lab || null)
const animals = computed<any[]>(() => lab.value?.animals || [])
const resetText = computed(() => {
  const time = Number(lab.value?.resetTimeMs) || 0
  if (!time)
    return '--'
  const date = new Date(time)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
})

function unlock() {
  if (labFacility.value)
    void request('activateFacility', { facilityId: labFacility.value.id })
}

function research(animal: any) {
  void request('research', { animalId: animal.id })
}
</script>

<template>
  <div class="personal-panel">
    <RanchGate @retry="refresh">
      <div class="lab-bar">
        <div class="lab-bar__title">
          <span class="lab-bar__icon" aria-hidden="true"><span class="i-carbon-chemistry" /></span>
          <div>
            <strong>{{ labFacility?.name || '动物培育所' }}</strong>
            <small>消耗松果等材料研究闪耀幼崽</small>
          </div>
        </div>
        <NButton circle quaternary size="small" title="刷新培育所" aria-label="刷新培育所" :loading="loading" @click="refresh">
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>

      <EmptyState
        v-if="!labFacility && !loading"
        title="尚未找到动物培育所"
        description="请在牧场中解锁动物培育所后再查看"
        icon="i-carbon-chemistry"
      />

      <section v-else-if="labFacility && !labFacility.active" class="lab-card lab-unlock">
        <div class="lab-unlock__info">
          <h3>{{ labFacility.name }}</h3>
          <p>{{ labFacility.description || '消耗松果等材料研究闪耀幼崽' }}</p>
          <span v-if="!labFacility.canActivate" class="lab-note">当前状态暂不可解锁，请先在游戏内确认</span>
        </div>
        <NButton type="primary" :disabled="disabled || !labFacility.canActivate" @click="unlock">
          解锁{{ labFacility.name }}
        </NButton>
      </section>

      <template v-else>
        <div class="lab-stats">
          <div class="lab-stat">
            <span>剩余培育次数</span>
            <strong>{{ lab?.remaining ?? 0 }}</strong>
          </div>
          <div class="lab-stat">
            <span>松果次数 / 点券次数</span>
            <strong>{{ lab?.freeRemaining ?? 0 }}/{{ lab?.freeTotal ?? 0 }} · {{ lab?.paidRemaining ?? 0 }}/{{ lab?.paidTotal ?? 0 }}</strong>
          </div>
          <div class="lab-stat">
            <span>培育次数重置时间</span>
            <strong>{{ resetText }}</strong>
          </div>
        </div>

        <section class="lab-section">
          <header class="lab-section__head">
            <div>
              <span>可培育动物</span>
              <strong>{{ animals.length }} 种闪耀幼崽</strong>
            </div>
          </header>
          <div class="lab-animal-grid">
            <article v-for="animal in animals" :key="animal.id" class="lab-animal">
              <div class="lab-animal__head">
                <img :src="animal.image" :alt="animal.shineName">
                <div class="min-w-0 flex-1">
                  <h3>{{ animal.name }} <small v-if="animal.layer">{{ animal.layer }}品</small></h3>
                  <span>{{ animal.shineName }}</span>
                </div>
              </div>
              <p>{{ animal.description }}</p>
              <div class="lab-animal__foot">
                <div v-if="animal.costItems?.length" class="lab-animal__cost">
                  <span v-for="cost in animal.costItems" :key="cost.id">
                    <img :src="cost.image" :alt="cost.name" loading="lazy">{{ cost.name }} ×{{ cost.count }}
                  </span>
                </div>
                <span v-else class="lab-note">本周次数已用完</span>
                <NButton type="primary" size="small" :disabled="disabled || !(lab?.remaining > 0)" @click="research(animal)">
                  培育
                </NButton>
              </div>
            </article>
          </div>
        </section>

        <p class="lab-footnote">培育获得的闪耀幼崽会进入仓库；放养后成熟收获时触发闪耀变异，可在牧场「装扮」中放置获得光环加成。</p>
      </template>
    </RanchGate>
  </div>
</template>

<style scoped>
.lab-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lab-bar__title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.lab-bar__icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 20px;
}

.lab-bar__title strong {
  display: block;
  color: var(--ui-ink);
  font-size: 15px;
}

.lab-bar__title small {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.lab-card {
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.lab-unlock {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.lab-unlock__info h3 {
  margin: 0 0 6px;
  color: var(--ui-ink);
  font-size: 16px;
}

.lab-unlock__info p {
  margin: 0;
  color: var(--ui-muted);
  font-size: 13px;
}

.lab-note {
  display: block;
  margin-top: 8px;
  color: var(--ui-warning);
  font-size: 12px;
}

.lab-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 12px;
}

.lab-stat {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}

.lab-stat span {
  color: var(--ui-subtle);
  font-size: 12px;
}

.lab-stat strong {
  color: var(--ui-ink);
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.lab-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lab-section__head span {
  display: block;
  color: var(--ui-subtle);
  font-size: 12px;
}

.lab-section__head strong {
  color: var(--ui-ink);
  font-size: 15px;
}

.lab-animal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
  gap: 14px;
}

.lab-animal {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.lab-animal__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lab-animal__head img {
  width: 56px;
  height: 56px;
  flex: none;
  object-fit: contain;
}

.lab-animal__head h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 15px;
}

.lab-animal__head h3 small {
  margin-left: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
  font-weight: 500;
}

.lab-animal__head span {
  display: block;
  margin-top: 2px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.lab-animal__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
}

.lab-animal__cost {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.lab-animal__cost span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.lab-animal__cost img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.lab-animal p {
  margin: 0;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.6;
}

.lab-footnote {
  margin: 0;
  color: var(--ui-subtle);
  font-size: 12px;
}
</style>