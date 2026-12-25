<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import HourInput from '@/components/ui/HourInput.vue'
import RanchCubPriority from './RanchCubPriority.vue'
import SettingsSection from './SettingsSection.vue'

export type AutomationSettingsFormModel = Pick<
  SettingsState,
  | 'automation'
  | 'fertilizerBuyOrganicCount'
  | 'fertilizerBuyOrganicThresholdHours'
  | 'fertilizerBuyNormalCount'
  | 'fertilizerBuyNormalThresholdHours'
  | 'fertilizerBuyCheckIntervalMinutes'
  | 'autoAcceptFriendMinLevel'
  | 'autoAcceptRequireOwnLevel'
  | 'autoAcceptHarvestStealEnabled'
  | 'autoAcceptHarvestStealHarvest'
  | 'autoAcceptHarvestStealSteal'
> & { emailClaimHour: number | string }

const props = withDefaults(defineProps<{
  inRanch?: boolean
  panel?: 'automation' | 'strategy'
  /** 页面级统一保存时隐藏表单自带的底部按钮。 */
  hideSave?: boolean
  /**
   * 是否给每个分区输出 id / data-nav（供设置页左侧目录锚点用）。
   * 牧场策略页同一个表单会渲染两次，开着会撞 id，所以默认关。
   */
  nav?: boolean
  ranchAnimalOptions?: Array<{ value: number, label: string, kind: string }>
  ranchAnimalOptionsLoading?: boolean
  ranchAnimalOptionsError?: string
  accountId?: string
  connected?: boolean
  saving: boolean
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false, nav: false })

const emit = defineEmits<{
  save: []
  reloadAnimals: []
}>()

const settings = defineModel<AutomationSettingsFormModel>({ required: true })

// 放道具的目标从好友列表选（普通好友即可，不必先成为密友）；密友列表只用于领奖。
const friendStore = useFriendStore()
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
/**
 * 设置页与牧场策略页渲染这个表单时不一定传 accountId（设置页那处就没传），
 * 早先靠 props.accountId + props.connected 做前置判空，结果「刷新好友」永远在
 * 第一行 return，列表只能等好友页自己加载过才显示。
 * 这里优先用账号 store 的当前账号——它正是 fetchFriends 内部校验的那个 id，
 * 传参只在 store 尚未就绪时兜底，避免再次出现「id 不匹配 ⇒ 静默 return」。
 */
const effectiveAccountId = computed(() => String(currentAccountId.value || props.accountId || ''))
const friendsLoading = ref(false)
const friendsError = ref('')
const friendChoices = computed(() => (friendStore.friends || []).map((friend) => {
  const gid = String(friend.gid)
  const name = String(friend.name || '').trim() || `GID:${gid}`
  return {
    label: `${name}（${gid}）`,
    value: gid,
    name,
    avatarUrl: String(friend.avatarUrl || ''),
  }
}))
/** 头像加载失败后就一直用首字占位，避免每轮渲染都去重试坏链。 */
const avatarErrors = ref<Set<string>>(new Set())
function markAvatarError(uid: string): void {
  avatarErrors.value = new Set([...avatarErrors.value, uid])
}
const selectedFriendGids = computed<string[]>({
  get: () => Array.isArray(settings.value.automation.close_friend_auto_gids)
    ? settings.value.automation.close_friend_auto_gids
    : [],
  set: value => { settings.value.automation.close_friend_auto_gids = [...value] },
})
/**
 * 同游白名单：存的是好友 uid（与「密友自动化」的 gid 同一套 id）。
 * 空列表 = 谁都不邀请/接受，后端也是这么判的，界面必须把这点说清楚。
 */
const selectedInviteUids = computed<string[]>({
  get: () => Array.isArray(settings.value.automation.travel_auto_invite_uids)
    ? settings.value.automation.travel_auto_invite_uids
    : [],
  set: value => { settings.value.automation.travel_auto_invite_uids = [...value] },
})
const selectedAcceptUids = computed<string[]>({
  get: () => Array.isArray(settings.value.automation.travel_auto_accept_uids)
    ? settings.value.automation.travel_auto_accept_uids
    : [],
  set: value => { settings.value.automation.travel_auto_accept_uids = [...value] },
})
/**
 * 好友几十个时按昵称 / ID 搜一下比翻两遍列表快。
 * 筛选只影响显示：已经勾上但被筛掉的人不会被清掉，这点对「已选 N」也要如实。
 */
const friendFilter = ref('')
const filteredFriendChoices = computed(() => {
  const keyword = friendFilter.value.trim().toLowerCase()
  if (!keyword)
    return friendChoices.value
  return friendChoices.value.filter(option => option.label.toLowerCase().includes(keyword))
})
function whitelistRef(kind: 'invite' | 'accept') {
  return kind === 'invite' ? selectedInviteUids : selectedAcceptUids
}
/** 单个好友的邀请 / 接受勾选是两份独立名单，这里只改对应那一个。 */
function toggleWhitelistUid(kind: 'invite' | 'accept', uid: string, checked: boolean): void {
  const target = whitelistRef(kind)
  const next = target.value.filter(item => item !== uid)
  if (checked)
    next.push(uid)
  target.value = next
}
/** 批量只作用于当前筛选结果，不会把筛掉的人也顺手勾上。 */
function selectWhitelist(kind: 'invite' | 'accept', checked: boolean): void {
  const visible = filteredFriendChoices.value.map(option => option.value)
  const target = whitelistRef(kind)
  if (!checked) {
    target.value = target.value.filter(uid => !visible.includes(uid))
    return
  }
  target.value = [...new Set([...target.value, ...visible])]
}
async function reloadFriends(forceSync = false): Promise<void> {
  const accountId = effectiveAccountId.value
  if (!accountId) {
    friendsError.value = '请先在左上角选择账号'
    return
  }
  friendsLoading.value = true
  friendsError.value = ''
  try {
    await friendStore.fetchFriends(accountId, forceSync)
    // fetchFriends 内部吞掉异常、只写状态，这里回读一次给用户明确结果。
    if (friendStore.friendsListState === 'error')
      friendsError.value = friendStore.friendsError || '读取好友列表失败'
    else if (!friendStore.friends.length)
      friendsError.value = '好友列表为空，确认该账号已登录后再刷新'
  } catch (error: any) {
    friendsError.value = error?.message || '读取好友列表失败'
  } finally {
    friendsLoading.value = false
  }
}
onMounted(() => { void reloadFriends() })
watch(effectiveAccountId, () => { void reloadFriends() })

// 稀有商店执行时段：每 30 分钟一档，留空表示随轮询立即执行。
const rareExecuteTimeOptions = computed(() => {
  const options: Array<{ label: string, value: string }> = [
    { label: '不限时段（轮询到就执行）', value: '' },
  ]
  for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
    const label = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    options.push({ label, value: label })
  }
  return options
})

const ripeningOnly = computed(() => ['normal_ripen', 'organic_ripen'].includes(settings.value.automation.fertilizer ?? 'none'))
const ripeningEnabled = computed(() => ripeningOnly.value || settings.value.automation.fertilizer === 'smart')
const ripeningFertilizerLabel = computed(() => settings.value.automation.fertilizer === 'normal_ripen' ? '普通化肥' : '有机化肥')
const ranchSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_market_organic_poop', '集市粑粑兑换有机化肥'],
  ['ranch_market_organic_pinecone', '集市松果兑换有机化肥'],
  ['ranch_clean', '自动清理'],
  ['ranch_grass', '自动补充牧草'],
  ['ranch_grass_buy', '牧草不足时购买（金券）'],
  ['ranch_fill_cans', '自动填充库存罐头'],
  ['ranch_feed_normal', '普通罐头', 'ranch_feed_normal_stage'],
  ['ranch_feed_organic', '有机罐头', 'ranch_feed_organic_stage'],
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
  ['ranch_lab_auto', '周一/周五自动培育闪耀动物'],
  ['ranch_decor_place', '自动放置闪耀动物'],
  ['ranch_decor_gift', '自动领取闪耀礼包'],
  ['ranch_open_shiny_gift', '自动打开闪耀礼包'],
] as const
const ranchFriendSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const
const ranchStrategies = [
  { label: '按已解锁等级', value: 'level' },
  { label: '指定动物', value: 'preferred' },
  { label: '优先背包幼崽', value: 'bag_priority' },
]
const ranchFeedStages = [
  { label: '可喂养时就用', value: 'any' },
  { label: '仅最长阶段', value: 'longest' },
  { label: '成长期 · 加速到生产期', value: 'to_production' },
  { label: '成熟期 · 距收获 10 分钟内', value: 'near_harvest' },
]
</script>

<template>
  <div class="automation-sections">
    <!-- ==================== 牧场：养殖策略 ==================== -->
    <SettingsSection
      v-if="inRanch && panel === 'strategy'"
      :id="nav ? 'auto-ranch-strategy' : undefined"
      :data-nav="nav ? '养殖策略' : undefined"
      title="养殖策略"
      subtitle="按窝和棚的空位补栏，决定养哪一种动物"
      icon="i-fa-solid-paw"
      tone="green"
    >
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <BaseSelect v-model="settings.automation.ranch_strategy" label="养殖策略" :options="ranchStrategies" />
        <BaseSelect v-if="settings.automation.ranch_strategy === 'bag_priority'" v-model="settings.automation.ranch_bag_fallback" label="同类幼崽用完后" :options="ranchStrategies.slice(0, 2)" />
        <template v-if="settings.automation.ranch_strategy === 'preferred' || settings.automation.ranch_strategy === 'bag_priority' && settings.automation.ranch_bag_fallback === 'preferred'">
          <p v-if="ranchAnimalOptionsLoading" class="col-span-full text-sm text-gray-500 dark:text-gray-400" role="status">
            正在读取牧场动物选项…
          </p>
          <div v-else-if="ranchAnimalOptionsError" class="col-span-full flex flex-wrap items-center gap-2">
            <p class="text-sm text-red-600 dark:text-red-400" role="alert">
              {{ ranchAnimalOptionsError }}
            </p>
            <BaseButton variant="secondary" size="sm" @click="emit('reloadAnimals')">
              重试
            </BaseButton>
          </div>
          <template v-else>
            <BaseSelect v-model="settings.automation.ranch_coop_animal" label="窝 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '窝')]" />
            <BaseSelect v-model="settings.automation.ranch_shed_animal" label="棚 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '棚')]" />
          </template>
        </template>
      </div>
      <RanchCubPriority
        v-if="settings.automation.ranch_strategy === 'bag_priority'"
        v-model="settings.automation"
        :account-id="accountId"
        :connected="connected"
        class="mt-4"
      />
    </SettingsSection>

    <!-- ==================== 牧场：日常牧场 ==================== -->
    <SettingsSection
      v-if="inRanch && panel === 'automation'"
      :id="nav ? 'auto-ranch' : undefined"
      :data-nav="nav ? '日常牧场' : undefined"
      title="日常牧场"
      subtitle="管理生产、收获、补栏与每日奖励"
      icon="i-fa-solid-paw"
      tone="green"
    >
      <div class="automation-grid automation-grid--wide">
        <div
          v-for="[key, label, stageKey] in ranchSwitches"
          :key="key"
          class="automation-setting-item"
          :class="{ 'ranch-feed-setting': stageKey }"
        >
          <BaseSwitch v-model="settings.automation[key]" :label="stageKey ? `${label}喂养` : label" :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass" />
          <BaseSelect
            v-if="stageKey"
            v-model="settings.automation[stageKey]"
            :label="`${label}使用时机`"
            :aria-label="`${label}使用时机`"
            size="small"
            :options="ranchFeedStages"
            :disabled="!settings.automation[key]"
          />
        </div>
        <div class="automation-setting-item">
          <BaseInput v-model.number="settings.automation.ranch_grass_threshold_percent" class="w-full" label="牧草余量不超过（%）时补充" type="number" min="1" max="100" step="1" :disabled="!settings.automation.ranch_grass" />
        </div>
        <div class="automation-setting-item">
          <BaseInput v-model.number="settings.automation.ranch_check_minutes" class="w-full" label="巡查间隔（分钟）" type="number" min="1" max="60" step="1" />
        </div>
      </div>
      <details class="automation-notes">
        <summary>运行细节</summary>
        <p>
          两种兑换可独立开启；松果按 8 小时、4 小时、1 小时兑换，粑粑按 4 小时、1 小时兑换。到访或货币到账后排队，登录、重连和日常巡查时核对集市状态。
        </p>
        <p>
          培育所每周一、周五刷新后自动培育 6 次：最高品 3 次，其余每档各 1 次（按松果、点券顺序消耗，材料不足时跳过等待下次巡查）；自动放置闪耀动物会优先选择品阶和成色更高的个体；闪耀礼包领取后进入仓库道具。
        </p>
      </details>
    </SettingsSection>

    <!-- ==================== 牧场：好友互动 ==================== -->
    <SettingsSection
      v-if="inRanch && panel === 'automation'"
      :id="nav ? 'auto-ranch-friend' : undefined"
      :data-nav="nav ? '好友互动' : undefined"
      title="好友互动"
      subtitle="在好友牧场里可以自动做的事"
      icon="i-carbon-user-multiple"
      tone="blue"
    >
      <div class="automation-grid">
        <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="automation-setting-item">
          <BaseSwitch v-model="settings.automation[key]" :label="label" />
        </div>
      </div>
    </SettingsSection>

    <!-- ==================== 农场：日常农场 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-farm"
      :data-nav="nav ? '日常农场' : undefined"
      title="日常农场"
      subtitle="管理巡田、种植、任务和产出处理"
      icon="i-carbon-sprout"
      tone="green"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.farm" label="自动种植收获" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.skip_own_weed_bug" label="巡田时跳过一键务农" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.skip_auto_social_cleanup" label="巡田时保留农场放置道具" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.farm_illustrated" label="自动领取图鉴奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.open_companion_gift" label="自动打开同气连枝礼包" />
        </div>
      </div>
      <!-- 时间输入框比开关高，单独一行，避免把整行开关拉成大方框。 -->
      <div class="mt-2 max-w-md">
        <HourInput
          v-model="settings.emailClaimHour"
          class="w-full"
          label="自动邮箱领取（时）"
          help="默认 10 时，每天检查一次；0 时为午夜。加减到边界会循环。"
        />
      </div>
    </SettingsSection>

    <!-- ==================== 农场：施肥管理 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-fertilizer"
      :data-nav="nav ? '施肥管理' : undefined"
      title="施肥管理"
      subtitle="施肥策略、作用土地范围与化肥自动补货"
      icon="i-carbon-chemistry"
      tone="amber"
    >
      <div class="automation-grid">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
        </div>
      </div>

      <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
        <BaseInput
          v-if="ripeningEnabled"
          v-model.number="settings.automation.fertilizer_smart_seconds"
          label="快成熟判定秒数"
          type="number"
          min="30"
          max="3600"
        />
      </div>
      <p v-if="ripeningEnabled" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        距成熟时间 ≤ {{ settings.automation.fertilizer_smart_seconds || 300 }} 秒时施{{ ripeningFertilizerLabel }}（默认 300 秒）。
        <template v-if="ripeningOnly">
          只在巡田时催熟，不在播种后提前施肥；每季独立判断，不受「多季补肥」开关影响。
        </template>
      </p>

      <div
        v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
        class="automation-subpanel automation-subpanel--green"
      >
        <div v-if="settings.automation.fertilizer_buy_organic" class="space-y-2">
          <div class="text-green-700 font-medium dark:text-green-400">
            有机化肥设置
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
            <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
          </div>
        </div>
        <div v-if="settings.automation.fertilizer_buy_normal" class="space-y-2">
          <div class="text-green-700 font-medium dark:text-green-400">
            无机化肥设置
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
            <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
          </div>
        </div>
        <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="检测间隔 (分钟)" type="number" min="1" max="1440" />
        <p class="text-xs text-gray-500 dark:text-gray-400">
          系统会按检测间隔检查化肥余量，低于阈值时自动购买。两种化肥同时开启时优先购买有机化肥。
        </p>
      </div>

      <div class="mt-3 border border-amber-200 rounded-lg bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-900/10">
        <div class="mb-2 text-sm text-amber-800 font-medium dark:text-amber-300">
          施肥范围
        </div>
        <NCheckboxGroup v-model:value="settings.automation.fertilizer_land_types">
          <div class="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <NCheckbox
              v-for="option in fertilizerLandTypeOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </NCheckbox>
          </div>
        </NCheckboxGroup>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          仅对选中土地类型的地块执行施肥策略。
        </p>
      </div>
    </SettingsSection>

    <!-- ==================== 农场：好友互动 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-friend"
      :data-nav="nav ? '好友互动' : undefined"
      title="好友互动"
      subtitle="好友农场互动，以及好友申请的自动审核规则"
      icon="i-carbon-user-multiple"
      tone="blue"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.friend" label="自动好友互动" />
        </div>
        <template v-if="settings.automation.friend">
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="经验满不帮忙" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_close_help_harvest" label="密友4级自动帮收" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_close_help_plant" label="密友4级自动帮种（用背包种子）" />
          </div>
        </template>
      </div>

      <div class="automation-subpanel automation-subpanel--blue">
        <BaseSwitch v-model="settings.automation.friend_auto_accept" label="自动通过好友申请" />
        <template v-if="settings.automation.friend_auto_accept">
          <div class="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="最低等级" type="number" min="0" max="200" />
            <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" label="不低于自己等级" />
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            最低等级设为 0 表示不限制固定等级；开启等级条件时需同时满足所有条件。
          </p>
          <div class="flex flex-wrap items-end gap-3">
            <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" label="收偷比过滤" />
            <BaseInput
              v-model.number="settings.autoAcceptHarvestStealHarvest"
              label="收获"
              type="number"
              min="0"
              max="9999"
              class="w-28"
              :disabled="!settings.autoAcceptHarvestStealEnabled"
            />
            <span class="pb-2 text-xs text-gray-500 dark:text-gray-400">:</span>
            <BaseInput
              v-model.number="settings.autoAcceptHarvestStealSteal"
              label="偷菜"
              type="number"
              min="1"
              max="9999"
              class="w-28"
              :disabled="!settings.autoAcceptHarvestStealEnabled"
            />
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            默认按 8:1 比较收获/偷菜数量，不合格的申请会直接拒绝。
          </p>
        </template>
      </div>
    </SettingsSection>

    <!-- ==================== 农场：节令日历 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-solar"
      :data-nav="nav ? '节令日历' : undefined"
      title="节令日历"
      subtitle="领取节令与季度奖励、自动答题（只在服务端判定可做时才发请求）"
      icon="i-carbon-calendar"
      tone="green"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.solar_calendar_claim_events" label="自动领取节令直达奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.solar_calendar_claim_seasons" label="自动领取季度奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.solar_calendar_answer_quiz" label="自动节令答题（仅官方标注过答案的）" />
        </div>
      </div>
      <details class="automation-notes">
        <summary>运行细节与答题限制</summary>
        <p>
          半小时检查一次，三步排队执行、项间隔 800ms，一轮最多领 5 个节令、答 3 题、领 3 个季度，剩下的下一轮接着做；不在开放窗口、或者这一步已经做过，只按天记一行跳过日志，不发写请求。答题排在季度领取之前，这样同一轮里季度就能达标。
        </p>
        <p>
          答题只提交官方活动配置里标注过 <code>answer_index</code> 的节令（2026-10-19 起：重阳选「A.敬老节」、霜降选「C.最后一个」）。没有标注就一行跳过、绝不动手写请求，因为答错要锁到第二天——那种题请在「节令日历」页面自己点，页面上已经把「正确答案」标出来了。标注的答案若出现在服务端给的错项记录里，也当标注不可信、跳过。
        </p>
      </details>
    </SettingsSection>

    <!-- ==================== 活动：琼酿换万金 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-qingmei"
      :data-nav="nav ? '琼酿换万金' : undefined"
      title="琼酿换万金"
      subtitle="每天自动领取黑布林种子；有黑布林时自动完成三轮酿造并分享出售"
      icon="i-carbon-chemistry"
      tone="green"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.qingmei_auto_claim_seed" label="每天自动领取黑布林种子" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.qingmei_auto_brew_sell" label="自动三轮酿造并在分享后出售" />
        </div>
      </div>
      <details class="automation-notes">
        <summary>运行细节</summary>
        <p>
          10 分钟检查一次；黑布林种子按天领取，领过不会重复发请求。有黑布林时自动全选投入，逐轮酿造至第 3 轮后执行分享并以 1.5 倍奖励出售；若上次中途中断，会从当前轮次继续完成。
        </p>
      </details>
    </SettingsSection>

    <!-- ==================== 常驻玩法：宠物旅行自动化 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-travel"
      :data-nav="nav ? '宠物旅行自动化' : undefined"
      title="宠物旅行自动化"
      subtitle="按加点自动选狗出游、缺货买食物，并自动领信件 / 游历结算 / 川蜀纪行奖励"
      icon="i-carbon-earth"
      tone="sky"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_enabled" label="开启宠物旅行自动化" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_letter" label="自动领取信件奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_settle" label="自动领取游历结算 / 日记奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_pass" label="自动领取川蜀纪行战令" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_initial" label="自动领取初始道具（见面礼）" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_card" label="自动收取好友赠送的明信片" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_book_progress" label="自动领取图鉴进度奖励" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_activate_collection" label="自动激活收集到的文创藏品" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.travel_auto_claim_collection_score" label="自动领取藏品评分奖励" />
        </div>
      </div>

      <div v-if="settings.automation.travel_auto_enabled" class="automation-subpanel">
        <div class="automation-grid">
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.travel_auto_guard_swap" label="守护中的狗先收回再出游，出发后自动补看护" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.travel_auto_buy_food" label="食物库存为 0 时自动购买" />
          </div>
        </div>
        <div v-if="settings.automation.travel_auto_buy_food">
          <div class="mb-2 text-sm text-gray-800 font-medium dark:text-gray-200">
            允许用来买食物的货币（默认只开金币）
          </div>
          <div class="automation-grid automation-grid--wide">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_gold" label="金币" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_coupon" label="点券" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_diamond" label="钻石" />
            </div>
          </div>
        </div>

        <!-- 同游邀请：默认关，必须先勾好友，空列表谁都不处理 -->
        <div class="travel-whitelist">
          <div class="automation-grid automation-grid--wide">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_invite" label="自动邀请指定好友同游" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_accept_invite" label="自动接受指定好友的同游邀请" />
            </div>
          </div>

          <div class="travel-whitelist__head">
            <div class="travel-whitelist__title">
              <span class="travel-whitelist__name">同游白名单</span>
              <span class="travel-whitelist__hint">不勾 = 谁都不邀请 / 不接受</span>
            </div>
            <BaseInput v-model="friendFilter" class="travel-whitelist__search" placeholder="搜昵称或 ID" clearable />
            <div class="travel-whitelist__tools">
              <span class="travel-whitelist__count">邀请 {{ selectedInviteUids.length }} · 接受 {{ selectedAcceptUids.length }}</span>
              <BaseButton size="sm" variant="ghost" :loading="friendsLoading" @click="reloadFriends(true)">刷新好友</BaseButton>
            </div>
          </div>

          <p v-if="friendsError" class="mt-2 text-xs text-rose-500 dark:text-rose-400">
            {{ friendsError }}
          </p>
          <p v-else-if="friendChoices.length === 0" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            没有读到好友列表。确认该账号已连接后点「刷新好友」。
          </p>

          <div v-else class="travel-whitelist__table">
            <div class="travel-whitelist__row travel-whitelist__row--head">
              <span class="travel-whitelist__col-who">
                <span>好友</span>
                <em v-if="filteredFriendChoices.length !== friendChoices.length">
                  {{ filteredFriendChoices.length }} / {{ friendChoices.length }}
                </em>
              </span>
              <span class="travel-whitelist__col-act" :class="{ 'is-on': settings.automation.travel_auto_invite }">
                邀请
              </span>
              <span class="travel-whitelist__col-act" :class="{ 'is-on': settings.automation.travel_auto_accept_invite }">
                接受
              </span>
            </div>
            <div class="travel-whitelist__body">
              <div
                v-for="option in filteredFriendChoices"
                :key="option.value"
                class="travel-whitelist__row"
                :class="{ 'is-picked': selectedInviteUids.includes(option.value) || selectedAcceptUids.includes(option.value) }"
              >
                <div class="travel-whitelist__who" :title="`${option.name}（${option.value}）`">
                  <img
                    v-if="option.avatarUrl && !avatarErrors.has(option.value)"
                    class="travel-whitelist__avatar"
                    :src="option.avatarUrl"
                    alt=""
                    loading="lazy"
                    @error="markAvatarError(option.value)"
                  >
                  <span v-else class="travel-whitelist__avatar is-empty">{{ option.name.slice(0, 1) }}</span>
                  <span class="travel-whitelist__nick">{{ option.name }}</span>
                  <span class="travel-whitelist__uid">{{ option.value }}</span>
                </div>
                <span class="travel-whitelist__col-act">
                  <NCheckbox
                    :checked="selectedInviteUids.includes(option.value)"
                    :aria-label="`邀请 ${option.name} 同游`"
                    @update:checked="(checked: boolean) => toggleWhitelistUid('invite', option.value, checked)"
                  />
                </span>
                <span class="travel-whitelist__col-act">
                  <NCheckbox
                    :checked="selectedAcceptUids.includes(option.value)"
                    :aria-label="`接受 ${option.name} 的同游邀请`"
                    @update:checked="(checked: boolean) => toggleWhitelistUid('accept', option.value, checked)"
                  />
                </span>
              </div>
              <p v-if="!filteredFriendChoices.length" class="travel-whitelist__empty">
                没有匹配「{{ friendFilter }}」的好友
              </p>
            </div>
          </div>

          <div v-if="friendChoices.length" class="travel-whitelist__bulk">
            <span class="travel-whitelist__bulk-label">邀请</span>
            <button type="button" class="travel-whitelist__link" @click="selectWhitelist('invite', true)">全选</button>
            <button type="button" class="travel-whitelist__link" @click="selectWhitelist('invite', false)">清空</button>
            <span class="travel-whitelist__bulk-label">接受</span>
            <button type="button" class="travel-whitelist__link" @click="selectWhitelist('accept', true)">全选</button>
            <button type="button" class="travel-whitelist__link" @click="selectWhitelist('accept', false)">清空</button>
            <span class="travel-whitelist__hint">批量只作用于当前筛选结果</span>
          </div>

          <p class="travel-whitelist__note">
            邀请只在出发后 60 分钟内发出，且只发给「当前可邀请」的好友；已经发过、正在等对方响应的人不会重复邀请。接受邀请会直接进入好友的行程，所以自己已经在旅行时不会接受。
          </p>
        </div>
        <details class="automation-notes">
          <summary>运行细节与出游条件</summary>
          <p>
            10 分钟检查一轮，首跑在连接就绪后约 3 分钟。先按「旅行加快 +X%」（加点）从高到低选狗：旅行中、休息中（带恢复倒计时）、疲劳中、未解锁、守护中的都不出游；如果加点最高的狗正在看护，先收回它，再重新按从高到低找狗，出发成功后让另一条空闲狗接替看护。已经有狗在旅行中就跳过本次出发。
          </p>
          <p>
            食物优先选已解锁的高等级：库存为 0 时按上面允许使用的货币买 1 份，买完重读状态确认库存才出发；货币不在允许列表里就往下找下一份食物。玩具只从有库存的里挑，全没库存就不带玩具出发。领取、出发、购买都串行执行，笔间隔 800ms，整轮和其它自动任务共用同一把锁。
          </p>
          <p>
            图鉴进度奖励达标就自动领取（已领档位不会重复领）；文创藏品收集到后自动激活（只点亮到 1 星，后续升星仍需手动确认材料）；藏品总评分达标后自动领取对应档位的评分奖励（一次打包领取所有达标档）。这三项每 30 分钟检查一次，避免频繁读取卡册 / 藏品列表触发网关限流；也可以在「个人 → 宠物 → 旅行 → 旅行纪念」里手动领取和激活。
          </p>
        </details>
      </div>
      <p v-else class="mt-3 text-xs text-gray-500 dark:text-gray-400">
        关闭后可在「个人 → 宠物 → 旅行」里手动出发与领取游历结算。
      </p>
    </SettingsSection>

    <!-- ==================== 常驻玩法：宠物看护自动化 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-pet-care"
      :data-nav="nav ? '宠物看护自动化' : undefined"
      title="宠物看护自动化"
      subtitle="看护剩余时长不足时自动补狗粮：背包优先，不足时按允许的币种买 1 份；点券开关打开时组合包会一次全喂完"
      icon="i-fa-solid-paw"
      tone="green"
    >
      <div class="automation-grid automation-grid--wide">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.pet_auto_feed" label="看护不足时自动买狗粮并喂食" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.pet_auto_feed_use_coupon" label="允许用点券购买狗粮" />
        </div>
      </div>
      <div v-if="settings.automation.pet_auto_feed" class="automation-subpanel">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseInput
            v-model.number="settings.automation.pet_auto_feed_target_days"
            label="目标看护时长 (天)"
            type="number"
            min="1"
            max="30"
            step="1"
          />
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          默认只使用金币购买狗粮。打开「允许用点券购买狗粮」后才会花点券(1002)，同档次优先点券；点券买的是 1/3/5 天组合包（共 9 天），触发时会把背包里可用狗粮一次全部喂完（不按缺口截断，仍受 30 天上限约束）。钻石与币种未确认的商品一律不买，余额不足直接跳过。没有上场犬只时不喂食。
        </p>
      </div>
      <details class="automation-notes">
        <summary>运行细节与花费限制</summary>
        <p>
          30 分钟检查一轮，首跑在连接就绪后约 4 分钟，与其它自动任务共用同一把锁。看护剩余时长低于目标天数才动作：先用背包里已有的狗粮，不超 30 天上限；背包没有可用狗粮时，才从商城 / 宠物店找白名单币种（默认只有金币，可开点券）的狗粮买 1 份，买完重读背包确认库存再喂食。点券开关打开时，买到 / 背包里的狗粮（1 天 + 3 天 + 5 天 = 9 天）会一次全部喂完；关闭时仍按缺口只挑一份喂。一轮最多买 1 份，失败只记日志，下一轮再说。
        </p>
        <p>
          目标时长是触发阈值而不是充值量：默认 3 天，低于才动作；开启点券开关后一次组合包全用完约 +9 天，之后等剩余降到低于 3 天再补下一包，不会堆到 30 天上限。喂食走官方狗盆的 DogService.AddFood，与手动在「个人 → 宠物 → 看护」里选狗粮是同一个接口。
        </p>
      </details>
    </SettingsSection>

    <!-- ==================== 农场：密友自动化 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-close-friend"
      :data-nav="nav ? '好友互动自动化' : undefined"
      title="好友互动自动化"
      subtitle="对选定好友放互动道具、领取密友互动与等级奖励"
      icon="i-carbon-friendship"
      tone="rose"
    >
      <div class="automation-grid">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.close_friend_auto_enabled" label="开启好友互动自动化" />
        </div>
      </div>

      <div v-if="settings.automation.close_friend_auto_enabled" class="automation-subpanel">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseInput
            v-model.number="settings.automation.close_friend_auto_interval_minutes"
            label="执行间隔 (分钟)"
            type="number"
            min="5"
            max="1440"
          />
        </div>
        <div class="automation-grid mt-3">
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.close_friend_auto_place_item" label="自动对选定好友放互动道具" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="自动领取互动 / 等级提升奖励" />
          </div>
        </div>

        <div v-if="settings.automation.close_friend_auto_place_item" class="mt-4">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-sm text-gray-800 font-medium dark:text-gray-200">选定好友（只有勾选的才会放道具，普通好友即可）</span>
            <BaseButton size="sm" variant="ghost" :loading="friendsLoading" @click="reloadFriends(true)">刷新好友</BaseButton>
          </div>
          <NCheckboxGroup v-model:value="selectedFriendGids">
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              <NCheckbox
                v-for="option in friendChoices"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </NCheckbox>
            </div>
          </NCheckboxGroup>
          <p v-if="friendsError" class="mt-2 text-xs text-rose-500 dark:text-rose-400">
            {{ friendsError }}
          </p>
          <p v-else-if="friendChoices.length === 0" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            没有读到好友列表。确认该账号已连接后点「刷新好友」。
          </p>
        </div>

        <details class="automation-notes mt-4">
          <summary>运行细节</summary>
          <p>
            按你设置的间隔执行，首跑在连接就绪后约 2.5 分钟。仅使用背包里可放置到好友农场的道具（小兔子、烟花一类），每个好友每种道具每轮最多放一个，单轮最多放 8 个、笔间隔 800ms；放置前会查该好友的每周亲密度额度，额度为 0 或已达同时在场上限就跳过，不会反复发请求。
          </p>
          <p>
            领奖只针对密友互动记录里实际出现的条目，同一条记录在进程内只尝试一次；服务端已领的不会重复提交。放道具和领奖互不影响：没有勾选任何好友时只领奖、不放道具。整个任务串进和农场 / 牧场同一把全局锁。
          </p>
        </details>
      </div>
    </SettingsSection>

    <!-- ==================== 农场：神秘商人 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-mystery"
      :data-nav="nav ? '神秘商人' : undefined"
      title="神秘商人"
      subtitle="自动购买商品并接收相关提醒"
      icon="i-carbon-store"
      tone="violet"
    >
      <div class="automation-grid">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch
            v-model="settings.automation.mystery_shop_purchase_notify"
            label="购买提醒"
            :disabled="!settings.automation.mystery_shop_auto_buy"
          />
        </div>
      </div>

      <div v-if="settings.automation.mystery_shop_auto_buy" class="automation-subpanel">
        <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
          允许使用的货币
        </div>
        <div class="automation-grid">
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" label="金币" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" label="点券" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" label="金豆豆" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.mystery_shop_allow_diamond" label="钻石" />
          </div>
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          自动购买会先按标价币种筛选，再检查余额是否足够。提醒使用「系统设置 → 通知设置」中启用的类型和渠道。
        </p>
      </div>
      <p v-else class="mt-3 text-xs text-gray-500 dark:text-gray-400">
        到货提醒可单独开启；购买提醒需先打开自动购买。
      </p>
    </SettingsSection>

    <!-- ==================== 农场：稀有商店 ==================== -->
    <SettingsSection
      v-if="!inRanch"
      id="auto-rare-shop"
      :data-nav="nav ? '稀有商店' : undefined"
      title="稀有商店"
      subtitle="每周一、周五 00:00 刷新，看广告换架目前不支持"
      icon="i-carbon-flash"
      tone="green"
    >
      <div class="automation-grid">
        <div class="automation-setting-item">
          <BaseSwitch v-model="settings.automation.rare_shop_auto_refresh" label="每日自动刷新并购买" />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch
            v-model="settings.automation.rare_shop_purchase_notify"
            label="购买提醒"
            :disabled="!settings.automation.rare_shop_auto_refresh"
          />
        </div>
      </div>

      <div v-if="settings.automation.rare_shop_auto_refresh" class="automation-subpanel">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseSelect
            v-model="settings.automation.rare_shop_execute_time"
            label="执行时段"
            :options="rareExecuteTimeOptions"
          />
          <BaseInput
            v-model.number="settings.automation.rare_shop_stagger_minutes"
            label="错峰（分钟）"
            type="number"
            min="0"
            max="59"
          />
        </div>
        <BaseSwitch
          v-model="settings.automation.rare_shop_only_missing_illustrated"
          label="仅购买图鉴未解锁的种子"
        />
        <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
          允许使用的货币
        </div>
        <div class="automation-grid">
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.rare_shop_allow_gold" label="金币" />
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.rare_shop_allow_diamond" label="钻石" />
          </div>
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          到点后每 30 分钟轮询一次：先买当前货架，再看广告换一架并买新种子，每个自然日只做一次。错峰会按账号固定偏移 0~N 分钟，避免多账号同分钟撞服务端。看广告刷新本身需要手机端完成，自动流程大概率失败，失败不影响后续读取。
        </p>
      </div>
      <p v-else class="mt-3 text-xs text-gray-500 dark:text-gray-400">
        关闭后仍可在「商城 → 稀有」手动看广告刷新和购买。
      </p>
    </SettingsSection>

    <div v-if="!hideSave" class="flex justify-end">
      <BaseButton variant="primary" size="sm" :loading="saving" @click="emit('save')">
        保存自动控制
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
/* 单列分区堆叠：分区顺序固定，加一块不会把别处的卡挤走。
   横向空间由卡片内部的多列网格消化，不再用 columns 瀑布流。 */
.automation-sections {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

.automation-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  /* 每格保持自己的高度：输入框比开关高，硬拉等齐会在开关下方留出空框。 */
  align-items: start;
}

@media (min-width: 640px) {
  .automation-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1280px) {
  .automation-grid--wide {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/* 单个开关/输入：整块可点、边框统一，内部不再套第二层边框。 */
.automation-setting-item {
  display: flex;
  min-width: 0;
  min-height: 42px;
  align-items: center;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-strong);

  background: color-mix(in srgb, var(--ui-surface-strong) 58%, transparent);
}

.ranch-feed-setting {
  flex-direction: column;
  align-items: stretch;
  gap: 0.5rem;
}

/* 开关打开后才出现的子面板：浅色底表示「从属」。 */
.automation-subpanel {
  display: flex;
  margin-top: 12px;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  border-radius: 8px;
  background: var(--ui-surface-strong);

  background: color-mix(in srgb, var(--ui-surface-strong) 62%, transparent);
}

.automation-subpanel--green {
  background: var(--ui-primary-soft);

  background: color-mix(in srgb, var(--ui-primary-soft) 70%, transparent);
}

.automation-subpanel--blue {
  background: var(--ui-blue-soft);

  background: color-mix(in srgb, var(--ui-blue-soft) 55%, transparent);
}

/* 长说明默认折叠：卡片高度可控，需要时再展开，信息不丢。 */
.automation-notes {
  margin-top: 12px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 18px;
}

.automation-notes > summary {
  width: fit-content;
  cursor: pointer;
  color: var(--ui-muted);
  font-size: 12px;
  list-style: none;
  user-select: none;
}

.automation-notes > summary::-webkit-details-marker {
  display: none;
}

.automation-notes > summary::before {
  content: '▸';
  display: inline-block;
  width: 12px;
  transition: transform 0.15s ease;
}

.automation-notes[open] > summary::before {
  transform: rotate(90deg);
}

.automation-notes > summary:hover {
  color: var(--ui-ink);
}

.automation-notes > summary:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.automation-notes p {
  margin-top: 6px;
}
/* 同游白名单：一个好友一行、邀请 / 接受两列并排勾选。
   昵称长短不一时只截断昵称，右侧 uid 与勾选框位置固定，行高不随名字变化。 */
.travel-whitelist {
  display: flex;
  margin-top: 16px;
  flex-direction: column;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-surface-soft) 78%, transparent);
}

.travel-whitelist__head {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px 10px;
  margin-top: 12px;
}

.travel-whitelist__title {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
  margin-right: auto;
}

.travel-whitelist__name {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 600;
}

.travel-whitelist__hint {
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 16px;
}

.travel-whitelist__search {
  flex: 0 0 auto;
  width: 168px;
}

.travel-whitelist__tools {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}

.travel-whitelist__count {
  color: var(--ui-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.travel-whitelist__table {
  margin-top: 10px;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  /* 用比卡片高一级的表面色：深色主题下才和卡片分得开。 */
  background: var(--ui-surface-strong);
}

.travel-whitelist__body {
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.travel-whitelist__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 72px 72px;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 10px;
}

.travel-whitelist__row--head {
  min-height: 30px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-table-head);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
}

.travel-whitelist__col-who {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.travel-whitelist__col-who em {
  color: var(--ui-subtle);
  font-size: 11px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
  font-weight: 400;
}

.travel-whitelist__col-act {
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 列头跟着开关状态变色，省掉「生效中 / 未开启」这类占字的说明。 */
.travel-whitelist__row--head .travel-whitelist__col-act.is-on {
  color: var(--ui-primary);
}

.travel-whitelist__row:not(.travel-whitelist__row--head):hover {
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-primary-soft) 45%, transparent);
}

.travel-whitelist__row.is-picked {
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-primary-soft) 28%, transparent);
}

.travel-whitelist__who {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.travel-whitelist__avatar {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border-radius: 7px;
  background: var(--ui-surface-soft);
  object-fit: cover;
}

.travel-whitelist__avatar.is-empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
}

.travel-whitelist__nick {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.travel-whitelist__uid {
  flex: 0 0 auto;
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.travel-whitelist__empty {
  padding: 12px 10px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.travel-whitelist__bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.travel-whitelist__bulk-label {
  color: var(--ui-muted);
  font-size: 11px;
}

.travel-whitelist__link {
  padding: 0;
  border: none;
  background: none;
  color: var(--ui-primary);
  cursor: pointer;
  font-size: 11px;
}

.travel-whitelist__link:hover {
  text-decoration: underline;
}

.travel-whitelist__link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.travel-whitelist__bulk .travel-whitelist__hint {
  margin-left: 4px;
}

.travel-whitelist__note {
  margin-top: 8px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 18px;
}

@media (max-width: 720px) {
  .travel-whitelist__head {
    flex-wrap: wrap;
  }

  .travel-whitelist__title {
    flex: 1 1 100%;
    margin-right: 0;
  }

  .travel-whitelist__search {
    flex: 1 1 auto;
    width: auto;
  }

  .travel-whitelist__row {
    grid-template-columns: minmax(0, 1fr) 56px 56px;
  }
}
</style>