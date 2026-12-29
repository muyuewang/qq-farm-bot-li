<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSection from '@/components/settings/SettingsSection.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'

/** 餐厅策略设置：按业务分组显示餐厅自动化开关、手动操作与自动化日志。 */
const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const MASTER: [string, string] = ['restaurant_auto_enabled', '启用餐厅日常自动化']

interface CountField {
  key: string
  label: string
}

interface SwitchGroup {
  id: string
  title: string
  subtitle: string
  icon: string
  tone: 'green' | 'amber' | 'blue' | 'violet' | 'sky' | 'rose'
  items: Array<[string, string]>
  /** 需要在该组下方展示的份数输入（对应 automation 里的 *_count 字段）。 */
  counts?: CountField[]
}

const GROUPS: SwitchGroup[] = [
  {
    id: 'restaurant-claim',
    title: '每日领取与商城福利',
    subtitle: '每日礼包、任务、活动奖励与商城免费福利',
    icon: 'i-carbon-gift',
    tone: 'green',
    items: [
      ['restaurant_auto_task', '自动领取每日礼包与任务 / 成长任务'],
      ['restaurant_auto_activity_claim', '自动领取餐厅活动已完成内容'],
      ['restaurant_auto_mall_daily_welfare', '自动领取商城每日福利'],
      ['restaurant_auto_mall_opening_share', '自动领取商城开业分享（需真实分享并被好友打开）'],
    ],
  },
  {
    id: 'restaurant-takeout',
    title: '外卖与道具',
    subtitle: '仓库外卖道具的使用，以及两个商城的自动购买分开控制',
    icon: 'i-carbon-shopping-bag',
    tone: 'amber',
    items: [
      ['restaurant_auto_use_items', '仓库有外卖道具时自动使用'],
      ['restaurant_auto_use_decor', '仓库有餐厅装饰道具（大麦 / 满堂红 / 彩蝶迎宾）时自动摆放'],
    ],
  },
  {
    id: 'restaurant-takeout-gift',
    title: '礼包商店 · 自动购买',
    subtitle: '礼包商店用厨神券买「10份小份外卖」，用钻石买小 / 中 / 大份外卖',
    icon: 'i-carbon-shopping-cart',
    tone: 'amber',
    items: [
      ['restaurant_auto_buy_takeout_voucher', '自动用厨神券（点券）购买 10份小份外卖'],
      ['restaurant_auto_buy_takeout_diamond', '自动用钻石购买外卖（小 / 中 / 大份）'],
    ],
    counts: [
      { key: 'restaurant_auto_buy_takeout_voucher_count', label: '厨神券购买份数' },
      { key: 'restaurant_auto_buy_takeout_diamond_count', label: '钻石购买份数（每类）' },
    ],
  },
  {
    id: 'restaurant-takeout-limited-barley',
    title: '限时商店 · 大麦',
    subtitle: '限时商店的厨神券只能买大麦，每日限购 2 个，打开即自动买满，不需要设置份数',
    icon: 'i-carbon-sprout',
    tone: 'rose',
    items: [
      ['restaurant_auto_buy_takeout_limited_voucher', '自动用厨神券（点券）买满大麦（每日限购 2 个）'],
    ],
  },
  {
    id: 'restaurant-takeout-limited',
    title: '限时商店 · 钻石外卖',
    subtitle: '限时商店用钻石买「20份 / 40份小份外卖」等包装商品，单价更高，默认关闭',
    icon: 'i-carbon-time',
    tone: 'rose',
    items: [
      ['restaurant_auto_buy_takeout_limited_diamond', '自动用钻石购买外卖（20份 / 40份小份外卖）'],
    ],
    counts: [
      { key: 'restaurant_auto_buy_takeout_limited_diamond_count', label: '钻石购买份数（每类）' },
    ],
  },
  {
    id: 'restaurant-kitchen',
    title: '菜品与厨房',
    subtitle: '菜谱研发、上菜选品与库存补货',
    icon: 'i-carbon-restaurant',
    tone: 'blue',
    items: [
      ['restaurant_auto_research_recipe', '菜谱自动试配与研发（允许金币查看提示）'],
      ['restaurant_auto_select_dish', '主菜 / 配餐自动选当前最高等级'],
      ['restaurant_auto_restock', '低库存自动补货'],
    ],
  },
  {
    id: 'restaurant-study',
    title: '偷师学习',
    subtitle: '仅在好友餐厅可进入且存在可偷菜谱时才派驻，不频繁触发',
    icon: 'i-carbon-education',
    tone: 'violet',
    items: [
      ['restaurant_auto_study', '偷师自动学习等级最高的菜品'],
      ['restaurant_auto_recall_study', '偷师学完自动召回（仅限已完成、未结算）'],
    ],
  },
  {
    id: 'restaurant-social',
    title: '巡查与清洁',
    subtitle: '好友餐厅巡查互动、自家垃圾与社交物品清理',
    icon: 'i-carbon-friendship',
    tone: 'sky',
    items: [
      ['restaurant_auto_patrol', '启用餐厅自动巡查'],
      ['restaurant_auto_mooch', '巡查时一键蹭饭'],
      ['restaurant_auto_place_items', '巡查时使用垃圾 / 鲜花互动道具'],
      ['restaurant_auto_clean_social_items', '自动清理好友社交物品'],
      ['restaurant_auto_clean_trash', '自动打扫餐厅垃圾'],
    ],
  },
  {
    id: 'restaurant-staff',
    title: '员工管理',
    subtitle: '人才市场雇佣与雇佣奖励领取',
    icon: 'i-carbon-user-multiple',
    tone: 'rose',
    items: [
      ['restaurant_auto_hire', '自动雇佣最优档位员工'],
      ['restaurant_auto_claim_reward', '自动领取雇佣奖励'],
    ],
  },
]

const SWITCHES: Array<[string, string]> = [MASTER, ...GROUPS.flatMap(group => group.items)]
const COUNT_KEYS: string[] = GROUPS.flatMap(group => (group.counts || []).map(field => field.key))
const clampCount = (value: unknown): number => Math.max(1, Math.min(20, Math.floor(Number(value) || 1)))

const automation = reactive<Record<string, boolean>>({})
const takeoutCounts = reactive<Record<string, number>>(
  Object.fromEntries(COUNT_KEYS.map(key => [key, 1])),
)
const saving = ref(false)
const running = ref(false)
const error = ref('')
const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value)

function syncFromStore() {
  const auto = (settings.value?.automation || {}) as Record<string, unknown>
  for (const [key] of SWITCHES) {
    automation[key] = Boolean(auto[key])
  }
  // 兼容旧版单一外卖开关：未显式设置新开关时沿用旧值。
  const legacyBuy = Boolean(auto.restaurant_auto_buy_takeout)
  automation.restaurant_auto_buy_takeout_voucher = auto.restaurant_auto_buy_takeout_voucher !== undefined
    ? Boolean(auto.restaurant_auto_buy_takeout_voucher) : legacyBuy
  automation.restaurant_auto_buy_takeout_diamond = auto.restaurant_auto_buy_takeout_diamond !== undefined
    ? Boolean(auto.restaurant_auto_buy_takeout_diamond) : legacyBuy
  // 限时商店开关为新增项，未配置时默认关闭。
  automation.restaurant_auto_buy_takeout_limited_voucher = Boolean(auto.restaurant_auto_buy_takeout_limited_voucher)
  automation.restaurant_auto_buy_takeout_limited_diamond = Boolean(auto.restaurant_auto_buy_takeout_limited_diamond)
  const legacyCount = clampCount(auto.restaurant_auto_buy_takeout_count)
  for (const key of COUNT_KEYS) {
    takeoutCounts[key] = clampCount(auto[key] ?? legacyCount)
  }
}

async function load() {
  error.value = ''
  const accountId = currentAccountId.value
  if (!accountId)
    return
  try {
    const loaded = await settingStore.fetchSettings(accountId)
    if (accountId !== currentAccountId.value)
      return
    if (!loaded)
      throw new Error('餐厅策略读取失败')
    syncFromStore()
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '餐厅策略读取失败')
  }
}

watch(currentAccountId, () => {
  void load()
}, { immediate: true })
watch(settings, () => {
  if (ready.value && !saving.value)
    syncFromStore()
})

async function save() {
  const accountId = currentAccountId.value
  if (!accountId || saving.value || !ready.value)
    return
  saving.value = true
  error.value = ''
  try {
    const payload: Record<string, unknown> = Object.fromEntries(Object.entries(automation).map(([key, value]) => [key, Boolean(value)]))
    for (const key of COUNT_KEYS) {
      payload[key] = clampCount(takeoutCounts[key])
    }
    const result = await settingStore.saveSettings(accountId, { automation: payload })
    if (accountId !== currentAccountId.value)
      return
    if (!result.ok)
      throw new Error(result.error || '保存失败')
    syncFromStore()
    toast.success('餐厅策略已保存')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '餐厅策略保存失败')
  }
  finally {
    saving.value = false
  }
}

async function runAutomation() {
  const accountId = currentAccountId.value
  if (!accountId || running.value)
    return
  running.value = true
  try {
    const res = await api.post('/api/restaurant/run-automation', {
      ...automation,
      ...Object.fromEntries(COUNT_KEYS.map(key => [key, clampCount(takeoutCounts[key])])),
    }, {
      headers: { 'x-account-id': accountId },
      timeout: 120000,
    } as any)
    if (!res.data?.ok)
      throw new Error(res.data?.error || '执行失败')
    const data = res.data.data || {}
    if (data.skipped === 'not_created')
      toast.info('餐厅尚未创建，自动化已跳过')
    else
      toast.success(`餐厅自动化执行完成：成功 ${data.completed || 0} 项，失败 ${data.failed || 0} 项，跳过 ${data.skipped || 0} 项`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '餐厅自动化执行失败'))
  }
  finally {
    running.value = false
  }
}

async function manualAction(action: string) {
  const accountId = currentAccountId.value
  if (!accountId || running.value)
    return
  running.value = true
  try {
    const payload: Record<string, unknown> = {}
    if (action === 'cleanTrash') payload.gid = ''
    const res = await api.post(`/api/restaurant/${action}`, payload, {
      headers: { 'x-account-id': accountId },
      timeout: 60000,
    } as any)
    if (!res.data?.ok)
      throw new Error(res.data?.error || '操作失败')
    toast.success(res.data.data?.notice || '操作已完成')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '操作失败'))
  }
  finally {
    running.value = false
  }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <p v-if="error" class="text-sm text-red-600 dark:text-red-400" role="alert">
      {{ error }}
    </p>
    <p v-if="settingsLoading" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400" role="status">
      正在读取餐厅策略…
    </p>
    <BaseButton v-else-if="!ready" variant="secondary" size="sm" @click="load">
      重新读取策略
    </BaseButton>
    <template v-else>
      <SettingsSection
        id="restaurant-strategy"
        title="餐厅策略设置"
        subtitle="总开关与执行入口；按下方业务分组启用具体自动化"
        icon="i-carbon-settings-adjust"
        tone="amber"
      >
        <div class="automation-grid automation-grid--wide">
          <div class="automation-setting-item">
            <BaseSwitch v-model="automation[MASTER[0]]" :label="MASTER[1]" />
          </div>
        </div>
        <details class="automation-notes">
          <summary>运行细节</summary>
          <p>
            总开关默认关闭；开启后每 30 分钟只读一次官方餐厅快照，再按开关逐笔执行可回包闭口的日常动作。
            每步均记录到餐厅概览页的运行日志，可按「自动化」子模块筛选核对。
          </p>
        </details>
        <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
          <BaseButton variant="secondary" size="sm" :loading="running" @click="runAutomation">
            立即执行一轮自动化
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="saving" @click="save">
            保存餐厅策略
          </BaseButton>
        </div>
      </SettingsSection>

      <SettingsSection
        v-for="group in GROUPS"
        :id="group.id"
        :key="group.id"
        :title="group.title"
        :subtitle="group.subtitle"
        :icon="group.icon"
        :tone="group.tone"
      >
        <div class="automation-grid automation-grid--wide">
          <div v-for="[key, label] in group.items" :key="key" class="automation-setting-item">
            <BaseSwitch v-model="automation[key]" :label="label" />
          </div>
        </div>
        <div v-if="group.counts?.length" class="mt-3 flex flex-wrap gap-4 text-sm">
          <label v-for="field in group.counts" :key="field.key" class="text-sm font-medium">
            {{ field.label }}
            <input
              v-model.number="takeoutCounts[field.key]"
              type="number"
              min="1"
              max="20"
              class="ml-2 w-16 rounded border border-gray-300 px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-800"
            >
          </label>
        </div>
      </SettingsSection>

      <SettingsSection
        id="restaurant-actions"
        title="自动化操作"
        subtitle="手动触发餐厅常用日常动作，结果与自动化共用同一套日志"
        icon="i-carbon-play"
        tone="green"
      >
        <div class="flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :loading="running" @click="manualAction('restock')">一键补货</BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="running" @click="manualAction('cleanTrash')">清理自家垃圾</BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="running" @click="manualAction('claimOpeningAll')">领取开业大吉</BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="running" @click="manualAction('claimBattlePassAll')">领取爆单计划</BaseButton>
        </div>
      </SettingsSection>

    </template>
  </div>
</template>
