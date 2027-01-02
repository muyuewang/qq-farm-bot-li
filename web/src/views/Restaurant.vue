<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import PageTabs from '@/components/PageTabs.vue'
import RestaurantDecorRoom from '@/components/RestaurantDecorRoom.vue'
import RestaurantSceneCanvas from '@/components/restaurant/scene/RestaurantSceneCanvas.vue'
import RestaurantTaskPanel from '@/components/RestaurantTaskPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SegmentedTabs from '@/components/ui/SegmentedTabs.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import { useDiamondBalance } from '@/composables/useDiamondBalance'
import catalogData from '@/data/restaurantCatalog.json'
import { getPlatformLabel, useAccountStore } from '@/stores/account'
import { useRestaurantStore, type RestaurantSection } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { resolveRestaurantCurrencyCounts } from '@/utils/restaurant-currency'
import { candidateCountdown, formatEmployeeRemaining, formatStaffCountdown } from '@/utils/restaurant-candidate-display'
import { decorBuffDisplay, tuitionPercent } from '@/utils/restaurant-career-display'
import { filterDecorCatalogItems, isDiamondDecorItem, type DecorQuickFilter } from '@/utils/restaurant-decor-ux'
import {
  getEmployeeTrustOptionPreview,
  getTrustCheckCostSummary,
  getTrustCheckSettledSummary,
  pickEmployeeTrustCheckView,
} from '@/utils/restaurant-trust-check'

interface SectionTab { key: RestaurantSection, label: string, icon: string, path: string }

const TABS: SectionTab[] = [
  { key: 'overview', label: '概览', icon: 'i-carbon-dashboard', path: '/restaurant' },
  { key: 'personal', label: '个人', icon: 'i-carbon-sprout', path: '/restaurant/personal' },
  { key: 'decor', label: '装修', icon: 'i-carbon-paint-brush', path: '/restaurant/decor' },
  { key: 'recipes', label: '菜谱', icon: 'i-carbon-book', path: '/restaurant/recipes' },
  { key: 'warehouse', label: '仓库', icon: 'i-carbon-cube', path: '/restaurant/warehouse' },
  { key: 'mall', label: '商城', icon: 'i-carbon-shopping-cart', path: '/restaurant/mall' },
  { key: 'work', label: '工作', icon: 'i-carbon-user-multiple', path: '/restaurant/work' },
  { key: 'friends', label: '好友', icon: 'i-carbon-user-avatar', path: '/restaurant/friends' },
  { key: 'activity', label: '活动', icon: 'i-carbon-gift', path: '/restaurant/activity' },
  { key: 'opening', label: '开业大吉', icon: 'i-carbon-gift', path: '/restaurant/opening' },
  { key: 'battlePass', label: '爆单计划', icon: 'i-carbon-growth', path: '/restaurant/battlepass' },
  { key: 'tasks', label: '任务', icon: 'i-carbon-task', path: '/restaurant/tasks' },
]
// 顶栏菜单只在个人页面展示，概览页不显示顶栏。
// 个人页顶栏只放个人 / 我的任务 / 仓库；菜谱、商城、工作、好友等继续从侧边栏进入。
const PERSONAL_TABS: SectionTab[] = [
  { key: 'personal', label: '个人', icon: 'i-carbon-sprout', path: '/restaurant/personal' },
  { key: 'myTasks', label: '我的任务', icon: 'i-carbon-task', path: '/restaurant/personal' },
  { key: 'warehouse', label: '仓库', icon: 'i-carbon-cube', path: '/restaurant/personal' },
]

const CATALOG: any = catalogData
const CUISINES = Object.entries(CATALOG.cuisines || {}).map(([id, name]) => ({ id: Number(id), name: String(name) }))
// 官方菜系 logo（来自 rstRes 资源包 RSTRestaurantCuisine）。
const CUISINE_LOGOS: Record<number, string> = {
  1: '/game-icons/cuisine/chuan.png',
  2: '/game-icons/cuisine/lu.png',
  3: '/game-icons/cuisine/yue.png',
  4: '/game-icons/cuisine/xiang.png',
  5: '/game-icons/cuisine/min.png',
  6: '/game-icons/cuisine/su.png',
  7: '/game-icons/cuisine/zhe.png',
  8: '/game-icons/cuisine/hui.png',
}
function cuisineLogo(id: number | string | null | undefined): string {
  const n = Number(id)
  return CUISINE_LOGOS[n] || '/game-icons/restaurant-logo.png'
}
const ITEM_NAMES: Record<string, string> = Object.fromEntries(Object.entries(CATALOG.items || {}).map(([id, meta]: [string, any]) => [id, String(meta?.name || '')]))
const RECIPE_STATUS_NAMES: Record<number, string> = { 0: '未掌握', 1: '待研发', 2: '已掌握', 3: '等级不足', 4: '研发中' }
const STAFF_ROLE_OPTIONS = [
  { label: '厨师', value: 1 },
  { label: '服务员', value: 2 },
  { label: '安保', value: 3 },
]
const TRUST_SENDER_OPTIONS: Array<{ label: string, value: 1 | 2 }> = [
  { label: '认真工作', value: 1 },
  { label: '划水摸鱼', value: 2 },
]
const TRUST_RECEIVER_OPTIONS: Array<{ label: string, value: 1 | 2 }> = [
  { label: '信任该员工', value: 1 },
  { label: '检查该员工', value: 2 },
]
const ITEM_ICONS: Record<string, string> = {
  '1001': '/restaurant-assets/items/1001.png',
  '1004': '/restaurant-assets/items/1004.png',
  '1034': '/restaurant-assets/items/1034.png',
  '1035': '/restaurant-assets/items/1035.png',
  '1036': '/restaurant-assets/items/1036.png',
  '1060': '/restaurant-assets/items/1060.svg',
  '1061': '/restaurant-assets/items/1061.svg',
  '1104': '/restaurant-assets/items/1104.png',
  '6020': '/restaurant-assets/items/6020.png',
  '6021': '/restaurant-assets/items/6021.png',
  '6022': '/restaurant-assets/items/6022.png',
  '6023': '/restaurant-assets/items/6023.png',
  '80041': '/restaurant-assets/items/80041.png',
  '80042': '/restaurant-assets/items/80042.png',
  '80043': '/restaurant-assets/items/80043.png',
  '101408': '/restaurant-assets/items/101408.svg',
  '101409': '/restaurant-assets/items/101408.svg',
  '101410': '/restaurant-assets/items/101408.svg',
  '101665': '/restaurant-assets/items/101665.svg',
  '101666': '/restaurant-assets/items/101665.svg',
  '101667': '/restaurant-assets/items/101665.svg',
  '101670': '/restaurant-assets/items/101665.svg',
  '101671': '/restaurant-assets/items/101665.svg',
  '390001': '/restaurant-assets/items/390001.png',
  '390002': '/restaurant-assets/items/390002.png',
  '390003': '/restaurant-assets/items/390003.png',
  '390004': '/restaurant-assets/items/390004.png',
  '390005': '/restaurant-assets/items/390005.png',
  '390006': '/restaurant-assets/items/390006.png',
  '1999001': '/restaurant-assets/items/1999001.png',
  '1999002': '/restaurant-assets/items/1999002.png',
  '1999003': '/restaurant-assets/items/1999003.png',
  '1999004': '/restaurant-assets/items/1999004.png',
  '1999005': '/restaurant-assets/items/1999005.png',
  '1999006': '/restaurant-assets/items/1999006.png',
  '1999007': '/restaurant-assets/items/1999007.png',
  '1999008': '/restaurant-assets/items/1999008.png',
  '1999009': '/restaurant-assets/items/1999009.png',
  '1999010': '/restaurant-assets/items/1999010.png',
  '1999011': '/restaurant-assets/items/1999011.png',
  '1999012': '/restaurant-assets/items/1999012.png',
  '1999013': '/restaurant-assets/items/1999013.png',
  '1999014': '/restaurant-assets/items/1999014.png',
  '1999015': '/restaurant-assets/items/1999015.png',
  '1999016': '/restaurant-assets/items/1999016.png',
  '1999017': '/restaurant-assets/items/1999017.png',
  '1999018': '/restaurant-assets/items/1999018.png',
  '1999019': '/restaurant-assets/items/1999019.png',
  '1999020': '/restaurant-assets/items/1999020.png',
  '1999021': '/restaurant-assets/items/1999021.png',
  '1999022': '/restaurant-assets/items/1999022.png',
  '1999023': '/restaurant-assets/items/1999023.png',
  '1999024': '/restaurant-assets/items/1999024.png',
  '1999025': '/restaurant-assets/items/1999025.png',
  '1999026': '/restaurant-assets/items/1999026.png',
  '1999027': '/restaurant-assets/items/1999027.png',
  '1999028': '/restaurant-assets/items/1999028.png',
  '1999029': '/restaurant-assets/items/1999029.png',
  '1999030': '/restaurant-assets/items/1999030.png',
  '1999031': '/restaurant-assets/items/1999031.png',
  '1999032': '/restaurant-assets/items/1999032.png',
  '1999033': '/restaurant-assets/items/1999033.png',
  '1999034': '/restaurant-assets/items/1999034.png',
  '1999035': '/restaurant-assets/items/1999035.png',
  '1999037': '/restaurant-assets/items/1999037.png',
}

const route = useRoute()
const toast = useToastStore()
const restaurant = useRestaurantStore()
const { state, loading, busy, error, notice, visit, layoutPreview, serverOffsetMs } = storeToRefs(restaurant)
const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, currentAccountConnected: isOnline } = storeToRefs(useStatusStore())
const failedAvatar = ref('')

const section = computed<RestaurantSection>(() => {
  const raw = route.meta.restaurantSection as RestaurantSection | undefined
  return raw && TABS.some(tab => tab.key === raw) ? raw : 'overview'
})
// 个人页通过顶栏菜单切换各玩法栏目，路由仍保持 /restaurant/personal，便于顶栏持续可见。
const personalTab = ref<RestaurantSection>('personal')
const activeSection = computed<RestaurantSection>(() => {
  if (section.value === 'personal')
    return personalTab.value
  return section.value
})
watch(section, (next) => {
  if (next === 'personal')
    personalTab.value = 'personal'
})

const createForm = reactive({ name: '', cuisineId: 2, avatar: 1 })
const restockCounts = reactive<Record<number, string>>({})
const replaceSelection = reactive<Record<number, number>>({})
const hireRoles = reactive<Record<string, number>>({})
function candidateRoleKey(candidate: any): string {
  if (Number(candidate?.staffCfgId) > 0)
    return `cfg:${candidate.staffCfgId}`
  return `uid:${String(candidate?.person?.uid || candidate?.name || '')}`
}
function defaultCandidateRole(candidate: any): number {
  const scopeRole = Number((candidate?.buffs || []).find((b: any) => Number(b?.scopeRole) > 0)?.scopeRole || 0)
  if ([1, 2, 3].includes(scopeRole))
    return scopeRole
  return Number(candidate?.workingJob || 2)
}
const failedAvatars = reactive<Record<string, boolean>>({})
const failedImages = reactive<Record<string, boolean>>({})

const nowMs = ref(Date.now())
const effectiveNowMs = computed(() => nowMs.value + serverOffsetMs.value)
let ticker: ReturnType<typeof setInterval> | null = null
let countdownSyncTimer: ReturnType<typeof setTimeout> | null = null
let countdownRetryCount = 0
function clearCountdownSyncTimer(resetRetries = false) {
  if (countdownSyncTimer) {
    clearTimeout(countdownSyncTimer)
    countdownSyncTimer = null
  }
  if (resetRetries)
    countdownRetryCount = 0
}
const hasExpiredCountdownItem = computed(() => {
  if (activeSection.value !== 'work' && activeSection.value !== 'friends')
    return false
  const now = effectiveNowMs.value
  const cur = state.value
  if (!cur)
    return false
  if ((cur.employees || []).some((emp: any) => {
    if (emp?.expired)
      return false
    const endMs = Number(emp?.expireAtMs || (emp?.expireAt ? Number(emp.expireAt) * 1000 : 0))
    return endMs > 0 && endMs <= now
  }))
    return true
  if ((cur.candidates || []).some((cand: any) => {
    const st = Number(cand?.state || 0)
    if (st !== 1 && st !== 2 && st !== 3)
      return false
    const endMs = Number(cand?.availableUntilMs || (cand?.availableUntil ? Number(cand.availableUntil) * 1000 : 0))
    return endMs > 0 && endMs <= now
  }))
    return true
  if (activeSection.value === 'friends' && (cur.friends || []).some((friend: any) => {
    const info = friend?.staffInfo
    if (!info || (!info.isWorking && !info.isResting))
      return false
    const endMs = Number(info.endAtMs || (info.endAt ? Number(info.endAt) * 1000 : 0))
    return endMs > 0 && endMs <= now
  }))
    return true
  return false
})
watch([hasExpiredCountdownItem, () => activeSection.value, () => state.value?.fetchedAt], ([expired], [, , prevFetchedAt]) => {
  if (!expired) {
    clearCountdownSyncTimer(true)
    return
  }
  if (state.value?.fetchedAt !== prevFetchedAt)
    clearCountdownSyncTimer(false)
  if (countdownSyncTimer || countdownRetryCount >= 2 || document.hidden || loading.value || busy.value || !currentAccountId.value || !isOnline.value)
    return
  const delayMs = countdownRetryCount === 0 ? 5000 : 15000
  countdownSyncTimer = setTimeout(() => {
    countdownSyncTimer = null
    countdownRetryCount += 1
    if (document.hidden || loading.value || busy.value)
      return
    const accountId = String(currentAccountId.value || '')
    if (accountId)
      void restaurant.load(accountId, activeSection.value)
  }, delayMs)
})

const recipeKind = ref<'main' | 'side'>('main')
const recipeCuisine = ref<'all' | number>('all')
const detailDish = ref<any>(null)
const decorTab = ref<'build' | 'skin'>('build')
const buildCategory = ref('全部')
const decorSearch = ref('')
const decorQuickFilter = ref<DecorQuickFilter>('all')
const selectedFurniture = ref<any>(null)
watch(decorTab, () => {
  buildCategory.value = '全部'
  decorSearch.value = ''
  decorQuickFilter.value = 'all'
  selectedFurniture.value = null
})
const trialSelections = reactive<Record<number, number[]>>({})
const mallSlot = ref<number>(8)
const mallQuantities = reactive<Record<number, string>>({})

const displayName = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? status.value?.status?.name : ''
  return live || account?.nick || account?.name || '我的餐厅'
})
const avatar = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? String(status.value?.status?.avatarUrl || '').trim() : ''
  return live || String(account?.avatar || '').trim()
})
const platformLabel = computed(() => getPlatformLabel(currentAccount.value?.platform))
watch(avatar, () => { failedAvatar.value = '' })
const claimableTasks = computed(() => (state.value?.tasks || []).filter((t: any) => t.canClaim).length)
const isFriendRestaurantOpened = (friend: any) => friend?.restaurantOpened === undefined
  ? Number(friend?.restaurantLevel || 0) > 0
  : Boolean(friend.restaurantOpened)
const sortedFriends = computed(() => {
  const list = Array.isArray(state.value?.friends) ? [...state.value.friends] : []
  return list.sort((a: any, b: any) => {
    const ao = isFriendRestaurantOpened(a) ? 1 : 0
    const bo = isFriendRestaurantOpened(b) ? 1 : 0
    if (ao !== bo)
      return bo - ao
    if (ao && Number(a.restaurantLevel || 0) !== Number(b.restaurantLevel || 0))
      return Number(b.restaurantLevel || 0) - Number(a.restaurantLevel || 0)
    if (Number(a.level || 0) !== Number(b.level || 0))
      return Number(b.level || 0) - Number(a.level || 0)
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN')
      || String(a.gid || '').localeCompare(String(b.gid || ''))
  })
})
const openedFriendCount = computed(() => sortedFriends.value.filter(isFriendRestaurantOpened).length)
const friendCuisineName = (friend: any) => {
  const id = Number(friend?.restaurantCuisineId || 0)
  if (!id) return ''
  return String(friend?.restaurantCuisineName || CATALOG.cuisines?.[String(id)] || `菜系 ${id}`)
}
const friendOptionLabel = (friend: any) => isFriendRestaurantOpened(friend)
  ? `${friend.name}（${friend.gid}） · 餐厅 Lv.${friend.restaurantLevel || '—'}${friendCuisineName(friend) ? ` · ${friendCuisineName(friend)}` : ''}`
  : `${friend.name}（${friend.gid}） · 未开启餐厅`
const ITEM_EMOJI: Record<string, string> = { '1004': '💎', '1034': '🪙', '1035': '⏱️', '1036': '🎫', '80041': '🥡' }
const CURRENCY_DEFS = [
  { id: 1034, name: '美食金币', icon: '/restaurant-assets/items/1034.png', emoji: '🪙', duration: false },
  { id: 1036, name: '厨神券', icon: '/restaurant-assets/items/1036.png', emoji: '🎫', duration: false },
  { id: 1004, name: '钻石', icon: '/restaurant-assets/items/1004.png', emoji: '💎', duration: false },
  { id: 1035, name: '时钟', icon: '/restaurant-assets/items/1035.png', emoji: '⏱️', duration: true },
]
const { diamond, refresh: refreshDiamond } = useDiamondBalance()
const assetTiles = computed(() => resolveRestaurantCurrencyCounts(CURRENCY_DEFS, state.value?.bagError ? null : state.value?.bag ?? null, diamond.value).map(item => ({
  ...item,
  display: item.count === null ? '—' : item.duration ? formatDurationSec(item.count) : fmt(item.count),
})))
// 快照刷新时顺带刷新钻石（接口自带 30s 节流），余额与页面数据同步变化。
watch(() => state.value?.fetchedAt, () => {
  void refreshDiamond()
})
const mallBalances = computed(() => assetTiles.value.filter(item => item.id !== 1035))
const opening = computed(() => state.value?.opening || null)
const battlePass = computed(() => state.value?.battlePass || null)
// 个人页餐厅生涯直接调用官方实时接口 CareerInfoGet(scene=3)，不依赖概览快照缓存。
const liveCareer = ref<any>(null)
const liveCareerError = ref('')
const liveCareerLoading = ref(false)
const career = computed<any>(() => liveCareer.value || state.value?.career || null)
const selfHudBuffs = computed(() => (career.value?.decorBuffs || []).map((b: any) => decorBuffDisplay(b)))
const liveBag = ref<any>(null)
const bagLoading = ref(false)
const useTargetItem = ref<any>(null)
const useTargetGid = ref('')
const useTargetBusy = ref(false)
const warehouseItems = computed<any[]>(() => {
  const source = liveBag.value?.items?.length
    ? liveBag.value.items
    : (state.value?.bag?.items || [])
  return source.map((item: any) => {
    const meta = (CATALOG.items || {})[String(Number(item.itemId || 0))] || {}
    return {
      ...item,
      desc: item.desc || meta.desc || '',
      effectDesc: item.effectDesc || meta.effectDesc || '',
      canUse: item.canUse !== undefined ? !!item.canUse : Number(meta.canUse) === 1,
      realCount: Number(item.realCount ?? item.count ?? 0),
    }
  })
})

let accountGeneration = 0
watch(currentAccountId, () => {
  accountGeneration++
  liveCareer.value = liveBag.value = null
  liveCareerError.value = ''
  liveCareerLoading.value = bagLoading.value = false
  resignPreview.value = trustCheck.value = detailDish.value = selectedFurniture.value = null
  if (typeof dismissPreview !== 'undefined')
    dismissPreview.value = null
  showAutoDecor.value = false
  autoDecorLoading.value = false
  autoDecorPlan.value = null
  autoDecorError.value = ''
  autoDecorForm.budgetInput = ''
  autoDecorForm.targetLevel = ''
  quickHireFriendGid.value = ''
})
async function loadLiveCareer() {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  if (!id || liveCareerLoading.value)
    return
  liveCareerLoading.value = true
  try {
    const res = await api.get('/api/restaurant/career', {
      headers: { 'x-account-id': id },
      timeout: 30000,
      skipErrorToast: true,
    } as any)
    if (version !== accountGeneration)
      return
    if (!res.data?.ok)
      throw new Error(res.data?.error || '生涯读取失败')
    liveCareer.value = res.data.data || null
    liveCareerError.value = ''
  }
  catch (cause) {
    if (version !== accountGeneration)
      return
    liveCareerError.value = getApiErrorMessage(cause, '生涯读取失败')
  }
  finally {
    if (version === accountGeneration)
      liveCareerLoading.value = false
  }
}

async function loadLiveBag() {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  if (!id || bagLoading.value)
    return
  bagLoading.value = true
  try {
    const res = await api.get('/api/restaurant/bag', {
      headers: { 'x-account-id': id },
      timeout: 30000,
      skipErrorToast: true,
    } as any)
    if (version !== accountGeneration)
      return
    if (!res.data?.ok)
      throw new Error(res.data?.error || '仓库读取失败')
    liveBag.value = res.data.data || null
  }
  catch (cause) {
    if (version !== accountGeneration)
      return
    toast.error(getApiErrorMessage(cause, '仓库实时数量读取失败'))
  }
  finally {
    if (version === accountGeneration)
      bagLoading.value = false
  }
}

function itemNeedsTarget(item: any): boolean {
  return Number(item?.itemId) !== 80041 && /好友|放置/.test(String(item?.effectDesc || ''))
}
async function confirmUseItem() {
  const item = useTargetItem.value
  if (!item || useTargetBusy.value)
    return
  if (itemNeedsTarget(item) && !useTargetGid.value) {
    toast.warning('请选择好友')
    return
  }
  useTargetBusy.value = true
  try {
    const result = await act('useItem', {
      itemId: Number(item.itemId),
      count: 1,
      ...(itemNeedsTarget(item) ? { hostGid: useTargetGid.value } : {}),
    })
    if (result) {
      useTargetItem.value = null
      useTargetGid.value = ''
      if (result.snapshot?.bag)
        liveBag.value = result.snapshot.bag
      else
        await loadLiveBag()
    }
  }
  finally {
    useTargetBusy.value = false
  }
}
async function useWarehouseItem(item: any) {
  if (itemNeedsTarget(item)) {
    useTargetItem.value = item
    useTargetGid.value = String(sortedFriends.value.find((f: any) => isFriendRestaurantOpened(f))?.gid || sortedFriends.value[0]?.gid || '')
    return
  }
  const result = await act('useItem', { itemId: Number(item.itemId), count: 1 })
  if (result) {
    if (result.snapshot?.bag)
      liveBag.value = result.snapshot.bag
    else
      await loadLiveBag()
  }
}
function careerDishIcon(id: unknown): string {
  return `/restaurant-assets/dishes/${Number(id || 0)}.png`
}
function careerDishName(id: unknown): string {
  return String(CATALOG.dishes?.[String(Number(id || 0))]?.name || `菜品 ${Number(id || 0)}`)
}
function cuisineName(id: number | string | null | undefined): string {
  return String(CATALOG.cuisines?.[String(Number(id || 0))] || state.value?.cuisineName || '未选择菜系')
}
const openingTierMax = computed(() => Math.max(1, ...(opening.value?.tiers || []).map((t: any) => Number(t.threshold || 0))))
const openingStarPercent = computed(() => Math.min(100, Math.round(Number(opening.value?.tierPoints || 0) / openingTierMax.value * 100)))
const battleScorePercent = computed(() => {
  const pass = battlePass.value
  if (!pass)
    return 0
  const tiers = pass.tiers || []
  const reachedTier = tiers.filter((t: any) => Number(t.tierId) <= Number(pass.level || 0)).pop()
  const nextTier = tiers.find((t: any) => Number(t.tierId) > Number(pass.level || 0))
  const base = Number(reachedTier?.threshold || 0)
  const target = Number(nextTier?.threshold || 0)
  if (target > base)
    return Math.min(100, Math.max(0, Math.round((Number(pass.score || 0) - base) / (target - base) * 100)))
  return 100
})
const battleScoreText = computed(() => {
  const pass = battlePass.value
  if (!pass)
    return ''
  const tiers = pass.tiers || []
  const reachedTier = tiers.filter((t: any) => Number(t.tierId) <= Number(pass.level || 0)).pop()
  const nextTier = tiers.find((t: any) => Number(t.tierId) > Number(pass.level || 0))
  const base = Number(reachedTier?.threshold || 0)
  const target = Number(nextTier?.threshold || 0)
  if (target > base)
    return `${Math.max(0, Number(pass.score || 0) - base)}/${target - base}`
  return fmt(pass.score)
})
const employeeOverviewStats = computed(() => {
  const list = state.value?.employees || []
  const hired = list.length
  const expired = list.filter((emp: any) => emp?.expired).length
  const active = Math.max(0, hired - expired)
  const rawCapacity = Number(state.value?.employ?.capacity || 0)
  const capacity = Number.isFinite(rawCapacity) && rawCapacity > 0 ? rawCapacity : 0
  const expiredSuffix = expired > 0 ? `（含已到期 ${expired} 人）` : ''
  return {
    hired,
    active,
    expired,
    capacity,
    value: capacity > 0 ? `${hired} / ${capacity} 人` : `${hired} / — 人`,
    sub: '已雇佣 / 当前等级可雇佣',
    title: capacity > 0
      ? `已雇佣 ${hired} 人 / 当前等级可雇佣 ${capacity} 人${expiredSuffix}`
      : `已雇佣 ${hired} 人 / 当前等级可雇佣上限待同步${expiredSuffix}`,
  }
})
const isStaffCapacityFull = computed(() => {
  const { active, capacity } = employeeOverviewStats.value
  const quotas = Array.isArray(state.value?.employ?.slots) ? state.value.employ.slots : []
  const totalQuotaCount = quotas.reduce((sum: number, q: any) => sum + Math.max(0, Number(q?.count) || 0), 0)
  return capacity > 0 && Math.max(active, totalQuotaCount) >= capacity
})
function roleQuotaStatus(role: number) {
  const r = Number(role || 0)
  const slots = Array.isArray(state.value?.employ?.slots) ? state.value.employ.slots : []
  const row = slots.find((q: any) => Number(q?.role ?? q?.job) === r)
  const max = Number(row?.max ?? row?.field3 ?? 0)
  const activeInRole = (state.value?.employees || []).filter((emp: any) => !emp?.expired && Number(emp?.role ?? emp?.job) === r).length
  const slotCount = Number(row?.count ?? 0)
  const count = Math.max(activeInRole, Number.isFinite(slotCount) && slotCount >= 0 ? slotCount : 0)
  const full = Number.isFinite(max) && max > 0 && count >= max
  return { count, max, full }
}
function hireBlockReason(role?: number): string {
  if (isStaffCapacityFull.value) {
    const { active, capacity } = employeeOverviewStats.value
    return `员工已满（${active}/${capacity}），请先解雇或等待到期后再招聘`
  }
  if (role) {
    const quota = roleQuotaStatus(role)
    if (quota.full) {
      const label = STAFF_ROLE_OPTIONS.find(opt => Number(opt.value) === Number(role))?.label || `岗位 ${role}`
      return `${label}岗位名额已满（${quota.count}/${quota.max}）`
    }
  }
  return ''
}
function formatWorkDuration(seconds: unknown): string {
  const sec = Math.max(0, Math.floor(Number(seconds || 0)))
  if (!sec)
    return '0 秒'
  const hours = Math.floor(sec / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  if (hours > 0)
    return mins > 0 ? `${hours} 时 ${mins} 分` : `${hours} 小时`
  if (mins > 0)
    return `${mins} 分钟`
  return `${sec} 秒`
}
const overviewStats = computed<Array<{ key: string, label: string, value: string, sub?: string, title?: string, icon: string, tone: string }>>(() => [
  { key: 'slots', label: '在售菜品', value: `${(state.value?.slots || []).filter((slot: any) => slot.active && slot.dishId > 0).length} 道`, icon: 'i-carbon-restaurant', tone: 'amber' },
  { key: 'orders', label: '当前订单', value: orderDisplay.value.kpiValue, icon: 'i-carbon-receipt', tone: orderDisplay.value.kpiTone },
  { key: 'recipes', label: '已掌握菜谱', value: `${masteredRecipes.value.length} 道`, icon: 'i-carbon-book', tone: 'orange' },
  {
    key: 'employees',
    label: '店铺员工',
    value: employeeOverviewStats.value.value,
    sub: employeeOverviewStats.value.sub,
    title: employeeOverviewStats.value.title,
    icon: 'i-carbon-user-multiple',
    tone: 'emerald',
  },
  { key: 'warehouse', label: '餐厅仓库', value: `${state.value?.bag?.usedSlots || 0}/${state.value?.bag?.capacity || '—'}`, icon: 'i-carbon-cube', tone: 'teal' },
  { key: 'study', label: '偷师进行中', value: `${activeDispatches.value.length} 个`, icon: 'i-carbon-education', tone: 'violet' },
])
const overviewForecast = computed(() => {
  const f = state.value?.businessForecast
  if (!f)
    return null
  const coinPerHour = Number(f.coinPerHour || 0)
  const expPerHour = Number(f.expPerHour || 0)
  const ordersPerHour = Number(f.ordersPerHour || 0)
  const sellOutAtMs = Number(f.sellOutAtMs || 0)
  if (!coinPerHour && !expPerHour && !ordersPerHour && !sellOutAtMs)
    return null
  return { coinPerHour, expPerHour, ordersPerHour, sellOutAtMs }
})
const orderDisplay = computed(() => {
  const liveCount = state.value?.orders?.length || 0
  const ordersPerHour = Number(overviewForecast.value?.ordersPerHour || 0)
  if (liveCount > 0) {
    return {
      mode: 'live' as const,
      kpiValue: `${liveCount} 单`,
      kpiTone: 'sky',
      badgeText: `${liveCount} 单接待中`,
      badgeClass: '',
      emptyIcon: '',
      emptyTitle: '',
      emptyDesc: '',
    }
  }
  if (ordersPerHour > 0) {
    return {
      mode: 'background' as const,
      kpiValue: '后台营业中',
      kpiTone: 'emerald',
      badgeText: '后台营业中',
      badgeClass: 'rest-tag--ok',
      emptyIcon: 'i-carbon-checkmark-outline text-emerald-500',
      emptyTitle: '后台正常营业中，暂无实时桌单',
      emptyDesc: `实时桌单仅在游戏客户端停留餐厅时出现，当前按约 ${fmt(ordersPerHour)} 单/时 自动结算`,
    }
  }
  const activeSlots = (state.value?.slots || []).filter((slot: any) => slot.active && slot.dishId > 0)
  const totalStock = activeSlots.reduce((sum: number, slot: any) => sum + Math.max(0, Number(slot.stock || 0)), 0)
  if (!activeSlots.length) {
    return {
      mode: 'stopped' as const,
      kpiValue: '未上架菜品',
      kpiTone: 'orange',
      badgeText: '未上架菜品',
      badgeClass: 'rest-tag--warn',
      emptyIcon: 'i-carbon-warning-alt text-amber-500',
      emptyTitle: '当前未产生营业订单',
      emptyDesc: '尚未上架在售菜品，前往「菜品」上架后即可开始营业',
    }
  }
  if (totalStock <= 0) {
    return {
      mode: 'stopped' as const,
      kpiValue: '已售罄',
      kpiTone: 'orange',
      badgeText: '已售罄',
      badgeClass: 'rest-tag--warn',
      emptyIcon: 'i-carbon-warning-alt text-amber-500',
      emptyTitle: '当前未产生营业订单',
      emptyDesc: '在售菜品库存已全部售罄，补货后即可恢复后台营业',
    }
  }
  return {
    mode: 'stopped' as const,
    kpiValue: '暂无产出',
    kpiTone: 'orange',
    badgeText: '暂无产出',
    badgeClass: 'rest-tag--warn',
    emptyIcon: 'i-carbon-warning-alt text-amber-500',
    emptyTitle: '当前未产生营业订单',
    emptyDesc: '经营预测为 0 单/时，请检查餐桌摆放或餐厅状态',
  }
})
const lastOfflineSettlement = computed(() => state.value?.lastOfflineSettlement || null)
function formatOfflineDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds || 0)))
  if (!total)
    return ''
  if (total < 60)
    return `${total} 秒`
  const minutes = Math.floor(total / 60)
  if (minutes < 60)
    return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  return remMinutes ? `${hours} 小时 ${remMinutes} 分` : `${hours} 小时`
}
function formatSettlementClock(ms: number): string {
  const n = Number(ms || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  const d = new Date(n)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const overviewTodo = computed(() => [
  { label: '待补货', value: lowStockSlots.value.length, icon: 'i-carbon-inventory-management text-amber-500' },
  { label: '待领任务', value: claimableTasks.value, icon: 'i-carbon-task text-primary' },
  { label: '偷师进行中', value: activeDispatches.value.length, icon: 'i-carbon-education text-sky-500' },
  { label: '可清理垃圾', value: state.value?.social?.trashes?.length || 0, icon: 'i-carbon-clean text-violet-400' },
])
// 活动页：活动卡片进入详情，详情页按栏目左右切换（开业大吉按星点/天数，爆单计划按免费/进阶）
const openingColumn = ref('tiers')
const battlePassColumn = ref('group-1')
const openingTabsEl = ref<HTMLElement | null>(null)
const battlePassTabsEl = ref<HTMLElement | null>(null)
const openingColumns = computed<any[]>(() => {
  const act = opening.value
  if (!act) return []
  const cols: any[] = [{
    key: 'tiers',
    label: '星点奖励',
    count: (act.tiers || []).length,
    claimable: Number(act.claimableTierCount || 0),
  }]
  const days = Array.isArray(act.days) && act.days.length
    ? act.days
    : Array.from(new Set<number>((act.tasks || []).map((t: any) => Number(t.unlockDay || 0)))).filter(Boolean).sort((a: number, b: number) => a - b)
  for (const day of days) {
    const tasks = (act.tasks || []).filter((t: any) => Number(t.unlockDay) === Number(day))
    cols.push({
      key: `day-${day}`,
      label: `第${day}天`,
      count: tasks.length,
      claimable: tasks.filter((t: any) => t.canClaim).length,
    })
  }
  return cols
})
const battlePassColumns = computed<any[]>(() => {
  const pass = battlePass.value
  if (!pass) return []
  const groups = Array.isArray(pass.groups) && pass.groups.length
    ? pass.groups
    : [{ groupId: 1, unlocked: pass.unlocked, tiers: pass.tiers || [] }]
  return groups.map((g: any) => ({
    key: `group-${g.groupId}`,
    groupId: Number(g.groupId),
    label: Number(g.groupId) === 1 ? '免费奖励' : Number(g.groupId) === 2 ? '进阶奖励' : `栏目${g.groupId}`,
    count: (g.tiers || []).length,
    claimable: (g.tiers || []).filter((t: any) => t.canClaim).length,
    unlocked: !!g.unlocked,
  }))
})
const activeOpeningColumn = computed(() => openingColumns.value.find(c => c.key === openingColumn.value) || openingColumns.value[0] || null)
const openingColumnTasks = computed<any[]>(() => {
  const key = String(activeOpeningColumn.value?.key || '')
  if (!key.startsWith('day-')) return []
  const day = Number(key.slice(4))
  return (opening.value?.tasks || []).filter((t: any) => Number(t.unlockDay) === day)
})
const activeBattlePassColumn = computed(() => battlePassColumns.value.find(c => c.key === battlePassColumn.value) || battlePassColumns.value[0] || null)
const battlePassColumnTiers = computed<any[]>(() => {
  const col = activeBattlePassColumn.value
  if (!col) return []
  return (battlePass.value?.tiers || []).filter((t: any) => Number(t.groupId) === Number(col.groupId))
})
const activityDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
function formatActivityTime(ms: unknown): string {
  const value = Number(ms || 0)
  if (!Number.isFinite(value) || value <= 0)
    return ''
  return activityDateFormatter.format(new Date(value))
}
function formatActivityPeriod(activity: any): string {
  const begin = formatActivityTime(activity?.beginMs)
  const end = formatActivityTime(activity?.endMs)
  if (begin && end)
    return `${begin} - ${end}`
  if (begin)
    return `${begin} 开始`
  if (end)
    return `${end} 结束`
  return '活动时间待定'
}
const restaurantActivities = computed(() => [
  {
    key: 'opening',
    name: opening.value?.title || '开业大吉',
    icon: 'i-carbon-gift',
    path: '/restaurant/opening',
    desc: '七日签到与每日任务，累计星点领取奖励',
    activity: opening.value,
    claimable: Number(opening.value?.claimableTaskCount || 0) + Number(opening.value?.claimableTierCount || 0),
  },
  {
    key: 'battlePass',
    name: battlePass.value?.title || '爆单计划',
    icon: 'i-carbon-growth',
    path: '/restaurant/battlepass',
    desc: '完成经营目标积攒积分，解锁免费与进阶奖励',
    activity: battlePass.value,
    claimable: Number(battlePass.value?.claimableCount || 0),
  },
])
function switchActivityColumn(columns: any[], current: string, delta: number, setter: (key: string) => void, el: HTMLElement | null) {
  if (!columns.length) return
  const index = Math.max(0, columns.findIndex(c => c.key === current))
  const next = Math.min(columns.length - 1, Math.max(0, index + delta))
  setter(columns[next].key)
  void nextTick(() => {
    if (!el) return
    const target = el.querySelector<HTMLElement>('.activity-columns__tab--active')
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  })
}
function stepOpeningColumn(delta: number) {
  switchActivityColumn(openingColumns.value, activeOpeningColumn.value?.key || '', delta,
    (key) => { openingColumn.value = key }, openingTabsEl.value)
}
function stepBattlePassColumn(delta: number) {
  switchActivityColumn(battlePassColumns.value, activeBattlePassColumn.value?.key || '', delta,
    (key) => { battlePassColumn.value = key }, battlePassTabsEl.value)
}

const mallTabs = computed<any[]>(() => state.value?.mall?.tabs || [])
const activeMallTab = computed<any>(() => mallTabs.value.find((tab: any) => Number(tab.slotType) === Number(mallSlot.value)) || mallTabs.value[0] || null)
const mallProducts = computed<any[]>(() => activeMallTab.value?.products || [])

const lowStockSlots = computed(() => (state.value?.slots || []).filter((slot: any) => slot.active && slot.dishId > 0 && slot.maxStock > 0 && slot.stock < slot.maxStock))
const slotGroups = computed(() => {
  const slots = state.value?.slots || []
  return [
    { key: 'main', label: '主菜', slots: slots.filter((slot: any) => slot.kind === 1) },
    { key: 'side', label: '配餐', slots: slots.filter((slot: any) => slot.kind === 2) },
  ].filter(group => group.slots.length)
})
const activeDispatches = computed(() => (state.value?.studyDispatches || []).filter((d: any) => [1, 2].includes(Number(d.status))))
const selfSceneVisit = computed(() => {
  const s = state.value
  if (!s)
    return null
  return {
    gid: `self_${String(currentAccountId.value || '0')}`,
    hostType: 0,
    info: s.info,
    cuisineId: s.cuisineId,
    cuisineName: s.cuisineName,
    decor: s.decor,
    layout: s.layout,
    expansion: s.expansion,
    employees: s.employees || [],
    slots: s.slots || [],
    learners: s.learners || [],
    social: s.social || { canCleanTrash: false, trashes: [], socialItems: [] },
    businessForecast: s.businessForecast || null,
  }
})
const selfSceneSummary = computed(() => {
  const s = state.value
  if (!s)
    return null
  const slots = Array.isArray(s.slots) ? s.slots : []
  const dishSlots = slots
    .filter((slot: any) => Number(slot?.kind) === 1 || Number(slot?.kind) === 2)
    .slice()
    .sort((a: any, b: any) => (Number(a?.kind || 0) - Number(b?.kind || 0)) || (Number(a?.slotId || 0) - Number(b?.slotId || 0)))
    .slice(0, 6)
    .map((slot: any) => {
      const kind = Number(slot?.kind || 0)
      const dishId = Number(slot?.dishId || 0)
      const active = Boolean(slot?.active && dishId > 0)
      const stock = Math.max(0, Number(slot?.stock || 0))
      const maxStock = Math.max(0, Number(slot?.maxStock || 0))
      const unlocked = slot?.unlocked !== false
      const unlockLevel = Math.max(0, Number(slot?.unlockLevel || 0))
      const stockPercent = maxStock > 0 ? Math.min(100, Math.max(0, Math.round((stock / maxStock) * 100))) : 0
      return {
        slotId: Number(slot?.slotId || 0),
        kind,
        kindName: String(slot?.kindName || (kind === 1 ? '主菜' : '配餐')),
        dishId,
        dishName: String(slot?.dishName || ''),
        dishIcon: String(slot?.dishIcon || (dishId > 0 ? `/restaurant-assets/dishes/${dishId}.png` : '')),
        stock,
        maxStock,
        active,
        unlocked,
        unlockLevel,
        soldOut: active && stock === 0,
        stockPercent,
      }
    })
  const activeSlots = slots.filter((slot: any) => slot?.active && Number(slot?.dishId || 0) > 0)
  const activeDishCount = activeSlots.length
  const totalStock = activeSlots.reduce((sum: number, slot: any) => sum + Math.max(0, Number(slot?.stock || 0)), 0)
  const totalMaxStock = activeSlots.reduce((sum: number, slot: any) => sum + Math.max(0, Number(slot?.maxStock || 0)), 0)
  const sellOutAtMs = Number(overviewForecast.value?.sellOutAtMs || 0)
  const sellOutText = sellOutAtMs > 0
    ? new Date(sellOutAtMs).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : '-'

  const employees = Array.isArray(s.employees) ? s.employees.filter((e: any) => !e?.expired) : []
  const chefCount = employees.filter((e: any) => Number(e?.role) === 1).length
  const waiterCount = employees.filter((e: any) => Number(e?.role) === 2).length
  const securityCount = employees.filter((e: any) => Number(e?.role) === 3).length

  const decorScore = s.decor?.score != null ? Number(s.decor.score) : null
  const decorLevel = Number(s.decor?.level || 0)
  const cuisineName = s.cuisineName || '-'
  const restaurantLevel = Number(s.info?.level || 0)

  const coinPerHour = Number(overviewForecast.value?.coinPerHour || 0)
  const businessPrimary = coinPerHour > 0
    ? `${fmt(coinPerHour)} 金币/时`
    : (activeDishCount > 0 ? '营业中' : '-')
  const trashCount = Array.isArray(s.social?.trashes) ? s.social.trashes.length : 0
  const learnerCount = Array.isArray(s.learners) ? s.learners.length : 0

  return {
    dishSlots,
    activeDishCount,
    totalStock,
    totalMaxStock,
    sellOutText,
    employeeCount: employees.length,
    chefCount,
    waiterCount,
    securityCount,
    decorScore,
    decorLevel,
    cuisineName,
    restaurantLevel,
    businessPrimary,
    trashCount,
    learnerCount,
  }
})
const decorCatalogItems = computed(() => {
  const list = (state.value?.build?.items || []).filter((item: any) => decorTab.value === 'skin' ? !!item.isSkin : !item.isSkin)
  if (decorTab.value !== 'skin')
    return list
  return [...list].sort((a: any, b: any) => (
    Number(b.owned > 0) - Number(a.owned > 0)
    || Number(!isBuildLocked(b)) - Number(!isBuildLocked(a))
    || Number(a.furnitureTypeCode || 99) - Number(b.furnitureTypeCode || 99)
    || Number(a.furnitureCfgId || 0) - Number(b.furnitureCfgId || 0)
  ))
})
const SKIN_TYPE_ORDER = ['桌椅', '灶台', '出餐台', '地板', '墙纸', '门', '学艺台', '招牌', '地毯', '摆件', '墙饰']
const decorFilterOptions = computed(() => {
  const items = decorCatalogItems.value
  if (decorTab.value === 'skin') {
    const counts = new Map<string, number>()
    for (const item of items) {
      const t = String(item.furnitureType || item.category || '')
      if (t) counts.set(t, (counts.get(t) || 0) + 1)
    }
    const ordered = [
      ...SKIN_TYPE_ORDER.filter(t => (counts.get(t) || 0) > 0),
      ...Array.from(counts.keys()).filter(t => !SKIN_TYPE_ORDER.includes(t)),
    ]
    return [
      { key: '全部', label: '全部', count: items.length },
      ...ordered.map(t => ({ key: t, label: t, count: counts.get(t) || 0 })),
    ]
  }
  const baseCats = ['基础设施', '摆件', '墙饰', '地毯']
  return [
    { key: '全部', label: '全部', count: items.length },
    ...baseCats.map(cat => ({ key: cat, label: cat, count: items.filter((i: any) => i.category === cat).length })),
  ]
})
const buildItems = computed(() => filterDecorCatalogItems(decorCatalogItems.value, {
  tab: decorTab.value,
  category: buildCategory.value,
  query: decorSearch.value,
  quickFilter: decorQuickFilter.value,
}))
const restaurantLevelBar = computed(() => {
  const info = state.value?.info
  const lp = info?.levelProgress
  const level = Number(info?.level || 0)
  const exp = Number(info?.exp || 0)
  const expPerHour = Number(state.value?.businessForecast?.expPerHour || 0)
  if (lp?.available) {
    if (lp.maxLevel || lp.needed === null) {
      return {
        available: true,
        capped: true,
        percent: 100,
        valueText: `${fmt(exp)} 经验`,
        badgeText: '满级',
        subText: '已达当前最高等级',
      }
    }
    const current = Number(lp.current || 0)
    const needed = Math.max(1, Number(lp.needed || 1))
    const percent = Math.min(100, Math.max(0, Number(lp.percent ?? Math.round(current / needed * 100))))
    const remain = Math.max(0, needed - current)
    let etaText = ''
    if (remain > 0 && expPerHour > 0) {
      const totalMins = Math.max(1, Math.ceil(remain / expPerHour * 60))
      const days = Math.floor(totalMins / 1440)
      const hours = Math.floor((totalMins % 1440) / 60)
      const mins = totalMins % 60
      if (days > 0)
        etaText = ` · 约 ${days} 天 ${hours} 小时升级`
      else if (hours > 0)
        etaText = ` · 约 ${hours} 小时 ${mins} 分钟升级`
      else
        etaText = ` · 约 ${mins} 分钟升级`
    }
    return {
      available: true,
      capped: false,
      percent,
      valueText: `${fmt(current)} / ${fmt(needed)}`,
      badgeText: `${percent}%`,
      subText: `距 Lv.${level + 1} 还需 ${fmt(remain)} 经验${etaText}`,
    }
  }
  return {
    available: false,
    capped: false,
    percent: 0,
    valueText: `累计 ${fmt(exp)} 经验`,
    badgeText: expPerHour > 0 ? `+${fmt(expPerHour)}/时` : '升级表待同步',
    subText: expPerHour > 0 ? `当前 Lv.${level} · 预计每小时 +${fmt(expPerHour)} 经验（升级所需经验待同步官方配置表）` : `当前 Lv.${level} · 升级所需经验待同步官方配置表`,
  }
})
const decorPercent = computed(() => {
  const decor = state.value?.decor
  if (!decor || !decor.nextLevelScore)
    return 0
  return Math.min(100, Math.max(0, Math.round(decor.score / decor.nextLevelScore * 100)))
})
const warehousePercent = computed(() => {
  const bag = liveBag.value?.capacity ? liveBag.value : state.value?.bag
  if (!bag || !bag.capacity)
    return 0
  return Math.min(100, Math.round(bag.usedSlots / bag.capacity * 100))
})

function catalogDishLevel(dishId: unknown): number {
  const meta = CATALOG.dishes?.[String(Number(dishId || 0))]
  return Number(meta?.level || 0)
}

function resolveRecipeSlotState(recipe: any): any {
  const kind = recipe.type === 'side' ? 2 : 1
  const slots = (state.value?.slots || []).filter((slot: any) => Number(slot.kind) === kind)
  const currentSlot = slots.find((slot: any) => slot.active && Number(slot.dishId || 0) > 0 && Number(slot.dishId) === Number(recipe.recipeId))
  if (currentSlot) {
    const full = Number(currentSlot.maxStock || 0) > 0 && Number(currentSlot.stock || 0) >= Number(currentSlot.maxStock || 0)
    return full
      ? { kind: 'full', label: '已满', slotId: currentSlot.slotId }
      : { kind: 'restock', label: '补货', slotId: currentSlot.slotId }
  }
  const unlockedSlots = slots.filter((slot: any) => slot.unlocked)
  const emptySlot = unlockedSlots.find((slot: any) => Number(slot.dishId || 0) <= 0)
  if (emptySlot)
    return { kind: 'place', label: '上架', slotId: emptySlot.slotId }
  const occupiedSlots = unlockedSlots.filter((slot: any) => Number(slot.dishId || 0) > 0)
  if (!occupiedSlots.length)
    return { kind: 'slotFull', label: '槽位已满' }
  const target = occupiedSlots
    .filter((slot: any) => catalogDishLevel(slot.dishId) <= Number(recipe.level || 1))
    .sort((a: any, b: any) => catalogDishLevel(a.dishId) - catalogDishLevel(b.dishId) || Number(a.slotId) - Number(b.slotId))[0]
  return target
    ? { kind: 'replace', label: '替换', slotId: target.slotId, replaceDishName: dishLabel(target.dishName, target.dishLevel) }
    : { kind: 'slotFull', label: '槽位已满' }
}

const completedRecipes = computed(() => {
  const map = new Map<number, any>()
  for (const p of state.value?.recipes || [])
    map.set(Number(p.recipeId), p)
  const currentLevel = Number(state.value?.info?.level || 0)
  return Object.entries(CATALOG.dishes || {}).map(([id, raw]: [string, any]) => {
    const recipeId = Number(id)
    const progress = map.get(recipeId) || null
    const status = Number(progress?.status ?? 0)
    const isSide = raw.type === 'side'
    const levelLocked = Number(progress?.levelLocked ? 1 : 0) === 1 || status === 3 || Number(raw.level || 1) > currentLevel
    const mastered = !levelLocked && (isSide || status === 2)
    const base = {
      ...raw,
      ...(progress || {}),
      recipeId,
      name: raw.name,
      type: raw.type,
      isSide,
      levelLocked,
      mastered,
      ingredients: Array.isArray(raw.ingredients) ? raw.ingredients : [],
      typeName: isSide ? '配餐' : '主菜',
      cuisineName: raw.cuisineId ? (CATALOG.cuisines?.[String(raw.cuisineId)] || `菜系 ${raw.cuisineId}`) : '通用配餐',
      icon: `/restaurant-assets/dishes/${recipeId}.png`,
      progress,
      status,
      statusName: isSide ? (levelLocked ? '等级不足' : '可上架') : (RECIPE_STATUS_NAMES[status] || '未掌握'),
      trialProgress: progress?.trialProgress || { failCount: 0, canReveal: false, ingredientIds: [] },
      canResearch: !isSide && status === 1,
      proficiencyMax: Number(progress?.proficiencyMax || (isSide ? 0 : 4)) || 4,
    }
    let cardState: any
    if (levelLocked) {
      cardState = { kind: 'locked', label: `需餐厅${Number(raw.level || 1)}级` }
    } else if (isSide || status === 2) {
      cardState = resolveRecipeSlotState(base)
    } else if (status === 4) {
      cardState = { kind: 'researching' }
    } else if (status === 1) {
      cardState = { kind: 'research' }
    } else {
      cardState = { kind: 'proficiency' }
    }
    const currentProficiency = Math.max(0, Number(base.proficiency || 0))
    const proficiencyMax = Math.max(1, Number(base.proficiencyMax || 4))
    return {
      ...base,
      cardState,
      proficiencyPercent: cardState.kind === 'proficiency'
        ? Math.min(100, Math.round(currentProficiency / proficiencyMax * 100))
        : 0,
    }
  }).sort((a: any, b: any) => {
    const rank = (x: any) => (x.cardState.kind === 'researching' ? 0 : x.cardState.kind === 'research' ? 1 : x.levelLocked ? 3 : 2)
    return rank(a) - rank(b) || Number(a.level || 0) - Number(b.level || 0) || a.recipeId - b.recipeId
  })
})

const masteredRecipes = computed(() => completedRecipes.value.filter((recipe: any) => recipe.mastered))
/** 服务端正在研发的菜谱，与偷师横幅并列展示在菜谱页顶部。 */
const researchingRecipes = computed(() => completedRecipes.value.filter((recipe: any) => recipe.status === 4))

const filteredRecipes = computed(() => completedRecipes.value.filter((recipe: any) => {
  if (recipe.type !== recipeKind.value)
    return false
  if (recipeKind.value === 'main' && recipeCuisine.value !== 'all' && Number(recipe.cuisineId) !== Number(recipeCuisine.value))
    return false
  return true
}))

let friendsLoadedFor = ''
watch(currentAccountId, (accountId) => {
  friendsLoadedFor = ''
  clearCountdownSyncTimer(true)
  if (accountId)
    void restaurant.load(String(accountId), 'all')
}, { immediate: true })
watch(activeSection, (view) => {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || view !== 'friends' || friendsLoadedFor === accountId)
    return
  friendsLoadedFor = accountId
  void restaurant.load(accountId, 'friends')
}, { immediate: true })

watch(state, (next) => {
  if (!next)
    return
  for (const candidate of next.candidates || []) {
    const key = candidateRoleKey(candidate)
    if (candidate.hireable && !(key in hireRoles))
      hireRoles[key] = defaultCandidateRole(candidate)
  }
  if (Array.isArray(next.mall?.tabs) && next.mall.tabs.length && !next.mall.tabs.some((tab: any) => Number(tab.slotType) === Number(mallSlot.value)))
    mallSlot.value = Number(next.mall.tabs[0].slotType || 8)
  detailDish.value = null
  selectedFurniture.value = null
  restaurant.clearLayoutPreview()
})

onMounted(() => {
  ticker = setInterval(() => { nowMs.value = Date.now() }, 1000)
})
onBeforeUnmount(() => {
  clearCountdownSyncTimer(true)
  if (ticker)
    clearInterval(ticker)
  restaurant.reset(String(currentAccountId.value || ''))
})

function selectPersonalTab(key: string) {
  if (key === personalTab.value || busy.value)
    return
  if (PERSONAL_TABS.some(tab => tab.key === key))
    personalTab.value = key as RestaurantSection
}
function reload() {
  const id = String(currentAccountId.value || '')
  if (id)
    void restaurant.load(id, activeSection.value)
}
async function act(action: string, payload: Record<string, unknown> = {}, options: { suppressNotice?: boolean } = {}) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return null
  const result = await restaurant.operate(id, action, payload)
  if (result) {
    if (result.notice && !options.suppressNotice)
      toast.success(result.notice)
    if (result.refreshRequired && !result.snapshot && !busy.value)
      await restaurant.load(id, activeSection.value)
  }
  else if (restaurant.error) {
    toast.error(restaurant.error)
  }
  return result
}
function hasStaffEmploymentId(employee: any): boolean {
  return /^[1-9]\d{0,18}$/.test(String(employee?.employmentId || ''))
}
async function changeStaffJob(employee: any, value: string | number) {
  const current = Number(employee?.role || 0)
  const job = Number(value || 0)
  if (!hasStaffEmploymentId(employee) || ![1, 2, 3].includes(job) || job === current)
    return
  await act('changeStaffJob', { employmentId: employee.employmentId, job })
}
function rebalanceStaffJobs() {
  return act('rebalanceStaffJobs', {})
}
const dismissPreview = ref<any>(null)
async function previewDismissStaff(employee: any) {
  if (!hasStaffEmploymentId(employee) || employee?.expired)
    return
  const result = await act('previewDismissStaff', { employmentId: employee.employmentId }, { suppressNotice: true })
  if (result?.previewDismissStaff) {
    dismissPreview.value = {
      ...result.previewDismissStaff,
      name: employee.name,
      role: Number(employee.role || 0),
      roleName: employee.roleName,
    }
  }
}
async function confirmDismissStaff() {
  const employmentId = dismissPreview.value?.employmentId
  if (!employmentId)
    return
  const result = await act('dismissStaff', {
    employmentId,
    name: dismissPreview.value?.name,
    role: dismissPreview.value?.role,
  })
  if (result) {
    dismissPreview.value = null
    await reload()
  }
}
function staffBuffMatchesRole(b: any, role: number): boolean {
  const type = Number(b?.type || 0)
  if (!type)
    return false
  const scopeRole = Number(b?.scopeRole ?? b?.scope_role ?? 0)
  const scopeKind = Number(b?.scopeKind ?? b?.scope_kind ?? 0)
  if (scopeKind === 1 || scopeRole === 0)
    return true
  return scopeRole === role
}
const activeStaffBuffMap = computed(() => {
  const map = new Map<number, { type: number, grade: number, name: string }>()
  const pushBuff = (b: any) => {
    const type = Number(b?.type || 0)
    const grade = Number(b?.grade || 0)
    if (!type)
      return
    const prev = map.get(type)
    if (!prev || grade > prev.grade)
      map.set(type, { type, grade, name: String(b?.name || `特长#${type}`) })
  }
  for (const b of state.value?.employ?.activeBuffs || [])
    pushBuff(b)
  for (const emp of state.value?.employees || []) {
    if (emp?.expired)
      continue
    const empRole = Number(emp?.role || 0)
    for (const b of emp?.buffs || []) {
      if (staffBuffMatchesRole(b, empRole))
        pushBuff(b)
    }
  }
  return map
})
const activeStaffBuffSummary = computed(() =>
  Array.from(activeStaffBuffMap.value.values()).sort((a, b) => b.grade - a.grade || a.type - b.type),
)
function buffGradeClass(grade: unknown): string {
  const g = Number(grade || 0)
  if (g >= 3)
    return 'buff-grade--3'
  if (g === 2)
    return 'buff-grade--2'
  if (g === 1)
    return 'buff-grade--1'
  return ''
}
function buffGradeLabel(buff: any): string {
  const name = String(buff?.name || '特长')
  const grade = Number(buff?.grade || 0)
  return grade > 0 ? `${name} Lv.${grade}` : name
}
function employeeBuffStatus(employee: any): { key: 'active' | 'dup' | 'none', label: string } {
  const allBuffs = (employee?.buffs || []).filter((b: any) => Number(b?.type || 0) > 0)
  if (!allBuffs.length)
    return { key: 'none', label: '无特长' }
  const empRole = Number(employee?.role || 0)
  const buffs = allBuffs.filter((b: any) => staffBuffMatchesRole(b, empRole))
  if (!buffs.length)
    return { key: 'none', label: '岗位未生效' }
  const others = (state.value?.employees || []).filter((e: any) =>
    e !== employee
    && !e?.expired
    && (String(e?.employmentId || '') !== String(employee?.employmentId || '') || String(e?.id || '') !== String(employee?.id || '')),
  )
  const otherMaxByType = new Map<number, number>()
  for (const other of others) {
    const otherRole = Number(other?.role || 0)
    for (const b of other?.buffs || []) {
      if (!staffBuffMatchesRole(b, otherRole))
        continue
      const type = Number(b?.type || 0)
      const grade = Number(b?.grade || 0)
      if (type > 0 && grade > (otherMaxByType.get(type) ?? -1))
        otherMaxByType.set(type, grade)
    }
  }
  const allCovered = buffs.every((b: any) => {
    const type = Number(b?.type || 0)
    const grade = Number(b?.grade || 0)
    return (otherMaxByType.get(type) ?? -1) >= grade
  })
  if (allCovered)
    return { key: 'dup', label: '重复低阶' }
  return { key: 'active', label: '生效中' }
}
function staffRemainingInfo(employee: any) {
  return formatEmployeeRemaining(employee, effectiveNowMs.value)
}

function staffRemainingText(employee: any): string {
  return staffRemainingInfo(employee).text
}

const staffAutoStatus = computed(() => state.value?.staffAutoStatus || null)
const staffAutoBannerVisible = computed(() => Boolean(staffAutoStatus.value && staffAutoStatus.value.status && staffAutoStatus.value.status !== 'idle'))
const staffAutoStatusMeta = computed(() => {
  const st = String(staffAutoStatus.value?.status || 'idle')
  if (st === 'hired')
    return { label: '已自动雇佣', tone: 'ok' }
  if (st === 'replaced')
    return { label: '已替换员工', tone: 'ok' }
  if (st === 'placeholder_waiting')
    return { label: '占位待替换', tone: 'warn' }
  if (st === 'watching')
    return { label: '监听倒计时', tone: 'info' }
  if (st === 'blocked')
    return { label: '已暂缓', tone: 'danger' }
  if (st === 'unknown_outcome')
    return { label: '结果待核对', tone: 'danger' }
  return { label: '自动巡检中', tone: 'info' }
})
const staffAutoNextWatchText = computed(() => {
  const endMs = Number(staffAutoStatus.value?.nextWatchTarget?.endAtMs || 0)
  if (!endMs)
    return ''
  const remainMs = endMs - effectiveNowMs.value
  return remainMs > 0 ? formatStaffCountdown(remainMs) : '即将复核'
})
function isWatchedCandidate(candidate: any): boolean {
  const watches = state.value?.staffCountdownWatches || []
  if (!Array.isArray(watches) || !watches.length)
    return false
  const uid = String(candidate?.person?.uid || '')
  const cfgId = Number(candidate?.staffCfgId || 0)
  return watches.some((w: any) => {
    if (w?.kind !== 'candidate_ready')
      return false
    if (Number(w?.source) === 2 && uid && String(w?.targetId || '') === uid)
      return true
    if (Number(w?.source) === 1 && cfgId > 0 && Number(w?.cfg || 0) === cfgId)
      return true
    return false
  })
}
const stoveRecommendedRatio = computed(() => {
  const capacity = Number(state.value?.employ?.capacity || 0)
  const placements = state.value?.layout?.placements
  if (!capacity || !Array.isArray(placements) || !placements.length)
    return null
  const stoves = placements.filter((p: any) => p?.furnitureType === '灶台' || Number(p?.furnitureTypeCode) === 2 || /灶台/.test(String(p?.furnitureName || ''))).length
  if (!stoves)
    return null
  const guard = capacity >= 2 ? 1 : 0
  const chef = Math.min(stoves, Math.max(0, capacity - guard))
  const waiter = Math.max(0, capacity - chef - guard)
  return { stoves, chef, waiter, guard }
})
const candidateFilter = ref<'all' | 'hireable' | 'buffed'>('all')
function candidateEval(candidate: any): { key: 'new' | 'upgrade' | 'dup' | 'none', label: string, score: number, peakGrade: number } {
  const buffs = (candidate?.buffs || []).filter((b: any) => Number(b?.type || 0) > 0)
  if (!buffs.length)
    return { key: 'none', label: '无特长', score: 0, peakGrade: 0 }
  const active = activeStaffBuffMap.value
  let hasNew = false
  let hasUpgrade = false
  let peakGrade = 0
  let score = 0
  for (const b of buffs) {
    const type = Number(b?.type || 0)
    const grade = Number(b?.grade || 0)
    if (grade > peakGrade)
      peakGrade = grade
    const existing = active.get(type)
    if (!existing) {
      hasNew = true
      score += 300 + grade * 40
    }
    else if (grade > existing.grade) {
      hasUpgrade = true
      score += 200 + (grade - existing.grade) * 50 + grade * 20
    }
  }
  if (hasNew)
    return { key: 'new', label: '新增特长', score, peakGrade }
  if (hasUpgrade)
    return { key: 'upgrade', label: '升级特长', score, peakGrade }
  return { key: 'dup', label: '重复特长', score: 10 + peakGrade, peakGrade }
}
const candidateFilterOptions = computed(() => {
  const list = state.value?.candidates || []
  return [
    { key: 'all' as const, label: '全部', count: list.length },
    { key: 'hireable' as const, label: '可雇佣', count: list.filter((c: any) => !!c?.hireable).length },
    { key: 'buffed' as const, label: '带特长', count: list.filter((c: any) => (c?.buffs || []).some((b: any) => Number(b?.type || 0) > 0)).length },
  ]
})
const filteredSortedCandidates = computed(() => {
  const list = [...(state.value?.candidates || [])].filter((c: any) => {
    if (candidateFilter.value === 'hireable')
      return !!c?.hireable
    if (candidateFilter.value === 'buffed')
      return (c?.buffs || []).some((b: any) => Number(b?.type || 0) > 0)
    return true
  })
  const minWage = (c: any) => {
    const wages = (c?.options || []).map((o: any) => Number(o?.wage || 0)).filter((w: number) => Number.isFinite(w) && w >= 0)
    return wages.length ? Math.min(...wages) : Number.MAX_SAFE_INTEGER
  }
  return list.sort((a: any, b: any) => {
    const hireDiff = Number(!!b?.hireable) - Number(!!a?.hireable)
    if (hireDiff)
      return hireDiff
    const ea = candidateEval(a)
    const eb = candidateEval(b)
    if (eb.score !== ea.score)
      return eb.score - ea.score
    if (eb.peakGrade !== ea.peakGrade)
      return eb.peakGrade - ea.peakGrade
    return minWage(a) - minWage(b)
  })
})
const quickHireFriendGid = ref('')
const friendHireRoles = reactive<Record<string, number>>({})
function defaultFriendHireRole(info: any): number {
  const buffs = (info?.todayBuffs || []).filter((b: any) => Number(b?.type || 0) > 0)
  let bestRole = 0
  let bestGrade = -1
  for (const b of buffs) {
    const role = Number(b?.scopeRole || 0)
    const grade = Number(b?.grade || 0)
    if (role >= 1 && role <= 3 && grade > bestGrade) {
      bestGrade = grade
      bestRole = role
    }
  }
  return bestRole || 1
}
function friendBuffEval(info: any): { key: 'new' | 'upgrade' | 'dup' | 'none', label: string } {
  const buffs = (info?.todayBuffs || []).filter((b: any) => Number(b?.type || 0) > 0)
  if (!buffs.length)
    return { key: 'none', label: '无特长' }
  const active = activeStaffBuffMap.value
  let hasNew = false
  let hasUpgrade = false
  for (const b of buffs) {
    const type = Number(b?.type || 0)
    const grade = Number(b?.grade || 0)
    const existing = active.get(type)
    if (!existing)
      hasNew = true
    else if (grade > existing.grade)
      hasUpgrade = true
  }
  if (hasNew)
    return { key: 'new', label: '新增' }
  if (hasUpgrade)
    return { key: 'upgrade', label: '升级' }
  return { key: 'dup', label: '已有' }
}
function friendStaffTiming(info: any): { text: string, urgent: boolean, expired: boolean } {
  const endMs = Number(info?.endAtMs || (info?.endAt ? Number(info.endAt) * 1000 : 0))
  if (!endMs)
    return { text: '', urgent: false, expired: false }
  const remainMs = endMs - effectiveNowMs.value
  if (remainMs <= 0)
    return { text: '', urgent: true, expired: true }
  const text = formatStaffCountdown(remainMs)
  const urgent = Math.ceil(remainMs / 1000) <= 600
  return { text, urgent, expired: false }
}

function friendStaffStatusPill(info: any): { text: string, cls: string } | null {
  if (!info)
    return null
  const timing = friendStaffTiming(info)
  const rem = timing.text
  const urgentCls = timing.urgent ? ' friend-staff-pill--urgent' : ''
  const rolePart = info.workingJobName ? `·${info.workingJobName}` : ''
  if (info.canHire)
    return { text: '可招聘', cls: 'friend-staff-pill--hireable' }
  if (info.inMyShop)
    return { text: `本店打工中${rolePart}${rem ? ` · 剩余 ${rem}` : (timing.expired ? ' · 已到期待刷新' : '')}`, cls: `friend-staff-pill--mine${urgentCls}` }
  if (info.isWorking) {
    const shopPart = info.employerShopName ? `（${info.employerShopName}）` : ''
    return { text: `打工中${shopPart}${rolePart}${rem ? ` · ${rem}` : (timing.expired ? ' · 已结束待刷新' : '')}`, cls: `friend-staff-pill--working${urgentCls}` }
  }
  if (info.isResting)
    return { text: `休息中${rem ? ` · ${rem}` : (timing.expired ? ' · 已结束待刷新' : '')}`, cls: `friend-staff-pill--resting${urgentCls}` }
  return null
}
function toggleQuickHire(friend: any) {
  const key = String(friend?.gid ?? '')
  if (!key)
    return
  quickHireFriendGid.value = quickHireFriendGid.value === key ? '' : key
}
async function hireFriendFromList(friend: any, option: any) {
  const gidKey = String(friend?.gid ?? '')
  const info = friend?.staffInfo
  if (!gidKey || !info?.canHire || !option?.optionId)
    return
  const role = Number(friendHireRoles[gidKey] || defaultFriendHireRole(info))
  const result = await act('hire', {
    staffCfgId: Number(friend.gid) || 0,
    optionId: Number(option.optionId),
    role,
    source: 2,
    targetId: gidKey,
  })
  if (result)
    quickHireFriendGid.value = ''
}
function submitCreate() {
  const name = createForm.name.trim()
  if (!name) {
    toast.warning('请填写餐厅名称')
    return
  }
  void act('create', { name, cuisineId: Number(createForm.cuisineId), avatar: Number(createForm.avatar) })
}

const showRename = ref(false)
const renameInput = ref('')
const renameError = ref('')
function openRenameDialog() {
  renameInput.value = String(career.value?.name || state.value?.info?.name || '')
  renameError.value = ''
  showRename.value = true
}
async function submitRename() {
  const name = renameInput.value.trim()
  if (!name) {
    renameError.value = '请填写餐厅名称'
    return
  }
  if (name.length > 20) {
    renameError.value = '餐厅名称不能超过 20 个字'
    return
  }
  const result = await act('rename', { name })
  if (!result) {
    renameError.value = restaurant.error || '改名失败'
    return
  }
  showRename.value = false
  if (liveCareer.value)
    liveCareer.value = { ...liveCareer.value, name }
  await reload()
  void loadLiveCareer()
}

function avatarFailed(key: string): boolean {
  return !!failedImages[key]
}
function markAvatarFailed(key: string) {
  failedImages[key] = true
}
function avatarInitial(name: unknown): string {
  return String(name || '员').slice(0, 1)
}

const resignPreview = ref<any>(null)
// 此弹窗只来自我的兼职 TrustCheckStart 回执，不是接收方的互动邀请。
const trustCheck = ref<any>(null)
const showTrustCheck = ref(false)
const trustOption = ref(1)
const jobId = computed(() => state.value?.employ?.selfJob?.employmentId)
const trustStatus = computed(() => {
  const check = trustCheck.value
  if (!check)
    return ''
  if (check.byTimeout)
    return '已超时'
  if (check.receiverOption)
    return '对方已回应'
  if (check.hasUnreadResult)
    return '有新结果'
  if (check.deadlineMs > 0 && check.deadlineMs <= nowMs.value)
    return '已到截止时间'
  if (!check.nextAction)
    return '无待处理操作'
  return '已发起，等待对方回应'
})
const canReviewTrustCheck = computed(() => trustCheck.value?.hasUnreadResult
  || (trustCheck.value?.deadlineMs > nowMs.value && !!trustCheck.value.nextAction
    && !trustCheck.value.byTimeout && !trustCheck.value.receiverOption))
function trustSenderOptionLabel(value: unknown): string {
  const code = Number(value || 0)
  if (code === 1)
    return '认真工作'
  if (code === 2)
    return '划水摸鱼'
  return '未选择'
}
function trustReceiverOptionLabel(value: unknown): string {
  const code = Number(value || 0)
  if (code === 1)
    return '信任该员工'
  if (code === 2)
    return '检查该员工'
  return '待回应'
}
function trustNextActionLabel(value: unknown): string {
  const code = Number(value || 0)
  if (code === 1)
    return '发起互动'
  if (code === 2)
    return '回应互动'
  if (code === 3)
    return '查看结果'
  return '未知'
}
const selfJobTrustView = computed(() => pickEmployeeTrustCheckView(state.value?.employ?.selfJob?.trustChecks))
const selfJobTrustPreview = computed(() => getEmployeeTrustOptionPreview(selfJobTrustView.value, trustOption.value))
const selfJobTrustCost = computed(() => getTrustCheckCostSummary(selfJobTrustView.value, state.value?.bag))
const activeTrustSettled = computed(() => getTrustCheckSettledSummary(trustCheck.value))
const activeTrustExpected = computed(() => {
  const current = trustCheck.value
  if (!current)
    return null
  const source = Array.isArray(current.outcomes) && current.outcomes.length > 0 ? current : selfJobTrustView.value
  return getEmployeeTrustOptionPreview(source, current.senderOption)
})
const activeTrustCost = computed(() => getTrustCheckCostSummary(trustCheck.value, state.value?.bag))

let trustGeneration = 0
watch([currentAccountId, activeSection, jobId], () => {
  trustGeneration++
  trustCheck.value = null
  showTrustCheck.value = false
  trustOption.value = 1
})

async function previewResign(job: any) {
  const result = await act('previewResign', { employmentId: job.employmentId }, { suppressNotice: true })
  if (result?.previewResign)
    resignPreview.value = { ...result.previewResign, shopName: job.shopName }
}
async function confirmResign() {
  const employmentId = resignPreview.value?.employmentId
  if (!employmentId)
    return
  const result = await act('resign', { employmentId })
  if (result) {
    resignPreview.value = null
    await reload()
  }
}
async function startTrustCheck(job: any) {
  if (!job?.employmentId || job.employmentId !== jobId.value || busy.value || loading.value)
    return
  if (canReviewTrustCheck.value) {
    showTrustCheck.value = true
    return
  }
  const generation = trustGeneration
  const option = Number(trustOption.value) === 2 ? 2 : 1
  const result = await act('trustCheckStart', { employmentId: job.employmentId, option })
  if (generation !== trustGeneration || job.employmentId !== jobId.value)
    return
  if (result?.trustCheck) {
    trustCheck.value = { ...result.trustCheck, employmentId: job.employmentId, shopName: job.shopName }
    showTrustCheck.value = true
  }
  else if (result) {
    await reload()
  }
}
async function decideTrustCheck(option: number) {
  const current = trustCheck.value
  if (!current || (option !== 1 && option !== 2) || busy.value)
    return
  const result = await act('trustCheckDecide', { employmentId: current.employmentId, checkId: current.checkId, option })
  if (result) {
    trustCheck.value = result.trustCheck ? { ...result.trustCheck, employmentId: current.employmentId, shopName: current.shopName } : null
    if (!result.trustCheck)
      showTrustCheck.value = false
    await reload()
  }
}
async function markTrustCheckViewed() {
  const current = trustCheck.value
  if (!showTrustCheck.value || !current?.hasUnreadResult || current.employmentId !== jobId.value || busy.value)
    return
  const result = await act('trustCheckMarkViewed', { employmentId: current.employmentId, checkId: current.checkId })
  if (result && current === trustCheck.value) {
    showTrustCheck.value = false
    trustCheck.value = null
    await reload()
  }
}
function restock(slot: any) {
  const raw = restockCounts[slot.slotId]
  const remaining = Math.max(0, Number(slot.maxStock) - Number(slot.stock))
  const count = raw === undefined || raw === '' ? remaining : Math.max(1, Math.min(remaining, Number(raw) || remaining))
  void act('restock', { slotId: slot.slotId, count })
}
function replaceDish(slot: any) {
  const dishId = Number(replaceSelection[slot.slotId] || 0)
  if (!dishId) {
    toast.warning('请选择要上架的菜谱')
    return
  }
  void act('replaceDish', { slotId: slot.slotId, dishId })
}
function masteredChoices(slot: any) {
  const kind = Number(slot.kind) === 2 ? 2 : 1
  return masteredRecipes.value.filter((recipe: any) => (recipe.type === 'side' ? 2 : 1) === kind)
}
function restockRecipe(recipe: any) {
  const slotId = Number(recipe?.cardState?.slotId || 0)
  if (!slotId)
    return
  void act('restock', { slotId, dishId: recipe.recipeId })
}
function replaceRecipe(recipe: any) {
  const slotId = Number(recipe?.cardState?.slotId || 0)
  if (!slotId)
    return
  void act('replaceDish', { slotId, dishId: recipe.recipeId })
}
function hire(candidate: any, option: any) {
  const role = Number(hireRoles[candidateRoleKey(candidate)] || defaultCandidateRole(candidate))
  const targetId = candidate.person?.uid && candidate.person.uid !== '0' ? String(candidate.person.uid) : ''
  void act('hire', { staffCfgId: candidate.staffCfgId, optionId: option.optionId, role, source: candidate.type || 1, targetId })
}
function selectedIngredients(recipe: any): number[] {
  return trialSelections[Number(recipe?.recipeId)] || []
}
function toggleIngredient(recipe: any, id: number) {
  const key = Number(recipe.recipeId)
  const list = trialSelections[key] || []
  const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id]
  if (next.length > 4) {
    toast.warning('一次最多选择 4 种食材')
    return
  }
  trialSelections[key] = next
}
function trialRecipe(recipe: any) {
  const ids = selectedIngredients(recipe)
  if (!ids.length) {
    toast.warning('请先选择用于试做的食材')
    return
  }
  void act('trial', { recipeId: recipe.recipeId, ingredientIds: ids })
}
function revealRecipe(recipe: any) {
  void act('revealRecipe', { recipeId: recipe.recipeId })
}
function research(recipe: any) {
  if (!recipe?.canResearch)
    return
  void act('research', { recipeId: recipe.recipeId })
}
function claimOpeningTask(task: any) {
  if (!task?.canClaim)
    return
  void act('claimOpeningTask', { taskId: task.taskId })
}
function claimOpeningTier(tier: any) {
  if (!tier?.canClaim)
    return
  void act('claimOpeningTier', { tierId: tier.tierId })
}
function claimOpeningAll() {
  if (!(opening.value?.claimableTaskCount || opening.value?.claimableTierCount))
    return
  void act('claimOpeningAll')
}
function claimBattlePass(tier: any) {
  if (!tier?.canClaim)
    return
  void act('claimBattlePass', { tierId: tier.tierId })
}
function claimBattlePassAll() {
  if (!battlePass.value?.claimableCount)
    return
  void act('claimBattlePassAll')
}
function formatDurationSec(raw: unknown): string {
  const total = Math.max(0, Math.floor(Number(raw) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return `${hours}时${minutes}分${seconds}秒`
}
function currencyEmoji(id: unknown): string {
  return ITEM_EMOJI[String(Number(id || 0))] || '🪙'
}
function unlockLabel(recipe: any): string {
  const level = Number(recipe?.level || 1)
  const current = Number(state.value?.info?.level || 0)
  if (Number(recipe?.status) === 3 || level > current)
    return `需餐厅${level}级`
  return `Lv.${level} 解锁`
}
function switchMallTab(slotType: number) {
  if (busy.value || Number(slotType) === Number(mallSlot.value))
    return
  mallSlot.value = Number(slotType)
}
function mallQuantity(product: any): number {
  const max = product?.remaining === null || product?.remaining === undefined ? 999 : Math.max(1, Number(product.remaining))
  const raw = mallQuantities[product.productId]
  const n = raw === undefined || raw === '' ? 1 : Math.floor(Number(raw) || 1)
  return Math.min(max, Math.max(1, n))
}
function buyMallProduct(product: any) {
  if (!product?.canBuy) {
    toast.warning(product?.unavailableReason || '该商品当前不可购买')
    return
  }
  const price = product.price || {}
  void act('buyMallGoods', {
    slotType: Number(activeMallTab.value?.slotType || mallSlot.value),
    goodsId: product.productId,
    ...(product.isFree || price.itemId
      ? { expected: { free: !!product.isFree, currency: price.itemId || 0, unit: price.count || 0, name: product.name } }
      : {}),
    count: product.isFree ? 1 : mallQuantity(product),
  })
}
function mallButtonText(product: any): string {
  if (!product?.isFree)
    return '购买'
  if (product.isOwned || product.remaining === 0)
    return '已领取'
  if (product.share?.shareOnly && product.share?.status !== 2)
    return '需先分享'
  return '免费领取'
}
function productIcon(product: any): string {
  const pic = String(product?.pic || '').trim()
  if (pic && /^(https?:)?\/\//.test(pic))
    return pic
  return product?.rewards?.[0]?.icon || ''
}
function recallStudy(d: any) {
  const tuition = dispatchTuition(d)
  if (tuition) {
    if (tuition.itemId === 1004) {
      if (typeof window !== 'undefined' && !window.confirm(`结清该偷师学费需消耗钻石 ×${tuition.amount}，确认支付并结算吗？`))
        return
      void act('payStudyTuition', { dispatchId: d.dispatchId, allowDiamond: true })
      return
    }
    void act('payStudyTuition', { dispatchId: d.dispatchId })
    return
  }
  void act('recallStudy', { dispatchId: d.dispatchId })
}
function visitFriend(friend: any) {
  if (!friend?.gid)
    return
  const hostType = Number(friend.hostType)
  void act('visitFriend', {
    gid: friend.gid,
    ...(Number.isSafeInteger(hostType) ? { hostType } : {}),
  })
}
function cleanFriend(friend: any) {
  if (!friend?.gid)
    return
  void act('cleanTrash', { gid: friend.gid })
}
function dispatchStudy(candidate: any) {
  const gid = visit.value?.gid
  if (!gid)
    return
  void act('dispatchStudy', {
    gid,
    recipeId: candidate.recipeId,
    hostType: Number(visit.value?.hostType || 0),
  })
}
function chooseFurniture(item: any) {
  selectedFurniture.value = item
  restaurant.clearLayoutPreview()
}
function isBuildLocked(item: any): boolean {
  if (item?.isSkin && Number(item?.owned || 0) > 0)
    return false
  return Number(item.unlockRestaurantLevel || 0) > Number(state.value?.info?.level || 0)
    || Number(item.unlockDecorLevel || 0) > Number(state.value?.decor?.level || 0)
}
function buildItemIconSrc(item: any): string {
  const key = `build-${item.furnitureCfgId}`
  const primary = String(item.furnitureIcon || '')
  const fallback = String(item.fallbackIcon || '')
  if (primary && !failedImages[key])
    return primary
  if (fallback && fallback !== primary && !failedImages[`${key}:fb`])
    return fallback
  return ''
}
function onBuildItemIconError(item: any) {
  const key = `build-${item.furnitureCfgId}`
  if (!failedImages[key]) {
    failedImages[key] = true
    return
  }
  failedImages[`${key}:fb`] = true
}
function lockText(item: any): string {
  const need: string[] = []
  if (Number(item.unlockRestaurantLevel || 0) > Number(state.value?.info?.level || 0))
    need.push(`餐厅${item.unlockRestaurantLevel}级解锁`)
  if (Number(item.unlockDecorLevel || 0) > Number(state.value?.decor?.level || 0))
    need.push(`装修${item.unlockDecorLevel}级解锁`)
  return need.join(' · ') || '已解锁'
}
function canChooseBuildItem(item: any): boolean {
  if (isBuildLocked(item))
    return false
  if (item.isSkin)
    return true
  return Number(item.remaining || 0) > 0 || Number(item.ownedCount || 0) > 0 || Number(item.price || 0) > 0
}
function buildItemStatus(item: any): string {
  if (isBuildLocked(item))
    return lockText(item)
  const priceUnit = isDiamondDecorItem(item) ? '钻石' : '美食金币'
  if (item.isSkin) {
    if (Number(item.owned || 0) > 0)
      return '已拥有'
    return Number(item.price || 0) > 0 ? `${fmt(item.price)} ${priceUnit}` : '剩余:0'
  }
  const remaining = Number(item.remaining || 0)
  if (remaining > 0 || Number(item.ownedCount || 0) > 0 || Number(item.price || 0) <= 0)
    return `剩余:${fmt(remaining)}`
  return `${fmt(item.price)} ${priceUnit}`
}
const decorRoomRef = ref<InstanceType<typeof RestaurantDecorRoom> | null>(null)
const showAutoDecor = ref(false)
const autoDecorLoading = ref(false)
const autoDecorError = ref('')
const autoDecorPlan = ref<any>(null)
const autoDecorForm = reactive({
  strategy: 'minCostThreshold' as 'minCostThreshold' | 'onlyOwned',
  budgetInput: '',
  allowDiamond: false,
  targetLevel: '',
})
const currentGoldBalance = computed<number | null>(() => {
  if (state.value?.bagError)
    return null
  const items = state.value?.bag?.allItems || state.value?.bag?.items || []
  const found = items.find((item: any) => Number(item?.itemId ?? item?.id) === 1034)
  const raw = Number(found?.realCount ?? found?.count)
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : null
})
const autoDecorTargetOptions = computed(() => {
  const currentLevel = Number(state.value?.decor?.level || 0)
  const levels = Array.isArray(state.value?.decorLevels) ? state.value.decorLevels : []
  return levels
    .filter((item: any) => Number(item?.level || 0) > currentLevel)
    .sort((a: any, b: any) => Number(a.level) - Number(b.level))
})
function clampAutoDecorBudgetInput(normalizeInteger = false) {
  const raw = String(autoDecorForm.budgetInput ?? '').trim()
  if (raw === '') {
    autoDecorForm.budgetInput = ''
    return
  }
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    if (normalizeInteger)
      autoDecorForm.budgetInput = currentGoldBalance.value !== null ? String(currentGoldBalance.value) : ''
    return
  }
  let clamped = normalizeInteger ? Math.floor(parsed) : parsed
  if (clamped < 0)
    clamped = 0
  if (currentGoldBalance.value !== null && clamped > currentGoldBalance.value)
    clamped = currentGoldBalance.value
  if (clamped !== parsed || typeof autoDecorForm.budgetInput !== 'string')
    autoDecorForm.budgetInput = String(Math.floor(clamped))
}
watch(currentGoldBalance, (nextBalance) => {
  if (!showAutoDecor.value)
    return
  if (String(autoDecorForm.budgetInput ?? '').trim() === '' && nextBalance !== null)
    autoDecorForm.budgetInput = String(nextBalance)
  else
    clampAutoDecorBudgetInput(true)
})
function openAutoDecorModal() {
  autoDecorError.value = ''
  const raw = String(autoDecorForm.budgetInput ?? '').trim()
  if (raw === '' && currentGoldBalance.value !== null)
    autoDecorForm.budgetInput = String(currentGoldBalance.value)
  else
    clampAutoDecorBudgetInput(true)
  showAutoDecor.value = true
}
async function runAutoDecorPlan() {
  if (busy.value || autoDecorLoading.value)
    return
  const version = accountGeneration
  autoDecorError.value = ''
  autoDecorLoading.value = true
  try {
    const onlyOwned = autoDecorForm.strategy === 'onlyOwned'
    const payload: Record<string, unknown> = {
      onlyOwned,
      allowDiamond: autoDecorForm.allowDiamond,
    }
    if (!onlyOwned) {
      clampAutoDecorBudgetInput(true)
      const budgetText = String(autoDecorForm.budgetInput ?? '').trim()
      if (budgetText !== '') {
        const parsedBudget = Number(budgetText)
        if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
          autoDecorError.value = '预算请输入非负整数'
          return
        }
        const maxGold = currentGoldBalance.value
        const finalBudget = maxGold !== null ? Math.min(Math.floor(parsedBudget), maxGold) : Math.floor(parsedBudget)
        autoDecorForm.budgetInput = String(finalBudget)
        payload.budget = finalBudget
      }
    }
    const targetText = String(autoDecorForm.targetLevel ?? '').trim()
    if (targetText !== '') {
      const parsedTarget = Number(targetText)
      if (Number.isFinite(parsedTarget) && parsedTarget > 0)
        payload.targetLevel = Math.floor(parsedTarget)
    }
    const result = await act('planAutoDecor', payload)
    if (version !== accountGeneration)
      return
    if (result?.autoDecorPlan)
      autoDecorPlan.value = result.autoDecorPlan
    else if (error.value)
      autoDecorError.value = error.value
  }
  finally {
    if (version === accountGeneration)
      autoDecorLoading.value = false
  }
}
function importAutoDecorToEditor() {
  const plan = autoDecorPlan.value
  if (!plan || !Array.isArray(plan.draftPlacements))
    return
  decorRoomRef.value?.applyDraftPlacements(plan.draftPlacements, { keepPreview: true })
  showAutoDecor.value = false
  toast.success('已导入到装修编辑器草稿，可自由微调后点击保存布局')
}
async function applyAutoDecorDirectly() {
  const plan = autoDecorPlan.value
  if (!plan?.layoutChange || busy.value)
    return
  const serverCosts = Array.isArray(plan.serverPreview?.costs) ? plan.serverPreview.costs : []
  const expectedCosts = serverCosts.map((c: any) => ({
    itemId: Number(c?.itemId || 0),
    amount: Math.abs(Number(c?.amount || 0)),
  }))
  const diamondCost = expectedCosts.reduce((sum: number, c: any) => (
    Number(c.itemId) === 1004 ? sum + c.amount : sum
  ), 0)
  const payload: Record<string, unknown> = {
    ...plan.layoutChange,
    expectedCosts,
  }
  if (diamondCost > 0) {
    if (typeof window !== 'undefined' && !window.confirm(`本次一键装修将消耗钻石 ×${diamondCost}，确认立即保存并购买吗？`))
      return
    payload.allowDiamond = true
  }
  const result = await act('saveLayout', payload)
  if (result) {
    showAutoDecor.value = false
    autoDecorPlan.value = null
    await reload()
  }
}
async function previewDecor(payload: any) {
  await act('previewLayout', payload)
}
async function saveDecor(payload: any) {
  const result = await act('saveLayout', payload)
  if (result)
    await reload()
}

function fmt(value: unknown): string {
  const n = Number(value || 0)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '0'
}
/** 菜谱名称后统一带等级，便于识别同名/近似菜谱档位。 */
function dishLabel(name: string, level: unknown): string {
  const lv = Number(level || 0)
  return name && lv > 0 ? `${name}（Lv.${lv}）` : name
}
function fmtSec(value: unknown): string {
  const n = Number(value || 0)
  if (!n)
    return '—'
  return new Date(n * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function fmtRemaining(seconds: unknown): string {
  const n = Math.max(0, Number(seconds || 0))
  if (n <= 0)
    return '可召回'
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = Math.floor(n % 60)
  if (h > 0)
    return `${h}时${String(m).padStart(2, '0')}分`
  return `${m}分${String(s).padStart(2, '0')}秒`
}
function dispatchRemaining(d: any): number {
  if (d.status !== 1)
    return 0
  const delta = Math.max(0, Math.floor((nowMs.value - Number(state.value?.fetchedAt || nowMs.value)) / 1000))
  return Math.max(0, Number(d.durationSec || 0) - Number(d.elapsedSec || 0) - delta)
}
function dispatchProgress(d: any): number {
  if (Number(d.status) === 2)
    return 100
  const total = Number(d.durationSec || 0)
  if (!total)
    return 0
  return Math.min(100, Math.max(0, Math.round((total - dispatchRemaining(d)) / total * 100)))
}
function dispatchTuition(d: any): { itemId: number, name: string, amount: number } | null {
  const t = d?.tuition
  const amount = Number(t?.amount || 0)
  const itemId = Number(t?.itemId || 0)
  if (itemId <= 0 || amount <= 0)
    return null
  return { itemId, name: String(t?.name || `道具 ${itemId}`), amount }
}
function dispatchBadgeText(d: any): string {
  if (dispatchTuition(d))
    return '待结算'
  if (Number(d.status) === 2)
    return '可召回'
  return '偷师中'
}
function dispatchStatusText(d: any): string {
  const tuition = dispatchTuition(d)
  if (Number(d.status) === 2 && tuition)
    return `待缴学费 ${tuition.name} ×${tuition.amount}`
  if (Number(d.status) === 2)
    return '已完成，待召回'
  return `剩余 ${fmtRemaining(dispatchRemaining(d))}`
}
function researchRemaining(recipe: any): number {
  if (recipe.status !== 4)
    return 0
  const end = Number(recipe.researchEndMs || 0)
  if (end > 0)
    return Math.max(0, Math.ceil((end - nowMs.value) / 1000))
  return Math.max(0, Number(recipe.researchRemainingSec || 0))
}
/** 研发总时长由服务端下发，缺失时不伪造分母。 */
function researchProgress(recipe: any): number {
  const total = Number(recipe.researchDurationMs || 0) / 1000
  if (!total)
    return 0
  return Math.min(100, Math.max(0, Math.round((total - researchRemaining(recipe)) / total * 100)))
}
function researchStatusText(recipe: any): string {
  const remaining = researchRemaining(recipe)
  return remaining > 0 ? `剩余 ${fmtRemaining(remaining)}` : '等待同步完成'
}
function itemIcon(id: unknown): string {
  return ITEM_ICONS[String(Number(id || 0))] || ''
}
function itemName(id: unknown): string {
  return ITEM_NAMES[String(Number(id || 0))] || `道具 ${Number(id || 0)}`
}
function friendInitial(friend: any): string {
  return String(friend?.name || '?').trim().slice(0, 1) || '?'
}
function markImageFailed(key: string) {
  failedImages[key] = true
}
</script>

<style scoped src="@/styles/overview.css"></style>

<template>
  <div class="page-stack restaurant-page">
    <!-- 顶栏菜单只在个人页面展示，概览页不显示顶栏 -->
    <PageTabs v-if="section === 'personal' && currentAccountId" :value="personalTab" @update:value="selectPersonalTab">
      <NTab v-for="tab in PERSONAL_TABS" :key="tab.key" :name="tab.key" :disabled="busy && tab.key !== personalTab">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看餐厅" icon="i-carbon-user-avatar" />

    <template v-else>
      <div v-if="!state && loading" class="rest-card rest-muted">正在进入餐厅场景并读取数据…</div>

      <div v-else-if="error && !state" class="rest-card rest-error">
        <div class="rest-error__title">餐厅数据读取失败</div>
        <div class="rest-error__text">{{ error }}</div>
        <NButton size="small" @click="reload">重试</NButton>
      </div>

      <div v-else-if="state && !state.exists" class="rest-card create-card">
        <div class="rest-kicker">还没有餐厅</div>
        <h2 class="create-card__title">开设我的餐厅</h2>
        <p class="rest-muted-text">需要先在 QQ 经典农场中解锁餐厅玩法；创建后即可在这里补货、研发菜谱、偷师、装修和雇佣员工。</p>
        <div class="create-form">
          <label>
            <span>餐厅名称</span>
            <input v-model="createForm.name" maxlength="20" placeholder="比如：泉畔食坊">
          </label>
          <label>
            <span>主菜系</span>
            <select v-model.number="createForm.cuisineId">
              <option v-for="cuisine in CUISINES" :key="cuisine.id" :value="cuisine.id">{{ cuisine.name }}</option>
            </select>
            <img class="rst-cuisine-logo rst-cuisine-logo--preview" :src="cuisineLogo(createForm.cuisineId)" alt="">
          </label>
          <label>
            <span>餐厅形象</span>
            <select v-model.number="createForm.avatar">
              <option :value="1">默认形象 1</option>
              <option :value="2">默认形象 2</option>
            </select>
          </label>
        </div>
        <NButton type="primary" :loading="busy" @click="submitCreate">开张</NButton>
        <div v-if="error" class="rest-inline-error">{{ error }}</div>
      </div>

      <template v-else-if="state">
        <div v-if="error" class="rest-alert rest-alert--error">
          <span>{{ error }}</span>
          <NButton size="tiny" @click="reload">重试</NButton>
        </div>
        <div v-if="notice" class="rest-alert rest-alert--ok">{{ notice }}</div>
        <div v-if="loading" class="rest-alert"><span class="rest-loading-dot" />正在刷新餐厅数据…</div>

        <!-- 概览 -->
        <template v-if="activeSection === 'overview'">
          <div class="overview-band">
            <div class="overview-grid">
              <!-- 账号与餐厅信息 -->
              <section class="ov-card ov-account">
                <div class="ov-account__head">
                  <div class="ov-avatar" :class="{ 'is-online': isOnline }">
                    <img v-if="avatar && avatar !== failedAvatar" :key="avatar" :src="avatar" alt="" @error="failedAvatar = avatar">
                    <span v-else class="i-carbon-user-avatar" />
                    <i class="ov-avatar__dot" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="ov-account__name-row">
                      <strong class="ov-account__name" :title="displayName">{{ displayName }}</strong>
                      <span class="ov-level">餐厅 Lv.{{ state.info.level }}</span>
                    </div>
                    <div class="ov-presence">
                      <span class="ov-presence__state" :class="isOnline ? 'is-online' : 'is-offline'">{{ isOnline ? '在线' : '离线' }}</span>
                      <span class="ov-presence__item"><span class="i-carbon-store" />{{ state.info.name }}</span>
                      <span class="ov-presence__item"><img class="rst-cuisine-logo" :src="cuisineLogo(state.cuisineId)" alt="">{{ state.cuisineName }}</span>
                      <span v-if="platformLabel" class="ov-presence__item">{{ platformLabel }}</span>
                    </div>
                  </div>
                  <NButton circle quaternary :loading="loading || busy" title="刷新餐厅" aria-label="刷新餐厅" @click="reload">
                    <template #icon><span class="i-carbon-renew" /></template>
                  </NButton>
                </div>

                <div class="ov-exp-stack">
                  <div class="ov-exp">
                    <div class="ov-exp__labels">
                      <span class="ov-exp__title">
                        <img src="/restaurant-assets/items/1104.png" alt="" class="ov-exp__icon">
                        餐厅等级 · Lv.{{ state.info.level }}
                      </span>
                      <span class="ov-exp__value">{{ restaurantLevelBar.valueText }}<b>{{ restaurantLevelBar.badgeText }}</b></span>
                    </div>
                    <div class="ov-exp__track">
                      <div
                        class="ov-exp__bar ov-exp__bar--level"
                        :class="{ 'ov-exp__bar--pending': !restaurantLevelBar.available }"
                        :style="{ width: restaurantLevelBar.available ? `${restaurantLevelBar.percent}%` : '100%' }"
                      />
                    </div>
                  </div>

                  <div class="ov-exp">
                    <div class="ov-exp__labels">
                      <span class="ov-exp__title">
                        <img src="/restaurant-assets/ui/icon-score.png" alt="" class="ov-exp__icon">
                        装修评分 · Lv.{{ state.decor.level }}
                      </span>
                      <span class="ov-exp__value">{{ fmt(state.decor.score) }} / {{ fmt(state.decor.nextLevelScore) }}<b>{{ decorPercent }}%</b></span>
                    </div>
                    <div class="ov-exp__track">
                      <div class="ov-exp__bar ov-exp__bar--decor" :style="{ width: `${decorPercent}%` }" />
                    </div>
                  </div>
                </div>

                <div v-if="overviewForecast" class="ov-forecast-strip">
                  <span v-if="overviewForecast.coinPerHour > 0" class="ov-forecast-chip">
                    <img src="/restaurant-assets/items/1034.png" alt="">
                    +{{ fmt(overviewForecast.coinPerHour) }}/时
                  </span>
                  <span v-if="overviewForecast.expPerHour > 0" class="ov-forecast-chip">
                    <img src="/restaurant-assets/items/1104.png" alt="">
                    +{{ fmt(overviewForecast.expPerHour) }}/时
                  </span>
                  <span v-if="overviewForecast.ordersPerHour > 0" class="ov-forecast-chip">
                    <span class="i-carbon-receipt" />
                    {{ fmt(overviewForecast.ordersPerHour) }} 单/时
                  </span>
                  <span v-if="overviewForecast.sellOutAtMs > 0" class="ov-forecast-chip ov-forecast-chip--muted">
                    <span class="i-carbon-time" />
                    预计售罄 {{ new Date(overviewForecast.sellOutAtMs).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}
                  </span>
                </div>

                <div class="ov-account__foot">
                  <span>{{ restaurantLevelBar.subText }}</span>
                  <span>{{ state.info.createdAtMs ? `开店时间 ${new Date(state.info.createdAtMs).toLocaleDateString('zh-CN')}` : '餐厅经营中' }} · 距下一装修档还需 {{ fmt(Math.max(0, state.decor.nextLevelScore - state.decor.score)) }} 评分</span>
                </div>
              </section>

              <!-- 餐厅资产：两列两行货币总览 -->
              <section class="ov-card">
                <h3 class="ov-card__title"><img class="ov-card__icon" src="/restaurant-assets/items/1034.png" alt="">货币总览</h3>
                <div class="ov-tiles">
                  <div v-for="item in assetTiles" :key="item.id" class="ov-tile">
                    <span class="ov-tile__label">
                      <img v-if="!failedImages[`asset-${item.id}`]" class="ov-tile__img" :src="item.icon" :alt="item.name" @error="failedImages[`asset-${item.id}`] = true">
                      <span v-else class="ov-tile__emoji">{{ item.emoji }}</span>
                      {{ item.name }}
                    </span>
                    <strong class="ov-tile__value" :title="item.display">{{ item.display }}</strong>
                  </div>
                </div>
              </section>

              <!-- 经营速览 -->
              <section class="ov-card">
                <h3 class="ov-card__title">经营速览</h3>
                <div class="ov-tiles">
                  <div v-for="item in overviewStats" :key="item.key" class="ov-tile ov-tile--rich" :class="`ov-tile--${item.tone}`" :title="item.title || undefined">
                    <span class="ov-tile__label">
                      <span class="ov-tile__badge"><i :class="item.icon" aria-hidden="true" /></span>
                      {{ item.label }}
                    </span>
                    <strong class="ov-tile__value tabular-nums">{{ item.value }}</strong>
                    <span v-if="item.sub" class="ov-tile__sub">{{ item.sub }}</span>
                  </div>
                </div>
              </section>
            </div>
          </div>

          <!-- 偷师进行中 -->
          <section v-if="activeDispatches.length" class="rest-card study-banner">
                <div
                  v-for="d in activeDispatches"
                  :key="d.dispatchId"
                  class="study-banner__item"
                  :class="{
                    'study-banner__item--tuition': !!dispatchTuition(d),
                    'study-banner__item--ready': !dispatchTuition(d) && Number(d.status) === 2,
                  }"
                >
                  <div class="study-banner__main">
                    <div class="study-banner__thumb">
                      <img
                        v-if="d.dish?.icon && !failedImages[`study-${d.recipeId}`]"
                        class="study-banner__img"
                        :src="d.dish.icon"
                        :alt="d.dish.name"
                        @error="markImageFailed(`study-${d.recipeId}`)"
                      >
                      <span v-else class="i-carbon-restaurant study-banner__fallback" aria-hidden="true" />
                    </div>
                    <div class="study-banner__info">
                      <div class="study-banner__top">
                        <span class="study-banner__badge">
                          <span v-if="dispatchTuition(d)" class="i-carbon-warning-alt" aria-hidden="true" />
                          <span v-else-if="Number(d.status) === 2" class="i-carbon-checkmark-outline" aria-hidden="true" />
                          <span v-else class="i-carbon-education" aria-hidden="true" />
                          <span>{{ dispatchBadgeText(d) }}</span>
                        </span>
                        <span class="study-banner__status" :title="dispatchStatusText(d)">
                          <span v-if="Number(d.status) === 1" class="i-carbon-time study-banner__status-icon" aria-hidden="true" />
                          <span class="study-banner__status-text">{{ dispatchStatusText(d) }}</span>
                        </span>
                      </div>
                      <div class="study-banner__target">
                        <strong class="study-banner__dish" :title="d.dish.name">{{ d.dish.name }}</strong>
                        <span class="study-banner__host" :title="`在 ${d.hostName} 的餐厅`">
                          <span class="i-carbon-store study-banner__host-icon" aria-hidden="true" />
                          <span class="study-banner__host-name">{{ d.hostName }}</span>
                        </span>
                      </div>
                      <div class="study-banner__meta">
                        <span class="recipe-level-chip">Lv.{{ d.dish.level || 1 }}</span>
                        <span class="study-banner__cuisine" :title="d.dish.cuisineName">{{ d.dish.cuisineName }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="study-banner__foot">
                    <div class="study-banner__progress">
                      <div class="study-banner__progress-meta">
                        <span class="study-banner__mastery">熟练度 {{ d.pendingMastery ?? 0 }}/{{ d.targetMastery ?? 0 }}</span>
                        <span class="study-banner__pct">{{ dispatchProgress(d) }}%</span>
                      </div>
                      <div class="study-banner__track" role="progressbar" aria-label="偷师进度" :aria-valuenow="dispatchProgress(d)" aria-valuemin="0" aria-valuemax="100">
                        <div class="study-banner__fill" :style="{ width: `${dispatchProgress(d)}%` }" />
                      </div>
                    </div>
                    <div class="study-banner__actions">
                      <BaseButton
                        :variant="dispatchTuition(d) || Number(d.status) === 2 ? 'primary' : 'secondary'"
                        size="sm"
                        class="!h-7 !px-2.5 text-xs study-banner__primary-btn"
                        :class="{ 'study-banner__primary-btn--recall': !dispatchTuition(d) && Number(d.status) !== 2 }"
                        :loading="busy"
                        @click="recallStudy(d)"
                      >
                        {{ dispatchTuition(d) ? '缴学费结算' : '召回' }}
                      </BaseButton>
                      <BaseButton
                        variant="ghost"
                        size="sm"
                        class="!h-7 !px-2 text-xs study-banner__detail-btn"
                        @click="detailDish = d.dish"
                      >
                        查看
                      </BaseButton>
                    </div>
                  </div>
                </div>
              </section>

          <!-- 研发横幅：概览页与偷师横幅并列展示服务端进行中的菜谱研发 -->
          <section v-if="researchingRecipes.length" class="rest-card study-banner">
                <div
                  v-for="recipe in researchingRecipes"
                  :key="recipe.recipeId"
                  class="study-banner__item"
                >
                  <div class="study-banner__main">
                    <div class="study-banner__thumb">
                      <img
                        v-if="recipe.icon && !failedImages[`research-${recipe.recipeId}`]"
                        class="study-banner__img"
                        :src="recipe.icon"
                        :alt="recipe.name"
                        @error="markImageFailed(`research-${recipe.recipeId}`)"
                      >
                      <span v-else class="i-carbon-restaurant study-banner__fallback" aria-hidden="true" />
                    </div>
                    <div class="study-banner__info">
                      <div class="study-banner__top">
                        <span class="study-banner__badge">
                          <span class="i-carbon-time" aria-hidden="true" />
                          <span>研发中</span>
                        </span>
                        <span class="study-banner__status" :title="researchStatusText(recipe)">
                          <span class="i-carbon-time study-banner__status-icon" aria-hidden="true" />
                          <span class="study-banner__status-text">{{ researchStatusText(recipe) }}</span>
                        </span>
                      </div>
                      <div class="study-banner__target">
                        <strong class="study-banner__dish" :title="recipe.name">{{ recipe.name }}</strong>
                      </div>
                      <div class="study-banner__meta">
                        <span class="recipe-level-chip">Lv.{{ recipe.level || 1 }}</span>
                        <span class="study-banner__cuisine" :title="recipe.cuisineName">{{ recipe.cuisineName }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="study-banner__foot">
                    <div class="study-banner__progress">
                      <div class="study-banner__progress-meta">
                        <span class="study-banner__mastery">研发进度</span>
                        <span class="study-banner__pct">{{ researchProgress(recipe) }}%</span>
                      </div>
                      <div class="study-banner__track" role="progressbar" aria-label="研发进度" :aria-valuenow="researchProgress(recipe)" aria-valuemin="0" aria-valuemax="100">
                        <div class="study-banner__fill" :style="{ width: `${researchProgress(recipe)}%` }" />
                      </div>
                    </div>
                    <div class="study-banner__actions">
                      <BaseButton
                        variant="ghost"
                        size="sm"
                        class="!h-7 !px-2 text-xs study-banner__detail-btn"
                        @click="detailDish = recipe"
                      >
                        查看
                      </BaseButton>
                    </div>
                  </div>
                </div>
              </section>

          <div class="flex flex-1 flex-col items-stretch gap-6 md:flex-row">
            <!-- 餐厅运行日志 -->
            <RunLogCard default-module="restaurant" />

            <div class="min-w-0 flex flex-col gap-6 md:w-1/4">
              <section class="farm-card rounded-2xl p-5">
                <h3 class="mb-3 flex items-center gap-2 text-lg font-display font-medium">
                  <span class="i-carbon-task" aria-hidden="true" /> <span>待处理</span>
                </h3>
                <div class="grid grid-cols-2 gap-2">
                  <div v-for="item in overviewTodo" :key="item.label" class="rest-todo" :class="{ 'rest-todo--zero': !item.value }">
                    <div class="rest-todo__head">
                      <span class="rest-todo__icon" :class="item.icon" />
                      <span class="rest-muted-text">{{ item.label }}</span>
                    </div>
                    <b>{{ item.value }}</b>
                  </div>
                </div>
                <div class="rest-actions rest-actions--todo">
                  <NButton size="small" type="primary" :loading="busy" :disabled="!lowStockSlots.length" @click="act('restock', { all: true })">一键补货</NButton>
                  <NButton size="small" :loading="busy" @click="act('cleanTrash', { gid: '' })">清理自家垃圾</NButton>
                </div>
              </section>

              <section class="rest-card">
                <h3 class="rest-card__title">库存预警 <small v-if="lowStockSlots.length">{{ lowStockSlots.length }} 个槽位待补货</small></h3>
                <div v-if="!lowStockSlots.length" class="rest-empty">菜品库存充足，暂时不需要补货</div>
                <div v-for="slot in lowStockSlots" :key="slot.slotId" class="rest-row">
                  <div class="rest-row__dish">
                    <img class="dish-icon" :src="slot.dishIcon" :alt="slot.dishName" @error="markImageFailed(`slot-${slot.slotId}`)">
                    <div>
                      <b class="rest-dish-name">{{ slot.dishName }}<span v-if="Number(slot.dishLevel) > 0" class="recipe-level-chip">Lv.{{ slot.dishLevel }}</span></b>
                      <div class="rest-muted-text">库存 {{ slot.stock }} / {{ slot.maxStock }}</div>
                    </div>
                  </div>
                  <NButton size="tiny" :loading="busy" @click="act('restock', { slotId: slot.slotId })">补满</NButton>
                </div>
              </section>

              <section class="rest-card">
                <h3 class="rest-card__title">
                  当前订单
                  <small><span class="rest-tag" :class="orderDisplay.badgeClass">{{ orderDisplay.badgeText }}</span></small>
                </h3>
                <div v-if="!state.orders.length" class="rest-empty rest-empty--icon rest-empty--stack">
                  <div class="rest-empty__main">
                    <span :class="orderDisplay.emptyIcon" aria-hidden="true" />
                    <span>{{ orderDisplay.emptyTitle }}</span>
                  </div>
                  <div v-if="orderDisplay.emptyDesc" class="rest-muted-text rest-empty__desc">{{ orderDisplay.emptyDesc }}</div>
                </div>
                <div v-for="order in state.orders" :key="`${order.orderId}:${order.tableId}`" class="rest-row">
                  <div class="rest-row__dish">
                    <img v-if="order.mainDishIcon" class="dish-icon dish-icon--sm" :src="order.mainDishIcon" :alt="order.mainDishName">
                    <div>
                      <b>订单 #{{ order.orderId }} · 桌号 {{ order.tableId }}</b>
                      <div class="rest-muted-text rest-dish-name">
                        <span class="rest-dish-name">{{ order.mainDishName }}<span v-if="Number(order.mainDishLevel) > 0" class="recipe-level-chip">Lv.{{ order.mainDishLevel }}</span></span>
                        +
                        <span class="rest-dish-name">{{ order.sideDishName }}<span v-if="Number(order.sideDishLevel) > 0" class="recipe-level-chip">Lv.{{ order.sideDishLevel }}</span></span>
                      </div>
                    </div>
                  </div>
                  <span class="rest-tag">{{ order.remainingSec > 0 ? `剩余 ${order.remainingSec} 秒` : '已完成' }}</span>
                </div>
                <div v-if="lastOfflineSettlement" class="ov-settlement">
                  <div class="ov-settlement__head">
                    <span class="ov-settlement__label">
                      <span class="i-carbon-recently-viewed" aria-hidden="true" />
                      最近离线结算
                    </span>
                    <span class="ov-settlement__meta tabular-nums">
                      {{ formatSettlementClock(lastOfflineSettlement.settledAtMs) }}<template v-if="formatOfflineDuration(lastOfflineSettlement.offlineSeconds)"> · 离线 {{ formatOfflineDuration(lastOfflineSettlement.offlineSeconds) }}</template>
                    </span>
                  </div>
                  <div class="ov-settlement__stats tabular-nums">
                    <span>主菜 {{ fmt(lastOfflineSettlement.mainSoldCount) }} 份</span>
                    <span>配餐 {{ fmt(lastOfflineSettlement.sideSoldCount) }} 份</span>
                    <span>金币 +{{ fmt(lastOfflineSettlement.coin) }}</span>
                    <span>经验 +{{ fmt(lastOfflineSettlement.exp) }}</span>
                  </div>
                </div>
              </section>
            </div>
          </div>

        </template>

        <!-- 活动页：活动卡片入口，点击进入开业大吉 / 爆单计划详情 -->
        <template v-else-if="activeSection === 'activity'">
          <div v-if="state.activityError" class="rest-alert rest-alert--error">
            <span>活动数据读取失败：{{ state.activityError }}</span>
            <NButton size="tiny" :loading="loading || busy" @click="reload">重试</NButton>
          </div>

          <div class="rest-activity-grid">
            <RouterLink
              v-for="item in restaurantActivities"
              :key="item.key"
              :to="item.path"
              class="rest-activity-entry"
              :class="{ 'rest-activity-entry--inactive': !item.activity }"
            >
              <span class="rest-activity-entry__topline">
                <span class="rest-activity-entry__icon"><span :class="item.icon" /></span>
                <span class="rest-activity-entry__status" :class="{ 'is-active': !!item.activity, 'is-claimable': item.claimable > 0 }">
                  {{ item.claimable > 0 ? `可领 ${item.claimable} 项` : item.activity ? '进行中' : '未开启' }}
                </span>
              </span>
              <strong class="rest-activity-entry__name">{{ item.name }}</strong>
              <span class="rest-activity-entry__desc">{{ item.desc }}</span>
              <span class="rest-activity-entry__period"><span class="i-carbon-time" />活动时间：{{ formatActivityPeriod(item.activity) }}</span>
              <span class="rest-activity-entry__footer">
                <span>{{ item.activity ? '查看详情' : '进入活动' }}</span>
                <span class="i-carbon-arrow-right" />
              </span>
            </RouterLink>
          </div>
          <div v-if="!opening && !battlePass && !loading" class="rest-empty">当前没有进行中的餐厅活动</div>
        </template>

        <!-- 开业大吉详情：从活动卡片进入，按星点 / 天数左右切换栏目 -->
        <template v-else-if="activeSection === 'opening'">
          <div v-if="state.activityError" class="rest-alert rest-alert--error">
            <span>活动数据读取失败：{{ state.activityError }}</span>
            <NButton size="tiny" :loading="loading || busy" @click="reload">重试</NButton>
          </div>
          <div class="rest-activity-detail__head">
            <RouterLink to="/restaurant/activity" class="rest-activity-back">
              <span class="i-carbon-arrow-left" />活动
            </RouterLink>
            <div class="rest-activity-detail__title">
              <span class="rest-kicker">餐厅活动</span>
              <h2><span class="i-carbon-gift" />{{ opening?.title || '开业大吉' }}</h2>
              <span class="rest-muted-text">活动时间：{{ formatActivityPeriod(opening) }}</span>
            </div>
            <NButton circle quaternary :loading="loading || busy" title="刷新活动" aria-label="刷新活动" @click="reload">
              <template #icon><span class="i-carbon-renew" /></template>
            </NButton>
          </div>
          <section v-if="opening" class="rest-card activity-card">
            <section class="activity-detail__body">
              <div v-if="openingColumns.length > 1" class="activity-columns">
                <button type="button" class="activity-columns__arrow" :disabled="activeOpeningColumn === openingColumns[0]" @click="stepOpeningColumn(-1)">‹</button>
                <div ref="openingTabsEl" class="activity-columns__strip">
                  <button
                    v-for="col in openingColumns"
                    :key="col.key"
                    type="button"
                    class="activity-columns__tab"
                    :class="{ 'activity-columns__tab--active': activeOpeningColumn?.key === col.key }"
                    @click="openingColumn = col.key"
                  >{{ col.label }}<small v-if="col.claimable">可领 {{ col.claimable }}</small></button>
                </div>
                <button type="button" class="activity-columns__arrow" :disabled="activeOpeningColumn === openingColumns[openingColumns.length - 1]" @click="stepOpeningColumn(1)">›</button>
              </div>
              <template v-if="activeOpeningColumn?.key === 'tiers'">
                <div class="rest-card__head">
                  <div>
                    <div class="rest-kicker">餐厅七日签到 · 星点奖励</div>
                    <h3 class="rest-card__title">星点 {{ fmt(opening.tierPoints) }}/{{ fmt(openingTierMax) }}</h3>
                  </div>
                  <NButton size="small" type="primary" :loading="busy" :disabled="!opening.claimableTaskCount && !opening.claimableTierCount" @click="claimOpeningAll">一键领取</NButton>
                </div>
                <div class="activity-progress"><div :style="{ width: `${openingStarPercent}%` }" /></div>
                <div v-if="opening.tiers.length" class="opening-tiers">
                  <div v-for="tier in opening.tiers" :key="tier.tierId" class="opening-tier" :class="{ 'opening-tier--claimed': tier.claimed, 'opening-tier--ready': tier.canClaim }">
                    <span class="opening-tier__icon">{{ tier.claimed ? '✅' : '🎁' }}</span>
                    <b>{{ fmt(tier.threshold) }} 星</b>
                    <div class="task-row__rewards">
                      <span v-for="r in tier.rewards" :key="`${tier.tierId}:${r.itemId}`" class="reward-chip">
                        <img v-if="itemIcon(r.itemId) && !failedImages[`item-${r.itemId}`]" :src="itemIcon(r.itemId)" :alt="r.name" @error="failedImages[`item-${r.itemId}`] = true">
                        {{ r.name }}×{{ fmt(r.amount) }}
                      </span>
                    </div>
                    <NButton v-if="tier.canClaim" size="tiny" type="primary" :loading="busy" @click="claimOpeningTier(tier)">领取</NButton>
                    <span v-else class="rest-tag" :class="{ 'rest-tag--muted': !tier.claimed }">{{ tier.claimed ? '已领取' : (tier.locked ? '未达成' : '待达成') }}</span>
                  </div>
                </div>
                <div v-else class="rest-empty">暂无可展示的星点档位奖励</div>
              </template>
              <template v-else>
                <div class="rest-card__head">
                  <div>
                    <div class="rest-kicker">开业大吉 · {{ activeOpeningColumn?.label }}任务</div>
                    <h3 class="rest-card__title">当日任务 <small>{{ openingColumnTasks.length }} 项</small></h3>
                  </div>
                  <NButton v-if="openingColumnTasks.some((t: any) => t.canClaim)" size="small" type="primary" :loading="busy" @click="claimOpeningAll">一键领取</NButton>
                </div>
                <div v-if="!openingColumnTasks.length" class="rest-empty">当日暂无可展示的任务</div>
                <div v-else class="task-list">
                  <div v-for="task in openingColumnTasks" :key="task.taskId" class="task-row">
                    <div class="task-row__main">
                      <b>{{ task.desc || `任务 #${task.taskId}` }}</b>
                      <div class="task-row__progress">
                        <div class="decor-progress__bar"><div :style="{ width: `${Math.min(100, task.target ? task.progress / task.target * 100 : 0)}%` }" /></div>
                        <span>{{ fmt(task.progress) }}/{{ fmt(task.target) }}</span>
                      </div>
                    </div>
                    <div class="task-row__rewards">
                      <span v-for="r in task.rewards" :key="`o-${task.taskId}:${r.itemId}`" class="reward-chip">
                        <img v-if="itemIcon(r.itemId) && !failedImages[`item-${r.itemId}`]" :src="itemIcon(r.itemId)" :alt="r.name" @error="failedImages[`item-${r.itemId}`] = true">
                        {{ r.name }}×{{ fmt(r.amount) }}
                      </span>
                    </div>
                    <NButton v-if="task.canClaim" size="small" type="primary" :loading="busy" @click="claimOpeningTask(task)">领取</NButton>
                    <span v-else-if="task.claimed" class="rest-tag rest-tag--muted">已领取</span>
                    <span v-else class="rest-tag rest-tag--muted">{{ task.locked ? '未解锁' : '进行中' }}</span>
                  </div>
                </div>
              </template>
            </section>
          </section>
          <div v-else-if="!loading" class="rest-card rest-empty">当前没有进行中的开业大吉活动</div>
        </template>

        <!-- 爆单计划详情：从活动卡片进入，按免费 / 进阶左右切换栏目 -->
        <template v-else-if="activeSection === 'battlePass'">
          <div v-if="state.activityError" class="rest-alert rest-alert--error">
            <span>活动数据读取失败：{{ state.activityError }}</span>
            <NButton size="tiny" :loading="loading || busy" @click="reload">重试</NButton>
          </div>
          <div class="rest-activity-detail__head">
            <RouterLink to="/restaurant/activity" class="rest-activity-back">
              <span class="i-carbon-arrow-left" />活动
            </RouterLink>
            <div class="rest-activity-detail__title">
              <span class="rest-kicker">餐厅活动</span>
              <h2><span class="i-carbon-growth" />{{ battlePass?.title || '爆单计划' }}</h2>
              <span class="rest-muted-text">活动时间：{{ formatActivityPeriod(battlePass) }}</span>
            </div>
            <NButton circle quaternary :loading="loading || busy" title="刷新活动" aria-label="刷新活动" @click="reload">
              <template #icon><span class="i-carbon-renew" /></template>
            </NButton>
          </div>
          <section v-if="battlePass" class="rest-card activity-card battle-pass-card">
            <section class="activity-detail__body">
              <div v-if="battlePassColumns.length > 1" class="activity-columns">
                <button type="button" class="activity-columns__arrow" :disabled="activeBattlePassColumn === battlePassColumns[0]" @click="stepBattlePassColumn(-1)">‹</button>
                <div ref="battlePassTabsEl" class="activity-columns__strip">
                  <button
                    v-for="col in battlePassColumns"
                    :key="col.key"
                    type="button"
                    class="activity-columns__tab"
                    :class="{ 'activity-columns__tab--active': activeBattlePassColumn?.key === col.key }"
                    @click="battlePassColumn = col.key"
                  >{{ col.label }}<small v-if="col.claimable">可领 {{ col.claimable }}</small></button>
                </div>
                <button type="button" class="activity-columns__arrow" :disabled="activeBattlePassColumn === battlePassColumns[battlePassColumns.length - 1]" @click="stepBattlePassColumn(1)">›</button>
              </div>
              <div class="rest-card__head">
                <div>
                  <div class="rest-kicker">餐厅成长基金 · {{ activeBattlePassColumn?.label }}</div>
                  <h3 class="rest-card__title">Lv.{{ battlePass.level }} · {{ battleScoreText }} 积分</h3>
                </div>
                <NButton size="small" type="primary" :loading="busy" :disabled="!battlePass.claimableCount" @click="claimBattlePassAll">一键领取</NButton>
              </div>
              <div class="activity-progress"><div :style="{ width: `${battleScorePercent}%` }" /></div>
              <div class="rest-muted-text">当前积分 {{ fmt(battlePass.score) }}{{ battlePass.scoreItemName ? ` · 积分道具：${battlePass.scoreItemName}` : '' }}{{ battlePass.unlocked ? ' · 已解锁进阶奖励' : ' · 进阶奖励未解锁' }}</div>
              <div v-if="!battlePassColumnTiers.length" class="rest-empty">暂无可展示的{{ activeBattlePassColumn?.label || '爆单计划' }}奖励</div>
              <div v-else class="bp-tier-grid">
                <div v-for="tier in battlePassColumnTiers" :key="`${tier.groupId}:${tier.tierId}`" class="bp-tier" :class="{ 'bp-tier--ready': tier.canClaim, 'bp-tier--claimed': tier.freeClaimed && (tier.paidClaimed || !battlePass.unlocked) }">
                  <div class="bp-tier__head">
                    <b>Lv.{{ tier.tierId }}</b>
                    <span v-if="tier.canClaim" class="rest-tag rest-tag--warn">可领取</span>
                    <span v-else-if="tier.freeClaimed || tier.paidClaimed" class="rest-tag rest-tag--muted">已领取</span>
                    <span v-else class="rest-tag rest-tag--muted">未达成</span>
                  </div>
                  <div class="bp-tier__row">
                    <span class="bp-tier__label">免费</span>
                    <div class="task-row__rewards">
                      <span v-for="r in tier.freeRewards" :key="`bf-${tier.tierId}:${r.itemId}`" class="reward-chip">
                        <img v-if="itemIcon(r.itemId) && !failedImages[`item-${r.itemId}`]" :src="itemIcon(r.itemId)" :alt="r.name" @error="failedImages[`item-${r.itemId}`] = true">
                        {{ r.name }}×{{ fmt(r.amount) }}
                      </span>
                      <span v-if="!tier.freeRewards.length" class="rest-muted-text">—</span>
                    </div>
                    <span v-if="tier.freeClaimed" class="rest-muted-text">已领</span>
                  </div>
                  <div class="bp-tier__row">
                    <span class="bp-tier__label bp-tier__label--paid">进阶</span>
                    <div class="task-row__rewards">
                      <span v-for="r in tier.paidRewards" :key="`bp-${tier.tierId}:${r.itemId}`" class="reward-chip">
                        <img v-if="itemIcon(r.itemId) && !failedImages[`item-${r.itemId}`]" :src="itemIcon(r.itemId)" :alt="r.name" @error="failedImages[`item-${r.itemId}`] = true">
                        {{ r.name }}×{{ fmt(r.amount) }}
                      </span>
                      <span v-if="!tier.paidRewards.length" class="rest-muted-text">—</span>
                    </div>
                    <span v-if="tier.paidClaimed" class="rest-muted-text">已领</span>
                    <span v-else-if="!battlePass.unlocked" class="rest-muted-text">未解锁</span>
                  </div>
                  <NButton v-if="tier.canClaim" size="small" type="primary" :loading="busy" @click="claimBattlePass(tier)">领取</NButton>
                </div>
              </div>
            </section>
          </section>
          <div v-else-if="!loading" class="rest-card rest-empty">当前没有进行中的爆单计划活动</div>
        </template>

        <!-- 任务：成长任务 / 每日任务列表与领取 -->
        <template v-else-if="activeSection === 'tasks'">
          <RestaurantTaskPanel @changed="reload" />
        </template>

        <!-- 我的任务：与牧场个人页「我的任务」一致，每日礼包与任务 / 成长任务 -->
        <template v-else-if="activeSection === 'myTasks'">
          <RestaurantTaskPanel @changed="reload" />
        </template>

        <!-- 个人 -->
        <template v-else-if="activeSection === 'personal'">
          <section class="rest-card self-scene-card">
            <div class="rest-card__head">
              <div>
                <h3 class="rest-card__title">我的餐厅实景</h3>
                <p class="rest-card__sub">实时呈现自家装修、厨师做菜、服务员上菜与顾客就餐动态</p>
              </div>
              <div class="rest-actions">
                <BaseButton variant="ghost" size="sm" :loading="loading" :disabled="busy" @click="reload">
                  刷新
                </BaseButton>
                <BaseButton variant="secondary" size="sm" to="/restaurant/decor">
                  去装修
                </BaseButton>
                <BaseButton
                  v-if="(state.social?.trashes?.length || 0) > 0"
                  variant="secondary"
                  size="sm"
                  :loading="busy"
                  :disabled="busy"
                  @click="act('cleanTrash', { gid: '' })"
                >
                  <img src="/restaurant-assets/ui/icon-clean.png" alt="" class="btn-icon">清理垃圾（{{ state.social?.trashes?.length || 0 }}）
                </BaseButton>
              </div>
            </div>
            <div class="self-scene-layout">
              <div class="self-scene-layout__scene">
                <div class="self-scene-stage-wrap">
                  <RestaurantSceneCanvas
                    class="rst-scene-stage--self"
                    mode="self"
                    :visit="selfSceneVisit"
                    :hud-buffs="selfHudBuffs"
                    :loading="loading"
                    :cleaning-busy="busy"
                    @clean-trash="act('cleanTrash', { gid: '' })"
                    @refresh="reload"
                  />
                </div>
              </div>

              <div class="self-scene-layout__panel">
                <div class="self-career-block">
                  <div class="self-career-block__head">
                    <div class="self-career-block__title-wrap">
                      <span class="self-career-block__title-icon" aria-hidden="true">
                        <span class="i-carbon-chart-bar" />
                      </span>
                      <h4 class="self-career-block__title">餐厅生涯</h4>
                    </div>
                    <BaseButton variant="ghost" size="sm" :loading="liveCareerLoading" title="刷新餐厅生涯" @click="loadLiveCareer">刷新</BaseButton>
                  </div>
                  <div v-if="liveCareerError" class="rest-inline-error">生涯读取失败：{{ liveCareerError }}</div>
                  <div v-else-if="!career" class="rest-empty !py-3">生涯信息待同步</div>
                  <template v-else>
                    <div class="career-grid">
                      <div class="career-stat career-stat--amber">
                        <div class="career-stat__icon">
                          <span class="i-carbon-store" aria-hidden="true" />
                        </div>
                        <div class="career-stat__body">
                          <div class="career-stat__head">
                            <span class="career-stat__label">餐馆名称</span>
                            <button type="button" class="career-rename-btn" title="编辑餐厅名" @click="openRenameDialog">
                              <span class="i-carbon-edit" aria-hidden="true" />编辑
                            </button>
                          </div>
                          <strong class="career-stat__value" :title="career.name || state.info.name">{{ career.name || state.info.name }}</strong>
                          <span class="career-stat__sub">{{ state.info.createdAtMs ? `开店 ${new Date(state.info.createdAtMs).toLocaleDateString('zh-CN')}` : '营业中' }}</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--sky">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/items/1104.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">餐厅等级 / 经验</span>
                          <strong class="career-stat__value">Lv.{{ career.level || state.info.level }}</strong>
                          <span class="career-stat__sub">累计经验 {{ fmt(career.exp || state.info.exp) }}</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--orange">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/ui/tab-main.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">当前菜系</span>
                          <strong class="career-stat__value">{{ cuisineName(career.cuisineId || state.cuisineId) }}</strong>
                          <span class="career-stat__sub">招牌主菜系</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--emerald">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/ui/icon-score.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">装潢等级 / 评分</span>
                          <strong class="career-stat__value">Lv.{{ career.decorLevel || state.decor.level || 0 }}</strong>
                          <span class="career-stat__sub">评分 {{ fmt(career.decorScore || state.decor.score) }}</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--gold">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/items/80041.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">累计售出</span>
                          <strong class="career-stat__value">{{ fmt(career.totalSold) }} <small>份</small></strong>
                          <span class="career-stat__sub">历史总出餐量</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--teal">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/ui/tab-side.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">主餐 / 配餐售出</span>
                          <strong class="career-stat__value">{{ fmt(career.totalMainSold) }} / {{ fmt(career.totalSideSold) }}</strong>
                          <span class="career-stat__sub">主菜 {{ fmt(career.totalMainSold) }} · 配餐 {{ fmt(career.totalSideSold) }}</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--violet">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/ui/icon-eat.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">蹭饭次数</span>
                          <strong class="career-stat__value">{{ fmt(career.freeloadCount) }} <small>次</small></strong>
                          <span class="career-stat__sub">串门品尝记录</span>
                        </div>
                      </div>

                      <div class="career-stat career-stat--rose">
                        <div class="career-stat__icon">
                          <img src="/restaurant-assets/items/6022.png" alt="" aria-hidden="true">
                        </div>
                        <div class="career-stat__body">
                          <span class="career-stat__label">收到鲜花</span>
                          <strong class="career-stat__value">{{ fmt(career.receivedFlowerCount) }} <small>朵</small></strong>
                          <span class="career-stat__sub">好友赠礼人气</span>
                        </div>
                      </div>
                    </div>
                  </template>
                </div>

                <div
                  v-if="state.hostTuition?.cap"
                  class="career-tuition-card"
                  :class="{
                    'career-tuition-card--done': tuitionPercent(state.hostTuition.earned?.amount, state.hostTuition.cap.amount) >= 100,
                  }"
                >
                  <div class="career-tuition-card__head">
                    <div class="career-tuition-card__heading">
                      <span class="career-tuition-card__icon" aria-hidden="true">
                        <span class="i-carbon-education" />
                      </span>
                      <div class="career-tuition-card__title-group">
                        <span class="career-tuition-card__title">今日偷师收益</span>
                        <span class="career-tuition-card__sub">今日已得 / 上限</span>
                      </div>
                    </div>
                    <span class="career-tuition-card__pct tabular-nums">{{ tuitionPercent(state.hostTuition.earned?.amount, state.hostTuition.cap.amount) }}%</span>
                  </div>
                  <div
                    class="career-tuition-card__val tabular-nums"
                    :title="`${fmt(state.hostTuition.earned?.amount || 0)} / ${fmt(state.hostTuition.cap.amount)} ${state.hostTuition.cap.name || ''}`"
                  >
                    <strong class="career-tuition-card__earned">{{ fmt(state.hostTuition.earned?.amount || 0) }}</strong>
                    <span class="career-tuition-card__cap">/ {{ fmt(state.hostTuition.cap.amount) }} {{ state.hostTuition.cap.name }}</span>
                  </div>
                  <div class="career-tuition-card__bar">
                    <div class="career-tuition-card__track">
                      <div
                        class="career-tuition-card__fill"
                        :style="{ width: `${tuitionPercent(state.hostTuition.earned?.amount, state.hostTuition.cap.amount)}%` }"
                      />
                    </div>
                  </div>
                  <div v-if="(state.hostTuition.earned?.amount || 0) <= 0" class="career-tuition-card__hint">
                    今日暂未收到偷师学费
                  </div>
                </div>

                <div v-if="selfSceneSummary" class="self-dish-panel">
                  <div class="self-dish-panel__head">
                    <div class="self-dish-panel__title">
                      <span class="self-dish-panel__title-icon">
                        <span class="i-carbon-restaurant" aria-hidden="true" />
                      </span>
                      <span>在售菜品</span>
                    </div>
                    <span class="self-dish-panel__badge tabular-nums">{{ selfSceneSummary.activeDishCount }}/6 在售</span>
                  </div>
                  <div v-if="selfSceneSummary.dishSlots.length" class="self-dish-grid">
                    <div
                      v-for="slot in selfSceneSummary.dishSlots"
                      :key="slot.slotId"
                      class="self-dish-slot"
                      :class="{
                        'self-dish-slot--empty': !slot.active,
                        'self-dish-slot--locked': !slot.unlocked,
                        'self-dish-slot--soldout': slot.soldOut,
                      }"
                    >
                      <div class="self-dish-slot__icon">
                        <img
                          v-if="slot.active && slot.dishIcon"
                          class="dish-icon self-dish-slot__img"
                          :src="slot.dishIcon"
                          :alt="slot.dishName"
                          loading="lazy"
                        >
                        <span
                          v-else-if="!slot.unlocked"
                          class="i-carbon-locked self-dish-slot__placeholder-icon"
                          aria-hidden="true"
                        />
                        <span
                          v-else
                          class="i-carbon-restaurant self-dish-slot__placeholder-icon"
                          aria-hidden="true"
                        />
                      </div>
                      <div class="self-dish-slot__body">
                        <div class="self-dish-slot__top">
                          <span
                            class="self-dish-slot__name"
                            :title="slot.active ? slot.dishName : (!slot.unlocked && slot.unlockLevel > 0 ? `Lv.${slot.unlockLevel} 解锁` : '未上架')"
                          >
                            {{ slot.active ? slot.dishName : (!slot.unlocked && slot.unlockLevel > 0 ? `Lv.${slot.unlockLevel} 解锁` : '未上架') }}
                          </span>
                          <span
                            class="self-dish-slot__kind"
                            :class="slot.kind === 1 ? 'self-dish-slot__kind--main' : 'self-dish-slot__kind--side'"
                          >
                            {{ slot.kind === 1 ? '主菜' : '配餐' }}
                          </span>
                        </div>
                        <template v-if="slot.active">
                          <div class="self-dish-slot__meta tabular-nums">
                            <span v-if="slot.soldOut" class="self-dish-slot__soldout">已售罄</span>
                            <span v-else class="self-dish-slot__stock">{{ slot.stock }}/{{ slot.maxStock }}</span>
                            <span class="self-dish-slot__pct">{{ slot.stockPercent }}%</span>
                          </div>
                          <div class="visit-menu__track self-dish-slot__track">
                            <div
                              class="visit-menu__fill"
                              :class="{ 'self-dish-slot__fill--soldout': slot.soldOut }"
                              :style="{ width: `${slot.stockPercent}%` }"
                            />
                          </div>
                        </template>
                        <div v-else class="self-dish-slot__empty-hint">
                          {{ !slot.unlocked && slot.unlockLevel > 0 ? `餐厅 Lv.${slot.unlockLevel} 开启` : '暂未上架' }}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div v-else class="rest-empty !py-3">暂无菜品槽位数据</div>
                </div>
              </div>
            </div>

            <div class="self-scene-extras">
              <div class="career-learners-card self-scene-extra-span-full">
                <div class="career-learners-card__head">
                  <span class="career-learners-card__title">
                    <span class="career-learners-card__icon" aria-hidden="true">
                      <span class="i-carbon-user-multiple" />
                    </span>
                    <span>好友偷师待结算</span>
                  </span>
                  <span
                    class="career-learners-card__count tabular-nums"
                    :class="{ 'career-learners-card__count--active': (state.hostLearners?.length || 0) > 0 }"
                  >{{ state.hostLearners?.length || 0 }} 位</span>
                </div>
                <div v-if="state.hostLearners?.length" class="career-learners-list">
                  <div
                    v-for="r in state.hostLearners"
                    :key="`${r.gid}:${r.dispatchId || r.dishId}`"
                    class="career-learner-row"
                  >
                    <div class="career-learner-row__avatar">
                      <img
                        v-if="r.avatar && !failedImages[`host-learner-${r.gid}:${r.dispatchId || r.dishId}`]"
                        :src="r.avatar"
                        :alt="r.name"
                        loading="lazy"
                        @error="failedImages[`host-learner-${r.gid}:${r.dispatchId || r.dishId}`] = true"
                      >
                      <span v-else class="i-carbon-user-avatar career-learner-row__avatar-fallback" aria-hidden="true" />
                    </div>
                    <div class="career-learner-row__info">
                      <span class="career-learner-row__name" :title="r.name">{{ r.name }}</span>
                      <span class="career-learner-row__dish" :title="r.dishName">{{ r.dishName }}</span>
                    </div>
                    <span
                      class="career-learner-row__fee tabular-nums"
                      :class="{ 'career-learner-row__fee--alt': Boolean(r.tuitionName && !r.tuitionName.includes('金币')) }"
                      :title="`${r.tuitionName || '学费'} × ${fmt(r.amount)}`"
                    >
                      <span class="i-carbon-wallet" aria-hidden="true" />
                      <span>{{ r.tuitionName || '学费' }} × {{ fmt(r.amount) }}</span>
                    </span>
                  </div>
                </div>
                <div v-else class="career-learners-empty">
                  <span class="i-carbon-user-multiple career-learners-empty__icon" aria-hidden="true" />
                  <span>暂无好友偷师待结算</span>
                </div>
              </div>

              <div v-if="career?.soldDishes?.length" class="self-scene-extra-card self-scene-extra-card--hot">
                <h4 class="career-section__title self-sub-title">
                  <span class="i-carbon-fire self-sub-title__icon" aria-hidden="true" />
                  <span>热销菜品</span>
                </h4>
                <div class="career-dish-grid">
                  <div v-for="d in career.soldDishes" :key="`sold-${d.id}`" class="career-dish">
                    <img :src="careerDishIcon(d.id)" :alt="careerDishName(d.id)" loading="lazy" @error="failedImages[`career-dish-${d.id}`] = true">
                    <span class="career-dish__name" :title="careerDishName(d.id)">{{ careerDishName(d.id) }}</span>
                    <b>售出 {{ fmt(d.count) }}</b>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </template>

        <!-- 装修：按小程序分「建造」「换肤」两个栏目 -->
        <template v-else-if="activeSection === 'decor'">
          <section class="rest-card build-card">
            <div class="rest-card__head">
              <h3 class="rest-card__title">装修 <small>装修等级 {{ state.decor.level }} · 餐厅 Lv.{{ state.info.level }}</small></h3>
              <div class="rest-actions">
                <NButton size="small" type="primary" :disabled="busy" @click="openAutoDecorModal">一键生成最高等级方案</NButton>
              </div>
            </div>
            <div v-if="state.buildLocked" class="rest-alert">装修仓库功能暂未开放，已跳过读取。</div>
            <div v-else-if="state.buildError" class="rest-inline-error">家具目录读取失败：{{ state.buildError }}</div>
            <RestaurantDecorRoom
              ref="decorRoomRef"
              :placements="state.layout?.placements || []"
              :owned="state.build?.owned || []"
              :covers="state.layout?.covers || []"
              :layout-id="state.layout?.layoutId || 0"
              :expansion="state.expansion"
              :busy="busy"
              :layout-preview="layoutPreview"
              :pending-item="selectedFurniture"
              :mode="decorTab"
              @preview="previewDecor"
              @save="saveDecor"
              @clear-pending="selectedFurniture = null"
              @clear-preview="restaurant.clearLayoutPreview()"
            />
            <div class="kind-switch decor-mode-switch" role="tablist" aria-label="装修栏目">
              <button type="button" class="kind-btn" :class="{ 'kind-btn--active': decorTab === 'build' }" @click="decorTab = 'build'">
                建造 <small>{{ (state.build?.items || []).filter((i: any) => !i.isSkin).length }}</small>
              </button>
              <button type="button" class="kind-btn" :class="{ 'kind-btn--active': decorTab === 'skin' }" @click="decorTab = 'skin'">
                换肤 <small>{{ (state.build?.items || []).filter((i: any) => i.isSkin).length }}</small>
              </button>
            </div>
            <div class="decor-catalog-tools">
              <div class="decor-search-wrap">
                <input
                  v-model.trim="decorSearch"
                  type="search"
                  class="decor-search-input"
                  :placeholder="decorTab === 'skin' ? '搜索皮肤名称、主题、家具类型或 ID...' : '搜索家具名称、分类、类型或 ID...'"
                  aria-label="搜索装修目录"
                >
                <button
                  v-if="decorSearch"
                  type="button"
                  class="decor-search-clear"
                  aria-label="清空搜索"
                  @click="decorSearch = ''"
                >
                  ×
                </button>
              </div>
              <div class="decor-quick-filters" role="group" aria-label="快捷筛选">
                <button type="button" class="decor-quick-pill" :class="{ 'decor-quick-pill--active': decorQuickFilter === 'all' }" @click="decorQuickFilter = 'all'">
                  全部
                </button>
                <button type="button" class="decor-quick-pill" :class="{ 'decor-quick-pill--active': decorQuickFilter === 'owned' }" @click="decorQuickFilter = 'owned'">
                  已拥有
                </button>
                <button type="button" class="decor-quick-pill" :class="{ 'decor-quick-pill--active': decorQuickFilter === 'goldOnly' }" @click="decorQuickFilter = 'goldOnly'">
                  仅美食金币
                </button>
              </div>
            </div>
            <div class="filter-bar decor-filter-bar">
              <button
                v-for="opt in decorFilterOptions"
                :key="opt.key"
                type="button"
                class="filter-chip"
                :class="{ 'filter-chip--active': buildCategory === opt.key }"
                @click="buildCategory = opt.key"
              >
                {{ opt.label }}
                <small>{{ opt.count }}</small>
              </button>
            </div>
            <div v-if="!buildItems.length" class="rest-empty">
              <span>{{ decorTab === 'skin' ? '该分类暂无皮肤' : '该分类暂无家具' }}</span>
              <button
                v-if="decorSearch || decorQuickFilter !== 'all' || buildCategory !== '全部'"
                type="button"
                class="link-btn ml-2"
                @click="decorSearch = ''; decorQuickFilter = 'all'; buildCategory = '全部'"
              >
                重置筛选
              </button>
            </div>
            <div v-else class="build-grid">
              <div
                v-for="item in buildItems"
                :key="`${item.cfgId}:${item.furnitureCfgId}`"
                class="build-item"
                :class="{
                  'build-item--selected': selectedFurniture?.furnitureCfgId === item.furnitureCfgId && selectedFurniture?.cfgId === item.cfgId,
                  'build-item--locked': isBuildLocked(item),
                  'build-item--clickable': canChooseBuildItem(item),
                }"
                :title="`${item.name || item.furnitureType} · ${item.category} · ${item.furnitureType} · 装修评分 ${fmt(item.score)} · ${buildItemStatus(item)}`"
                @click="canChooseBuildItem(item) && chooseFurniture(item)"
              >
                <div class="build-item__main">
                  <div class="build-item__icon">
                    <img v-if="item.hasIcon && buildItemIconSrc(item)" :src="buildItemIconSrc(item)" :alt="item.name || item.furnitureType" loading="lazy" @error="onBuildItemIconError(item)">
                    <span v-else>🪑</span>
                    <span v-if="isDiamondDecorItem(item)" class="build-item__diamond">钻石</span>
                    <span class="build-item__score" :title="`装修评分 ${fmt(item.score)}`">★ {{ fmt(item.score) }}</span>
                    <span v-if="item.iconFallback && item.skinTheme" class="build-item__theme">{{ item.skinTheme }}</span>
                  </div>
                  <div class="build-item__body">
                    <b>
                      {{ item.name || item.furnitureType }}
                      <small v-if="!item.name">#{{ item.furnitureCfgId }}</small>
                    </b>
                    <div class="rest-muted-text build-item__meta">
                      <template v-if="item.isSkin">{{ item.furnitureType }}皮肤 · {{ item.category }}</template>
                      <template v-else>{{ item.category }} · {{ item.furnitureType }}</template>
                    </div>
                    <div class="build-item__status" :class="{ 'build-item__status--locked': isBuildLocked(item) }">{{ buildItemStatus(item) }}</div>
                  </div>
                </div>
                <NButton size="tiny" class="build-item__action" :disabled="!canChooseBuildItem(item)" @click.stop="chooseFurniture(item)">
                  {{ item.isSkin ? '换肤' : '摆放' }}
                </NButton>
              </div>
            </div>

            <div v-if="selectedFurniture?.isSkin" class="skin-selection-tip">
              <div class="rest-row__dish">
                <img v-if="selectedFurniture.hasIcon" class="dish-icon dish-icon--sm" :src="selectedFurniture.furnitureIcon" :alt="selectedFurniture.name || selectedFurniture.furnitureType">
                <div>
                  <b>换肤：{{ selectedFurniture.name || selectedFurniture.furnitureType }}</b>
                  <div class="rest-muted-text">{{ selectedFurniture.category }} · 在房间中点击高亮的同款家具即可应用，支持拖动调整位置</div>
                </div>
              </div>
              <button type="button" class="link-btn" @click="selectedFurniture = null">取消选择</button>
            </div>
          </section>
        </template>

        <!-- 菜谱 -->
        <template v-else-if="activeSection === 'recipes'">
          <!-- 偷师横幅 -->
          <section v-if="activeDispatches.length" class="rest-card study-banner">
                <div
                  v-for="d in activeDispatches"
                  :key="d.dispatchId"
                  class="study-banner__item"
                  :class="{
                    'study-banner__item--tuition': !!dispatchTuition(d),
                    'study-banner__item--ready': !dispatchTuition(d) && Number(d.status) === 2,
                  }"
                >
                  <div class="study-banner__main">
                    <div class="study-banner__thumb">
                      <img
                        v-if="d.dish?.icon && !failedImages[`study-${d.recipeId}`]"
                        class="study-banner__img"
                        :src="d.dish.icon"
                        :alt="d.dish.name"
                        @error="markImageFailed(`study-${d.recipeId}`)"
                      >
                      <span v-else class="i-carbon-restaurant study-banner__fallback" aria-hidden="true" />
                    </div>
                    <div class="study-banner__info">
                      <div class="study-banner__top">
                        <span class="study-banner__badge">
                          <span v-if="dispatchTuition(d)" class="i-carbon-warning-alt" aria-hidden="true" />
                          <span v-else-if="Number(d.status) === 2" class="i-carbon-checkmark-outline" aria-hidden="true" />
                          <span v-else class="i-carbon-education" aria-hidden="true" />
                          <span>{{ dispatchBadgeText(d) }}</span>
                        </span>
                        <span class="study-banner__status" :title="dispatchStatusText(d)">
                          <span v-if="Number(d.status) === 1" class="i-carbon-time study-banner__status-icon" aria-hidden="true" />
                          <span class="study-banner__status-text">{{ dispatchStatusText(d) }}</span>
                        </span>
                      </div>
                      <div class="study-banner__target">
                        <strong class="study-banner__dish" :title="d.dish.name">{{ d.dish.name }}</strong>
                        <span class="study-banner__host" :title="`在 ${d.hostName} 的餐厅`">
                          <span class="i-carbon-store study-banner__host-icon" aria-hidden="true" />
                          <span class="study-banner__host-name">{{ d.hostName }}</span>
                        </span>
                      </div>
                      <div class="study-banner__meta">
                        <span class="recipe-level-chip">Lv.{{ d.dish.level || 1 }}</span>
                        <span class="study-banner__cuisine" :title="d.dish.cuisineName">{{ d.dish.cuisineName }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="study-banner__foot">
                    <div class="study-banner__progress">
                      <div class="study-banner__progress-meta">
                        <span class="study-banner__mastery">熟练度 {{ d.pendingMastery ?? 0 }}/{{ d.targetMastery ?? 0 }}</span>
                        <span class="study-banner__pct">{{ dispatchProgress(d) }}%</span>
                      </div>
                      <div class="study-banner__track" role="progressbar" aria-label="偷师进度" :aria-valuenow="dispatchProgress(d)" aria-valuemin="0" aria-valuemax="100">
                        <div class="study-banner__fill" :style="{ width: `${dispatchProgress(d)}%` }" />
                      </div>
                    </div>
                    <div class="study-banner__actions">
                      <BaseButton
                        :variant="dispatchTuition(d) || Number(d.status) === 2 ? 'primary' : 'secondary'"
                        size="sm"
                        class="!h-7 !px-2.5 text-xs study-banner__primary-btn"
                        :class="{ 'study-banner__primary-btn--recall': !dispatchTuition(d) && Number(d.status) !== 2 }"
                        :loading="busy"
                        @click="recallStudy(d)"
                      >
                        {{ dispatchTuition(d) ? '缴学费结算' : '召回' }}
                      </BaseButton>
                      <BaseButton
                        variant="ghost"
                        size="sm"
                        class="!h-7 !px-2 text-xs study-banner__detail-btn"
                        @click="detailDish = d.dish"
                      >
                        查看
                      </BaseButton>
                    </div>
                  </div>
                </div>
              </section>

          <!-- 研发横幅：与偷师横幅并列展示服务端进行中的菜谱研发 -->
          <section v-if="researchingRecipes.length" class="rest-card study-banner">
                <div
                  v-for="recipe in researchingRecipes"
                  :key="recipe.recipeId"
                  class="study-banner__item"
                >
                  <div class="study-banner__main">
                    <div class="study-banner__thumb">
                      <img
                        v-if="recipe.icon && !failedImages[`research-${recipe.recipeId}`]"
                        class="study-banner__img"
                        :src="recipe.icon"
                        :alt="recipe.name"
                        @error="markImageFailed(`research-${recipe.recipeId}`)"
                      >
                      <span v-else class="i-carbon-restaurant study-banner__fallback" aria-hidden="true" />
                    </div>
                    <div class="study-banner__info">
                      <div class="study-banner__top">
                        <span class="study-banner__badge">
                          <span class="i-carbon-time" aria-hidden="true" />
                          <span>研发中</span>
                        </span>
                        <span class="study-banner__status" :title="researchStatusText(recipe)">
                          <span class="i-carbon-time study-banner__status-icon" aria-hidden="true" />
                          <span class="study-banner__status-text">{{ researchStatusText(recipe) }}</span>
                        </span>
                      </div>
                      <div class="study-banner__target">
                        <strong class="study-banner__dish" :title="recipe.name">{{ recipe.name }}</strong>
                      </div>
                      <div class="study-banner__meta">
                        <span class="recipe-level-chip">Lv.{{ recipe.level || 1 }}</span>
                        <span class="study-banner__cuisine" :title="recipe.cuisineName">{{ recipe.cuisineName }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="study-banner__foot">
                    <div class="study-banner__progress">
                      <div class="study-banner__progress-meta">
                        <span class="study-banner__mastery">研发进度</span>
                        <span class="study-banner__pct">{{ researchProgress(recipe) }}%</span>
                      </div>
                      <div class="study-banner__track" role="progressbar" aria-label="研发进度" :aria-valuenow="researchProgress(recipe)" aria-valuemin="0" aria-valuemax="100">
                        <div class="study-banner__fill" :style="{ width: `${researchProgress(recipe)}%` }" />
                      </div>
                    </div>
                    <div class="study-banner__actions">
                      <BaseButton
                        variant="ghost"
                        size="sm"
                        class="!h-7 !px-2 text-xs study-banner__detail-btn"
                        @click="detailDish = recipe"
                      >
                        查看
                      </BaseButton>
                    </div>
                  </div>
                </div>
              </section>

          <!-- 在售菜品 -->
          <section class="rest-card">
            <div class="rest-card__head">
              <h3 class="rest-card__title">在售菜品 <small>主菜 / 配餐槽位分区展示 · 可直接补货或更换</small></h3>
              <NButton size="small" :loading="busy" :disabled="!lowStockSlots.length" @click="act('restock', { all: true })">一键补货</NButton>
            </div>
            <div v-if="!state.slots.length" class="rest-empty">未读取到菜品槽位</div>
            <div v-else class="slot-groups">
              <section v-for="group in slotGroups" :key="group.key" class="slot-group" :class="`slot-group--${group.key}`">
                <div class="slot-group__head">
                  <h4>{{ group.label }}槽位</h4>
                  <span>{{ group.slots.length }} 个槽位 · 已开放 {{ group.slots.filter((slot: any) => slot.unlocked).length }} 个</span>
                </div>
                <div class="slot-grid">
                  <div v-for="slot in group.slots" :key="slot.slotId" class="slot-card" :class="{ 'slot-card--locked': !slot.unlocked }">
                <div class="slot-card__head">
                  <span class="rest-tag">{{ slot.kindName }} · 槽位 {{ slot.slotId }}</span>
                  <span class="rest-muted-text">{{ !slot.unlocked ? `需餐厅${slot.unlockLevel}级解锁` : (slot.active && slot.dishId > 0 ? `库存 ${slot.stock}/${slot.maxStock}` : '未上架') }}</span>
                </div>
                <div class="slot-card__dish">
                  <img v-if="slot.dishIcon && slot.active && slot.dishId > 0" class="dish-icon" :src="slot.dishIcon" :alt="slot.dishName">
                  <div v-else class="dish-icon dish-icon--empty">{{ slot.unlocked ? '＋' : '🔒' }}</div>
                  <div class="slot-card__name-wrap">
                    <div class="slot-card__name">
                      <b>{{ !slot.unlocked ? `需餐厅${slot.unlockLevel}级` : (slot.active && slot.dishId > 0 ? slot.dishName : '空槽位') }}</b>
                      <span v-if="slot.unlocked && slot.active && slot.dishLevel > 0" class="recipe-level-chip">Lv.{{ slot.dishLevel }}</span>
                    </div>
                    <div v-if="!slot.unlocked || !slot.active || !slot.dishId" class="rest-muted-text">{{ !slot.unlocked ? `餐厅达到 ${slot.unlockLevel} 级后开放此${slot.kindName}槽位` : '从已掌握菜谱中选择上架' }}</div>
                  </div>
                </div>
                <div class="slot-card__bar"><div :style="{ width: `${slot.maxStock > 0 ? Math.min(100, slot.stock / slot.maxStock * 100) : 0}%` }" /></div>
                <div v-if="slot.unlocked && slot.active && slot.dishId > 0" class="slot-card__restock">
                  <input v-model="restockCounts[slot.slotId]" type="number" min="1" :max="Math.max(0, slot.maxStock - slot.stock)" :placeholder="`补满 ${Math.max(0, slot.maxStock - slot.stock)} 份`">
                  <NButton size="small" :loading="busy" :disabled="slot.stock >= slot.maxStock" @click="restock(slot)">补货</NButton>
                </div>
                <div v-if="slot.unlocked" class="slot-card__replace">
                  <select v-model.number="replaceSelection[slot.slotId]">
                    <option :value="undefined">选择已掌握{{ slot.kindName }}菜谱</option>
                    <option v-for="recipe in masteredChoices(slot)" :key="recipe.recipeId" :value="recipe.recipeId">{{ recipe.name }}（Lv.{{ recipe.level || 1 }}）</option>
                  </select>
                  <NButton size="small" :loading="busy" :disabled="!masteredChoices(slot).length" @click="replaceDish(slot)">{{ slot.active && slot.dishId > 0 ? '更换' : '上架' }}</NButton>
                </div>
              </div>
            </div>
              </section>
            </div>
          </section>

          <!-- 菜谱列表 -->
          <section class="rest-card recipe-book">
            <div class="rest-card__head">
              <h3 class="rest-card__title">菜谱图鉴 <small>共 {{ completedRecipes.length }} 道 · 官方菜谱数据</small></h3>
              <div class="kind-switch">
                <button type="button" class="kind-btn" :class="{ 'kind-btn--active': recipeKind === 'main' }" @click="recipeKind = 'main'; detailDish = null">
                  <img src="/restaurant-assets/ui/tab-main.png" alt="">主菜
                </button>
                <button type="button" class="kind-btn" :class="{ 'kind-btn--active': recipeKind === 'side' }" @click="recipeKind = 'side'; recipeCuisine = 'all'; detailDish = null">
                  <img src="/restaurant-assets/ui/tab-side.png" alt="">配餐
                </button>
              </div>
            </div>

            <div v-if="recipeKind === 'main'" class="cuisine-bar">
              <button type="button" class="cuisine-chip" :class="{ 'cuisine-chip--active': recipeCuisine === 'all' }" @click="recipeCuisine = 'all'">全部菜系</button>
              <button v-for="cuisine in CUISINES" :key="cuisine.id" type="button" class="cuisine-chip" :class="{ 'cuisine-chip--active': recipeCuisine === cuisine.id }" @click="recipeCuisine = cuisine.id"><img class="rst-cuisine-logo" :src="cuisineLogo(cuisine.id)" alt="">{{ cuisine.name }}</button>
            </div>
            <div v-else class="rest-muted-text">配餐为全菜系通用，可从好友餐厅偷师获得新配餐。</div>

            <div class="recipe-grid">
              <div v-for="recipe in filteredRecipes" :key="recipe.recipeId" class="recipe-card" :class="{ 'recipe-card--locked': recipe.levelLocked, 'recipe-card--side': recipe.isSide }">
                <div class="recipe-card__top">
                  <div class="recipe-card__thumb">
                    <img class="recipe-card__img" :src="recipe.icon" :alt="recipe.name" loading="lazy" @error="markImageFailed(`recipe-${recipe.recipeId}`)">
                    <span v-if="recipe.levelLocked" class="recipe-card__lock"><span class="i-carbon-locked" /></span>
                  </div>
                  <div class="recipe-card__info">
                    <div class="recipe-card__name-row">
                      <b>{{ recipe.name }}</b>
                      <span class="recipe-level-chip">Lv.{{ recipe.level || 1 }}</span>
                    </div>
                    <div class="rest-muted-text recipe-card__sub">{{ recipe.typeName }}<template v-if="!recipe.isSide"> · <img class="rst-cuisine-logo" :src="cuisineLogo(recipe.cuisineId)" alt="">{{ recipe.cuisineName }}</template></div>
                    <div class="recipe-card__benefits">
                      <span>利润 <b>{{ fmt(recipe.profit) }}</b></span>
                      <span>经验 <b>{{ fmt(recipe.exp) }}</b></span>
                    </div>
                  </div>
                </div>
                <div class="recipe-card__foot">
                  <template v-if="recipe.cardState.kind === 'locked'">
                    <span class="recipe-state-pill recipe-state-pill--locked"><span class="i-carbon-locked" />{{ recipe.cardState.label }}</span>
                  </template>
                  <template v-else-if="recipe.cardState.kind === 'proficiency'">
                    <div class="recipe-proficiency">
                      <div class="recipe-proficiency__bar"><span :style="{ width: `${recipe.proficiencyPercent}%` }" /></div>
                      <span class="recipe-proficiency__text">熟练度 {{ Math.max(0, Number(recipe.proficiency || 0)) }}/{{ recipe.proficiencyMax }}</span>
                    </div>
                  </template>
                  <template v-else-if="recipe.cardState.kind === 'researching'">
                    <span class="recipe-state-pill recipe-state-pill--warn">研发中</span>
                    <span class="rest-muted-text">{{ fmtRemaining(researchRemaining(recipe)) }}</span>
                  </template>
                  <template v-else-if="recipe.cardState.kind === 'research'">
                    <span class="recipe-state-pill recipe-state-pill--warn">待研发</span>
                    <NButton v-if="recipe.status === 1" size="tiny" :loading="busy" @click="detailDish = recipe">试做</NButton>
                    <NButton v-if="recipe.status === 1" size="tiny" type="primary" :loading="busy" @click="research(recipe)">研发</NButton>
                  </template>
                  <template v-else-if="recipe.cardState.kind === 'full' || recipe.cardState.kind === 'slotFull'">
                    <span class="recipe-state-pill recipe-state-pill--full">{{ recipe.cardState.label }}</span>
                  </template>
                  <template v-else>
                    <span class="recipe-card__slot-hint">{{ recipe.cardState.kind === 'replace' && recipe.cardState.replaceDishName ? `替换 ${recipe.cardState.replaceDishName}` : recipe.cardState.kind === 'place' ? `槽位 ${recipe.cardState.slotId}` : `槽位 ${recipe.cardState.slotId}` }}</span>
                    <button
                      v-if="recipe.cardState.kind === 'restock'"
                      type="button"
                      class="recipe-action-btn recipe-action-btn--restock"
                      :disabled="busy"
                      @click="restockRecipe(recipe)"
                    >{{ recipe.cardState.label }}</button>
                    <button
                      v-else-if="recipe.cardState.kind === 'replace'"
                      type="button"
                      class="recipe-action-btn recipe-action-btn--replace"
                      :disabled="busy"
                      @click="replaceRecipe(recipe)"
                    >{{ recipe.cardState.label }}</button>
                    <button
                      v-else-if="recipe.cardState.kind === 'place'"
                      type="button"
                      class="recipe-action-btn recipe-action-btn--place"
                      :disabled="busy"
                      @click="replaceRecipe(recipe)"
                    >{{ recipe.cardState.label }}</button>
                  </template>
                  <button type="button" class="recipe-card__detail-link" @click="detailDish = recipe">详情</button>
                </div>
              </div>
            </div>
          </section>
        </template>

        <!-- 仓库 -->
        <template v-else-if="activeSection === 'warehouse'">
          <section class="rest-card">
            <div class="rest-card__head">
              <h3 class="rest-card__title">餐厅仓库 <small>{{ liveBag?.usedSlots ?? state.bag.usedSlots }}/{{ liveBag?.capacity ?? state.bag.capacity ?? '—' }} 格 · {{ warehouseItems.length }} 种道具</small></h3>
              <div class="flex items-center gap-2">
                <span class="rest-tag">{{ bagLoading ? '正在同步实时数量…' : '实时数量' }}</span>
                <NButton size="tiny" :loading="bagLoading" title="刷新实时数量" @click="loadLiveBag">
                  <template #icon><span class="i-carbon-renew" /></template>
                </NButton>
              </div>
            </div>
            <div v-if="state.bagError" class="rest-inline-error">仓库读取失败：{{ state.bagError }}</div>
            <div class="warehouse-bar"><div :style="{ width: `${warehousePercent}%` }" /></div>
            <div v-if="!warehouseItems.length" class="rest-empty">仓库里暂时没有餐厅道具</div>
            <div v-else class="warehouse-grid warehouse-grid--detail">
              <div v-for="item in warehouseItems" :key="item.itemId" class="warehouse-item warehouse-item--detail">
                <div class="warehouse-item__top">
                  <img v-if="item.icon && !failedImages[`bag-${item.itemId}`]" :src="item.icon" :alt="item.name" @error="failedImages[`bag-${item.itemId}`] = true">
                  <div v-else class="warehouse-item__fallback">{{ currencyEmoji(item.itemId) }}</div>
                  <div class="warehouse-item__info">
                    <b>{{ item.name }}</b>
                    <span class="warehouse-item__count">实时数量 ×{{ fmt(item.realCount) }}</span>
                    <span class="rest-tag" :class="item.canUse ? 'rest-tag--warn' : 'rest-tag--muted'">{{ item.canUse ? '可使用' : '不可直接使用' }}</span>
                  </div>
                </div>
                <p v-if="item.desc" class="warehouse-item__desc">{{ item.desc }}</p>
                <p v-if="item.effectDesc && item.effectDesc !== item.desc" class="warehouse-item__effect">{{ item.effectDesc.replace(/<[^>]*>/g, '') }}</p>
                <div class="warehouse-item__actions">
                  <NButton v-if="item.canUse" size="tiny" type="primary" :disabled="item.realCount <= 0 || busy" :loading="useTargetBusy && useTargetItem?.itemId === item.itemId" @click="useWarehouseItem(item)">使用</NButton>
                  <span v-else class="rest-muted-text">仅用于对应玩法</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 使用互动类道具时选择好友 -->
          <section v-if="useTargetItem" class="rest-card">
            <div class="rest-card__head">
              <h3 class="rest-card__title">使用「{{ useTargetItem.name }}」 <small>请选择目标好友餐厅</small></h3>
              <button type="button" class="link-btn" @click="useTargetItem = null">取消</button>
            </div>
            <div v-if="!state.friends.length" class="rest-empty">未读取到好友列表，无法放置互动道具</div>
            <div v-else class="flex flex-wrap items-center gap-2">
              <select v-model="useTargetGid" class="rst-select">
                <option v-for="f in sortedFriends" :key="f.gid" :value="f.gid" :disabled="!isFriendRestaurantOpened(f)">{{ friendOptionLabel(f) }}</option>
              </select>
              <NButton size="small" type="primary" :loading="useTargetBusy || busy" @click="confirmUseItem">确认使用 ×1</NButton>
            </div>
          </section>
        </template>

        <!-- 商城 -->
        <template v-else-if="activeSection === 'mall'">
          <section class="rest-card">
            <div class="rest-card__head">
              <div>
                <div class="rest-kicker">餐厅商城</div>
                <h2 class="rest-card__heading">用美食金币和厨神券选购餐厅好物</h2>
              </div>
              <NButton size="small" :loading="loading || busy" @click="reload">刷新</NButton>
            </div>
            <div class="mall-balance">
              <span v-for="asset in mallBalances" :key="`mall-${asset.id}`" class="mall-balance__item">
                <img v-if="asset.icon && !failedImages[`mall-balance-${asset.id}`]" :src="asset.icon" :alt="asset.name" @error="failedImages[`mall-balance-${asset.id}`] = true">
                <span v-else>{{ asset.emoji }}</span>
                {{ asset.name }} <b>{{ asset.display }}</b>
              </span>
            </div>
            <div class="filter-bar">
              <button
                v-for="tab in mallTabs"
                :key="tab.slotType"
                type="button"
                class="filter-chip"
                :class="{ 'filter-chip--active': Number(activeMallTab?.slotType) === Number(tab.slotType) }"
                :disabled="busy"
                @click="switchMallTab(tab.slotType)"
              >
                {{ tab.name }}
                <small>{{ tab.products?.length || 0 }}</small>
              </button>
            </div>
            <div v-if="state.mall?.error" class="rest-inline-error">商城读取失败：{{ state.mall.error }}</div>
            <div v-if="activeMallTab?.error" class="rest-inline-error">{{ activeMallTab.name }}读取失败：{{ activeMallTab.error }}</div>
            <div v-if="activeMallTab?.refreshAtMs" class="rest-muted-text">商品列表自动刷新时间：{{ new Date(activeMallTab.refreshAtMs).toLocaleTimeString('zh-CN') }}</div>
          </section>

          <section class="rest-card">
            <h3 class="rest-card__title">商品列表 <small>{{ activeMallTab?.name || '餐厅商城' }} · {{ mallProducts.length }} 件</small></h3>
            <div v-if="!mallProducts.length" class="rest-empty">{{ loading ? '正在读取商城商品…' : '当前商城没有可展示的商品' }}</div>
            <div v-else class="mall-grid">
              <div v-for="product in mallProducts" :key="`${product.slotType}:${product.productId}`" class="mall-card" :class="{ 'mall-card--disabled': !product.canBuy }">
                <div class="mall-card__icon">
                  <img v-if="productIcon(product) && !failedImages[`mall-${product.productId}`]" :src="productIcon(product)" :alt="product.name" @error="failedImages[`mall-${product.productId}`] = true">
                  <span v-else>🎁</span>
                  <em v-if="product.hasDiscount && product.discountText" class="mall-card__discount">{{ product.discountText }}</em>
                </div>
                <div class="mall-card__body">
                  <b class="mall-card__name">{{ product.name }}</b>
                  <div class="mall-rewards">
                    <span v-for="reward in product.rewards" :key="`${product.productId}:${reward.itemId}`" class="reward-chip">
                      <img v-if="reward.icon && !failedImages[`mall-reward-${product.productId}-${reward.itemId}`]" :src="reward.icon" :alt="reward.name" @error="failedImages[`mall-reward-${product.productId}-${reward.itemId}`] = true">
                      {{ reward.name }} ×{{ fmt(reward.amount) }}
                    </span>
                  </div>
                  <div class="mall-card__meta">
                    <span>{{ product.restrictionText }}</span>
                    <span v-if="product.saleEndMs">截止 {{ new Date(product.saleEndMs).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) }}</span>
                    <span v-if="!product.canBuy" class="rest-tag rest-tag--warn">{{ product.unavailableReason || '不可购买' }}</span>
                  </div>
                  <div class="mall-card__buy">
                    <div class="mall-price">
                      <template v-if="product.isFree">
                        <b>免费</b>
                      </template>
                      <template v-else>
                        <img v-if="product.price.icon && !failedImages[`mall-price-${product.productId}`]" :src="product.price.icon" :alt="product.price.name" @error="failedImages[`mall-price-${product.productId}`] = true">
                        <span v-else>{{ currencyEmoji(product.price.itemId) }}</span>
                        <b>{{ product.price.name }} ×{{ fmt(product.price.count) }}</b>
                        <del v-if="product.hasDiscount && product.price.originalPrice > product.price.count">{{ fmt(product.price.originalPrice) }}</del>
                      </template>
                    </div>
                    <div class="mall-buy-controls">
                      <input
                        v-if="!product.isFree"
                        class="mall-qty"
                        type="number"
                        min="1"
                        :max="product.remaining ?? 999"
                        :value="mallQuantity(product)"
                        :disabled="!product.canBuy || busy"
                        @input="mallQuantities[product.productId] = ($event.target as HTMLInputElement).value"
                      >
                      <NButton size="small" type="primary" :loading="busy" :disabled="!product.canBuy" @click="buyMallProduct(product)">{{ mallButtonText(product) }}</NButton>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </template>

        <!-- 工作：后厨排班台 -->
        <template v-else-if="activeSection === 'work'">
          <!-- 1. 排班总览台 -->
          <section class="rest-card work-workbench">
            <div class="work-workbench__head">
              <div class="work-workbench__title-wrap">
                <h3 class="rest-card__title">后厨排班台</h3>
                <span class="work-capacity-pill" :class="{ 'work-capacity-pill--full': isStaffCapacityFull }">
                  在岗 {{ employeeOverviewStats.active }} / {{ employeeOverviewStats.capacity || '—' }}
                </span>
                <span v-if="employeeOverviewStats.expired > 0" class="rest-tag rest-tag--warn">已到期 {{ employeeOverviewStats.expired }}</span>
              </div>
              <BaseButton variant="secondary" size="sm" :loading="busy" :disabled="!state.employees.length" @click="rebalanceStaffJobs">按配比调整岗位</BaseButton>
            </div>

            <div v-if="state.employ.slots?.length || stoveRecommendedRatio" class="work-quota-bar">
              <div v-if="state.employ.slots?.length" class="work-quota-group">
                <span class="work-strip-label">岗位配额</span>
                <span
                  v-for="q in state.employ.slots"
                  :key="`quota-${q.role || q.roleName}`"
                  class="work-quota-chip"
                  :class="{ 'work-quota-chip--full': q.max > 0 && q.count >= q.max }"
                >
                  <span>{{ q.roleName }}</span>
                  <strong>{{ q.count }}/{{ q.max > 0 ? q.max : '不限' }}</strong>
                </span>
              </div>
              <div v-if="stoveRecommendedRatio" class="work-ratio-pill">
                推荐配比（{{ stoveRecommendedRatio.stoves }} 灶台）：厨师 {{ stoveRecommendedRatio.chef }} · 服务员 {{ stoveRecommendedRatio.waiter }} · 安保 {{ stoveRecommendedRatio.guard }}
              </div>
            </div>

            <div class="work-buff-strip">
              <span class="work-strip-label">团队生效特长</span>
              <template v-if="activeStaffBuffSummary.length">
                <span v-for="b in activeStaffBuffSummary" :key="`team-buff-${b.type}`" class="rest-tag" :class="buffGradeClass(b.grade)">{{ buffGradeLabel(b) }}</span>
              </template>
              <span v-else class="rest-muted-text">暂无生效特长</span>
            </div>

            <div
              v-if="staffAutoBannerVisible && staffAutoStatus"
              class="work-auto-strip"
              :class="`work-auto-strip--${staffAutoStatusMeta.tone}`"
            >
              <div class="work-auto-strip__main">
                <span class="work-auto-strip__pill">
                  <span class="work-auto-strip__dot" aria-hidden="true" />
                  <span>{{ staffAutoStatusMeta.label }}</span>
                </span>
                <span class="work-auto-strip__text">{{ staffAutoStatus.reasonText }}</span>
              </div>
              <div v-if="staffAutoStatus.nextWatchTarget && staffAutoNextWatchText" class="work-auto-strip__meta">
                <span class="work-auto-strip__watch tabular-nums">
                  <span class="i-carbon-time work-auto-strip__watch-icon" aria-hidden="true" />
                  <span>下次关注 {{ staffAutoStatus.nextWatchTarget.name }}</span>
                  <strong>{{ staffAutoNextWatchText }}</strong>
                </span>
              </div>
            </div>
          </section>

          <!-- 2. 店铺员工 + 我的兼职 -->
          <section class="work-primary-grid">
            <div class="rest-card work-roster-card">
              <div class="rest-card__head">
                <h3 class="rest-card__title">店铺员工 <small>{{ state.employees.length }} 名</small></h3>
                <span v-if="isStaffCapacityFull" class="rest-tag rest-tag--warn">编制定员已满</span>
              </div>
              <div v-if="!state.employees.length" class="rest-empty">暂无员工，可在下方人才市场雇佣</div>
              <div v-else class="work-roster-list">
                <article
                  v-for="employee in state.employees"
                  :key="employee.id || employee.instanceId"
                  class="work-staff-row"
                  :class="{ 'work-staff-row--expired': employee.expired }"
                >
                  <img v-if="employee.avatar && !avatarFailed(`employee-${employee.id || employee.instanceId}`)" class="employee-avatar employee-avatar--img" :src="employee.avatar" :alt="employee.name" @error="markAvatarFailed(`employee-${employee.id || employee.instanceId}`)">
                  <div v-else class="employee-avatar">{{ avatarInitial(employee.name) }}</div>
                  <div class="work-staff-row__main">
                    <div class="work-staff-row__title">
                      <b class="work-staff-row__name">{{ employee.name }}</b>
                      <span class="rest-tag" :class="employee.expired ? 'rest-tag--warn' : 'work-status-pill--active'">{{ employee.expired ? '已到期' : '在岗' }}</span>
                      <span v-if="employee.isPlaceholder" class="rest-tag staff-placeholder-badge">占位·等待替换</span>
                      <span v-if="employee.sourceName" class="rest-tag rest-tag--muted">{{ employee.sourceName }}</span>
                      <span class="rest-tag" :class="`staff-status--${employeeBuffStatus(employee).key}`">{{ employeeBuffStatus(employee).label }}</span>
                    </div>
                    <div v-if="employee.buffs?.length" class="work-staff-row__buffs">
                      <span v-for="b in employee.buffs" :key="`${employee.id}:${b.cfgId}:${b.type}`" class="rest-tag" :class="buffGradeClass(b.grade) || 'rest-tag--muted'">{{ buffGradeLabel(b) }}</span>
                    </div>
                    <div class="work-staff-row__meta">
                      <span class="tabular-nums" :class="{ 'staff-countdown--urgent': staffRemainingInfo(employee).urgent }">{{ staffRemainingText(employee) }}</span>
                      <span v-if="employee.expireAt">到期 {{ fmtSec(employee.expireAt) }}</span>
                    </div>
                  </div>
                  <div class="work-staff-row__controls">
                    <BaseSelect
                      v-if="hasStaffEmploymentId(employee)"
                      size="sm"
                      class="work-role-select"
                      :model-value="employee.role"
                      :options="STAFF_ROLE_OPTIONS"
                      :disabled="busy || employee.expired || employee.canChangeJob === false"
                      :title="employee.canChangeJob === false ? '该员工当前不可调整岗位' : '调整岗位'"
                      @change="changeStaffJob(employee, $event)"
                    />
                    <span v-else class="rest-tag">{{ employee.roleName }}</span>
                    <BaseButton
                      v-if="hasStaffEmploymentId(employee) && !employee.expired"
                      size="sm"
                      variant="ghost"
                      class="work-dismiss-btn"
                      :loading="busy"
                      @click="previewDismissStaff(employee)"
                    >
                      解雇
                    </BaseButton>
                  </div>
                </article>
              </div>
            </div>

            <div class="rest-card work-parttime-card">
              <div class="rest-card__head">
                <h3 class="rest-card__title">我的兼职 <small>好友也可来店打工</small></h3>
                <span class="rest-tag" :class="state.employ.selfJob ? 'work-status-pill--active' : 'rest-tag--muted'">{{ state.employ.selfJob ? '在岗兼职' : '空闲' }}</span>
              </div>
              <div v-if="state.employ.selfJob" class="work-slip">
                <div class="work-slip__head">
                  <img v-if="state.employ.selfJob.avatar && !avatarFailed('self-job')" class="employee-avatar employee-avatar--img" :src="state.employ.selfJob.avatar" :alt="state.employ.selfJob.name" @error="markAvatarFailed('self-job')">
                  <div v-else class="employee-avatar">{{ avatarInitial(state.employ.selfJob.name) }}</div>
                  <div class="min-w-0 flex-1">
                    <b class="work-slip__employer">雇主：{{ state.employ.selfJob.name || '—' }}</b>
                    <div class="rest-muted-text">{{ state.employ.selfJob.shopName || '—' }} · {{ state.employ.selfJob.roleName }}</div>
                  </div>
                </div>
                <dl class="work-slip-grid">
                  <div class="work-slip-grid__item">
                    <dt>工作餐厅</dt>
                    <dd>{{ state.employ.selfJob.shopName || '—' }}</dd>
                  </div>
                  <div class="work-slip-grid__item">
                    <dt>担任职位</dt>
                    <dd>{{ state.employ.selfJob.roleName }}</dd>
                  </div>
                  <div class="work-slip-grid__item">
                    <dt>今日特长</dt>
                    <dd>{{ state.employ.selfJob.specialty || '—' }}</dd>
                  </div>
                  <div class="work-slip-grid__item">
                    <dt>预计 / 实际工资</dt>
                    <dd>{{ fmt(state.employ.selfJob.expectWage) }} / {{ fmt(state.employ.selfJob.actualWage) }}</dd>
                  </div>
                  <div class="work-slip-grid__item">
                    <dt>开始时间</dt>
                    <dd>{{ fmtSec(state.employ.selfJob.dayStart) }}</dd>
                  </div>
                  <div class="work-slip-grid__item">
                    <dt>结束时间</dt>
                    <dd>{{ fmtSec(state.employ.selfJob.dayEnd) }}</dd>
                  </div>
                </dl>
                <div class="work-slip__actions">
                  <div class="work-slip__interact">
                    <div class="work-trust-options">
                      <SegmentedTabs
                        v-model="trustOption"
                        :options="TRUST_SENDER_OPTIONS"
                        aria-label="互动选择"
                      />
                    </div>
                    <BaseButton size="sm" variant="primary" :loading="busy" @click="startTrustCheck(state.employ.selfJob)">发起互动</BaseButton>
                  </div>
                  <BaseButton size="sm" variant="ghost" class="work-resign-btn" :loading="busy" @click="previewResign(state.employ.selfJob)">辞职</BaseButton>
                </div>
                <div class="work-trust-rewards work-trust-rewards--preview">
                  <div class="work-trust-rewards__head">
                    <span class="work-strip-label">互动收益 · {{ selfJobTrustPreview.label }}</span>
                    <div v-if="selfJobTrustCost" class="work-trust-cost">
                      <img
                        v-if="(selfJobTrustCost.icon || itemIcon(selfJobTrustCost.itemId)) && !avatarFailed(`self-trust-cost-${selfJobTrustCost.itemId}`)"
                        class="work-trust-cost__icon"
                        :src="selfJobTrustCost.icon || itemIcon(selfJobTrustCost.itemId)"
                        :alt="selfJobTrustCost.name"
                        @error="markAvatarFailed(`self-trust-cost-${selfJobTrustCost.itemId}`)"
                      >
                      <span>{{ selfJobTrustCost.text }}</span>
                    </div>
                  </div>
                  <div v-if="selfJobTrustPreview.hasData" class="work-trust-rewards__list">
                    <div
                      v-for="branch in selfJobTrustPreview.branches"
                      :key="`preview-${selfJobTrustPreview.senderOption}-${branch.receiverOption}`"
                      class="work-trust-reward-row"
                    >
                      <span class="work-trust-reward-row__title">{{ branch.label }}</span>
                      <div class="work-trust-reward-row__values">
                        <span v-if="branch.missing" class="work-trust-reward__zero">收益数据暂未下发</span>
                        <template v-else>
                          <span v-if="branch.win > 0" class="work-trust-reward__win">你收获 {{ fmt(branch.win) }} 金币</span>
                          <span v-if="branch.lose > 0" class="work-trust-reward__lose">你损失 {{ fmt(branch.lose) }} 金币</span>
                          <span v-if="branch.win <= 0 && branch.lose <= 0" class="work-trust-reward__zero">你收获 0 金币</span>
                        </template>
                      </div>
                    </div>
                  </div>
                  <p v-else class="rest-muted-text work-trust-rewards__empty">{{ selfJobTrustPreview.missingText }}</p>
                </div>
              </div>
              <div v-else class="rest-empty">暂无兼职信息，可在好友的餐厅求职</div>
              <div class="work-parttime__notes">
                <div v-if="state.employ.todayBuffs?.length" class="rest-muted-text">今日求职特长：{{ state.employ.todayBuffs.map((b: any) => b.name).join('、') }}</div>
                <div v-if="state.employ.activeBuffs?.length" class="rest-muted-text">当前生效增益：{{ state.employ.activeBuffs.map((b: any) => b.name).join('、') }}</div>
                <div class="rest-muted-text">员工职位：厨师 / 服务员 / 安保；到期前记得续聘。</div>
              </div>
            </div>
          </section>

          <!-- 3. 人才市场 -->
          <section class="rest-card work-market-card">
            <div class="rest-card__head">
              <div class="work-market__title-wrap">
                <h3 class="rest-card__title">人才市场 <small>{{ filteredSortedCandidates.length }}/{{ state.candidates.length }} 位候选</small></h3>
              </div>
              <div v-if="state.candidates.length" class="filter-bar">
                <button
                  v-for="opt in candidateFilterOptions"
                  :key="opt.key"
                  type="button"
                  class="filter-chip"
                  :class="{ 'filter-chip--active': candidateFilter === opt.key }"
                  @click="candidateFilter = opt.key"
                >
                  {{ opt.label }}
                  <small>{{ opt.count }}</small>
                </button>
              </div>
            </div>
            <div v-if="state.candidateLocked" class="rest-empty">人才市场功能暂未开放</div>
            <div v-else-if="state.candidateError" class="rest-inline-error">人才市场读取失败：{{ state.candidateError }}</div>
            <div v-else-if="!filteredSortedCandidates.length" class="rest-empty">暂无符合条件的候选人</div>
            <div v-else class="work-candidate-grid">
              <article
                v-for="candidate in filteredSortedCandidates"
                :key="`${candidate.type}:${candidate.staffCfgId}:${candidate.person?.uid || candidate.name}`"
                class="work-candidate-card"
                :class="{ 'work-candidate-card--unavailable': !candidate.hireable }"
              >
                <div class="work-candidate-card__body">
                  <div class="work-candidate-card__top">
                    <img v-if="candidate.avatar && !avatarFailed(`candidate-${candidate.type}:${candidate.staffCfgId}:${candidate.person?.uid || candidate.name}`)" class="employee-avatar employee-avatar--img employee-avatar--candidate" :src="candidate.avatar" :alt="candidate.name" @error="markAvatarFailed(`candidate-${candidate.type}:${candidate.staffCfgId}:${candidate.person?.uid || candidate.name}`)">
                    <div v-else class="employee-avatar employee-avatar--candidate">{{ avatarInitial(candidate.name) }}</div>
                    <div class="min-w-0 flex-1">
                      <div class="work-candidate-card__head">
                        <b class="work-candidate-card__name">{{ candidate.name }}</b>
                        <span class="rest-tag">{{ candidate.typeName }}</span>
                        <span class="rest-tag" :class="`cand-eval--${candidateEval(candidate).key}`">{{ candidateEval(candidate).label }}</span>
                        <span v-if="isWatchedCandidate(candidate)" class="rest-tag staff-watch-badge">已监听·到点自动雇佣</span>
                      </div>
                      <div v-if="candidate.buffs?.length" class="work-candidate-card__buffs">
                        <span v-for="b in candidate.buffs" :key="`${candidate.staffCfgId}:${b.cfgId}:${b.type}`" class="rest-tag" :class="buffGradeClass(b.grade) || 'rest-tag--muted'">{{ buffGradeLabel(b) }}</span>
                      </div>
                    </div>
                  </div>
                  <div
                    class="work-candidate-status"
                    :class="`work-candidate-status--${candidateCountdown(candidate, effectiveNowMs).tone}`"
                  >
                    <span class="work-candidate-status__main">
                      <span class="work-candidate-status__dot" aria-hidden="true" />
                      <span
                        v-if="candidateCountdown(candidate, effectiveNowMs).stateKey === 'hireable'"
                        class="i-carbon-checkmark-outline work-candidate-status__icon"
                        aria-hidden="true"
                      />
                      <span
                        v-else
                        class="i-carbon-time work-candidate-status__icon"
                        aria-hidden="true"
                      />
                      <strong class="work-candidate-status__label">{{ candidateCountdown(candidate, effectiveNowMs).label }}</strong>
                    </span>
                    <span v-if="candidateCountdown(candidate, effectiveNowMs).countdownLabel" class="work-candidate-status__countdown tabular-nums">
                      {{ candidateCountdown(candidate, effectiveNowMs).countdownLabel }}
                    </span>
                    <span v-if="candidateCountdown(candidate, effectiveNowMs).hint" class="work-candidate-status__hint">
                      {{ candidateCountdown(candidate, effectiveNowMs).hint }}
                    </span>
                  </div>
                  <div v-if="candidate.restaurant || (candidate.employerShop && candidate.type === 2) || candidate.job?.roleName" class="work-candidate-card__meta">
                    <div v-if="candidate.restaurant">所属餐厅：{{ candidate.restaurant.name }} · Lv.{{ candidate.restaurant.level }} · 装修评分 {{ candidate.restaurant.decorScore }}</div>
                    <div v-if="candidate.employerShop && candidate.type === 2">当前在职：{{ candidate.employerShop.name }}</div>
                    <div v-if="candidate.job?.roleName">擅长职位：{{ candidate.job.roleName }}{{ candidate.job.specialty ? ` · 今日特长：${candidate.job.specialty}` : '' }}</div>
                  </div>
                </div>

                <div class="work-candidate-card__footer">
                  <template v-if="candidate.hireable">
                    <div class="work-candidate-card__controls">
                      <BaseSelect
                        size="sm"
                        class="work-role-select"
                        :model-value="hireRoles[candidateRoleKey(candidate)] ?? defaultCandidateRole(candidate)"
                        :options="STAFF_ROLE_OPTIONS"
                        @update:model-value="hireRoles[candidateRoleKey(candidate)] = Number($event)"
                      />
                      <div class="work-candidate-card__options">
                        <BaseButton
                          v-for="option in candidate.options"
                          :key="option.optionId"
                          size="sm"
                          variant="secondary"
                          :loading="busy"
                          :disabled="busy || Boolean(hireBlockReason(hireRoles[candidateRoleKey(candidate)] ?? defaultCandidateRole(candidate)))"
                          :title="hireBlockReason(hireRoles[candidateRoleKey(candidate)] ?? defaultCandidateRole(candidate)) || undefined"
                          @click="hire(candidate, option)"
                        >
                          {{ option.durationName }} · {{ fmt(option.wage) }} 金币
                        </BaseButton>
                      </div>
                    </div>
                    <div
                      v-if="hireBlockReason(hireRoles[candidateRoleKey(candidate)] ?? defaultCandidateRole(candidate))"
                      class="work-candidate-card__block"
                      role="status"
                    >
                      {{ hireBlockReason(hireRoles[candidateRoleKey(candidate)] ?? defaultCandidateRole(candidate)) }}
                    </div>
                  </template>
                  <div v-else class="work-candidate-card__unavailable">
                    {{ candidate.stateName }} · 暂不可雇佣
                  </div>
                </div>
              </article>
            </div>
          </section>

          <!-- 4. 雇佣记录（默认折叠） -->
          <details class="rest-card work-history">
            <summary class="work-history__summary">
              <h3 class="rest-card__title work-history__title">
                <span class="work-history__chevron" aria-hidden="true">▸</span>
                <span>雇佣记录 <small>{{ state.employ.records?.length || 0 }} 条</small></span>
              </h3>
            </summary>
            <div class="work-history__body">
              <div v-if="!state.employ.records?.length" class="rest-empty">暂无雇佣记录</div>
              <div v-for="record in state.employ.records || []" :key="record.employmentId" class="work-record-row">
                <div class="work-record-row__info">
                  <img v-if="record.avatar && !avatarFailed(`record-${record.employmentId}`)" class="employee-avatar employee-avatar--img" :src="record.avatar" :alt="record.name" @error="markAvatarFailed(`record-${record.employmentId}`)">
                  <div v-else class="employee-avatar">{{ avatarInitial(record.name) }}</div>
                  <div class="min-w-0">
                    <b>{{ record.name }} · {{ record.roleName }}</b>
                    <div class="rest-muted-text">{{ fmtSec(record.startAt) }} ~ {{ fmtSec(record.endAt) }} · 工作 {{ formatWorkDuration(record.workSec) }}</div>
                  </div>
                </div>
                <span class="rest-tag work-record-row__pay">员工所得 {{ fmt(record.employeeFinal) }} · 雇主返还 {{ fmt(record.employerRefund) }}</span>
              </div>
            </div>
          </details>
        </template>

        <!-- 好友 -->
        <template v-else-if="activeSection === 'friends'">
          <section class="rest-card friend-hero">
            <div>
              <div class="rest-kicker">好友餐厅</div>
              <h3 class="rest-card__title">串门、打扫与偷师 <small>{{ state.friends.length }} 位好友 · {{ openedFriendCount }} 位已开启餐厅</small></h3>
              <p class="rest-muted-text">按餐厅等级从高到低排序，未开启餐厅的好友显示在最后。点击「查看餐厅」会进入好友餐厅读取装修、员工和可偷师菜谱；点击「帮忙打扫」会进入好友餐厅清理垃圾并获得奖励。</p>
            </div>
            <img src="/restaurant-assets/ui/icon-clean.png" alt="打扫" class="friend-hero__icon">
          </section>

          <section v-if="visit" class="rest-card visit-card visit-card--scene">
            <div class="rest-card__head">
              <div>
                <h3 class="rest-card__title">{{ visit.info?.name || '好友餐厅' }} <small>Lv.{{ visit.info?.level || '-' }} · 装修等级 Lv.{{ visit.decor?.level ?? '-' }} · 装修评分 {{ visit.decor?.score ?? '-' }}</small></h3>
                <div class="rest-muted-text">
                  员工 {{ visit.employees?.length || 0 }} 人 · 在售菜品 {{ (visit.slots || []).filter((s: any) => s.active && s.dishId > 0).length }} 道 · 家具 {{ visit.layout?.placements?.length || 0 }} 件
                  <template v-if="visit.cuisineName"> · {{ visit.cuisineName }}</template>
                </div>
              </div>
              <div class="rest-actions">
                <span v-if="visit.hostType" class="rest-tag rest-tag--muted">机器人餐厅</span>
                <button type="button" class="link-btn" @click="restaurant.clearVisit()">关闭</button>
              </div>
            </div>
            <div class="visit-scene-layout">
              <div class="visit-scene-layout__scene">
                <RestaurantSceneCanvas
                  :visit="visit"
                  :loading="busy"
                  :cleaning-busy="busy"
                  @clean-trash="cleanFriend({ gid: visit.gid })"
                  @refresh="visitFriend({ gid: visit.gid, hostType: visit.hostType })"
                >
                  <template #actions>
                    <BaseButton variant="secondary" size="sm" :loading="busy" :disabled="busy" @click="visitFriend({ gid: visit.gid, hostType: visit.hostType })">刷新</BaseButton>
                    <BaseButton
                      variant="primary"
                      size="sm"
                      :loading="busy"
                      :disabled="busy || !!visit.hostType || !visit.social?.canCleanTrash || !visit.social?.trashes?.length"
                      :title="visit.hostType ? '机器人餐厅不支持打扫' : (visit.social?.trashes?.length ? `可清理 ${visit.social.trashes.length} 处垃圾` : '当前没有可清理的垃圾')"
                      @click="cleanFriend({ gid: visit.gid })"
                    >
                      <img src="/restaurant-assets/ui/icon-clean.png" alt="" class="btn-icon">帮忙打扫
                    </BaseButton>
                  </template>
                </RestaurantSceneCanvas>
              </div>
              <div class="visit-scene-layout__detail">
                <div class="visit-stats">
                  <div><span>装修等级</span><b>Lv.{{ visit.decor?.level ?? '-' }} · {{ visit.decor?.score ?? '-' }} 分</b></div>
                  <div><span>餐厅等级</span><b>Lv.{{ visit.info?.level || '-' }}</b></div>
                  <div><span>员工</span><b>{{ (visit.employees || []).map((e: any) => e.name).join('、') || '无' }}</b></div>
                </div>
                <h4 class="rest-subtitle">在售菜品</h4>
                <div class="visit-menu">
                  <div v-for="slot in (visit.slots || []).filter((s: any) => s.active && s.dishId > 0)" :key="slot.slotId" class="visit-menu__item">
                    <img class="dish-icon dish-icon--sm" :src="slot.dishIcon" :alt="slot.dishName">
                    <span class="rest-dish-name">{{ slot.kindName }} · <span class="rest-dish-name">{{ slot.dishName }}<span v-if="Number(slot.dishLevel) > 0" class="recipe-level-chip">Lv.{{ slot.dishLevel }}</span></span>（{{ slot.stock }}/{{ slot.maxStock }}）</span>
                  </div>
                </div>
                <div v-if="visit.social?.trashes?.length" class="rest-muted-text">
                  可清理垃圾 {{ visit.social.trashes.length }} 处：
                  <span v-for="trash in visit.social.trashes.slice(0, 5)" :key="trash.trashId" class="reward-chip">{{ trash.itemName || '垃圾' }} ×{{ trash.itemCount || 1 }}</span>
                </div>
                <div v-else class="rest-muted-text">好友餐厅当前没有可清理垃圾</div>
                <h4 class="rest-subtitle">可偷师菜谱</h4>
                <div v-if="!visit.studyCandidates?.length" class="rest-empty">暂无可偷师菜谱，或好友未开放偷师</div>
                <div v-else class="study-candidate-grid">
                  <div v-for="candidate in visit.studyCandidates" :key="candidate.recipeId" class="study-candidate">
                    <img class="dish-icon" :src="candidate.dish.icon" :alt="candidate.dish.name" loading="lazy">
                    <div class="study-candidate__body">
                      <b class="rest-dish-name">{{ candidate.dish.name }}<span v-if="Number(candidate.level || candidate.dish.level) > 0" class="recipe-level-chip">Lv.{{ candidate.level || candidate.dish.level }}</span></b>
                      <div class="rest-muted-text">{{ candidate.dish.typeName }} · {{ candidate.dish.cuisineName }}</div>
                      <div class="rest-muted-text">耗时约 {{ fmtRemaining(candidate.durationSec) }} · 熟练度上限 {{ candidate.mastery }}</div>
                      <div v-if="candidate.cost" class="rest-muted-text">消耗 {{ candidate.cost.name }} ×{{ candidate.cost.amount }}</div>
                    </div>
                    <NButton size="tiny" type="primary" :loading="busy" @click="dispatchStudy(candidate)">派遣偷师</NButton>
                  </div>
                </div>
              </div>
            </div>
          </section>
          <section class="rest-card">
            <h3 class="rest-card__title">我的好友 <small>{{ state.friends.length }} 位 · 已开启 {{ openedFriendCount }} 位</small></h3>
            <div v-if="!state.friends.length" class="rest-empty">好友列表尚未同步，请先到农场「好友」页刷新一次好友列表</div>
            <div class="friend-grid">
              <div v-for="friend in sortedFriends" :key="friend.gid" class="friend-card" :class="{ 'friend-card--closed': !isFriendRestaurantOpened(friend) }">
                <img v-if="friend.avatarUrl && !failedAvatars[friend.gid]" :src="friend.avatarUrl" :alt="friend.name" class="friend-card__avatar" @error="failedAvatars[friend.gid] = true">
                <div v-else class="friend-card__avatar friend-card__avatar--fallback">{{ friendInitial(friend) }}</div>
                <div class="friend-card__body">
                  <b>{{ friend.name }}</b>
                  <div v-if="isFriendRestaurantOpened(friend)" class="rest-muted-text friend-card__shop">
                    <span>餐厅 Lv.{{ friend.restaurantLevel || '—' }}<span v-if="friend.restaurantName"> · {{ friend.restaurantName }}</span></span>
                    <span v-if="friendCuisineName(friend)" class="rest-tag friend-card__cuisine">
                      <img class="rst-cuisine-logo" :src="cuisineLogo(friend.restaurantCuisineId)" alt="">{{ friendCuisineName(friend) }}
                    </span>
                  </div>
                  <div v-else class="rest-muted-text"><span class="rest-tag rest-tag--muted">未开启餐厅</span></div>
                  <div class="rest-muted-text friend-card__farm">农场 Lv.{{ friend.level || '—' }}</div>
                  <span v-if="friend.closeFriendLevel" class="rest-tag">密友 Lv.{{ friend.closeFriendLevel }}</span>
                  <span v-else class="rest-tag rest-tag--muted">普通好友</span>
                  <span
                    v-if="!friend.hostType && friendStaffStatusPill(friend.staffInfo)"
                    class="friend-staff-pill tabular-nums"
                    :class="friendStaffStatusPill(friend.staffInfo)!.cls"
                  >
                    {{ friendStaffStatusPill(friend.staffInfo)!.text }}
                  </span>
                  <template v-if="!friend.hostType && friend.staffInfo">
                    <span
                      v-for="b in friend.staffInfo.todayBuffs || []"
                      :key="`fbuff-${friend.gid}-${b.cfgId || b.type}-${b.grade}`"
                      class="rest-tag"
                      :class="buffGradeClass(b.grade)"
                      :title="b.desc || buffGradeLabel(b)"
                    >
                      {{ buffGradeLabel(b) }}
                    </span>
                    <span
                      v-if="friendBuffEval(friend.staffInfo).key === 'new' || friendBuffEval(friend.staffInfo).key === 'upgrade'"
                      class="rest-tag"
                      :class="`cand-eval--${friendBuffEval(friend.staffInfo).key}`"
                    >
                      {{ friendBuffEval(friend.staffInfo).label }}
                    </span>
                    <span v-if="!(friend.staffInfo.todayBuffs || []).length" class="rest-tag staff-status--none">无特长</span>
                  </template>
                  <div
                    v-if="!friend.hostType && friend.staffInfo?.canHire && quickHireFriendGid === String(friend.gid)"
                    class="friend-hire-bar"
                    @click.stop
                  >
                    <select
                      class="employee-role-select"
                      :value="friendHireRoles[String(friend.gid)] ?? defaultFriendHireRole(friend.staffInfo)"
                      @change="friendHireRoles[String(friend.gid)] = Number(($event.target as HTMLSelectElement).value)"
                    >
                      <option :value="1">厨师</option>
                      <option :value="2">服务员</option>
                      <option :value="3">安保</option>
                    </select>
                    <NButton
                      v-for="option in friend.staffInfo.options"
                      :key="option.optionId"
                      size="tiny"
                      :loading="busy"
                      @click.stop="hireFriendFromList(friend, option)"
                    >
                      {{ option.durationName }} · {{ fmt(option.wage) }} 金币
                    </NButton>
                  </div>
                </div>
                <div class="friend-card__actions">
                  <NButton
                    v-if="!friend.hostType && friend.staffInfo?.canHire"
                    size="tiny"
                    :disabled="busy"
                    title="选择岗位与时长，直接雇佣该好友"
                    @click.stop="toggleQuickHire(friend)"
                  >
                    {{ quickHireFriendGid === String(friend.gid) ? '收起招聘' : '招聘' }}
                  </NButton>
                  <NButton size="tiny" :disabled="!isFriendRestaurantOpened(friend)" :loading="busy" @click="visitFriend(friend)">查看餐厅</NButton>
                  <NButton size="tiny" :disabled="!isFriendRestaurantOpened(friend)" :loading="busy" @click="cleanFriend(friend)">
                    <img src="/restaurant-assets/ui/icon-clean.png" alt="" class="btn-icon">帮忙打扫
                  </NButton>
                </div>
              </div>
            </div>
          </section>
        </template>
      </template>

      <!-- 辞职预览弹层 -->
      <div v-if="resignPreview" class="dish-modal" @click.self="resignPreview = null">
        <div class="dish-modal__panel">
          <div class="dish-modal__head">
            <h3>确认辞职</h3>
            <button type="button" class="link-btn" @click="resignPreview = null">关闭</button>
          </div>
          <p class="rest-muted-text">辞去「{{ resignPreview.shopName || '当前兼职' }}」的兼职，预计损失 {{ fmt(resignPreview.lostWage) }} 工资，并结算已有工资。</p>
          <div class="rest-actions">
            <NButton size="small" @click="resignPreview = null">取消</NButton>
            <NButton size="small" type="warning" :loading="busy" @click="confirmResign">确认辞职</NButton>
          </div>
        </div>
      </div>

      <!-- 解雇员工确认弹层：先预览返还工资再确认解雇 -->
      <div v-if="dismissPreview" class="dish-modal" @click.self="!busy && (dismissPreview = null)">
        <div class="dish-modal__panel">
          <div class="dish-modal__head">
            <h3>确认解雇员工</h3>
            <button type="button" class="link-btn" @click="dismissPreview = null">关闭</button>
          </div>
          <p class="rest-muted-text">
            当前尚未解雇「{{ dismissPreview.name || '当前员工' }}」（{{ dismissPreview.roleName || '员工' }}）。只有点击「确认解雇」后才会执行，预计返还 {{ fmt(dismissPreview.refund) }} 美食金币并释放该岗位空位。
          </p>
          <div class="rest-actions">
            <NButton size="small" :disabled="busy" @click="dismissPreview = null">取消</NButton>
            <NButton size="small" type="error" :loading="busy" @click="confirmDismissStaff">确认解雇</NButton>
          </div>
        </div>
      </div>

      <!-- 一键装修卡线升级方案弹层 -->
      <Teleport to="body">
        <div v-if="showAutoDecor" class="dish-modal auto-decor-modal" @click.self="showAutoDecor = false">
          <div class="dish-modal__panel auto-decor-modal__panel">
          <div class="dish-modal__head">
            <h3>一键生成最高性价比装修方案</h3>
            <button type="button" class="link-btn" @click="showAutoDecor = false">关闭</button>
          </div>
          <p class="rest-muted-text">优先复用已拥有家具与皮肤，在预算内计算能达到的最高装修等级，并用最少花费刚好跨过该等级门槛；生成阶段仅做官方只读预览，不扣费。</p>
          <div class="auto-decor-form">
            <div class="auto-decor-field">
              <label>规划策略</label>
              <div class="kind-switch">
                <button
                  type="button"
                  class="kind-btn"
                  :class="{ 'kind-btn--active': autoDecorForm.strategy === 'minCostThreshold' }"
                  @click="autoDecorForm.strategy = 'minCostThreshold'"
                >
                  卡线升级（最少花费，推荐）
                </button>
                <button
                  type="button"
                  class="kind-btn"
                  :class="{ 'kind-btn--active': autoDecorForm.strategy === 'onlyOwned' }"
                  @click="autoDecorForm.strategy = 'onlyOwned'"
                >
                  纯已有物品（0花费）
                </button>
              </div>
            </div>
            <div class="auto-decor-row">
              <div v-if="autoDecorForm.strategy === 'minCostThreshold'" class="auto-decor-field">
                <label>餐厅金币预算<small v-if="currentGoldBalance !== null">（上限 {{ fmt(currentGoldBalance) }}）</small></label>
                <input
                  v-model="autoDecorForm.budgetInput"
                  class="rename-input"
                  type="number"
                  min="0"
                  :max="currentGoldBalance ?? undefined"
                  step="100"
                  placeholder="留空则按当前余额"
                  @input="clampAutoDecorBudgetInput(false)"
                  @change="clampAutoDecorBudgetInput(true)"
                  @blur="clampAutoDecorBudgetInput(true)"
                >
              </div>
              <div class="auto-decor-field">
                <label>目标装修等级（可选）</label>
                <select v-model="autoDecorForm.targetLevel" class="rename-input">
                  <option value="">自动冲击预算内最高等级</option>
                  <option v-for="lv in autoDecorTargetOptions" :key="lv.level" :value="String(lv.level)">
                    Lv.{{ lv.level }}（需评分 {{ fmt(lv.requiredScore) }}）
                  </option>
                </select>
              </div>
            </div>
            <label class="auto-decor-check">
              <input v-model="autoDecorForm.allowDiamond" type="checkbox">
              <span>允许消耗钻石（默认关闭，仅在勾选时才考虑钻石家具/皮肤）</span>
            </label>
          </div>
          <div class="rest-actions">
            <NButton size="small" type="primary" :loading="autoDecorLoading" :disabled="busy" @click="runAutoDecorPlan">
              {{ autoDecorPlan ? '重新计算方案' : '计算最优方案' }}
            </NButton>
            <NButton size="small" @click="showAutoDecor = false">关闭</NButton>
          </div>
          <div v-if="autoDecorError" class="rest-inline-error">{{ autoDecorError }}</div>

          <div v-if="autoDecorPlan" class="auto-decor-result">
            <div class="auto-decor-summary">
              <div class="auto-decor-stat">
                <span>装修等级</span>
                <b>
                  Lv.{{ autoDecorPlan.serverPreview?.decorChange?.oldDecorLevel ?? autoDecorPlan.currentLevel }}
                  →
                  Lv.{{ autoDecorPlan.serverPreview?.decorChange?.newDecorLevel ?? autoDecorPlan.plannedLevel }}
                </b>
              </div>
              <div class="auto-decor-stat">
                <span>装修评分</span>
                <b>
                  {{ fmt(autoDecorPlan.serverPreview?.decorChange?.oldScore ?? autoDecorPlan.currentScore) }}
                  →
                  {{ fmt(autoDecorPlan.serverPreview?.decorChange?.newScore ?? autoDecorPlan.plannedScore) }}
                </b>
                <small v-if="autoDecorPlan.targetScore">目标门槛 {{ fmt(autoDecorPlan.targetScore) }}</small>
              </div>
              <div class="auto-decor-stat">
                <span>权威预览消耗</span>
                <b v-if="(autoDecorPlan.serverPreview?.costs || []).length">
                  {{ autoDecorPlan.serverPreview.costs.map((c: any) => `${c.name} ×${fmt(c.amount)}`).join('、') }}
                </b>
                <b v-else>0 花费</b>
                <small>复用已有 {{ autoDecorPlan.ownedReusedCount }} 件 · 变动 {{ autoDecorPlan.changedCount }} 处</small>
              </div>
            </div>

            <div v-if="autoDecorPlan.purchasedItems?.length" class="auto-decor-list">
              <div class="auto-decor-list__title">需新购项目（{{ autoDecorPlan.purchasedItems.length }} 项）</div>
              <ul>
                <li v-for="(item, idx) in autoDecorPlan.purchasedItems" :key="`${item.kind}-${item.itemId}-${idx}`">
                  <span class="auto-decor-item__name">
                    {{ item.name }}
                    <small>{{ item.kind === 'skin' ? '皮肤' : '家具' }} ×{{ item.count }}</small>
                  </span>
                  <span class="auto-decor-item__meta">+{{ fmt(item.scoreGain) }} 分 · {{ fmt(item.totalPrice) }}</span>
                </li>
              </ul>
            </div>
            <div v-else class="auto-decor-empty">
              <p class="rest-muted-text">本方案未新增购买，完全复用仓库与店内已有家具/皮肤。</p>
              <p v-if="autoDecorPlan.diagnostics" class="rest-muted-text">
                诊断信息：有效预算 {{ fmt(autoDecorPlan.diagnostics.effectiveBudget ?? autoDecorPlan.budget ?? 0) }} 金币
                · 可购家具 {{ autoDecorPlan.diagnostics.purchasableFurnitureCount ?? 0 }} 种
                · 可购皮肤 {{ autoDecorPlan.diagnostics.purchasableSkinCount ?? 0 }} 套
                <template v-if="autoDecorPlan.diagnostics.zeroPurchaseReason">
                  · 原因：{{ autoDecorPlan.diagnostics.zeroPurchaseReason }}
                </template>
              </p>
            </div>

            <ul v-if="autoDecorPlan.notes?.length" class="auto-decor-notes">
              <li v-for="(note, idx) in autoDecorPlan.notes" :key="idx">{{ note }}</li>
            </ul>

            <div class="rest-actions auto-decor-result__actions">
              <NButton size="small" type="primary" :disabled="busy" @click="importAutoDecorToEditor">导入到编辑器微调（推荐）</NButton>
              <NButton size="small" :loading="busy" :disabled="busy || !autoDecorPlan.changedCount" @click="applyAutoDecorDirectly">直接保存并购买</NButton>
            </div>
          </div>
        </div>
      </div>
      </Teleport>

      <!-- 互动（信任检查）面板 -->
      <div v-if="showTrustCheck && trustCheck" class="dish-modal" @click.self="showTrustCheck = false">
        <div class="dish-modal__panel">
          <div class="dish-modal__head">
            <h3>员工互动</h3>
            <button type="button" class="link-btn" @click="showTrustCheck = false">关闭</button>
          </div>
          <p class="rest-muted-text">「{{ trustCheck.shopName || '当前兼职' }}」· 互动 #{{ trustCheck.checkId }} · 截止 {{ fmtSec(trustCheck.deadlineAt) }}</p>
          <div class="info-list info-list--compact">
            <div><span>发起方</span><b>{{ trustSenderOptionLabel(trustCheck.senderOption) }}</b></div>
            <div><span>回应方</span><b>{{ trustReceiverOptionLabel(trustCheck.receiverOption) }}</b></div>
            <div><span>下一步操作</span><b>{{ trustNextActionLabel(trustCheck.nextAction) }}</b></div>
            <div><span>互动状态</span><b role="status">{{ trustStatus }}</b></div>
          </div>
          <div class="work-trust-rewards">
            <div class="work-trust-rewards__head">
              <span class="work-strip-label">{{ activeTrustSettled ? '互动收益 · 已结算' : (activeTrustExpected?.label ? `互动收益 · 预期（${activeTrustExpected.label}）` : '互动收益 · 预期') }}</span>
              <div v-if="activeTrustCost" class="work-trust-cost">
                <img
                  v-if="(activeTrustCost.icon || itemIcon(activeTrustCost.itemId)) && !avatarFailed(`trust-cost-${trustCheck.checkId}-${activeTrustCost.itemId}`)"
                  class="work-trust-cost__icon"
                  :src="activeTrustCost.icon || itemIcon(activeTrustCost.itemId)"
                  :alt="activeTrustCost.name"
                  @error="markAvatarFailed(`trust-cost-${trustCheck.checkId}-${activeTrustCost.itemId}`)"
                >
                <span>{{ activeTrustCost.text }}</span>
              </div>
            </div>
            <div v-if="activeTrustSettled" class="work-trust-rewards__list">
              <div class="work-trust-reward-row work-trust-reward-row--current">
                <span class="work-trust-reward-row__title">{{ activeTrustSettled.title ? `结算结果 · ${activeTrustSettled.title}` : '结算结果' }}</span>
                <div class="work-trust-reward-row__values">
                  <span v-if="activeTrustSettled.win > 0" class="work-trust-reward__win">你收获 +{{ fmt(activeTrustSettled.win) }} 金币</span>
                  <span v-if="activeTrustSettled.lose > 0" class="work-trust-reward__lose">你损失 -{{ fmt(activeTrustSettled.lose) }} 金币</span>
                  <span v-if="activeTrustSettled.win <= 0 && activeTrustSettled.lose <= 0" class="work-trust-reward__zero">你收获 0 金币</span>
                </div>
              </div>
            </div>
            <div v-else-if="activeTrustExpected?.hasData" class="work-trust-rewards__list">
              <div
                v-for="branch in activeTrustExpected.branches"
                :key="`modal-${activeTrustExpected.senderOption}-${branch.receiverOption}`"
                class="work-trust-reward-row"
              >
                <span class="work-trust-reward-row__title">{{ branch.label }}</span>
                <div class="work-trust-reward-row__values">
                  <span v-if="branch.missing" class="work-trust-reward__zero">收益数据暂未下发</span>
                  <template v-else>
                    <span v-if="branch.win > 0" class="work-trust-reward__win">你收获 {{ fmt(branch.win) }} 金币</span>
                    <span v-if="branch.lose > 0" class="work-trust-reward__lose">你损失 {{ fmt(branch.lose) }} 金币</span>
                    <span v-if="branch.win <= 0 && branch.lose <= 0" class="work-trust-reward__zero">你收获 0 金币</span>
                  </template>
                </div>
              </div>
            </div>
            <p v-else class="rest-muted-text work-trust-rewards__empty">收益数据暂未下发</p>
          </div>
          <div v-if="trustCheck.hasUnreadResult" class="rest-actions">
            <BaseButton size="sm" variant="secondary" :loading="busy" @click="markTrustCheckViewed">标记结果已读</BaseButton>
          </div>
          <div v-else class="rest-actions">
            <BaseButton v-for="opt in TRUST_RECEIVER_OPTIONS" :key="`decide-${opt.value}`" size="sm" variant="primary" :loading="busy" @click="decideTrustCheck(opt.value)">{{ opt.label }}</BaseButton>
          </div>
        </div>
      </div>

      <!-- 编辑餐厅名弹层 -->
      <div v-if="showRename" class="dish-modal" @click.self="showRename = false">
        <div class="dish-modal__panel">
          <div class="dish-modal__head">
            <h3>编辑餐厅名</h3>
            <button type="button" class="link-btn" @click="showRename = false">关闭</button>
          </div>
          <p class="rest-muted-text">使用官方 RenameRestaurant 接口保存，名称最多 20 个字。</p>
          <input v-model="renameInput" class="rename-input" type="text" maxlength="20" placeholder="请输入餐厅名称" @keyup.enter="submitRename">
          <div v-if="renameError" class="rest-inline-error">{{ renameError }}</div>
          <div class="rest-actions">
            <NButton size="small" @click="showRename = false">取消</NButton>
            <NButton size="small" type="primary" :loading="busy" @click="submitRename">保存名称</NButton>
          </div>
        </div>
      </div>

      <!-- 菜品详情弹层 -->
      <div v-if="detailDish" class="dish-modal" @click.self="detailDish = null">
        <div class="dish-modal__panel">
          <div class="dish-modal__head">
            <img class="dish-icon dish-icon--lg" :src="detailDish.icon" :alt="detailDish.name">
            <div>
              <h3 class="rest-dish-name">{{ detailDish.name }}<span v-if="Number(detailDish.level) > 0" class="recipe-level-chip">Lv.{{ detailDish.level }}</span></h3>
              <div class="rest-muted-text">{{ detailDish.typeName || (detailDish.type === 'side' ? '配餐' : '主菜') }} · {{ detailDish.cuisineName || '—' }}</div>
            </div>
            <button type="button" class="link-btn" @click="detailDish = null">关闭</button>
          </div>
          <p class="rest-muted-text">{{ detailDish.desc || '暂无菜品描述' }}</p>
          <div class="info-list info-list--compact">
            <div><span>售价</span><b>{{ fmt(detailDish.price) }}</b></div>
            <div><span>利润</span><b>{{ fmt(detailDish.profit) }}</b></div>
            <div><span>经验</span><b>{{ fmt(detailDish.exp) }}</b></div>
            <div><span>解锁等级</span><b>{{ unlockLabel(detailDish) }}</b></div>
          </div>
          <div v-if="detailDish.status === 1" class="trial-box">
            <h4 class="rest-subtitle">试做配方（选择食材）</h4>
            <div class="trial-chips">
              <button v-for="ing in detailDish.ingredients || []" :key="ing" type="button" class="cuisine-chip" :class="{ 'cuisine-chip--active': selectedIngredients(detailDish).includes(Number(ing)) }" @click="toggleIngredient(detailDish, Number(ing))">
                {{ itemName(ing) }}
              </button>
            </div>
            <div class="rest-muted-text">已选 {{ selectedIngredients(detailDish).length }} 种 · 试做失败 {{ detailDish.trialProgress?.failCount || 0 }} 次</div>
            <div v-if="detailDish.trialProgress?.ingredientIds?.length" class="rest-muted-text">上次提交：{{ detailDish.trialProgress.ingredientIds.map((id: number) => itemName(id)).join('、') }}</div>
            <div class="rest-actions">
              <NButton size="small" :disabled="!selectedIngredients(detailDish).length" :loading="busy" @click="trialRecipe(detailDish)">试做</NButton>
              <NButton v-if="detailDish.trialProgress?.canReveal" size="small" :loading="busy" @click="revealRecipe(detailDish)">查看正确配方</NButton>
              <NButton size="small" type="primary" :loading="busy" @click="research(detailDish)">开始研发</NButton>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.restaurant-page {
  --rest-ink: #3d2a1b;
  --rest-muted: #8a725f;
  --rest-orange: #d97932;
  --rest-orange-soft: #fff1df;
  --rest-green: #3f8f5b;
  --rest-card: #fffdf7;
  --rest-line: rgba(119, 82, 45, 0.12);
  --rest-card-soft: #fff8ee;
  --rest-card-muted: #f5efe5;
  --rest-soft: #f6efe4;
  --rest-input: #fffaf2;
  --rest-track: #efe4d3;
  --rest-line-strong: rgba(119, 82, 45, 0.22);
  --rest-line-accent: rgba(217, 121, 50, 0.45);
  --rest-ok-bg: #e8f5ec;
  --rest-warn-bg: #fdece8;
  --rest-alert-bg: #fff4e8;
  --rest-accent-ink: #a6551a;
  --rest-danger: #c2412d;
  --rest-danger-ink: #b42318;
  --rest-green-text: #2f7a4b;
  --rest-icon-a: #fff1df;
  --rest-icon-b: #f8e5cc;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 14px;
  color: var(--rest-ink);
}
.restaurant-page :deep(.ui-tab) { color: inherit; }

.rest-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
.rest-grid--hero { grid-template-columns: minmax(300px, 1.35fr) minmax(260px, 1fr); }
.rest-card {
  display: flex; min-width: 0; flex-direction: column; gap: 12px; padding: 16px;
  border: 1px solid var(--rest-line); border-radius: 18px;
  background: var(--rest-card); box-shadow: 0 10px 26px rgba(96, 64, 34, 0.07);
}
.rest-hero {
  position: relative; overflow: hidden;
  background-image: linear-gradient(120deg, rgba(255, 248, 235, 0.94), rgba(255, 236, 211, 0.92)), url('/restaurant-assets/ui/bg-create.png');
  background-size: cover;
}
.rest-hero__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.rest-hero__medal { font-size: 40px; filter: drop-shadow(0 4px 8px rgba(160, 95, 30, 0.2)); }
.rest-kicker { color: var(--rest-muted); font-size: 12px; letter-spacing: 0.08em; }
.rest-hero__title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rest-hero__title h2, .rest-card__heading { margin: 0; font-size: 22px; font-weight: 700; }
.rest-hero__meta, .rest-muted-text { color: var(--rest-muted); font-size: 13px; line-height: 1.5; }
.rest-muted { color: var(--rest-muted); }
.rest-badge, .rest-tag {
  display: inline-flex; align-items: center; width: fit-content; padding: 2px 8px; border-radius: 999px;
  background: var(--rest-orange-soft); color: #b35d1f; font-size: 12px; line-height: 1.5; white-space: nowrap;
}
.rest-tag--warn { background: #fde8e4; color: #b42318; }
.rest-tag--muted { background: #f0ebe3; color: var(--rest-muted); }
.rest-card__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.rest-card__title { margin: 0; font-size: 16px; font-weight: 700; }
.rest-card__title small { margin-left: 6px; color: var(--rest-muted); font-size: 12px; font-weight: 400; }
.rest-card__title--sub { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--rest-line); }
.rest-subtitle { margin: 4px 0 0; font-size: 14px; }
.rest-actions, .slot-card__restock, .slot-card__replace, .candidate-card__hire { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rest-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid rgba(119, 82, 45, 0.08); }
.rest-row:first-of-type { border-top: 0; }
.rest-row b { margin-right: 8px; }
.rest-row__dish { display: flex; align-items: center; gap: 10px; min-width: 0; }
.rest-empty { padding: 16px 0; color: var(--rest-muted); font-size: 13px; text-align: center; }
.rest-alert { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border-radius: 12px; background: #f5efe5; color: var(--rest-muted); font-size: 13px; }
.rest-alert--error, .rest-error { border-color: rgba(220, 38, 38, 0.25); }
.rest-alert--error, .rest-inline-error, .rest-error__title { color: #b42318; }
.rest-alert--ok { background: #edf8ef; color: var(--rest-green); }
.rest-error { gap: 10px; }
.rest-error__text, .rest-inline-error { font-size: 13px; }
.rest-loading-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--rest-orange); animation: restPulse 1s infinite ease-in-out; }
@keyframes restPulse { 50% { opacity: 0.3; } }

.decor-progress { display: flex; flex-direction: column; gap: 4px; }
.decor-progress__head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
.decor-progress__bar, .slot-card__bar, .warehouse-bar { height: 8px; overflow: hidden; border-radius: 999px; background: #efe4d3; }
.decor-progress__bar > div, .slot-card__bar > div, .warehouse-bar > div { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #f1a04d, #d97932); transition: width 0.4s ease; }
.stat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.stat-grid > div { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 12px; background: #fbf5ea; }
.stat-grid span { color: var(--rest-muted); font-size: 12px; }
.stat-grid b { font-size: 17px; }

.dish-icon { width: 52px; height: 52px; flex: 0 0 auto; border-radius: 14px; background: #fff7ea; object-fit: contain; border: 1px solid rgba(169, 112, 57, 0.12); }
.dish-icon--sm { width: 42px; height: 42px; border-radius: 12px; }
.dish-icon--lg { width: 72px; height: 72px; border-radius: 18px; }
.dish-icon--empty { display: grid; place-items: center; color: var(--rest-muted); font-size: 22px; border-style: dashed; }

.study-banner { border-color: rgba(216, 133, 58, 0.35); background: linear-gradient(110deg, #fff8ed, #fff0db); }
.study-banner__item { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.study-banner__body { flex: 1 1 220px; display: flex; flex-direction: column; gap: 5px; }
.study-banner__actions { display: flex; gap: 6px; }

.task-list { display: flex; flex-direction: column; gap: 8px; }
.task-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 12px; border-radius: 14px; background: #fbf6ec; }
.task-row__main { flex: 1 1 220px; display: flex; flex-direction: column; gap: 5px; }
.task-row__progress { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--rest-muted); }
.task-row__progress .decor-progress__bar { flex: 1 1 120px; }
.task-row__rewards { display: flex; flex-wrap: wrap; gap: 6px; }
.reward-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 999px; background: #fff; color: var(--rest-muted); font-size: 12px; }
.reward-chip img { width: 18px; height: 18px; object-fit: contain; }

.create-card { max-width: 640px; gap: 14px; }
.create-card__title { margin: 0; font-size: 22px; }
.create-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.create-form label, .placement-form label { display: flex; flex-direction: column; gap: 5px; font-size: 13px; color: var(--rest-muted); }
.create-form input, .create-form select, .placement-form input, .slot-card input, .slot-card select, .candidate-card select {
  height: 34px; padding: 0 10px; border: 1px solid var(--rest-line); border-radius: 10px; background: #fff; color: var(--rest-ink);
}
.info-list { display: flex; flex-direction: column; gap: 8px; }
.info-list > div { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
.info-list span { color: var(--rest-muted); }
.info-list--compact { gap: 5px; }
.decor-number { font-size: 34px; font-weight: 750; color: #b35d1f; line-height: 1.1; }
.warehouse-bar { height: 6px; }
.warehouse-grid, .layout-grid, .build-grid, .recipe-grid, .slot-grid, .candidate-grid, .friend-grid, .study-candidate-grid { display: grid; gap: 10px; }
.warehouse-grid { grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); }
.warehouse-item { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 6px; border-radius: 14px; background: #fbf5ea; text-align: center; }
.warehouse-item img { width: 42px; height: 42px; object-fit: contain; }
.warehouse-item__fallback { width: 42px; height: 42px; display: grid; place-items: center; font-size: 24px; }
.warehouse-item b { font-size: 12px; font-weight: 600; }
.warehouse-item span { color: var(--rest-muted); font-size: 12px; }

.layout-grid { grid-template-columns: repeat(auto-fill, minmax(74px, 1fr)); }
.layout-item { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 4px; border-radius: 12px; background: #fbf5ea; font-size: 11px; color: var(--rest-muted); }
.layout-item img { width: 42px; height: 42px; object-fit: contain; }
.layout-item__fallback { width: 42px; height: 42px; display: grid; place-items: center; font-size: 22px; }

.filter-bar, .cuisine-bar { display: flex; gap: 7px; flex-wrap: wrap; }
.filter-chip, .cuisine-chip, .kind-btn {
  display: inline-flex; align-items: center; gap: 4px; padding: 5px 12px; border: 1px solid var(--rest-line);
  border-radius: 999px; background: #fff; color: var(--rest-ink); font-size: 13px; cursor: pointer;
}
.filter-chip small { color: var(--rest-muted); font-size: 11px; }
.filter-chip--active, .cuisine-chip--active, .kind-btn--active { border-color: #e29a55; background: var(--rest-orange-soft); color: #b35d1f; font-weight: 600; }
.kind-switch { display: flex; gap: 6px; }
.kind-btn img { width: 18px; height: 18px; object-fit: contain; }

.build-grid { grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); }
.build-item { display: flex; align-items: center; gap: 10px; padding: 10px; border: 1px solid var(--rest-line); border-radius: 14px; background: #fffaf2; }
.build-item--selected { border-color: #e29a55; box-shadow: 0 0 0 2px rgba(226, 154, 85, 0.2); }
.build-item--locked { opacity: 0.55; }
.build-item__icon { width: 52px; height: 52px; flex: 0 0 auto; display: grid; place-items: center; border-radius: 12px; background: #fff; overflow: hidden; }
.build-item__icon img { width: 48px; height: 48px; object-fit: contain; }
.build-item__body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.build-item__body b { font-size: 13px; }
.build-item__body small { color: var(--rest-muted); font-weight: 400; }
.placement-panel { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; padding: 14px; border-radius: 16px; background: #fbf3e6; border: 1px dashed #e3b887; }
.skin-selection-tip { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 4px; padding: 10px 14px; border-radius: 14px; background: #fff3e2; border: 1px dashed #e3b887; }
.placement-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.placement-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; }
.preview-box { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: 12px; background: #fff; font-size: 13px; }
.link-btn { border: 0; background: transparent; color: #b35d1f; font-size: 13px; cursor: pointer; padding: 0; }
.link-btn:hover { text-decoration: underline; }

.slot-groups { display: flex; flex-direction: column; gap: 18px; }
.slot-group { display: flex; flex-direction: column; gap: 9px; }
.slot-group + .slot-group { padding-top: 16px; border-top: 1px dashed var(--rest-line); }
.slot-group__head { display: flex; align-items: baseline; gap: 8px; }
.slot-group__head h4 { margin: 0; color: var(--rest-ink); font-size: 14px; font-weight: 700; }
.slot-group__head span { color: var(--rest-muted); font-size: 12px; }
.slot-grid { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
.slot-card { display: flex; flex-direction: column; gap: 9px; padding: 12px; border: 1px solid var(--rest-line); border-radius: 14px; background: #fffaf2; }
.slot-card__head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.slot-card__dish { display: flex; align-items: center; gap: 10px; }
.slot-card__dish b { display: block; }
.slot-card__name-wrap { min-width: 0; }
.slot-card__name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.slot-card__name b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slot-card__bar { height: 6px; }
.slot-card input { width: 100px; height: 28px; font-size: 12px; }
.slot-card select { flex: 1 1 130px; height: 28px; font-size: 12px; }

.recipe-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); max-height: 640px; overflow: auto; padding-right: 4px; }
.recipe-card { display: flex; flex-direction: column; gap: 8px; padding: 11px; border: 1px solid var(--rest-line); border-radius: 15px; background: linear-gradient(180deg, #fffdf7, #fff7e8); box-shadow: 0 2px 8px rgba(119, 82, 45, 0.05); }
.recipe-card--locked { opacity: 0.72; background: #f7f0e5; }
.recipe-card__top { display: flex; align-items: flex-start; gap: 10px; }
.recipe-card__thumb { position: relative; display: grid; width: 58px; height: 58px; flex: 0 0 58px; place-items: center; overflow: hidden; border: 1px solid rgba(226, 154, 85, 0.25); border-radius: 14px; background: #fff; }
.recipe-card__img { width: 52px; height: 52px; flex: 0 0 auto; object-fit: contain; }
.recipe-card--locked .recipe-card__img { filter: grayscale(0.35); }
.recipe-card__lock { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(74, 46, 20, 0.36); color: #fff; font-size: 22px; }
.recipe-card__info { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 3px; }
.recipe-card__name-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.recipe-card__name-row b { overflow: hidden; color: var(--rest-ink); font-size: 14px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.recipe-level-chip { flex: none; padding: 1px 6px; border-radius: 999px; background: #fff0d8; color: #b35d1f; font-size: 11px; font-weight: 600; }
.rest-dish-name { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; vertical-align: middle; }
.recipe-card__sub { overflow: hidden; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.recipe-card__benefits { display: flex; gap: 8px; color: var(--rest-muted); font-size: 11px; }
.recipe-card__benefits b { color: var(--rest-ink); font-weight: 600; }
.recipe-card__foot { display: flex; align-items: center; gap: 7px; min-height: 30px; padding-top: 7px; border-top: 1px dashed var(--rest-line); }
.recipe-card__slot-hint { min-width: 0; margin-right: auto; overflow: hidden; color: var(--rest-muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.recipe-state-pill { display: inline-flex; align-items: center; gap: 4px; margin-right: auto; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 1.2; white-space: nowrap; }
.recipe-state-pill--locked { background: #efe6da; color: #a98d72; }
.recipe-state-pill--full { background: #efe4d8; color: #7a6858; }
.recipe-state-pill--warn { background: #fde8e4; color: #b42318; }
.recipe-action-btn { display: inline-flex; align-items: center; justify-content: center; min-width: 64px; height: 29px; padding: 0 14px; border: 0; border-radius: 999px; color: #fff; font-size: 12px; font-weight: 700; white-space: nowrap; cursor: pointer; box-shadow: 0 2px 6px rgba(90, 50, 20, 0.14); transition: filter 0.15s ease, transform 0.15s ease; }
.recipe-action-btn:hover:not(:disabled) { filter: brightness(1.04); transform: translateY(-1px); }
.recipe-action-btn:disabled { opacity: 0.6; cursor: default; }
.recipe-action-btn--restock, .recipe-action-btn--place { background: linear-gradient(180deg, #f6b34f, #e08332); }
.recipe-action-btn--replace { background: linear-gradient(180deg, #9ccf42, #72a92c); }
.recipe-proficiency { display: flex; min-width: 0; flex: 1; align-items: center; gap: 8px; }
.recipe-proficiency__bar { height: 10px; flex: 1; overflow: hidden; border-radius: 999px; background: #e9ddcb; }
.recipe-proficiency__bar > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #b5dc4e, #7db631); transition: width 0.3s ease; }
.recipe-proficiency__text { flex: none; color: #6d8f2d; font-size: 11px; font-weight: 700; white-space: nowrap; }
.recipe-card__detail-link { flex: none; padding: 0; border: 0; background: none; color: var(--rest-muted); font-size: 11px; cursor: pointer; text-decoration: underline; }
.recipe-card__detail-link:hover { color: var(--rest-ink); }

.rest-card--staff { background-image: linear-gradient(135deg, rgba(255, 253, 247, 0.96), rgba(255, 245, 229, 0.9)), url('/restaurant-assets/ui/bg-staff.png'); background-size: cover; background-position: center; }
.employee-row { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid rgba(119, 82, 45, 0.08); }
.employee-row:first-of-type { border-top: 0; }
.employee-avatar { width: 38px; height: 38px; flex: 0 0 auto; display: grid; place-items: center; border-radius: 50%; background: linear-gradient(145deg, #f8c47b, #d97932); color: #fff; font-weight: 700; }
.employee-avatar--candidate { background: linear-gradient(145deg, #8fc89f, #3f8f5b); }
.employee-avatar--img { display: block; object-fit: cover; }
.self-job { display: flex; flex-direction: column; gap: 10px; }
.self-job__head { display: flex; align-items: center; gap: 10px; }
.trust-option { height: 32px; padding: 0 6px; border: 1px solid var(--rest-line); border-radius: 8px; background: #fff; color: var(--rest-ink); font-size: 12px; }
.employee-row__body { flex: 1 1 auto; min-width: 0; }
.candidate-grid { grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
.candidate-card { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--rest-line); border-radius: 14px; background: #fffaf2; }
.candidate-card__info { display: flex; gap: 10px; align-items: flex-start; }
.candidate-card__head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.friend-hero { flex-direction: row; align-items: center; justify-content: space-between; background-image: linear-gradient(100deg, rgba(255, 247, 237, 0.9), rgba(255, 226, 198, 0.86)), url('/restaurant-assets/ui/bg-friend.png'); background-size: cover; }
.friend-hero__icon { width: 38px; height: 38px; object-fit: contain; }
.visit-card { border-color: #e3b887; background: #fffaf2; }
.visit-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.visit-stats > div { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 12px; background: #fff; font-size: 12px; color: var(--rest-muted); }
.visit-stats b { color: var(--rest-ink); font-size: 13px; }
.visit-menu { display: flex; flex-wrap: wrap; gap: 8px; }
.visit-menu__item { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px 4px 4px; border-radius: 999px; background: #fff; font-size: 12px; }
.study-candidate-grid { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.study-candidate { display: flex; align-items: center; gap: 8px; padding: 10px; border-radius: 14px; background: #fff; border: 1px solid var(--rest-line); }
.study-candidate__body { flex: 1 1 auto; min-width: 0; }
.friend-grid { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
.friend-card { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px; border: 1px solid var(--rest-line); border-radius: 14px; background: #fffaf2; }
.friend-card--closed { background: #f7f4ee; opacity: 0.78; }
.friend-card__avatar { width: 44px; height: 44px; flex: 0 0 auto; border-radius: 50%; object-fit: cover; }
.friend-card__avatar--fallback { display: grid; place-items: center; background: linear-gradient(145deg, #f8c47b, #d97932); color: #fff; font-weight: 700; }
.friend-card__body { flex: 1 1 110px; min-width: 0; display: flex; flex-direction: column; gap: 2px; align-items: flex-start; }
.friend-card__farm { font-size: 11px; opacity: 0.75; }
.friend-card__shop { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.friend-card__cuisine { display: inline-flex; align-items: center; gap: 2px; padding: 1px 6px; background: #ffeed8; color: #a95717; font-size: 11px; font-weight: 600; }
.friend-card__cuisine .rst-cuisine-logo { width: 14px; height: 14px; margin-right: 0; vertical-align: 0; }
.friend-card__actions { display: flex; gap: 6px; flex-wrap: wrap; width: 100%; }
.btn-icon { width: 15px; height: 15px; margin-right: 2px; vertical-align: -2px; object-fit: contain; }

.dish-modal { position: fixed; inset: 0; z-index: 80; display: grid; place-items: center; padding: 18px; background: rgba(45, 30, 17, 0.35); }
.dish-modal__panel { width: min(440px, 100%); display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 18px; background: var(--rest-card); box-shadow: 0 24px 60px rgba(45, 30, 17, 0.25); }
.dish-modal__head { display: flex; align-items: center; gap: 10px; }
.dish-modal__head h3 { margin: 0; font-size: 18px; }
.dish-modal__head .link-btn { margin-left: auto; }
.rest-name-row { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.career-rename-btn { display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border: 1px solid #e29a55; border-radius: 999px; background: #fff0d8; color: #b35d1f; font-size: 11px; font-weight: 600; line-height: 1.3; cursor: pointer; vertical-align: middle; }
.career-rename-btn:hover { background: #ffe5c2; }
.rename-input { width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--rest-line); border-radius: 10px; background: #fff; color: var(--rest-ink); font-size: 13px; }
@media (max-width: 720px) {
  .rest-grid--hero { grid-template-columns: 1fr; }
  .recipe-grid { max-height: 520px; }
}
.trial-box { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--rest-line); border-radius: 14px; background: #fff9ee; }
.trial-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.rest-todo { display: flex; flex-direction: column; gap: 4px; padding: 10px; border: 1px solid var(--rest-line, #f1dfcb); border-radius: 12px; background: #fff8ee; }
.rest-todo--zero { opacity: 0.55; }
.rest-todo__head { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.rest-todo__icon { font-size: 15px; }
.rest-todo b { color: var(--rest-ink, #4b2e18); font-size: 18px; }
.rest-actions--todo { margin-top: 10px; }
.mall-balance { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 10px; }
.mall-balance__item { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border: 1px solid #f1dfcb; border-radius: 999px; background: #fff8ec; color: #6e4b2d; font-size: 12px; }
.mall-balance__item img { width: 18px; height: 18px; object-fit: contain; }
.mall-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 12px; }
.mall-card { display: flex; gap: 12px; padding: 12px; border: 1px solid #f1dfcb; border-radius: 14px; background: #fffaf2; }
.mall-card--disabled { opacity: 0.72; }
.mall-card__icon { position: relative; width: 64px; height: 64px; flex: 0 0 auto; display: grid; place-items: center; overflow: hidden; border-radius: 14px; background: linear-gradient(145deg, #fff2d8, #ffe0b5); font-size: 28px; }
.mall-card__icon img { width: 52px; height: 52px; object-fit: contain; }
.mall-card__discount { position: absolute; left: 0; bottom: 0; width: 100%; padding: 1px 0; background: #e06b3c; color: #fff; font-size: 10px; font-style: normal; text-align: center; }
.mall-card__body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
.mall-card__name { color: #4b2e18; font-size: 15px; }
.mall-rewards { display: flex; flex-wrap: wrap; gap: 5px; }
.mall-rewards .reward-chip img { width: 16px; height: 16px; margin-right: 2px; object-fit: contain; vertical-align: -3px; }
.mall-card__meta { display: flex; flex-wrap: wrap; gap: 4px 8px; color: #8a6b50; font-size: 12px; }
.mall-card__buy { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; }
.mall-price { display: flex; align-items: center; gap: 4px; color: #4b2e18; font-size: 13px; }
.mall-price img { width: 18px; height: 18px; object-fit: contain; }
.mall-price del { color: #a78a70; font-size: 11px; }
.mall-buy-controls { display: flex; align-items: center; gap: 6px; }
.mall-qty { width: 56px; height: 28px; padding: 0 6px; border: 1px solid #e6cfb4; border-radius: 8px; background: #fff; color: #4b2e18; font-size: 13px; text-align: center; }
.ov-tile__img { width: 18px; height: 18px; flex: none; object-fit: contain; }
.ov-tile__emoji { display: inline-flex; width: 18px; height: 18px; flex: none; align-items: center; justify-content: center; font-size: 15px; line-height: 1; }
.activity-card { gap: 10px; }
.activity-progress { height: 9px; overflow: hidden; border-radius: 999px; background: #f4e3cf; }
.activity-progress > div { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #f0a24a, #e07a3a); transition: width 0.3s ease; }
.opening-tiers { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.opening-tier { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px; border: 1px solid #f1dfcb; border-radius: 12px; background: #fff8ee; }
.opening-tier--ready { border-color: #f0a24a; box-shadow: 0 4px 12px rgba(224, 122, 58, 0.12); }
.opening-tier--claimed { opacity: 0.68; }
.opening-tier__icon { font-size: 18px; }
.bp-tier-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
.bp-tier { display: flex; flex-direction: column; gap: 7px; padding: 10px; border: 1px solid #f1dfcb; border-radius: 12px; background: #fffaf2; }
.bp-tier--ready { border-color: #f0a24a; box-shadow: 0 4px 12px rgba(224, 122, 58, 0.12); }
.bp-tier--claimed { opacity: 0.72; }
.bp-tier__head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.bp-tier__row { display: flex; align-items: flex-start; gap: 6px; }
.bp-tier__label { flex: 0 0 auto; padding: 2px 6px; border-radius: 6px; background: #eaf6ee; color: #2b7a4b; font-size: 11px; }
.bp-tier__label--paid { background: #fff0d9; color: #b06220; }
.slot-card--locked { opacity: 0.78; background: #fffaf1; }
.recipe-card__unlock--locked { color: #c05621; font-weight: 600; }
.rst-cuisine-logo {
  display: inline-block;
  width: 18px;
  height: 18px;
  object-fit: contain;
  vertical-align: -3px;
  margin-right: 3px;
  flex: none;
}
.rst-cuisine-logo--preview { width: 24px; height: 24px; }
.rst-cuisine-inline { display: inline-flex; align-items: center; }
.ov-card__icon { width: 20px; height: 20px; object-fit: contain; vertical-align: -4px; margin-right: 5px; flex: none; }
.career-card { display: flex; flex-direction: column; gap: 12px; }
.career-progress { margin-top: 2px; }
.career-section { display: flex; flex-direction: column; gap: 8px; }
.career-section__title { margin: 0; color: #4b2e18; font-size: 14px; font-weight: 600; }
.career-dish-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.career-dish { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 7px 9px; border-radius: 10px; background: #fff8ee; font-size: 12px; }
.career-dish img { width: 30px; height: 30px; flex: none; object-fit: contain; }
.career-dish__name { min-width: 0; flex: 1; overflow: hidden; color: #4b2e18; text-overflow: ellipsis; white-space: nowrap; }
.career-dish b { color: #b06220; font-variant-numeric: tabular-nums; }
.rest-activity-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.rest-activity-entry {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid #f1dfcb;
  border-radius: 16px;
  background: linear-gradient(150deg, #fffdf8, #fff5e7);
  color: #4b2e18;
  text-decoration: none;
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.rest-activity-entry:hover { transform: translateY(-1px); border-color: #e8a25f; box-shadow: 0 8px 22px rgba(224, 122, 58, 0.12); }
.rest-activity-entry--inactive { opacity: 0.72; }
.rest-activity-entry__topline { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.rest-activity-entry__icon {
  display: inline-grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border-radius: 13px;
  background: linear-gradient(145deg, #fff0d8, #ffe0b5);
  color: #c46a1f;
  font-size: 22px;
}
.rest-activity-entry__status { padding: 3px 9px; border-radius: 999px; background: #f4e8d7; color: #8a6b50; font-size: 12px; font-weight: 600; }
.rest-activity-entry__status.is-active { background: #eaf6ee; color: #2b7a4b; }
.rest-activity-entry__status.is-claimable { background: #fff0d9; color: #b06220; }
.rest-activity-entry__name { font-size: 17px; line-height: 1.3; }
.rest-activity-entry__desc { color: #7d5b3d; font-size: 13px; line-height: 1.5; }
.rest-activity-entry__period { display: inline-flex; align-items: center; gap: 5px; color: #8a6b50; font-size: 12px; font-variant-numeric: tabular-nums; }
.rest-activity-entry__period .i-carbon-time { width: 14px; height: 14px; flex: none; }
.rest-activity-entry__footer { display: flex; align-items: center; justify-content: space-between; margin-top: auto; padding-top: 4px; color: #b06220; font-size: 12px; font-weight: 600; }
.rest-activity-detail__head { display: flex; align-items: flex-start; gap: 10px; }
.rest-activity-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  margin-top: 2px;
  padding: 6px 10px;
  border: 1px solid #f1dfcb;
  border-radius: 999px;
  background: #fffaf2;
  color: #7d5b3d;
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
.rest-activity-back:hover { border-color: #e8a25f; color: #8b4a17; }
.rest-activity-detail__title { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 3px; }
.rest-activity-detail__title h2 { display: flex; align-items: center; gap: 6px; margin: 0; color: #4b2e18; font-size: 18px; font-weight: 650; }
.rest-activity-detail__title h2 .i-carbon-gift,
.rest-activity-detail__title h2 .i-carbon-growth { width: 18px; height: 18px; color: #c46a1f; }
.activity-detail__body { display: flex; flex-direction: column; gap: 12px; }
.activity-columns { display: flex; align-items: stretch; gap: 6px; min-width: 0; }
.activity-columns__arrow { width: 28px; flex: none; border: 1px solid #f1dfcb; border-radius: 9px; background: #fff8ee; color: #9c6330; font-size: 18px; line-height: 1; cursor: pointer; }
.activity-columns__arrow:disabled { opacity: 0.4; cursor: not-allowed; }
.activity-columns__strip { display: flex; flex: 1; gap: 6px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.activity-columns__strip::-webkit-scrollbar { display: none; }
.activity-columns__tab { display: inline-flex; align-items: center; gap: 5px; flex: none; padding: 6px 11px; border: 1px solid #f1dfcb; border-radius: 999px; background: #fffaf2; color: #7d5b3d; font-size: 12px; white-space: nowrap; cursor: pointer; }
.activity-columns__tab small { color: #d97932; font-size: 11px; }
.activity-columns__tab--active { border-color: #e8a25f; background: #fff0dc; color: #8b4a17; font-weight: 600; }
.warehouse-grid--detail { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
.warehouse-item--detail { align-items: stretch; gap: 6px; padding: 12px; text-align: left; }
.warehouse-item__top { display: flex; align-items: center; gap: 10px; }
.warehouse-item__top img { width: 46px; height: 46px; flex: none; object-fit: contain; }
.warehouse-item__info { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; gap: 3px; }
.warehouse-item__info b { font-size: 13px; }
.warehouse-item__count { color: #b06220; font-size: 12px; font-variant-numeric: tabular-nums; }
.warehouse-item__desc { margin: 0; color: #6b4f3a; font-size: 12px; line-height: 1.5; }
.warehouse-item__effect { margin: 0; color: #8a6b50; font-size: 11px; line-height: 1.4; }
.warehouse-item__actions { display: flex; align-items: center; justify-content: flex-end; margin-top: auto; }
.ov-exp-stack { display: flex; flex-direction: column; gap: 10px; }
.ov-exp__title { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: var(--rest-ink); }
.ov-exp__icon { width: 15px; height: 15px; object-fit: contain; }
.ov-exp__bar--level { background: linear-gradient(90deg, #f3b24c, #d97932); }
.ov-exp__bar--decor { background: linear-gradient(90deg, #5c9fd0, #3f8f5b); }
.ov-exp__bar--pending {
  opacity: 0.45;
  background: repeating-linear-gradient(-45deg, rgba(217, 121, 50, 0.55) 0 8px, rgba(243, 178, 76, 0.25) 8px 16px);
}
.ov-forecast-strip {
  display: flex; flex-wrap: wrap; gap: 6px;
  padding: 8px 10px; border-radius: 12px;
  background: var(--ui-surface-soft); border: 1px solid var(--rest-line);
}
.ov-forecast-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 999px;
  background: var(--rest-card); border: 1px solid var(--rest-line);
  color: var(--rest-ink); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
}
.ov-forecast-chip img { width: 14px; height: 14px; object-fit: contain; }
.ov-forecast-chip--muted { color: #8a6b50; font-weight: 500; }
.ov-tile--rich {
  --tile-accent: #d97932;
  --tile-tint: rgba(217, 121, 50, 0.14);
  border: 1px solid var(--rest-line);
  background: linear-gradient(150deg, var(--rest-card), #fbf3e7);
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.ov-tile--rich:hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--tile-accent) 38%, var(--rest-line)); }
.ov-tile--amber { --tile-accent: #d97932; --tile-tint: rgba(241, 160, 77, 0.18); }
.ov-tile--sky { --tile-accent: #3b82f6; --tile-tint: rgba(59, 130, 246, 0.15); }
.ov-tile--orange { --tile-accent: #ea580c; --tile-tint: rgba(234, 88, 12, 0.15); }
.ov-tile--emerald { --tile-accent: #2f8f5b; --tile-tint: rgba(47, 143, 91, 0.16); }
.ov-tile--teal { --tile-accent: #0d9488; --tile-tint: rgba(13, 148, 136, 0.15); }
.ov-tile--violet { --tile-accent: #7c3aed; --tile-tint: rgba(124, 58, 237, 0.15); }
.ov-tile__badge {
  display: inline-grid; width: 22px; height: 22px; place-items: center;
  border-radius: 7px; background: var(--tile-tint); color: var(--tile-accent); font-size: 13px;
}
.ov-tile__sub { color: var(--ui-muted); font-size: 11px; line-height: 1.4; }
.employee-role-select { height: 26px; padding: 0 6px; border: 1px solid var(--rest-line); border-radius: 8px; background: #fff; color: var(--rest-ink); font-size: 12px; font-weight: 600; }
.rst-select { max-width: 260px; height: 32px; padding: 0 8px; border: 1px solid #e6cfb4; border-radius: 8px; background: #fff; color: #4b2e18; font-size: 13px; }
.rest-tag--ok { background: #e3f5e9; color: #1f7a4d; }
.rest-empty--stack { flex-direction: column; gap: 6px; padding: 14px 8px; }
.rest-empty__main { display: inline-flex; align-items: center; justify-content: center; gap: 6px; color: var(--rest-ink); font-weight: 500; }
.rest-empty__desc { font-size: 12px; line-height: 1.5; max-width: 100%; }
.ov-settlement {
  margin-top: 8px; padding: 8px 10px; border-radius: 10px;
  border: 1px solid var(--rest-line); background: var(--rest-soft);
  display: flex; flex-direction: column; gap: 4px; font-size: 12px;
}
.ov-settlement__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ov-settlement__label { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; color: var(--rest-ink); }
.ov-settlement__meta { color: var(--rest-muted); font-size: 11px; }
.ov-settlement__stats { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; color: var(--rest-muted); }
.auto-decor-modal { position: fixed; inset: 0; z-index: 9999; display: grid; place-items: center; padding: 18px; background: rgba(45, 30, 17, 0.45); }
.auto-decor-modal__panel { width: min(620px, 100%); max-height: 86vh; overflow-y: auto; }
.auto-decor-form { display: flex; flex-direction: column; gap: 10px; margin: 10px 0 12px; }
.auto-decor-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.auto-decor-field { display: flex; flex-direction: column; gap: 6px; }
.auto-decor-field label { font-size: 12px; font-weight: 600; color: var(--rest-ink, #4f3a27); }
.auto-decor-field label small { font-weight: 400; color: var(--rest-muted, #8a725f); }
.auto-decor-check { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--rest-muted, #8a725f); cursor: pointer; }
.auto-decor-result { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--rest-line, rgba(138, 114, 95, 0.2)); display: flex; flex-direction: column; gap: 10px; }
.auto-decor-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px; }
.auto-decor-stat { padding: 8px 10px; border-radius: 12px; background: var(--rest-soft, #f8f2e6); display: flex; flex-direction: column; gap: 2px; }
.auto-decor-stat span, .auto-decor-stat small { font-size: 11px; color: var(--rest-muted, #8a725f); }
.auto-decor-stat b { font-size: 13px; color: var(--rest-ink, #3f2d1d); }
.auto-decor-list { padding: 8px 10px; border-radius: 12px; background: var(--rest-soft, #f8f2e6); }
.auto-decor-list__title { font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.auto-decor-list ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; max-height: 180px; overflow-y: auto; }
.auto-decor-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.auto-decor-item__name small { color: var(--rest-muted, #8a725f); margin-left: 4px; }
.auto-decor-item__meta { color: #2f8f5b; font-weight: 600; white-space: nowrap; }
.auto-decor-notes { margin: 0; padding-left: 16px; font-size: 12px; color: var(--rest-muted, #8a725f); display: flex; flex-direction: column; gap: 3px; }
.staff-summary-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 4px 0; }
.employee-row__body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.employee-row__head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.employee-row__buffs, .candidate-card__buffs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 2px; }
.employee-row__actions { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.buff-grade--1 { background: rgba(16, 185, 129, 0.14); color: #047857; }
.buff-grade--2 { background: rgba(59, 130, 246, 0.15); color: #1d4ed8; }
.buff-grade--3 { background: rgba(245, 158, 11, 0.18); color: #b45309; font-weight: 600; }
.staff-status--active, .cand-eval--new { background: rgba(16, 185, 129, 0.14); color: #047857; }
.cand-eval--upgrade { background: rgba(59, 130, 246, 0.15); color: #1d4ed8; font-weight: 600; }
.staff-status--dup, .cand-eval--dup { background: rgba(245, 158, 11, 0.15); color: #b45309; }
.staff-status--none, .cand-eval--none { background: var(--rest-track, #f0ebe3); color: var(--rest-muted); }
.friend-staff-pill { display: inline-flex; align-items: center; border-radius: 9999px; padding: 2px 8px; font-size: 11px; font-weight: 500; line-height: 1.4; }
.friend-staff-pill--hireable { background: rgba(16, 185, 129, 0.14); color: #047857; }
.friend-staff-pill--mine { background: rgba(14, 165, 233, 0.14); color: #0369a1; }
.friend-staff-pill--working { background: rgba(245, 158, 11, 0.16); color: #b45309; }
.friend-staff-pill--resting { background: #f0ebe3; color: #7a6b5d; }
.friend-hire-bar { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; padding: 8px 10px; border: 1px solid var(--rest-line); border-radius: 10px; background: var(--rest-soft); }

/* ===== 装修/横幅/工作页/实景样式增强 ===== */

.study-banner {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-color: color-mix(in srgb, var(--theme-primary) 32%, var(--rest-line));
  background: linear-gradient(135deg, var(--surface-1) 0%, color-mix(in srgb, var(--theme-primary) 7%, var(--surface-2)) 100%);
}
.study-banner__item {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
}
.study-banner__item + .study-banner__item {
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--theme-primary) 16%, var(--rest-line));
}
.study-banner__main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.study-banner__thumb {
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  padding: 4px;
  border-radius: 11px;
  background: var(--surface-1);
  border: 1px solid color-mix(in srgb, var(--theme-primary) 24%, var(--rest-line));
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
}
.study-banner__img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.study-banner__fallback {
  font-size: 20px;
  color: var(--rest-muted);
}
.study-banner__info {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.study-banner__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.study-banner__badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--rest-orange);
  background: color-mix(in srgb, var(--theme-primary) 12%, var(--surface-1));
  border: 1px solid color-mix(in srgb, var(--theme-primary) 24%, transparent);
}
.study-banner__item--tuition .study-banner__badge {
  color: var(--rest-danger);
  background: color-mix(in srgb, var(--rest-danger) 11%, var(--surface-1));
  border-color: color-mix(in srgb, var(--rest-danger) 28%, transparent);
}
.study-banner__item--ready .study-banner__badge {
  color: var(--rest-green-text);
  background: color-mix(in srgb, var(--rest-green) 13%, var(--surface-1));
  border-color: color-mix(in srgb, var(--rest-green) 28%, transparent);
}
.study-banner__status {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--rest-muted);
  font-variant-numeric: tabular-nums;
}
.study-banner__item--tuition .study-banner__status {
  color: var(--rest-danger);
  font-weight: 600;
}
.study-banner__status-icon {
  flex: 0 0 auto;
  font-size: 12px;
  opacity: 0.85;
}
.study-banner__status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.study-banner__target {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 20px;
}
.study-banner__dish {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--rest-ink);
}
.study-banner__host {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 48%;
  padding: 1px 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--surface-2) 78%, var(--surface-1));
  border: 1px solid color-mix(in srgb, var(--rest-line) 85%, transparent);
  font-size: 11px;
  line-height: 1.4;
  color: var(--rest-muted);
}
.study-banner__host-icon {
  flex: 0 0 auto;
  font-size: 11px;
  opacity: 0.8;
}
.study-banner__host-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.study-banner__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--rest-muted);
}
.study-banner__cuisine {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.study-banner__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.study-banner__progress {
  flex: 1 1 116px;
  min-width: 116px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.study-banner__progress-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  line-height: 1.2;
}
.study-banner__mastery {
  color: var(--rest-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.study-banner__pct {
  color: var(--rest-ink);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.study-banner__track {
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--theme-primary) 13%, var(--rest-track));
  overflow: hidden;
}
.study-banner__fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--theme-primary), color-mix(in srgb, var(--theme-primary) 70%, var(--rest-green)));
  transition: width 0.25s ease;
}
.study-banner__item--tuition .study-banner__fill {
  background: linear-gradient(90deg, var(--rest-danger), color-mix(in srgb, var(--rest-danger) 68%, var(--theme-primary)));
}
.study-banner__actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  /* 单按钮的研发卡片与双按钮的偷师卡片共用操作区宽度，进度条右端才能对齐。 */
  min-width: 92px;
  justify-content: flex-end;
  margin-left: auto;
}
.study-banner__primary-btn--recall {
  border-color: color-mix(in srgb, var(--theme-primary) 36%, var(--rest-line)) !important;
  background: color-mix(in srgb, var(--theme-primary) 11%, var(--surface-1)) !important;
  color: var(--rest-orange) !important;
}
.study-banner__primary-btn--recall:hover {
  border-color: color-mix(in srgb, var(--theme-primary) 54%, var(--rest-line)) !important;
  background: color-mix(in srgb, var(--theme-primary) 17%, var(--surface-1)) !important;
}
.study-banner__detail-btn {
  color: var(--rest-muted) !important;
}
.study-banner__detail-btn:hover {
  color: var(--rest-ink) !important;
}
@container (min-width: 560px) {
  .study-banner__item {
    flex-direction: row;
    align-items: center;
    gap: 14px;
  }
  .study-banner__main {
    flex: 1.15 1 240px;
    gap: 12px;
  }
  .study-banner__thumb {
    width: 48px;
    height: 48px;
    border-radius: 12px;
  }
  .study-banner__top {
    justify-content: flex-start;
    gap: 8px;
  }
  .study-banner__dish {
    font-size: 14.5px;
  }
  .study-banner__foot {
    flex: 1 1 260px;
    flex-wrap: nowrap;
    gap: 12px;
  }
  .study-banner__progress {
    flex: 1 1 140px;
    min-width: 124px;
  }
  .study-banner__actions {
    margin-left: 0;
  }
}


.decor-mode-switch { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 0; }
.decor-mode-switch .kind-btn { justify-content: center; padding: 6px 10px; border-radius: 10px; font-size: 13px; font-weight: 600; }
.decor-mode-switch .kind-btn small { font-size: 11px; opacity: 0.75; }
.kind-btn img { width: 18px; height: 18px; object-fit: contain; }

.decor-workspace { display: flex; flex-direction: column; gap: 14px; }
.decor-workspace__canvas { min-width: 0; }
.decor-workspace__panel { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.decor-catalog-tools { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.decor-search-wrap { position: relative; flex: 1 1 160px; min-width: 0; }
.decor-search-input {
  width: 100%; height: 30px; padding: 0 26px 0 10px;
  border: 1px solid var(--rest-line-strong); border-radius: 9px;
  background: var(--rest-input); color: var(--rest-ink); font-size: 12px;
  outline: none; transition: border-color 150ms ease, box-shadow 150ms ease;
}
.decor-search-input:focus { border-color: var(--theme-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 18%, transparent); }
.decor-search-clear {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  width: 18px; height: 18px; border: 0; border-radius: 999px;
  background: var(--rest-track); color: var(--rest-muted); font-size: 12px; line-height: 1;
  cursor: pointer; display: grid; place-items: center;
}
.decor-quick-filters { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.decor-quick-pill {
  border: 1px solid var(--rest-line-strong); border-radius: 999px;
  padding: 3px 8px; background: var(--rest-card-soft); color: var(--rest-muted);
  font-size: 11.5px; font-weight: 500; cursor: pointer; transition: all 150ms ease;
}
.decor-quick-pill:hover { border-color: var(--rest-line-accent); background: var(--rest-soft); color: var(--rest-ink); }
.decor-quick-pill--active {
  border-color: var(--theme-primary); background: var(--rest-orange-soft); color: var(--rest-accent-ink); font-weight: 600;
}
.decor-filter-bar { gap: 5px; }
.decor-filter-bar .filter-chip { padding: 4px 8px; font-size: 11.5px; }
.build-item__diamond {
  position: absolute; top: 4px; left: 4px; margin-left: 0; padding: 1px 5px; border-radius: 999px;
  background: color-mix(in srgb, #3b82f6 18%, var(--rest-card-soft)); color: #2563eb;
  font-size: 10px; font-weight: 700; line-height: 14px;
}
.dark .build-item__diamond { background: rgba(37, 99, 235, 0.35); color: #bfdbfe; }

.build-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
@media (min-width: 1200px) {
  .decor-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 380px);
    align-items: start;
    gap: 14px;
  }
  .decor-workspace__canvas {
    position: sticky;
    top: 14px;
  }
  .decor-workspace__panel {
    max-height: calc(100vh - 96px);
    overflow-y: auto;
    padding-right: 4px;
  }
  .decor-workspace__panel .build-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
}
.build-item {
  display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 7px;
  border: 1px solid var(--rest-line-strong); border-radius: 12px; background: var(--rest-card-soft);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.build-item--clickable { cursor: pointer; }
.build-item--clickable:hover { border-color: var(--rest-line-accent); }
.build-item--selected { border-color: var(--theme-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 20%, transparent); }
.build-item--locked { opacity: 0.55; }
.build-item__main { display: flex; flex-direction: column; align-items: stretch; gap: 5px; min-width: 0; }
.build-item__icon {
  position: relative; width: 100%; height: 82px; flex: 0 0 auto;
  display: grid; place-items: center; border-radius: 9px; background: var(--rest-input); overflow: hidden;
}
.build-item__icon img { width: 74px; height: 74px; max-width: 90%; max-height: 90%; object-fit: contain; }
.build-item__theme {
  position: absolute; left: 3px; right: 3px; bottom: 3px; padding: 0 4px; border-radius: 6px;
  background: rgba(179, 93, 31, 0.88); color: #fff; font-size: 9px; font-weight: 700; line-height: 14px; text-align: center;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.build-item__body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-align: center; }
.build-item__body b {
  display: block; font-size: 12px; line-height: 1.25;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.build-item__body small { color: var(--rest-muted); font-weight: 400; }
.build-item__score {
  position: absolute; top: 4px; right: 4px;
  display: inline-flex; align-items: center; gap: 2px; padding: 1px 5px; border-radius: 999px;
  background: color-mix(in srgb, #f5a623 22%, var(--rest-card-soft)); color: #b45309;
  font-size: 10px; font-weight: 700; line-height: 14px; white-space: nowrap; font-variant-numeric: tabular-nums;
}
.build-item__status {
  font-size: 11px; font-weight: 600; line-height: 1.25; color: var(--rest-ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.build-item__status--locked { color: var(--rest-muted); }
.build-item__action {
  width: 100%; height: 26px; min-height: 26px; padding: 0 8px;
  font-size: 11.5px; border-radius: 8px; justify-content: center;
}


.self-scene-card {
  padding: 14px;
}
.self-scene-layout {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
}
@media (min-width: 1200px) {
  .self-scene-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 380px);
    align-items: start;
    gap: 14px;
  }
}
.self-scene-layout__scene {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  width: 100%;
}
.self-scene-stage-wrap {
  width: 100%;
  border-radius: 16px;
}
.self-scene-stage-wrap :deep(.rst-scene-stage) {
  width: 100%;
  height: auto;
  min-height: 0;
  aspect-ratio: 1000 / 700;
  border-radius: 16px;
  border: 1px solid rgba(111, 138, 99, 0.28);
}
.self-scene-layout__panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.self-stat-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  background: linear-gradient(135deg, var(--surface-1) 0%, var(--rest-card-soft) 100%);
  border: 1px solid var(--rest-line-strong);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.03);
  transition: border-color 150ms ease, transform 150ms ease, box-shadow 150ms ease;
}
.self-stat-card:hover {
  border-color: var(--rest-line-accent);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}
.self-stat-card__icon {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 12px;
  display: grid;
  place-items: center;
  font-size: 20px;
}
.self-stat-card__icon--stock {
  background: rgba(217, 139, 58, 0.14);
  color: #c47a28;
}
.self-stat-card__icon--staff {
  background: rgba(16, 185, 129, 0.14);
  color: #059669;
}
.self-stat-card__icon--decor {
  background: rgba(99, 102, 241, 0.14);
  color: #4f46e5;
}
.self-stat-card__icon--biz {
  background: rgba(245, 158, 11, 0.16);
  color: #b45309;
}
.self-stat-card__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.self-stat-card__label {
  font-size: 12px;
  color: var(--rest-muted);
  font-weight: 500;
  line-height: 1.3;
}
.self-stat-card__value {
  font-size: 17px;
  font-weight: 700;
  color: var(--rest-ink);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-stat-card__sub {
  font-size: 11px;
  color: var(--rest-muted);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-stat-card__pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
}
.self-stat-pill {
  font-size: 11px;
  line-height: 1.4;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surface-inset);
  border: 1px solid color-mix(in srgb, var(--surface-border) 75%, transparent);
  color: var(--rest-muted);
  font-variant-numeric: tabular-nums;
}


/* 工作：后厨排班台 */
.work-workbench { gap: 12px; }
.work-workbench__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.work-workbench__title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.work-capacity-pill {
  display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px;
  border: 1px solid var(--rest-line-accent); background: var(--rest-orange-soft); color: var(--rest-accent-ink);
  font-size: 12px; font-weight: 600; line-height: 1.4;
}
.work-capacity-pill--full {
  border-color: color-mix(in srgb, var(--rest-danger) 42%, var(--rest-line-strong));
  background: var(--rest-warn-bg); color: var(--rest-danger-ink);
}
.work-quota-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 12px; border: 1px solid var(--rest-line); border-radius: var(--r-lg, 12px); background: var(--rest-card-soft);
}
.work-quota-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.work-strip-label { color: var(--rest-muted); font-size: 12px; font-weight: 600; white-space: nowrap; }
.work-quota-chip {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 8px;
  border: 1px solid var(--rest-line-strong); background: var(--rest-card); color: var(--rest-ink); font-size: 12px;
}
.work-quota-chip strong { font-weight: 700; font-variant-numeric: tabular-nums; }
.work-quota-chip--full {
  border-color: color-mix(in srgb, var(--rest-danger) 40%, var(--rest-line-strong));
  background: var(--rest-warn-bg); color: var(--rest-danger-ink);
}
.work-ratio-pill {
  padding: 4px 10px; border-radius: 8px; background: var(--rest-soft); color: var(--rest-muted); font-size: 12px;
}
.work-buff-strip { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.work-primary-grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(300px, 1fr); gap: 14px; align-items: start; }
.work-roster-list { display: flex; flex-direction: column; gap: 8px; }
.work-staff-row {
  display: flex; align-items: center; gap: 12px; padding: 11px 12px;
  border: 1px solid var(--rest-line); border-radius: var(--r-lg, 12px); background: var(--rest-card-soft);
  transition: border-color 0.16s ease;
}
.work-staff-row:hover { border-color: var(--rest-line-strong); }
.work-staff-row--expired { opacity: 0.78; background: var(--rest-card-muted); }
.work-staff-row__main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.work-staff-row__title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.work-staff-row__name { min-width: 0; color: var(--rest-ink); font-size: 14px; overflow-wrap: anywhere; }
.work-staff-row__buffs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.work-staff-row__meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; color: var(--rest-muted); font-size: 12px; }
.work-staff-row__controls { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.work-role-select { width: 96px; flex: 0 0 auto; }
.work-trust-select { width: 122px; flex: 0 0 auto; }
.work-status-pill--active { background: var(--rest-ok-bg); color: var(--rest-green-text); }
.work-dismiss-btn, .work-resign-btn {
  color: var(--rest-danger-ink);
}
.work-dismiss-btn:hover, .work-resign-btn:hover {
  background: var(--rest-warn-bg);
}

.work-slip { display: flex; flex-direction: column; gap: 12px; }
.work-slip__head {
  display: flex; align-items: center; gap: 10px; padding: 10px 12px;
  border: 1px solid var(--rest-line); border-radius: var(--r-lg, 12px); background: var(--rest-card-soft);
}
.work-slip__employer { display: block; color: var(--rest-ink); font-size: 14px; overflow-wrap: anywhere; }
.work-slip-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0;
}
.work-slip-grid__item {
  padding: 8px 10px; border: 1px solid var(--rest-line); border-radius: 10px; background: var(--rest-card-soft);
  display: flex; flex-direction: column; gap: 2px; min-width: 0;
}
.work-slip-grid__item dt { color: var(--rest-muted); font-size: 11px; }
.work-slip-grid__item dd { margin: 0; color: var(--rest-ink); font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.work-slip__actions {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding-top: 8px; border-top: 1px solid var(--rest-line);
}
.work-slip__interact { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.work-parttime__notes { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px solid var(--rest-line); }

.work-market__title-wrap { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.work-candidate-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; align-items: stretch;
}
.work-candidate-card {
  display: flex; flex-direction: column; gap: 12px; padding: 13px;
  border: 1px solid var(--rest-line-strong); border-radius: var(--r-lg, 12px); background: var(--rest-card-soft);
  transition: border-color 0.16s ease;
}
.work-candidate-card:hover { border-color: var(--rest-line-accent); }
.work-candidate-card--unavailable { opacity: 0.72; background: var(--rest-card-muted); }
.work-candidate-card__body { display: flex; flex-direction: column; gap: 9px; flex: 1 1 auto; }
.work-candidate-card__top { display: flex; align-items: flex-start; gap: 10px; }
.work-candidate-card__head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.work-candidate-card__name { min-width: 0; color: var(--rest-ink); font-size: 14px; overflow-wrap: anywhere; }
.work-candidate-card__buffs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 5px; }
.work-candidate-card__meta {
  display: flex; flex-direction: column; gap: 3px; padding: 8px 10px;
  border-radius: 10px; background: var(--rest-soft); color: var(--rest-muted); font-size: 12px; line-height: 1.45;
  overflow-wrap: anywhere;
}
.work-candidate-card__footer {
  margin-top: auto; padding-top: 10px; border-top: 1px solid var(--rest-line);
  display: flex; flex-direction: column; gap: 8px;
}
.work-candidate-card__controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.work-candidate-card__options { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: 1 1 auto; }
.work-candidate-card__block {
  padding: 6px 9px; border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--rest-danger) 36%, var(--rest-line));
  background: var(--rest-warn-bg); color: var(--rest-danger-ink); font-size: 12px; line-height: 1.4;
}
.work-candidate-card__unavailable {
  padding: 6px 10px; border-radius: 8px; background: var(--rest-soft); color: var(--rest-muted);
  font-size: 12px; text-align: center;
}

.work-history { padding: 0; overflow: hidden; }
.work-history__summary {
  display: flex; align-items: center; gap: 10px; padding: 14px 16px;
  cursor: pointer; list-style: none; user-select: none;
}
.work-history__summary::-webkit-details-marker { display: none; }
.work-history__summary:hover { background: var(--rest-soft); }
.work-history__summary:focus-visible { outline: 2px solid var(--theme-primary); outline-offset: -2px; }
.work-history__title { display: flex; align-items: center; gap: 8px; }
.work-history__chevron { display: inline-flex; color: var(--rest-muted); font-size: 13px; transition: transform 0.16s ease; }
.work-history[open] .work-history__chevron { transform: rotate(90deg); }
.work-history__body {
  display: flex; flex-direction: column; gap: 8px; padding: 0 16px 14px;
  border-top: 1px solid var(--rest-line);
}
.work-record-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding-top: 10px;
}
.work-record-row + .work-record-row { border-top: 1px solid var(--rest-line); }
.work-record-row__info { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 220px; }
.work-record-row__pay { white-space: nowrap; }

.work-trust-rewards {
  display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;
  border: 1px solid var(--rest-line); border-radius: var(--r-lg, 12px); background: var(--rest-card-soft);
}
.work-trust-rewards--preview { gap: 6px; padding: 8px 10px; }
.work-trust-rewards__empty { margin: 0; font-size: 12px; }
.work-trust-rewards__head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.work-trust-cost {
  display: inline-flex; align-items: center; gap: 4px; color: var(--rest-muted); font-size: 12px;
}
.work-trust-cost b { color: var(--rest-ink); font-weight: 600; }
.work-trust-cost__icon { width: 16px; height: 16px; object-fit: contain; flex: none; }
.work-trust-cost__fallback { font-size: 13px; line-height: 1; }
.work-trust-rewards__list { display: flex; flex-direction: column; gap: 6px; }
.work-trust-reward-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 7px 10px; border: 1px solid var(--rest-line); border-radius: 10px; background: var(--rest-card);
}
.work-trust-reward-row--current {
  border-color: var(--rest-line-accent); background: var(--rest-orange-soft);
}
.work-trust-reward-row__title { color: var(--rest-ink); font-size: 12px; font-weight: 600; }
.work-trust-reward-row__values { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; font-weight: 600; }
.work-trust-reward__win { color: var(--rest-green-text); }
.work-trust-reward__lose { color: var(--rest-danger-ink); }
.work-trust-reward__zero { color: var(--rest-muted); }

@media (max-width: 900px) {
  .work-primary-grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .work-staff-row { flex-wrap: wrap; align-items: flex-start; }
  .work-staff-row__controls { width: 100%; justify-content: flex-end; padding-top: 6px; border-top: 1px dashed var(--rest-line); }
  .work-slip-grid { grid-template-columns: 1fr; }
  .work-candidate-grid { grid-template-columns: 1fr; }
  .work-record-row__pay { white-space: normal; }
}

/* 工作页互动方式选择与餐厅探访实景双栏 */
.work-trust-options {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--rest-line-strong);
  border-radius: 10px;
  background: var(--rest-card);
}
.work-trust-option {
  border: 0;
  border-radius: 7px;
  padding: 4px 10px;
  background: transparent;
  color: var(--rest-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.work-trust-option:hover { color: var(--rest-ink); background: var(--rest-soft); }
.work-trust-option--active { background: var(--theme-primary); color: #fff; }
.restaurant-page :deep(.segmented) {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--rest-line-strong);
  border-radius: 10px;
  background: var(--rest-card);
}
.restaurant-page :deep(.segmented-item) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 7px;
  padding: 4px 10px;
  background: transparent;
  color: var(--rest-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.restaurant-page :deep(.segmented-item:hover) { color: var(--rest-ink); background: var(--rest-soft); }
.restaurant-page :deep(.segmented-item.is-active),
.restaurant-page :deep(.segmented-item[aria-pressed='true']) { background: var(--theme-primary); color: #fff; }
.restaurant-page :deep(.segmented-count) { font-size: 11px; opacity: 0.78; }
.visit-scene-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.visit-scene-layout__scene { min-width: 0; width: 100%; }
.visit-scene-layout__detail { display: flex; flex-direction: column; gap: 10px; min-width: 0; overflow: visible; overscroll-behavior: auto; }
@media (max-width: 1100px) {
  .visit-scene-layout { grid-template-columns: 1fr; }
}


.dark .restaurant-page {
  color-scheme: dark;
  --rest-ink: #e8ecf3;
  --rest-muted: #b4bdcb;
  --rest-orange: #f2a65a;
  --rest-orange-soft: rgba(242, 166, 90, 0.16);
  --rest-green: #6fd08c;
  --rest-card: #1c232e;
  --rest-card-soft: #222a36;
  --rest-card-muted: #252c37;
  --rest-soft: #232b36;
  --rest-input: #1a202a;
  --rest-line: rgba(255, 255, 255, 0.09);
  --rest-line-strong: rgba(255, 255, 255, 0.16);
  --rest-line-accent: rgba(242, 166, 90, 0.42);
  --rest-track: #333c49;
  --rest-alert-bg: #2a303b;
  --rest-ok-bg: rgba(74, 222, 128, 0.13);
  --rest-warn-bg: rgba(248, 113, 113, 0.15);
  --rest-accent-ink: #ffc07a;
  --rest-danger-ink: #ff9b94;
  --rest-green-text: #a6d86a;
  --rest-icon-a: #3a2f24;
  --rest-icon-b: #2b241c;
}
.dark .restaurant-page .rest-card { box-shadow: inset 0 1px 0 var(--glass-highlight), var(--shadow-1); }


.dark .restaurant-page .build-item__score {
  background: color-mix(in srgb, #fbbf24 18%, transparent);
  color: #fbbf24;
}
/* 夜间模式下建造/换肤页签需要更强的前景与底色对比，选中项用实心主题色。 */
.dark .restaurant-page .decor-mode-switch .kind-btn {
  background: color-mix(in srgb, var(--ui-primary) 16%, var(--ui-surface-soft));
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--surface-border-strong));
  color: var(--text-1);
  font-weight: 700;
}
.dark .restaurant-page .decor-mode-switch .kind-btn small {
  color: inherit;
  opacity: 0.85;
}
.dark .restaurant-page .decor-mode-switch .kind-btn:hover:not(.kind-btn--active) {
  background: color-mix(in srgb, var(--ui-primary) 24%, var(--ui-surface-soft));
  border-color: color-mix(in srgb, var(--ui-primary) 60%, var(--surface-border-strong));
  color: var(--text-1);
}
.dark .restaurant-page .decor-mode-switch .kind-btn--active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--on-primary);
  box-shadow: 0 2px 10px color-mix(in srgb, var(--ui-primary) 30%, transparent);
}
.dark .restaurant-page .decor-mode-switch .kind-btn--active small {
  color: inherit;
  opacity: 0.9;
}
/* 夜间模式分类筛选与换肤小按钮：未选中提亮，选中项使用实心主题色。 */
.dark .restaurant-page .decor-filter-bar .filter-chip {
  background: color-mix(in srgb, var(--ui-primary) 14%, var(--ui-surface-soft));
  border-color: color-mix(in srgb, var(--ui-primary) 38%, var(--surface-border-strong));
  color: var(--text-1);
  font-weight: 600;
}
.dark .restaurant-page .decor-filter-bar .filter-chip small {
  color: inherit;
  opacity: 0.82;
}
.dark .restaurant-page .decor-filter-bar .filter-chip:hover:not(.filter-chip--active) {
  background: color-mix(in srgb, var(--ui-primary) 22%, var(--ui-surface-soft));
  border-color: color-mix(in srgb, var(--ui-primary) 55%, var(--surface-border-strong));
  color: var(--text-1);
}
.dark .restaurant-page .decor-filter-bar .filter-chip--active {
  background: var(--ui-primary);
  border-color: var(--ui-primary);
  color: var(--on-primary);
  font-weight: 700;
  box-shadow: 0 2px 8px color-mix(in srgb, var(--ui-primary) 26%, transparent);
}
.dark .restaurant-page .decor-filter-bar .filter-chip--active small {
  color: inherit;
  opacity: 0.9;
}
.dark .restaurant-page .build-item__action {
  background: color-mix(in srgb, var(--ui-primary) 14%, var(--ui-surface-strong));
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--surface-border-strong));
  color: var(--text-1);
  font-weight: 600;
}
.dark .restaurant-page .build-item__action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-primary) 24%, var(--ui-surface-strong));
  border-color: var(--ui-primary);
  color: var(--text-1);
}
.dark .restaurant-page :is(.filter-chip--active, .cuisine-chip--active, .kind-btn--active, .build-item--selected, .bp-tier--ready, .opening-tier--ready) {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  border-color: var(--ui-primary);
}

.dark .restaurant-page .study-banner.study-banner {
  background: linear-gradient(135deg, var(--surface-1) 0%, color-mix(in srgb, var(--theme-primary) 11%, var(--surface-2)) 100%);
  border-color: color-mix(in srgb, var(--theme-primary) 36%, var(--rest-line));
  box-shadow: inset 0 1px 0 var(--glass-highlight);
}
.dark .restaurant-page .study-banner__thumb {
  background: var(--surface-2);
  border-color: color-mix(in srgb, var(--theme-primary) 28%, var(--rest-line));
  box-shadow: none;
}
.dark .restaurant-page .study-banner__host {
  background: var(--surface-inset);
  border-color: var(--rest-line);
  color: var(--rest-muted);
}
.dark .restaurant-page .study-banner__primary-btn--recall {
  background: color-mix(in srgb, var(--theme-primary) 16%, var(--surface-1)) !important;
  border-color: color-mix(in srgb, var(--theme-primary) 42%, var(--rest-line)) !important;
  color: var(--theme-primary) !important;
}
.dark .restaurant-page :is(.activity-progress, .slot-card__bar, .decor-progress__bar, .warehouse-bar, .recipe-proficiency__bar, .study-banner__track) {
  background: var(--ui-border-strong);
}



/* ===== 餐厅生涯与个人实景（新版） ===== */
.career-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
@media (min-width: 1024px) {
  .career-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.career-stat {
  --stat-accent: #d97932;
  --stat-tint: rgba(217, 121, 50, 0.12);
  display: flex; align-items: center; gap: 11px; min-width: 0; padding: 12px 13px;
  border: 1px solid var(--rest-line); border-radius: 15px;
  background: linear-gradient(145deg, var(--rest-card), var(--rest-soft));
  box-shadow: 0 3px 10px rgba(105, 68, 32, 0.05);
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.career-stat:hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--stat-accent) 42%, var(--rest-line)); }
.career-stat--amber { --stat-accent: #d97932; --stat-tint: rgba(241, 160, 77, 0.18); }
.career-stat--sky { --stat-accent: #3b82f6; --stat-tint: rgba(59, 130, 246, 0.15); }
.career-stat--orange { --stat-accent: #ea580c; --stat-tint: rgba(234, 88, 12, 0.15); }
.career-stat--emerald { --stat-accent: #2f8f5b; --stat-tint: rgba(47, 143, 91, 0.16); }
.career-stat--gold { --stat-accent: #ca8a04; --stat-tint: rgba(234, 179, 8, 0.18); }
.career-stat--teal { --stat-accent: #0d9488; --stat-tint: rgba(13, 148, 136, 0.15); }
.career-stat--violet { --stat-accent: #7c3aed; --stat-tint: rgba(124, 58, 237, 0.15); }
.career-stat--rose { --stat-accent: #e11d48; --stat-tint: rgba(225, 29, 72, 0.14); }
.career-stat__icon {
  display: grid; width: 42px; height: 42px; flex: 0 0 42px; place-items: center;
  border-radius: 13px; background: var(--stat-tint); color: var(--stat-accent); font-size: 21px;
}
.career-stat__icon img { width: 28px; height: 28px; object-fit: contain; }
.career-stat__body { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
.career-stat__head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.career-stat__label { color: var(--rest-muted); font-size: 12px; line-height: 1.3; white-space: nowrap; }
.career-stat__value {
  overflow: hidden; color: var(--rest-ink); font-size: 17px; font-weight: 750; line-height: 1.25;
  font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap;
}
.career-stat__value small { font-size: 12px; font-weight: 600; color: var(--rest-muted); }
.career-stat__sub { overflow: hidden; color: var(--rest-muted); font-size: 11px; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }
.career-rename-btn {
  display: inline-flex; align-items: center; gap: 3px; flex: none; padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--rest-orange) 45%, transparent); border-radius: 999px;
  background: var(--rest-orange-soft); color: var(--rest-accent-ink); font-size: 11px; font-weight: 600;
  cursor: pointer; transition: filter 0.15s ease;
}
.career-rename-btn:hover { filter: brightness(0.96); }
.rename-input, .rst-select, .trust-option {
  height: 34px; padding: 0 10px; border: 1px solid var(--rest-line-strong); border-radius: 10px;
  background: var(--rest-input); color: var(--rest-ink); font-size: 13px;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

/* ===== 个人页实景与生涯面板 ===== */
.self-scene-card {
  padding: 14px;
}
.self-scene-layout {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
}
.self-scene-layout__scene {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  width: 100%;
}
.self-scene-stage-wrap {
  width: 100%;
  border-radius: 16px;
}
.self-scene-stage-wrap :deep(.rst-scene-stage) {
  width: 100%;
  height: auto;
  min-height: 0;
  aspect-ratio: 1000 / 700;
  border-radius: 16px;
  border: 1px solid rgba(111, 138, 99, 0.28);
}
.self-scene-layout__panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  height: auto;
  min-height: 0;
  overflow: visible;
  box-sizing: border-box;
  padding: 10px 11px;
  border-radius: 16px;
  background: var(--surface-1);
  border: 1px solid var(--rest-line-strong);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}
@media (min-width: 1200px) {
  .self-scene-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(380px, 35%, 470px);
    align-items: stretch;
    gap: 14px;
  }
  .self-scene-layout__panel {
    height: 100%;
    min-height: 430px;
    align-self: stretch;
    overflow: hidden;
  }
  .self-scene-layout__panel > .self-career-block {
    flex: 4 1 auto;
    min-height: 0;
  }
  .self-scene-layout__panel > .career-tuition-card {
    flex: 0 0 auto;
  }
  .self-scene-layout__panel > .self-dish-panel {
    flex: 3 1 auto;
    min-height: 0;
  }
  .self-scene-layout__panel .career-grid {
    flex: 1 1 0;
    min-height: 0;
    grid-template-rows: repeat(4, minmax(0, 1fr));
  }
  .self-scene-layout__panel .self-dish-grid {
    flex: 1 1 0;
    min-height: 0;
    grid-template-rows: repeat(3, minmax(0, 1fr));
  }
  .self-scene-layout__panel .career-stat,
  .self-scene-layout__panel .self-dish-slot {
    height: 100%;
    box-sizing: border-box;
    align-items: center;
  }
}
.self-scene-extras {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 12px;
  align-items: stretch;
}
.self-scene-extra-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 13px;
  border-radius: 14px;
  background: var(--rest-card-soft);
  border: 1px solid var(--rest-line);
  min-width: 0;
}
.self-scene-extra-card--hot,
.self-scene-extra-span-full {
  grid-column: 1 / -1;
}
.self-scene-extras .career-dish-grid {
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}
.self-scene-extras .career-dish {
  padding: 7px 10px;
  gap: 2px 8px;
}
.self-scene-extras .career-dish img {
  width: 32px;
  height: 32px;
}
.self-scene-extras .career-dish__name {
  font-size: 12.5px;
}
.self-scene-extras .career-learners-card {
  padding: 14px 16px;
  border-radius: 14px;
  min-width: 0;
}
.self-scene-extras .career-learners-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}
@media (max-width: 900px) {
  .self-scene-extras {
    grid-template-columns: 1fr;
  }
  .self-scene-extras .career-learners-list {
    grid-template-columns: 1fr;
  }
}
.self-career-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.self-career-block__head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.self-career-block__title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.self-career-block__title-icon {
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  border-radius: 7px;
  display: inline-grid;
  place-items: center;
  font-size: 13px;
  background: rgba(59, 130, 246, 0.14);
  color: #2563eb;
}
.self-career-block__title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--rest-ink);
}
.self-scene-layout__panel .career-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.self-scene-layout__panel .career-stat {
  gap: 6px;
  padding: clamp(4px, 0.65vh, 9px) 7px;
  border-radius: 11px;
  min-width: 0;
}
.self-scene-layout__panel .career-stat__body {
  min-width: 0;
}
.self-scene-layout__panel .career-stat__icon {
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  border-radius: 7px;
  font-size: 13px;
}
.self-scene-layout__panel .career-stat__icon img {
  width: 17px;
  height: 17px;
}
.self-scene-layout__panel .career-stat__label {
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.self-scene-layout__panel .career-stat__value {
  font-size: 12.5px;
  line-height: 1.25;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  word-break: break-word;
  font-variant-numeric: tabular-nums;
}
.self-scene-layout__panel .career-stat__value small {
  font-size: 11px;
}
.self-scene-layout__panel .career-stat__sub {
  font-size: 10.5px;
  line-height: 1.25;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
}
.self-scene-layout__panel .career-rename-btn {
  padding: 1px 5px;
  font-size: 10.5px;
  flex: 0 0 auto;
}
.self-scene-layout__panel .career-tuition-card {
  flex: 0 0 auto;
  padding: 9px 11px;
  border-radius: 12px;
  gap: 6px;
}
.self-scene-layout__panel .career-tuition-card__head {
  gap: 8px;
}
.self-scene-layout__panel .career-tuition-card__heading {
  gap: 7px;
}
.self-scene-layout__panel .career-tuition-card__icon {
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  border-radius: 8px;
  font-size: 13px;
}
.self-scene-layout__panel .career-tuition-card__title {
  font-size: 12px;
}
.self-scene-layout__panel .career-tuition-card__sub {
  font-size: 10.5px;
}
.self-scene-layout__panel .career-tuition-card__pct {
  padding: 2px 7px;
  font-size: 10.5px;
}
.self-scene-layout__panel .career-tuition-card__val {
  gap: 2px 5px;
}
.self-scene-layout__panel .career-tuition-card__earned {
  font-size: 17px;
}
.self-scene-layout__panel .career-tuition-card__cap {
  font-size: 11px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.self-scene-layout__panel .career-tuition-card__track {
  height: 7px;
}
.self-scene-layout__panel .career-tuition-card__hint {
  font-size: 10.5px;
}
.self-scene-layout__panel .self-dish-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 9px;
  border-radius: 12px;
}
.self-scene-layout__panel .self-dish-panel__title {
  font-size: 12.5px;
}
.self-scene-layout__panel .self-dish-panel__title-icon {
  width: 22px;
  height: 22px;
  border-radius: 7px;
  font-size: 13px;
}
.self-scene-layout__panel .self-dish-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.self-scene-layout__panel .self-dish-slot {
  gap: 7px;
  padding: clamp(4px, 0.7vh, 10px) 8px;
  border-radius: 10px;
}
.self-scene-layout__panel .self-dish-slot__icon {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 8px;
}
.self-scene-layout__panel .self-dish-slot__name {
  font-size: 12px;
}
.self-scene-layout__panel .self-dish-slot__meta,
.self-scene-layout__panel .self-dish-slot__empty-hint {
  font-size: 10.5px;
  white-space: nowrap;
}
.self-sub-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.self-sub-title__icon {
  font-size: 13px;
  color: var(--theme-primary);
}

.career-tuition-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 13px 15px;
  border-radius: 14px;
  background: linear-gradient(145deg, color-mix(in srgb, #6366f1 7%, var(--surface-1)) 0%, var(--rest-card-soft) 100%);
  border: 1px solid color-mix(in srgb, #6366f1 22%, var(--rest-line));
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.035);
}
.career-tuition-card--done {
  background: linear-gradient(145deg, color-mix(in srgb, #10b981 9%, var(--surface-1)) 0%, var(--rest-card-soft) 100%);
  border-color: color-mix(in srgb, #10b981 30%, var(--rest-line));
}
.career-tuition-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}
.career-tuition-card__heading {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.career-tuition-card__title-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.career-tuition-card__title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--rest-ink);
}
.career-tuition-card__sub {
  font-size: 11px;
  line-height: 1.2;
  color: var(--rest-muted);
}
.career-tuition-card__icon {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 10px;
  display: inline-grid;
  place-items: center;
  font-size: 16px;
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.18), rgba(6, 182, 212, 0.16));
  color: #4f46e5;
  box-shadow: inset 0 0 0 1px rgba(99, 102, 241, 0.16);
}
.career-tuition-card--done .career-tuition-card__icon {
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(20, 184, 166, 0.16));
  color: #059669;
  box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.22);
}
.career-tuition-card__pct {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  color: #4f46e5;
  background: rgba(99, 102, 241, 0.12);
  border: 1px solid rgba(99, 102, 241, 0.2);
}
.career-tuition-card--done .career-tuition-card__pct {
  color: #047857;
  background: rgba(16, 185, 129, 0.14);
  border-color: rgba(16, 185, 129, 0.26);
}
.career-tuition-card__val {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}
.career-tuition-card__earned {
  font-size: 24px;
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.02em;
  color: var(--rest-ink);
}
.career-tuition-card__cap {
  font-size: 12px;
  font-weight: 500;
  color: var(--rest-muted);
}
.career-tuition-card__bar {
  display: flex;
  align-items: center;
}
.career-tuition-card__track {
  width: 100%;
  height: 9px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, #6366f1 12%, var(--surface-inset));
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.08);
}
.career-tuition-card__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1 0%, #06b6d4 100%);
  transition: width 260ms ease;
}
.career-tuition-card--done .career-tuition-card__fill {
  background: linear-gradient(90deg, #10b981 0%, #14b8a6 100%);
}
.career-tuition-card__hint {
  font-size: 11.5px;
  color: var(--rest-muted);
  line-height: 1.35;
}
:global(.dark) .career-tuition-card__icon {
  color: #a5b4fc;
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.28), rgba(6, 182, 212, 0.2));
}
:global(.dark) .career-tuition-card--done .career-tuition-card__icon {
  color: #6ee7b7;
}
:global(.dark) .career-tuition-card__pct {
  color: #c7d2fe;
  background: rgba(99, 102, 241, 0.22);
  border-color: rgba(129, 140, 248, 0.34);
}
:global(.dark) .career-tuition-card--done .career-tuition-card__pct {
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(52, 211, 153, 0.34);
}
.career-learners-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 15px;
  border-radius: 14px;
  background: linear-gradient(145deg, color-mix(in srgb, #10b981 5%, var(--surface-1)) 0%, var(--rest-card-soft) 100%);
  border: 1px solid color-mix(in srgb, #10b981 18%, var(--rest-line));
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.035);
}
.career-learners-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.career-learners-card__title {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 13px;
  font-weight: 700;
  color: var(--rest-ink);
}
.career-learners-card__icon {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 10px;
  display: inline-grid;
  place-items: center;
  font-size: 16px;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(20, 184, 166, 0.16));
  color: #059669;
  box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.18);
}
.career-learners-card__count {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--rest-muted);
  background: var(--surface-inset);
  border: 1px solid var(--rest-line);
}
.career-learners-card__count--active {
  color: #047857;
  background: rgba(16, 185, 129, 0.13);
  border-color: rgba(16, 185, 129, 0.24);
}
:global(.dark) .career-learners-card__icon {
  color: #6ee7b7;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.26), rgba(20, 184, 166, 0.2));
}
:global(.dark) .career-learners-card__count--active {
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.2);
  border-color: rgba(52, 211, 153, 0.3);
}
.career-learners-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.career-learner-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 11px;
  background: var(--surface-1);
  border: 1px solid color-mix(in srgb, var(--surface-border) 82%, transparent);
  transition: border-color 140ms ease, background-color 140ms ease;
  min-width: 0;
}
.career-learner-row:nth-child(even) {
  background: color-mix(in srgb, var(--surface-inset) 48%, var(--surface-1));
}
.career-learner-row:hover {
  border-color: color-mix(in srgb, #10b981 30%, var(--surface-border));
}
.career-learner-row__avatar {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border-radius: 999px;
  overflow: hidden;
  display: grid;
  place-items: center;
  background: var(--surface-inset);
  border: 1.5px solid color-mix(in srgb, #10b981 26%, var(--rest-line));
}
.career-learner-row__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.career-learner-row__avatar-fallback {
  font-size: 17px;
  color: var(--rest-muted);
}
.career-learner-row__info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
}
.career-learner-row__name {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--rest-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.career-learner-row__dish {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--rest-muted);
  background: var(--surface-inset);
  border: 1px solid color-mix(in srgb, var(--surface-border) 72%, transparent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.career-learner-row__fee {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.24);
  color: #b45309;
  font-size: 11.5px;
  font-weight: 600;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.career-learner-row__fee--alt {
  background: rgba(99, 102, 241, 0.12);
  border-color: rgba(99, 102, 241, 0.22);
  color: #4338ca;
}
:global(.dark) .career-learner-row__fee {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.3);
}
:global(.dark) .career-learner-row__fee--alt {
  color: #a5b4fc;
  background: rgba(99, 102, 241, 0.22);
  border-color: rgba(129, 140, 248, 0.32);
}
.career-learners-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 12px;
  color: var(--rest-muted);
  text-align: center;
  padding: 16px 12px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--surface-inset) 55%, var(--surface-1));
  border: 1px dashed color-mix(in srgb, var(--surface-border) 90%, transparent);
}
.career-learners-empty__icon {
  font-size: 20px;
  opacity: 0.6;
}
.self-stat-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  background: linear-gradient(135deg, var(--surface-1) 0%, var(--rest-card-soft) 100%);
  border: 1px solid var(--rest-line-strong);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.03);
  transition: border-color 150ms ease, transform 150ms ease, box-shadow 150ms ease;
}
.self-stat-card:hover {
  border-color: var(--rest-line-accent);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}
.self-stat-card__icon {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 12px;
  display: grid;
  place-items: center;
  font-size: 20px;
}
.self-stat-card__icon--stock {
  background: rgba(217, 139, 58, 0.14);
  color: #c47a28;
}
.self-stat-card__icon--staff {
  background: rgba(16, 185, 129, 0.14);
  color: #059669;
}
.self-stat-card__icon--decor {
  background: rgba(99, 102, 241, 0.14);
  color: #4f46e5;
}
.self-stat-card__icon--biz {
  background: rgba(245, 158, 11, 0.16);
  color: #b45309;
}
.self-stat-card__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.self-stat-card__label {
  font-size: 12px;
  color: var(--rest-muted);
  font-weight: 500;
  line-height: 1.3;
}
.self-stat-card__value {
  font-size: 17px;
  font-weight: 700;
  color: var(--rest-ink);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-stat-card__sub {
  font-size: 11px;
  color: var(--rest-muted);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-stat-card__pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
}
.self-stat-pill {
  font-size: 11px;
  line-height: 1.4;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surface-inset);
  border: 1px solid color-mix(in srgb, var(--surface-border) 75%, transparent);
  color: var(--rest-muted);
  font-variant-numeric: tabular-nums;
}
.self-dish-panel {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 11px;
  border-radius: 14px;
  background: var(--rest-card-soft);
  border: 1px solid var(--rest-line);
}
.self-dish-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 0 0 auto;
}
.self-dish-panel__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  color: var(--rest-ink);
}
.self-dish-panel__title-icon {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  display: inline-grid;
  place-items: center;
  font-size: 14px;
  background: rgba(217, 139, 58, 0.14);
  color: #c47a28;
}
.self-dish-panel__badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: var(--rest-muted);
  background: var(--surface-inset);
  border: 1px solid color-mix(in srgb, var(--surface-border) 80%, transparent);
}
.self-dish-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.self-dish-slot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  min-width: 0;
  border-radius: 12px;
  background: var(--surface-1);
  border: 1px solid color-mix(in srgb, var(--surface-border) 85%, transparent);
  transition: border-color 150ms ease, transform 150ms ease, box-shadow 150ms ease;
}
.self-dish-slot:hover {
  border-color: var(--rest-line-accent);
  transform: translateY(-1px);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.05);
}
.self-dish-slot--empty {
  background: var(--surface-inset);
  border-style: dashed;
  opacity: 0.78;
}
.self-dish-slot--soldout {
  border-color: rgba(239, 68, 68, 0.35);
}
.self-dish-slot__icon {
  width: 42px;
  height: 42px;
  flex: 0 0 42px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--surface-inset);
  border: 1px solid color-mix(in srgb, var(--surface-border) 70%, transparent);
}
.self-dish-slot__img {
  width: 38px;
  height: 38px;
  object-fit: contain;
  transform: scale(1.22);
}
.self-dish-slot__placeholder-icon {
  font-size: 16px;
  color: var(--rest-muted);
  opacity: 0.65;
}
.self-dish-slot__body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.self-dish-slot__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
}
.self-dish-slot__name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  font-weight: 700;
  color: var(--rest-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-dish-slot--empty .self-dish-slot__name {
  font-weight: 600;
  color: var(--rest-muted);
}
.self-dish-slot__kind {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.35;
}
.self-dish-slot__kind--main {
  background: rgba(217, 139, 58, 0.14);
  color: #c47a28;
}
.self-dish-slot__kind--side {
  background: rgba(16, 185, 129, 0.14);
  color: #059669;
}
.self-dish-slot__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 11px;
  color: var(--rest-muted);
}
.self-dish-slot__soldout {
  color: #dc2626;
  font-weight: 700;
}
.self-dish-slot__pct {
  font-size: 10px;
  opacity: 0.85;
}
.self-dish-slot__track {
  margin-top: 1px;
}
.self-dish-slot__fill--soldout {
  background: #ef4444;
}
.self-dish-slot__empty-hint {
  font-size: 11px;
  color: var(--rest-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ===== 人才市场候选状态倒计时 ===== */
.work-candidate-status {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px;
  padding: 6px 9px; border-radius: 9px; border: 1px solid var(--rest-line);
  font-size: 12px; line-height: 1.35;
}
.work-candidate-status__main {
  display: inline-flex; align-items: center; gap: 5px;
}
.work-candidate-status__dot {
  width: 7px; height: 7px; border-radius: 999px; flex: 0 0 7px; background: currentColor;
}
.work-candidate-status__icon { font-size: 13px; flex-shrink: 0; }
.work-candidate-status__label { font-weight: 700; }
.work-candidate-status__countdown { font-weight: 600; }
.work-candidate-status__hint {
  margin-left: auto; font-size: 11px; opacity: 0.88;
}
.work-candidate-status--green {
  background: rgba(16, 185, 129, 0.12); border-color: rgba(16, 185, 129, 0.3);
  color: #047857;
}
.work-candidate-status--amber {
  background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.36);
  color: #b45309;
}
.work-candidate-status--blue {
  background: rgba(59, 130, 246, 0.12); border-color: rgba(59, 130, 246, 0.32);
  color: #1d4ed8;
}
.work-candidate-status--orange {
  background: rgba(249, 115, 22, 0.12); border-color: rgba(249, 115, 22, 0.32);
  color: #c2410c;
}
.work-candidate-status--muted {
  background: var(--rest-soft); border-color: var(--rest-line);
  color: var(--rest-muted);
}
:global(.dark) .work-candidate-status--green { color: #6ee7b7; }
:global(.dark) .work-candidate-status--amber { color: #fcd34d; }
:global(.dark) .work-candidate-status--blue { color: #93c5fd; }
:global(.dark) .work-candidate-status--orange { color: #fdba74; }

/* ===== 餐厅员工倒计时与自动招聘状态条 ===== */
.work-auto-strip {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: var(--r-lg, 12px);
  border: 1px solid var(--rest-line);
  background: var(--rest-card-soft);
}
.work-auto-strip--ok {
  background: color-mix(in srgb, #10b981 7%, var(--rest-card-soft));
  border-color: color-mix(in srgb, #10b981 26%, var(--rest-line));
}
.work-auto-strip--info {
  background: color-mix(in srgb, #3b82f6 7%, var(--rest-card-soft));
  border-color: color-mix(in srgb, #3b82f6 25%, var(--rest-line));
}
.work-auto-strip--warn {
  background: color-mix(in srgb, #f59e0b 9%, var(--rest-card-soft));
  border-color: color-mix(in srgb, #f59e0b 30%, var(--rest-line));
}
.work-auto-strip--danger {
  background: color-mix(in srgb, var(--rest-danger) 8%, var(--rest-card-soft));
  border-color: color-mix(in srgb, var(--rest-danger) 30%, var(--rest-line));
}
.work-auto-strip__main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
  flex: 1 1 240px;
}
.work-auto-strip__pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  border: 1px solid transparent;
  background: var(--rest-soft);
  color: var(--rest-ink);
}
.work-auto-strip--ok .work-auto-strip__pill {
  background: rgba(16, 185, 129, 0.14);
  border-color: rgba(16, 185, 129, 0.28);
  color: #047857;
}
.work-auto-strip--info .work-auto-strip__pill {
  background: rgba(59, 130, 246, 0.14);
  border-color: rgba(59, 130, 246, 0.28);
  color: #1d4ed8;
}
.work-auto-strip--warn .work-auto-strip__pill {
  background: rgba(245, 158, 11, 0.16);
  border-color: rgba(245, 158, 11, 0.34);
  color: #b45309;
}
.work-auto-strip--danger .work-auto-strip__pill {
  background: var(--rest-warn-bg);
  border-color: color-mix(in srgb, var(--rest-danger) 34%, transparent);
  color: var(--rest-danger-ink);
}
.work-auto-strip__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: 0 0 auto;
}
.work-auto-strip__text {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--rest-ink);
  min-width: 0;
  overflow-wrap: anywhere;
}
.work-auto-strip__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  flex-wrap: wrap;
}
.work-auto-strip__watch {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 8px;
  background: var(--rest-card);
  border: 1px solid var(--rest-line);
  font-size: 12px;
  color: var(--rest-muted);
}
.work-auto-strip__watch strong {
  color: var(--rest-ink);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.work-auto-strip__watch-icon {
  width: 13px;
  height: 13px;
  flex: 0 0 auto;
  opacity: 0.85;
}
.dark .restaurant-page .work-auto-strip--ok {
  background: rgba(16, 185, 129, 0.1);
  border-color: rgba(52, 211, 153, 0.24);
}
.dark .restaurant-page .work-auto-strip--ok .work-auto-strip__pill {
  background: rgba(16, 185, 129, 0.2);
  border-color: rgba(52, 211, 153, 0.34);
  color: #6ee7b7;
}
.dark .restaurant-page .work-auto-strip--info {
  background: rgba(59, 130, 246, 0.11);
  border-color: rgba(96, 165, 250, 0.25);
}
.dark .restaurant-page .work-auto-strip--info .work-auto-strip__pill {
  background: rgba(59, 130, 246, 0.2);
  border-color: rgba(96, 165, 250, 0.34);
  color: #93c5fd;
}
.dark .restaurant-page .work-auto-strip--warn {
  background: rgba(245, 158, 11, 0.11);
  border-color: rgba(251, 191, 36, 0.26);
}
.dark .restaurant-page .work-auto-strip--warn .work-auto-strip__pill {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.34);
  color: #fcd34d;
}
.dark .restaurant-page .work-auto-strip--danger {
  background: rgba(239, 68, 68, 0.11);
  border-color: rgba(248, 113, 113, 0.28);
}
.dark .restaurant-page .work-auto-strip--danger .work-auto-strip__pill {
  background: rgba(239, 68, 68, 0.2);
  border-color: rgba(248, 113, 113, 0.35);
  color: #fca5a5;
}
.staff-placeholder-badge {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
  border: 1px solid rgba(245, 158, 11, 0.34);
}
.staff-watch-badge {
  background: rgba(59, 130, 246, 0.14);
  color: #1d4ed8;
  border: 1px solid rgba(59, 130, 246, 0.34);
}
.staff-countdown--urgent,
.friend-staff-pill--urgent {
  color: #d97706;
  font-weight: 700;
}
.dark .restaurant-page .staff-placeholder-badge {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.32);
  color: #fcd34d;
}
.dark .restaurant-page .staff-watch-badge {
  background: rgba(59, 130, 246, 0.2);
  border-color: rgba(96, 165, 250, 0.32);
  color: #93c5fd;
}
.dark .restaurant-page .staff-countdown--urgent,
.dark .restaurant-page .friend-staff-pill--urgent {
  color: #fbbf24;
}
@media (max-width: 640px) {
  .work-auto-strip { flex-direction: column; align-items: flex-start; gap: 6px; padding: 8px 10px; }
  .work-auto-strip__main { flex: 0 0 auto; width: 100%; }
  .work-auto-strip__meta { width: 100%; }
}
</style>
