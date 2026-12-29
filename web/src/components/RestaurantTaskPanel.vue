<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { computed, onMounted, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import api, { getApiErrorMessage } from '@/api'
import { useToastStore } from '@/stores/toast'

/** 餐厅「我的任务」：与农场/牧场同样分「每日礼包与任务」「成长任务」，数据来自餐厅场景 scene 3。 */
const emit = defineEmits<{ (e: 'changed'): void }>()
const toast = useToastStore()
const tab = ref<'daily' | 'growth'>('daily')
const data = ref<any>(null)
const busy = ref(false)
const busyId = ref('')
const error = ref('')

const dailyTasks = computed<any[]>(() => data.value?.dailyTasks || [])
const growthTasks = computed<any[]>(() => data.value?.growthTasks || [])
const otherTasks = computed<any[]>(() => data.value?.otherTasks || [])
const actives = computed<any[]>(() => data.value?.actives || [])
const claimableCount = computed(() => Number(data.value?.claimableCount) || 0)
const growthDone = computed(() => growthTasks.value.filter(t => t.isClaimed).length)

const dailyClaimable = computed(() => dailyTasks.value.filter(t => t.canClaim))
const growthClaimable = computed(() => growthTasks.value.filter(t => t.canClaim))

function rewardLabel(i: any) {
  const amount = i?.amount ?? i?.count ?? ''
  return `${i.name || `物品 ${i.itemId ?? i.id}`}${amount !== '' ? ` ×${amount}` : ''}`
}

function rewardText(task: any) {
  const items = [...(task?.rewards || []), ...(task?.activityRewards || [])]
  if (!items.length) return ''
  return items.map(rewardLabel).join('、')
}

function taskStatus(task: any) {
  if (task.isClaimed) return '已领取'
  if (task.canClaim) return '待领取'
  if (!task.isUnlocked) return '未解锁'
  if (Number(task.totalProgress) > 0) return `进度 ${task.progress}/${task.totalProgress}`
  return '进行中'
}

function activeStatus(reward: any) {
  if (Number(reward.status) === 1) return '已领取'
  if (Number(reward.status) === 2) return '可领取'
  return `需 ${reward.needProgress} 活跃度`
}

async function request() {
  busy.value = true
  try {
    const res = await api.get('/api/restaurant/tasks')
    data.value = res.data?.data || null
    error.value = ''
  }
  catch (e: any) {
    error.value = getApiErrorMessage(e, '读取餐厅任务失败')
  }
  finally {
    busy.value = false
  }
}

async function claimTask(task: any) {
  const key = `task-${task.id}`
  busyId.value = key
  try {
    await api.post('/api/restaurant/claimTask', { taskId: Number(task.id) })
    toast.success('任务奖励已领取')
    await request()
    emit('changed')
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '领取失败'))
  }
  finally {
    busyId.value = ''
  }
}

async function claimActive(active: any, reward: any) {
  const key = `active-${active.type}-${reward.pointId}`
  busyId.value = key
  try {
    await api.post('/api/restaurant/claimDailyReward', {
      type: Number(active.type),
      pointIds: [Number(reward.pointId)],
    })
    toast.success('活跃度礼包已领取')
    await request()
    emit('changed')
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '领取失败'))
  }
  finally {
    busyId.value = ''
  }
}

async function claimAll() {
  const list = tab.value === 'daily' ? dailyClaimable.value : growthClaimable.value
  for (const task of list) {
    await claimTask(task)
  }
}

onMounted(() => void request())
</script>

<template>
  <div class="personal-panel">
    <div class="flex shrink-0 items-center gap-3">
      <NTabs v-model:value="tab" class="min-w-0 flex-1" type="line" animated>
        <NTab name="daily">
          每日礼包与任务
        </NTab>
        <NTab name="growth">
          成长任务
        </NTab>
      </NTabs>
      <NButton v-if="claimableCount" circle quaternary size="small" title="领取当前页可领奖励" aria-label="领取当前页可领奖励" :loading="!!busyId" @click="claimAll">
        <template #icon><span class="i-carbon-gift" /></template>
      </NButton>
      <NButton circle quaternary size="small" title="刷新任务" aria-label="刷新任务" :loading="busy" @click="request">
        <template #icon><span class="i-carbon-renew" /></template>
      </NButton>
    </div>

    <div v-if="error" class="restaurant-errors">{{ error }}</div>
    <div v-else-if="busy && !data" class="text-center text-sm text-gray-400">正在读取餐厅任务</div>

    <template v-else-if="tab === 'daily'">
      <section v-if="actives.length" class="personal-panel__card farm-card rounded-xl p-4">
        <div class="mb-3 flex shrink-0 items-center justify-between gap-3">
          <h3 class="flex items-center gap-2 font-medium" style="color: var(--theme-primary, #22c55e)">
            <span class="i-carbon-gift" />
            <span>每日礼包</span>
          </h3>
          <span class="text-xs text-gray-500">
            活跃度 {{ actives.map(a => a.progress).join(' / ') }}
          </span>
        </div>
        <div class="space-y-2">
          <template v-for="(active, ai) in actives" :key="ai">
            <div
              v-for="reward in (active.rewards || [])"
              :key="`${ai}-${reward.pointId}`"
              class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-black/5 dark:hover:bg-white/5"
            >
              <span class="min-w-0 break-words">
                {{ (reward.rewards || []).map(rewardLabel).join('、') || `档位 ${reward.pointId}` }}
              </span>
              <BaseButton
                v-if="Number(reward.status) === 2"
                size="sm" variant="primary"
                :loading="busyId === `active-${active.type}-${reward.pointId}`"
                @click="claimActive(active, reward)"
              >领取</BaseButton>
              <span v-else class="shrink-0 text-xs text-gray-500">{{ activeStatus(reward) }}</span>
            </div>
          </template>
        </div>
      </section>

      <section class="personal-panel__card farm-card rounded-xl p-4">
        <div class="mb-3 flex shrink-0 items-center justify-between gap-3">
          <h3 class="flex items-center gap-2 font-medium" style="color: var(--theme-primary, #22c55e)">
            <span class="i-carbon-task" />
            <span>每日任务</span>
          </h3>
          <span class="text-xs text-gray-500">{{ dailyTasks.filter(t => t.isClaimed).length }} / {{ dailyTasks.length }}</span>
        </div>
        <div v-if="!dailyTasks.length" class="text-center text-sm text-gray-400">暂无每日任务</div>
        <div v-else class="space-y-2">
          <div
            v-for="task in dailyTasks"
            :key="task.id"
            class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-black/5 dark:hover:bg-white/5"
          >
            <div class="min-w-0 flex-1">
              <div class="break-words">{{ task.desc || `任务 ${task.id}` }}</div>
              <div v-if="rewardText(task)" class="text-xs text-gray-500">奖励：{{ rewardText(task) }}</div>
            </div>
            <BaseButton
              v-if="task.canClaim"
              size="sm" variant="primary"
              :loading="busyId === `task-${task.id}`"
              @click="claimTask(task)"
            >领取</BaseButton>
            <span v-else class="shrink-0 text-xs text-gray-500">{{ taskStatus(task) }}</span>
          </div>
        </div>
      </section>

      <section v-if="otherTasks.length" class="personal-panel__card farm-card rounded-xl p-4">
        <div class="mb-3 flex shrink-0 items-center justify-between gap-3">
          <h3 class="flex items-center gap-2 font-medium" style="color: var(--theme-primary, #22c55e)">
            <span class="i-carbon-task" />
            <span>其他任务</span>
          </h3>
        </div>
        <div class="space-y-2">
          <div
            v-for="task in otherTasks"
            :key="task.id"
            class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-black/5 dark:hover:bg-white/5"
          >
            <div class="min-w-0 flex-1">
              <div class="break-words">{{ task.desc || `任务 ${task.id}` }}</div>
              <div v-if="rewardText(task)" class="text-xs text-gray-500">奖励：{{ rewardText(task) }}</div>
            </div>
            <BaseButton
              v-if="task.canClaim"
              size="sm" variant="primary"
              :loading="busyId === `task-${task.id}`"
              @click="claimTask(task)"
            >领取</BaseButton>
            <span v-else class="shrink-0 text-xs text-gray-500">{{ taskStatus(task) }}</span>
          </div>
        </div>
      </section>
    </template>

    <section v-else class="personal-panel__card farm-card rounded-xl p-4">
      <div class="mb-3 flex shrink-0 items-center justify-between gap-3">
        <h3 class="flex items-center gap-2 font-medium" style="color: var(--theme-primary, #22c55e)">
          <span class="i-carbon-growth" />
          <span>成长任务</span>
        </h3>
        <span class="rounded-lg bg-blue-50 px-2.5 py-0.5 text-xs text-blue-600 font-bold dark:bg-blue-900/20 dark:text-blue-400">
          {{ growthDone }}/{{ growthTasks.length }}
        </span>
      </div>
      <div v-if="!growthTasks.length" class="text-center text-sm text-gray-400">暂无成长任务</div>
      <div v-else class="space-y-2">
        <div
          v-for="task in growthTasks"
          :key="task.id"
          class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-black/5 dark:hover:bg-white/5"
        >
          <div class="min-w-0 flex-1">
            <div class="break-words">{{ task.desc || `任务 ${task.id}` }}</div>
            <div v-if="rewardText(task)" class="text-xs text-gray-500">奖励：{{ rewardText(task) }}</div>
          </div>
          <BaseButton
            v-if="task.canClaim"
            size="sm" variant="primary"
            :loading="busyId === `task-${task.id}`"
            @click="claimTask(task)"
          >领取</BaseButton>
          <span v-else class="shrink-0 text-xs text-gray-500">{{ taskStatus(task) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.restaurant-errors {
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: var(--ui-radius-card);
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: 12px;
}
</style>
