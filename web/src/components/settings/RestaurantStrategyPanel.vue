<script setup lang="ts">
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import DecorSuggestions from '@/components/restaurant/DecorSuggestions.vue'
import RestaurantDishPolicy from '@/components/restaurant/RestaurantDishPolicy.vue'
import RestaurantGuardPanel from '@/components/restaurant/RestaurantGuardPanel.vue'
import RestaurantVisitPolicy from '@/components/restaurant/RestaurantVisitPolicy.vue'
import SettingsSection from '@/components/settings/SettingsSection.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

/** 餐厅策略设置：按业务分组显示餐厅自动化开关、手动操作与自动化日志。 */
const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: connected } = storeToRefs(useStatusStore())
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const MASTER: [string, string] = ['restaurant_auto_enabled', '启用餐厅日常自动化']

interface SwitchGroup {
  id: string
  title: string
  subtitle: string
  icon: string
  tone: 'green' | 'amber' | 'blue' | 'violet' | 'sky' | 'rose'
  items: Array<[string, string]>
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
    subtitle: '仓库道具自动使用；摆花类装饰与外卖道具分开控制',
    icon: 'i-carbon-shopping-bag',
    tone: 'amber',
    items: [
      ['restaurant_auto_use_items', '仓库有外卖道具时自动使用'],
      ['restaurant_auto_use_decor', '仓库有餐厅装饰道具时自动摆放到自家餐厅（大麦 / 满堂红 / 彩蝶迎宾）'],
      ['restaurant_auto_gift_decor', '自动将餐厅鲜花送给指定好友（大麦 / 满堂红 / 彩蝶迎宾，在下方选定目标）'],
    ],
  },
  {
    id: 'restaurant-mall-gift',
    title: '礼包商店 · 自动购买',
    subtitle: '厨神券与钻石分别授权，份数按天累计，不随每轮巡查重置',
    icon: 'i-carbon-gift',
    tone: 'green',
    items: [
      ['restaurant_auto_buy_takeout_voucher', '自动用厨神券购买小份外卖'],
      ['restaurant_auto_buy_takeout_diamond', '自动用钻石购买小份 / 中份 / 大份外卖'],
    ],
  },
  {
    id: 'restaurant-mall-limited',
    title: '限时商店 · 自动购买',
    subtitle: '限时商店的厨神券只能买到大麦，按每日限购买满；钻石买包装外卖',
    icon: 'i-carbon-time',
    tone: 'violet',
    items: [
      ['restaurant_auto_buy_takeout_limited_voucher', '自动用厨神券购买大麦（按每日限购买满）'],
      ['restaurant_auto_buy_takeout_limited_diamond', '自动用钻石购买包装外卖'],
    ],
  },
  {
    id: 'restaurant-kitchen',
    title: '菜品与厨房',
    subtitle: '菜谱研发、上菜选品与库存补货',
    icon: 'i-carbon-restaurant',
    tone: 'blue',
    items: [
      ['restaurant_auto_research_recipe', '菜谱自动试配与研发'],
      ['restaurant_auto_reveal_hint', '允许花金币查看配方提示'],
      ['restaurant_auto_select_dish', '自动上架及更换菜品'],
      ['restaurant_auto_restock', '低库存自动补货'],
    ],
  },
  {
    id: 'restaurant-facility',
    title: '基础设施升级',
    subtitle: '餐厅等级与美食金币足够时，自动将桌椅与灶台从 1 级升至 5 级，加快用餐与做菜；不改动装修布局、不买摆件/地毯/皮肤，仅用美食金币、不花钻石',
    icon: 'i-carbon-paint-brush',
    tone: 'amber',
    items: [
      ['restaurant_auto_upgrade_facilities', '自动升级桌椅与灶台等级（等级与美食金币足够时自动将桌椅/灶台从 1 级升至 5 级，加快用餐与做菜；不改动装修布局、不买摆件/地毯/皮肤，仅用美食金币）'],
    ],
  },
  {
    id: 'restaurant-study',
    title: '偷师学习',
    subtitle: '默认每 30 分钟最多尝试一次派遣；开启极速偷师后学完准点续偷。学费和访问名单在「巡查与清洁」中设置。',
    icon: 'i-carbon-education',
    tone: 'violet',
    items: [
      ['restaurant_auto_study', '自动偷师'],
      ['restaurant_auto_recall_study', '偷师学完自动召回（仅限已完成、未结算）'],
      ['restaurant_auto_study_fast', '极速偷师（优先主菜，主菜学完再看其他菜系最高等级；同等级优先普通好友；学完约 5 秒续偷）'],
    ],
  },
  {
    id: 'restaurant-social',
    title: '巡查与清洁',
    subtitle: '拜访和派遣共用好友名单，黑名单优先。白名单为空时不访问好友。',
    icon: 'i-carbon-user-avatar',
    tone: 'sky',
    items: [
      ['restaurant_auto_patrol', '轮流拜访白名单好友'],
      ['restaurant_auto_mooch', '帮好友清理垃圾'],
      ['restaurant_auto_place_items', '允许在好友餐厅放置垃圾'],
      ['restaurant_auto_clean_social_items', '清理自家餐厅的社交物品'],
      ['restaurant_auto_clean_trash', '自动打扫餐厅垃圾'],
    ],
  },
  {
    id: 'restaurant-staff',
    title: '员工管理',
    subtitle: '支持系统员工与好友候选自动招聘、无特长占位自动替换、按特长品阶匹配班次、按灶台配比调岗及到点精确唤醒复核。',
    icon: 'i-carbon-user-multiple',
    tone: 'rose',
    items: [
      ['restaurant_auto_hire', '自动招聘员工（优先招满人数）'],
      ['restaurant_hire_allow_no_buff', '无高阶人选时先雇无特长员工占位'],
      ['restaurant_auto_replace_placeholder', '出现高阶人选时直接替换占位员工'],
      ['restaurant_auto_hire_require_specialty', '仅雇佣高级特长（禁用无特长占位）'],
      ['restaurant_staff_wake_enabled', '到点精确唤醒复核'],
      ['restaurant_hire_duration_by_grade', '按特长等级自动匹配班次时长'],
      ['restaurant_auto_dismiss', '发现优质特长自动裁员替换'],
      ['restaurant_auto_claim_reward', '领取已结束的兼职工资'],
    ],
  },
]

const numeric = {
  restaurant_interval_minutes: ['巡查间隔（分钟）', 1, 60],
  restaurant_coin_reserve: ['最低保留美食金币', 0, 1000000000],
  restaurant_daily_coin_limit: ['每日美食金币上限（旧）', 0, 1000000000],
  restaurant_max_actions: ['每轮最多操作次数', 1, 30],
  restaurant_max_seconds: ['每轮时长上限（秒）', 5, 90],
  restaurant_restock_threshold: ['触发补货库存（%）', 0, 99],
  restaurant_restock_target: ['目标库存（%）', 1, 100],
  restaurant_coin_limit: ['美食金币单次上限', 0, 1000000000],
  restaurant_coin_daily: ['美食金币每日预算', 0, 1000000000],
  restaurant_voucher_daily: ['厨神券每日预算', 0, 1000000],
  restaurant_voucher_reserve: ['保留厨神券', 0, 1000000],
  restaurant_diamond_daily: ['钻石每日预算', 0, 1000000],
  restaurant_diamond_reserve: ['保留钻石', 0, 1000000],
  restaurant_auto_buy_takeout_voucher_count: ['小份每天最多购买（份）', 1, 20],
  restaurant_auto_buy_takeout_diamond_count: ['小 / 中 / 大份每天合计（份）', 1, 20],
  restaurant_auto_buy_takeout_limited_diamond_count: ['包装外卖每天最多购买（份）', 1, 20],
  restaurant_hire_limit: ['单次雇佣上限', 0, 1000000000],
  restaurant_study_limit: ['单次学费上限', 0, 1000000000],
  restaurant_restock_count: ['每槽补货上限', 0, 9999],
  restaurant_decor_budget: ['装修预算', 0, 1000000000],
} as const
const mainFields = ['restaurant_interval_minutes', 'restaurant_coin_reserve', 'restaurant_daily_coin_limit'] as const
const safetyFields = [
  'restaurant_max_actions',
  'restaurant_max_seconds',
  'restaurant_restock_threshold',
  'restaurant_restock_target',
  'restaurant_coin_limit',
  'restaurant_coin_daily',
  'restaurant_voucher_daily',
  'restaurant_voucher_reserve',
  'restaurant_diamond_daily',
  'restaurant_diamond_reserve',
] as const
const giftFields = ['restaurant_auto_buy_takeout_voucher_count', 'restaurant_auto_buy_takeout_diamond_count'] as const
const limitedFields = ['restaurant_auto_buy_takeout_limited_diamond_count'] as const
const shifts = [6, 12, 24].map(value => ({ label: `${value} 小时`, value }))
const dismissMinGradeOptions = [
  { label: '2 级及以上特长', value: 2 },
  { label: '3 级及以上特长', value: 3 },
]
const gradeShiftFields = [
  ['restaurant_hire_hours_grade0', '无特长班次'],
  ['restaurant_hire_hours_grade1', '1 级特长班次'],
  ['restaurant_hire_hours_grade2', '2 级特长班次'],
  ['restaurant_hire_hours_grade3', '3 级及以上特长班次'],
] as const
const saving = ref(false)
const running = ref(false)
const busy = computed(() => saving.value || running.value)
const error = ref('')
const pendingSave = ref(false)
const revision = ref(0)
const automation = ref<Record<string, any>>({})
const baseline = ref<Record<string, any>>({})
const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value && !!baseline.value.restaurant_interval_minutes)
const changed = computed(() => Object.keys(automation.value).filter(key => key.startsWith('restaurant_')
  && JSON.stringify(automation.value[key]) !== JSON.stringify(baseline.value[key])))
const dirty = computed(() => ready.value && !!changed.value.length)
const validation = computed(() => {
  const auto = automation.value
  for (const [key, [label, min, max]] of Object.entries(numeric)) {
    const n = auto[key]
    if (!Number.isSafeInteger(n) || n < min || n > max)
      return `${label}须为 ${min} 至 ${max} 的整数`
  }
  if (auto.restaurant_quiet_enabled && [auto.restaurant_quiet_start, auto.restaurant_quiet_end].some(t => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)))
    return '请填写有效的静默开始和结束时间'
  if (auto.restaurant_auto_enabled && auto.restaurant_auto_hire && !auto.restaurant_hire_roles?.length)
    return '请至少选择一个雇佣岗位'
  for (const [key, label] of [
    ['restaurant_hire_hours', '默认班次时长'],
    ['restaurant_hire_hours_grade0', '无特长班次时长'],
    ['restaurant_hire_hours_grade1', '1 级特长班次时长'],
    ['restaurant_hire_hours_grade2', '2 级特长班次时长'],
    ['restaurant_hire_hours_grade3', '3 级及以上特长班次时长'],
  ] as const) {
    if (auto[key] !== undefined && ![6, 12, 24].includes(Number(auto[key])))
      return `${label}须为 6、12 或 24 小时`
  }
  if (auto.restaurant_dismiss_min_grade !== undefined && ![2, 3].includes(Number(auto.restaurant_dismiss_min_grade)))
    return '触发裁员的最低特长等级须为 2 级或 3 级'
  if (Number(auto.restaurant_restock_threshold) >= Number(auto.restaurant_restock_target))
    return '目标库存必须高于触发补货库存'
  return ''
})
useUnsavedEditGuard(dirty)

function reset() {
  automation.value = JSON.parse(JSON.stringify(baseline.value))
  error.value = ''
}

const drafts = new Map<string, Record<string, any>>()
let generation = 0
function syncFromStore() {
  const auto = settings.value?.automation || {}
  baseline.value = Object.fromEntries(Object.entries(auto).filter(([key]) => key.startsWith('restaurant_')))
  reset()
}

async function load() {
  const id = currentAccountId.value
  const token = ++generation
  baseline.value = {}
  pendingSave.value = false
  reset()
  if (!id)
    return
  try {
    const ok = await settingStore.fetchSettings(id)
    if (token !== generation || currentAccountId.value !== id)
      return
    if (!ok || loadedAccountId.value !== id)
      throw new Error('餐厅策略读取失败')
    syncFromStore()
    if (drafts.has(id)) {
      Object.assign(automation.value, drafts.get(id))
      drafts.delete(id)
      toast.info('已恢复本页未保存的餐厅策略')
    }
  }
  catch (cause) {
    if (token === generation)
      error.value = getApiErrorMessage(cause, '餐厅策略读取失败')
  }
}

function changedFields() {
  const fields = Object.fromEntries(changed.value.map(key => [key, automation.value[key]]))
  if ('restaurant_inventory_first' in fields || 'restaurant_allow_stock_loss' in fields) {
    fields.restaurant_inventory_first = automation.value.restaurant_inventory_first
    fields.restaurant_allow_stock_loss = automation.value.restaurant_allow_stock_loss
  }
  return fields
}

watch(currentAccountId, (_, previous) => {
  if (previous && changed.value.length)
    drafts.set(previous, changedFields())
  void load()
}, { immediate: true })

async function save() {
  const id = currentAccountId.value
  const token = generation
  if (!id || busy.value || !dirty.value || validation.value)
    return
  saving.value = true
  error.value = ''
  try {
    const result = await settingStore.saveSettings(id, { automation: changedFields() })
    if (token !== generation)
      return
    if (!result.ok && !result.saved)
      throw new Error(result.error || '保存失败')
    // HTTP 202 也已持久化，撤销必须以服务端保存值为准。
    syncFromStore()
    revision.value++
    pendingSave.value = !result.ok
    if (pendingSave.value) {
      toast.warning('餐厅策略已保存，运行进程尚未确认生效')
      return
    }
    toast.success('餐厅策略已保存')
  }
  catch (cause) {
    if (token === generation)
      error.value = getApiErrorMessage(cause, '餐厅策略保存失败')
  }
  finally {
    saving.value = false
  }
}

async function runAutomation() {
  const accountId = currentAccountId.value
  const token = generation
  if (!ready.value || busy.value || pendingSave.value || !connected.value || !automation.value.restaurant_auto_enabled || validation.value)
    return
  running.value = true
  try {
    const res = await api.post('/api/restaurant/run-automation', {
      automation: { ...automation.value },
    }, {
      headers: { 'x-account-id': accountId },
      timeout: 120000,
    })
    if (token !== generation)
      return
    const data = res.data?.data
    if (!res.data?.ok || !data || data.ok === false)
      throw new Error(data?.error || res.data?.error || `巡查有 ${data?.failed || 1} 项失败，请查看运行日志`)
    if (data.skipped === 'not_created' || data.skipped === 'disabled')
      toast.info(data.skipped === 'not_created' ? '餐厅尚未创建' : '后台尚未启用自动化')
    else
      toast.success(`巡查完成：成功 ${data.completed || 0} 项，无变化 ${data.quiet || 0} 项`)
  }
  catch (cause) {
    if (token === generation)
      toast.error(getApiErrorMessage(cause, '餐厅自动化执行失败'))
  }
  finally {
    running.value = false
    revision.value++
  }
}

async function manualAction(action: string) {
  const accountId = currentAccountId.value
  if (!accountId || busy.value || !connected.value)
    return
  running.value = true
  try {
    const payload: Record<string, unknown> = {}
    if (action === 'cleanTrash')
      payload.gid = ''
    if (action === 'restock')
      payload.all = true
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
    <div v-if="pendingSave" class="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-400" role="alert">
      策略已保存，运行进程尚未确认生效。撤销仅恢复已保存值，如需关闭付费功能请修改后再次保存。
      <BaseButton variant="secondary" size="sm" :disabled="busy || dirty" @click="load">
        重新读取已保存策略
      </BaseButton>
    </div>
    <p v-if="settingsLoading && !ready" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400" role="status">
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
        <div class="policy-fields policy-fields--master">
          <div class="automation-setting-item">
            <BaseSwitch v-model="automation[MASTER[0]]" :label="MASTER[1]" :disabled="busy" />
          </div>
          <BaseInput
            v-for="key in mainFields" :id="key" :key="key" v-model="automation[key]" :label="numeric[key][0]"
            type="number" :min="numeric[key][1]" :max="numeric[key][2]" :precision="0" :disabled="busy"
          />
        </div>
        <p class="policy-help">
          间隔 1–60 分钟，默认 30 分钟。每日上限 0 表示不限，按账号时区重置。
          立即执行沿用当前页面草稿的开关与预算（无需先保存），但总开关以账号已保存值为准；手动单项操作不计入预算。
        </p>
        <div class="mt-3 flex flex-wrap items-center justify-end gap-2">
          <BaseButton variant="secondary" size="sm" :loading="running" :disabled="busy || pendingSave || !connected || !automation.restaurant_auto_enabled || !!validation" @click="runAutomation">
            立即执行一轮自动化
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="saving" :disabled="busy || !dirty || !!validation" @click="save">
            保存餐厅策略
          </BaseButton>
        </div>
      </SettingsSection>

      <SettingsSection
        id="restaurant-safety"
        title="安全与预算"
        subtitle="单轮操作限制、补货比例与每日支出保护；额度为 0 表示禁止相应货币自动支出"
        icon="i-carbon-security"
        tone="amber"
      >
        <div class="policy-fields">
          <BaseInput
            v-for="key in safetyFields" :id="key" :key="key" v-model="automation[key]" :label="numeric[key][0]"
            type="number" :min="numeric[key][1]" :max="numeric[key][2]" :precision="0" :disabled="busy"
          />
        </div>
        <p v-if="Number(automation.restaurant_restock_threshold) >= Number(automation.restaurant_restock_target)" class="mt-2 text-sm text-red-600 dark:text-red-400">
          请把目标库存调高到触发补货库存以上，否则无法保存或自动补货会暂停。
        </p>
        <p class="policy-help">
          每日预算按账号时区零点重置。单轮写入超过动作或时长上限会停止后续操作并恢复场景；
          手动补货核价后 7 天内可凭记录自动补货。钻石与厨神券的每日预算和保留余额互相独立。
        </p>
      </SettingsSection>

      <RestaurantGuardPanel :account-id="currentAccountId" :connected="connected" :revision="revision" :dirty="dirty" />
      <SettingsSection
        v-for="group in GROUPS" :id="group.id" :key="group.id" :title="group.title"
        :subtitle="group.subtitle" :icon="group.icon" :tone="group.tone"
      >
        <div class="automation-grid">
          <div v-for="[key, label] in group.items" :key="key" class="automation-setting-item">
            <BaseSwitch
              v-model="automation[key]"
              :label="label"
              :disabled="busy || (key === 'restaurant_hire_allow_no_buff' && automation.restaurant_auto_hire_require_specialty === true)"
            />
            <p
              v-if="key === 'restaurant_hire_allow_no_buff' && automation.restaurant_auto_hire_require_specialty === true"
              class="mt-1 text-xs text-amber-600 dark:text-amber-400"
            >
              已开启仅雇高阶特长，无特长占位已停用
            </p>
          </div>
        </div>
        <div v-if="group.id === 'restaurant-mall-gift'" class="mt-3">
          <div class="policy-fields">
            <BaseInput
              v-for="k in giftFields"
              :id="k" :key="k" v-model="automation[k]" :label="numeric[k][0]" type="number"
              :min="1" :max="20" :precision="0" :disabled="busy"
            />
          </div>
          <p class="policy-help">
            钻石外卖按小份、中份、大份顺序购买，共用当天份数；设为 1 时三种合计最多买 1 份。
            礼包商店与限时商店的每日额度分开计算、互不占用。
          </p>
        </div>
        <div v-if="group.id === 'restaurant-mall-limited'" class="mt-3">
          <div class="policy-fields">
            <BaseInput
              v-for="k in limitedFields"
              :id="k" :key="k" v-model="automation[k]" :label="numeric[k][0]" type="number"
              :min="1" :max="20" :precision="0" :disabled="busy"
            />
          </div>
          <p class="policy-help">
            大麦每天可买数量由服务端限购决定，开启后直接买满，不单独设置份数；限时商店的厨神券买不到外卖。
          </p>
        </div>
        <template v-if="group.id === 'restaurant-kitchen'">
          <RestaurantDishPolicy :key="currentAccountId" v-model="automation" :disabled="busy" />
          <p class="policy-help">
            没有试做记录时，自动从候选食材中选择组合试做；未匹配时不反复提交同一组合。
            配方提示没有事前报价，设置了每日上限或最低保留余额时不自动购买提示。
          </p>
        </template>
        <RestaurantVisitPolicy v-if="group.id === 'restaurant-social'" :key="currentAccountId" v-model="automation" :account-id="currentAccountId" :disabled="busy" />
        <template v-if="group.id === 'restaurant-staff'">
          <div class="policy-fields mt-3">
            <div>
              <span class="base-field__label">允许雇佣的岗位</span>
              <NCheckboxGroup v-model:value="automation.restaurant_hire_roles" class="mt-2 flex flex-wrap gap-3" :disabled="busy">
                <NCheckbox v-for="(role, i) in ['厨师', '服务员', '安保']" :key="role" :value="i + 1" :label="role" />
              </NCheckboxGroup>
            </div>
            <BaseSelect v-model="automation.restaurant_hire_hours" label="默认班次时长" :options="shifts" :disabled="busy || automation.restaurant_hire_duration_by_grade === true" />
            <BaseInput v-model="automation.restaurant_hire_limit" label="单次工资上限（美食金币）" type="number" :min="0" :max="1000000000" :precision="0" :disabled="busy" />
            <BaseSelect
              v-model="automation.restaurant_dismiss_min_grade"
              label="高阶特长最低等级门槛"
              :options="dismissMinGradeOptions"
              :disabled="busy || (!automation.restaurant_auto_dismiss && automation.restaurant_auto_replace_placeholder === false && !automation.restaurant_auto_hire_require_specialty)"
            />
          </div>
          <div v-if="automation.restaurant_hire_duration_by_grade" class="policy-fields mt-3">
            <BaseSelect
              v-for="[fieldKey, fieldLabel] in gradeShiftFields"
              :key="fieldKey"
              v-model="automation[fieldKey]"
              :label="fieldLabel"
              :options="shifts"
              :disabled="busy"
            />
          </div>
          <p class="policy-help">
            自动招聘同时支持系统员工与好友候选，优先按特长收益招满空位；单次工资上限为 0 时仅雇佣免费候选。
            开启「按特长等级自动匹配班次时长」后，若候选缺少目标档位或超预算会自动向下回落到更短班次。
            开启自动裁员替换后，满员时优先淘汰无特长或重复低阶员工，绝不解雇唯一核心高阶特长，且解雇前会复核新候选报价与余额。
          </p>
        </template>
      </SettingsSection>
      <SettingsSection title="装修搭配建议" subtitle="优先使用闲置家具，只估算费用和评分，不自动购买或摆放" icon="i-carbon-paint-brush" tone="violet">
        <BaseInput v-model="automation.restaurant_decor_budget" class="max-w-sm" label="装修预算（0 只用已有家具）" type="number" :min="0" :max="1000000000" :precision="0" :disabled="busy" />
        <DecorSuggestions :account-id="currentAccountId" :connected="connected" :budget="automation.restaurant_decor_budget || 0" />
      </SettingsSection>
      <SettingsSection
        id="restaurant-actions"
        title="手动操作"
        subtitle="以下按钮直接执行，不受自动化开关和预算限制。一键补货会补满所有在售菜品。"
        icon="i-carbon-play"
        tone="green"
      >
        <div class="flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :disabled="busy || !connected" @click="manualAction('restock')">
            一键补货
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="busy || !connected" @click="manualAction('cleanTrash')">
            清理自家垃圾
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="busy || !connected" @click="manualAction('claimOpeningAll')">
            领取开业大吉
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="busy || !connected" @click="manualAction('claimBattlePassAll')">
            领取爆单计划
          </BaseButton>
        </div>
      </SettingsSection>

      <div v-if="dirty" class="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-3 farm-card rounded-lg p-3 max-lg:bottom-22">
        <span class="mr-auto text-xs" role="status">{{ validation || `${changed.length} 项未保存` }}</span>
        <BaseButton variant="secondary" size="sm" :disabled="busy" @click="reset">
          撤销修改
        </BaseButton>
        <BaseButton size="sm" :disabled="busy || !!validation" :loading="saving" @click="save">
          保存修改
        </BaseButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.policy-fields,
.automation-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
  gap: 10px;
  align-items: end;
}
.automation-setting-item {
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-strong);
}
.policy-help {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.7;
  margin-top: 12px;
}
@media (min-width: 1280px) {
  .policy-fields--master {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
