<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

type TabKey = 'wish' | 'shop' | 'share' | 'rules'

const activeTab = ref<TabKey>('wish')
const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const pending = ref<Record<string, boolean>>({})
const lastDraw = ref<any>(null)
const logs = ref<any[]>([])
const logsLoading = ref(false)
const logsTab = ref(0)
const logsLoaded = ref(false)

const tabs: Array<{ key: TabKey, label: string }> = [
  { key: 'wish', label: '雪乡祈愿' },
  { key: 'shop', label: '兑换商店' },
  { key: 'share', label: '有福同享' },
  { key: 'rules', label: '玩法规则' },
]

function accountId() {
  return String(currentAccountId.value || '')
}

function headers() {
  return { 'x-account-id': accountId(), skipErrorToast: true } as any
}

function unwrap(response: any) {
  const body = response?.data
  if (body?.ok === false) {
    const err = new Error(body.error || body.message || '操作失败') as Error & { code?: string }
    err.code = body.errorCode || body.error_code || body.code
    throw err
  }
  return body?.data !== undefined ? body.data : body
}

function errorText(err: any) {
  if (!err) return '操作失败'
  if (typeof err === 'string') return err
  return String(err.response?.data?.error || err.response?.data?.message || err.message || '操作失败')
}

function remainingText() {
  const start = Number(data.value?.startTime || 0)
  const end = Number(data.value?.endTime || 0)
  if (!start || !end) return ''
  const fmt = (sec: number) => {
    const date = new Date(sec * 1000)
    return `${date.getMonth() + 1}/${date.getDate()}`
  }
  return `${fmt(start)}—${fmt(end)}`
}

const wish = computed(() => data.value?.wish || null)
const shop = computed(() => data.value?.shop || null)
const share = computed(() => data.value?.share || null)
const randomDrop = computed<any[]>(() => data.value?.randomDrop || [])
const ticket = computed(() => ({
  name: '祈愿券',
  count: Number(wish.value?.ticketBalance ?? 0),
  image: wish.value?.ticketImage || '',
}))
const stardust = computed(() => shop.value?.currencies?.[0] || { name: '星尘', count: Number(wish.value?.stardustBalance ?? 0), image: wish.value?.stardustImage || '' })

const normalPoolGroups = computed(() => {
  const entries = (wish.value?.pool?.normal || []).filter((row: any) => String(row.reward?.id) !== '1055')
  const map = new Map<number, any[]>()
  for (const row of entries) {
    const list = map.get(row.rarity) || []
    list.push(row)
    map.set(row.rarity, list)
  }
  return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([rarity, rows]) => ({ rarity, rows }))
})

const specialPool = computed(() => (wish.value?.pool?.special || []))

const drawDisabledReason = computed(() => {
  if (!data.value) return '活动数据未加载'
  if (!data.value.active) return '活动未开放或已结束'
  if (!wish.value) return '祈愿数据不可用'
  if (wish.value.dailyLimit > 0 && wish.value.dailyWishCount >= wish.value.dailyLimit) return '今日祈愿次数已达上限'
  if (wish.value.ticketBalance <= 0) return '祈愿券不足（商城或分享可获得）'
  return ''
})

const drawTenDisabledReason = computed(() => {
  if (drawDisabledReason.value) return drawDisabledReason.value
  if (wish.value.ticketBalance < 10) return '祈愿券不足 10 张'
  if (wish.value.dailyLimit > 0 && Number(wish.value.dailyRemaining ?? 0) < 10) return '今日剩余祈愿次数不足 10 次'
  return ''
})

async function refresh() {
  if (!accountId()) return
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/activity-center/winter-wish', { headers: headers() } as any)
    data.value = unwrap(response)
    if (activeTab.value === 'share' && !logsLoaded.value) void loadLogs()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    loading.value = false
  }
}

async function drawWish(count: number) {
  if (!accountId() || pending.value.draw) return
  pending.value = { ...pending.value, draw: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post('/api/activity-center/winter-wish/draw', { count }, { headers: headers() } as any)
    const result = unwrap(response)
    lastDraw.value = result
    if (result.activity) data.value = result.activity
    else await refresh()
    const names = (result.rewards || []).map((item: any) => `${item.name}×${item.count}`)
    notice.value = names.length ? `祈愿完成：${names.slice(0, 6).join('、')}${names.length > 6 ? ' 等' : ''}` : '祈愿完成'
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, draw: false }
  }
}

async function exchangeGoods(goods: any) {
  const key = `exchange:${goods.id}`
  if (!accountId() || pending.value[key]) return
  pending.value = { ...pending.value, [key]: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post('/api/activity-center/winter-wish/exchange', { goodsId: goods.id, count: 1 }, { headers: headers() } as any)
    const result = unwrap(response)
    if (result.activity) data.value = result.activity
    else await refresh()
    notice.value = result.message || `兑换成功：${goods.name}`
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, [key]: false }
  }
}

async function operateShare(action: 'share' | 'milestones') {
  const key = `share:${action}`
  if (!accountId() || pending.value[key]) return
  pending.value = { ...pending.value, [key]: true }
  error.value = ''
  notice.value = ''
  try {
    const response = await api.post(`/api/activities/share-reward/2026122204/${action}`, {}, { headers: headers() } as any)
    const result = unwrap(response)
    const names = (result?.rewards || []).map((item: any) => `${item.name}×${item.count}`)
    notice.value = action === 'share'
      ? '已生成有福同享礼包分享，好友领取后可获得福气值'
      : (names.length ? `领取成功：${names.join('、')}` : '领取成功')
    await refresh()
    await loadLogs()
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    pending.value = { ...pending.value, [key]: false }
  }
}

async function loadLogs(tab = logsTab.value) {
  if (!accountId() || logsLoading.value) return
  logsTab.value = tab
  logsLoading.value = true
  try {
    const response = await api.post('/api/activities/share-reward/2026122204/logs', { tab }, { headers: headers() } as any)
    const result = unwrap(response)
    logs.value = result?.result?.logs || []
    logsLoaded.value = true
  } catch (err: any) {
    error.value = errorText(err)
  } finally {
    logsLoading.value = false
  }
}

function switchTab(tab: TabKey) {
  activeTab.value = tab
  if (tab === 'share' && !logsLoaded.value) void loadLogs()
}

function formatTime(sec: any) {
  const n = Number(sec || 0)
  if (!n) return ''
  const date = new Date(n < 1e12 ? n * 1000 : n)
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function milestoneStateText(state: number) {
  if (state === 3) return '已领取'
  if (state === 2) return '可领取'
  return '未达成'
}

function percent(value: number) {
  return `${(Number(value || 0) * 100).toFixed(value >= 0.01 ? 1 : 2)}%`
}

onMounted(refresh)
watch(currentAccountId, () => {
  data.value = null
  lastDraw.value = null
  logs.value = []
  logsLoaded.value = false
  logsTab.value = 0
  void refresh()
})
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-center winter-wish">
      <ActivityHeader
        :title="data?.title || '雪乡围炉'"
        :remaining="remainingText()"
        :balance="String(wish?.ticketBalance ?? '--')"
        :currency-image="ticket.image"
        :currency-name="ticket.name"
        :loading="loading"
        show-refresh
        @back="emit('back')"
        @refresh="refresh"
      />

      <div v-if="!currentAccountId" class="activity-state detail-state">
        <strong>请先选择账号</strong><span>活动数据按当前账号加载</span>
      </div>
      <div v-else-if="loading && !data" class="activity-state detail-state">
        <div class="activity-spinner" /><strong>正在加载雪乡围炉活动</strong>
      </div>
      <template v-else-if="data">
        <div class="winter-tabs" role="tablist">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            type="button"
            :class="{ active: activeTab === tab.key }"
            @click="switchTab(tab.key)"
          >
            {{ tab.label }}
          </button>
        </div>

        <div v-if="error || notice" class="winter-banner" :class="{ success: notice && !error }" role="status">
          <span>{{ error || notice }}</span>
          <button v-if="error" type="button" :disabled="loading" @click="refresh">重试</button>
        </div>

        <main class="winter-content">
          <!-- 祈愿 -->
          <template v-if="activeTab === 'wish'">
            <section class="winter-card wish-hero">
              <div class="wish-hero__stats">
                <div class="stat-box">
                  <span>每日祈愿</span>
                  <strong>{{ wish?.dailyWishCount ?? 0 }}<small>/{{ wish?.dailyLimit || '不限' }}</small></strong>
                </div>
                <div class="stat-box">
                  <span>累计祈愿</span>
                  <strong>{{ wish?.totalWishCount ?? 0 }}</strong>
                </div>
                <div class="stat-box">
                  <span>特殊祈愿进度</span>
                  <strong>{{ wish?.specialProgress ?? 0 }}<small>/10</small></strong>
                </div>
                <div class="stat-box">
                  <span>祈愿券</span>
                  <strong>{{ wish?.ticketBalance ?? 0 }}</strong>
                </div>
              </div>
              <p class="wish-rule-tip">
                每次祈愿消耗 1 张祈愿券；每累计祈愿 10 次额外赠送 1 次特殊祈愿。未使用的祈愿券活动结束后保留，可下期继续使用。
              </p>
              <div class="wish-actions">
                <button
                  type="button"
                  class="winter-btn"
                  :disabled="!!drawDisabledReason || pending.draw"
                  :title="drawDisabledReason"
                  @click="drawWish(1)"
                >
                  祈愿 1 次
                </button>
                <button
                  type="button"
                  class="winter-btn primary"
                  :disabled="!!drawTenDisabledReason || pending.draw"
                  :title="drawTenDisabledReason"
                  @click="drawWish(10)"
                >
                  祈愿 10 次
                </button>
              </div>
              <p v-if="pending.draw" class="wish-pending">正在进行祈愿，请稍候…</p>
              <p v-else-if="drawDisabledReason" class="wish-reason">{{ drawDisabledReason }}</p>
            </section>

            <section v-if="lastDraw" class="winter-card">
              <h3>本次祈愿结果</h3>
              <div class="reward-lines">
                <div v-for="(row, idx) in [...(lastDraw.normalRewards || []), ...(lastDraw.specialRewards || [])]" :key="idx" class="reward-line">
                  <span v-if="row.items?.[0]?.isNew || row.isNew" class="reward-new">新</span>
                  <span v-if="row.source === 2" class="reward-special">特殊</span>
                  <span class="reward-items">
                    <template v-for="(item, i) in row.items" :key="i">
                      <img v-if="item.image" :src="item.image" alt="">
                      {{ item.name }}×{{ item.count }}
                    </template>
                  </span>
                </div>
              </div>
            </section>

            <section v-if="wish?.ownedRewardNames?.length" class="winter-card">
              <h3>已拥有祈愿奖励</h3>
              <div class="chip-list">
                <span v-for="row in wish.ownedRewardNames" :key="row.goodsId" class="chip">{{ row.name }}</span>
              </div>
            </section>

            <section class="winter-card">
              <h3>祈愿奖池</h3>
              <div v-for="group in normalPoolGroups" :key="group.rarity" class="pool-group">
                <h4>{{ group.rarity }} 星奖励</h4>
                <div class="reward-grid">
                  <div v-for="row in group.rows" :key="row.goodsId" class="reward-card">
                    <img v-if="row.reward?.image" :src="row.reward.image" alt="">
                    <strong>{{ row.reward?.name || `物品 #${row.reward?.id}` }}</strong>
                    <span>×{{ row.reward?.count || 1 }}</span>
                    <small>{{ percent(row.probability) }}</small>
                  </div>
                </div>
              </div>
              <template v-if="specialPool.length">
                <h4>特殊祈愿奖池（每累计 10 次额外赠送）</h4>
                <div class="reward-grid">
                  <div v-for="row in specialPool" :key="row.goodsId" class="reward-card special">
                    <img v-if="row.reward?.image" :src="row.reward.image" alt="">
                    <strong>{{ row.reward?.name || `物品 #${row.reward?.id}` }}</strong>
                    <span>×{{ row.reward?.count || 1 }}</span>
                    <small>{{ percent(row.probability) }}</small>
                  </div>
                </div>
              </template>
            </section>

            <section v-if="randomDrop.length" class="winter-card">
              <h3>雪乡变异</h3>
              <div v-for="row in randomDrop" :key="row.id" class="drop-row">
                <div>
                  <strong>{{ row.gainItem?.name }}×{{ row.gainItem?.count }}</strong>
                  <p>{{ row.desc }}</p>
                </div>
                <span class="drop-count">今日 {{ row.dropCount }}/{{ row.dailyLimit }}</span>
              </div>
            </section>
          </template>

          <!-- 兑换商店 -->
          <template v-else-if="activeTab === 'shop'">
            <section class="winter-card shop-header">
              <div>
                <h3>雪乡兑换商店</h3>
                <p>使用祈愿获得的星尘兑换奖励；已拥有的奖励不可重复兑换。</p>
              </div>
              <div class="currency-pill">
                <img v-if="stardust.image" :src="stardust.image" alt="">
                <span>{{ stardust.name }}</span>
                <strong>{{ Number(wish?.stardustBalance ?? 0) }}</strong>
              </div>
            </section>

            <div class="shop-grid">
              <section v-for="goods in shop?.goods || []" :key="goods.id" class="winter-card goods-card">
                <div class="goods-card__head">
                  <strong>{{ goods.name }}</strong>
                  <span v-if="goods.owned" class="goods-owned">已拥有</span>
                </div>
                <p v-if="goods.desc" class="goods-desc">{{ goods.desc }}</p>
                <div class="goods-items">
                  <div v-for="(item, idx) in goods.items" :key="idx" class="goods-item">
                    <img v-if="item.image" :src="item.image" alt="">
                    <span>{{ item.name }}×{{ item.count }}</span>
                  </div>
                </div>
                <div class="goods-costs">
                  <span v-for="(cost, idx) in goods.costs" :key="idx" class="cost-chip">
                    <img v-if="cost.image" :src="cost.image" alt="">
                    {{ cost.name }}×{{ cost.count }}
                  </span>
                </div>
                <p v-if="goods.bonusNeed > 0 && goods.bonusRewards?.length" class="bonus-tip">
                  每购买 {{ goods.bonusNeed }} 次，额外赠送 {{ goods.bonusRewards.map((r: any) => `${r.name}×${r.count}`).join('、') }}（{{ goods.bonusProgress }}/{{ goods.bonusNeed }}）
                </p>
                <div class="goods-footer">
                  <small v-if="goods.remaining != null">限购 {{ goods.purchasedCount }}/{{ goods.purchaseLimit }}</small>
                  <small v-else-if="goods.purchaseLimit >= 9999">不限购</small>
                  <button
                    type="button"
                    class="winter-btn primary"
                    :disabled="!goods.exchangeable || !goods.affordable || pending[`exchange:${goods.id}`]"
                    :title="goods.blockedByOwnership ? '已拥有，不可重复兑换' : goods.limitReached ? '已达限购上限' : !goods.affordable ? '货币不足' : ''"
                    @click="exchangeGoods(goods)"
                  >
                    {{ pending[`exchange:${goods.id}`] ? '兑换中…' : goods.blockedByOwnership ? '已拥有' : goods.limitReached ? '已兑换' : '兑换' }}
                  </button>
                </div>
              </section>
            </div>
          </template>

          <!-- 有福同享 -->
          <template v-else-if="activeTab === 'share'">
            <section class="winter-card">
              <div class="share-summary">
                <div class="stat-box">
                  <span>福气值</span>
                  <strong>{{ share?.score ?? 0 }}</strong>
                </div>
                <div class="stat-box">
                  <span>今日已领取</span>
                  <strong>{{ share?.claimedCount ?? 0 }}<small>/{{ share?.claimLimit ?? 0 }}</small></strong>
                </div>
                <div class="stat-box">
                  <span>礼包已领取</span>
                  <strong>{{ share?.poolClaimedCount ?? 0 }}<small>/{{ share?.poolClaimLimit ?? 0 }}</small></strong>
                </div>
              </div>
              <p class="wish-rule-tip">
                分享有福同享礼包给好友，好友点击领取后，分享者获得 1 点福气值，好友获得 1 张祈愿券。单个礼包最多被 5 位好友领取，每人每日最多领取 3 次其他玩家的礼包。
              </p>
              <div class="wish-actions">
                <button
                  type="button"
                  class="winter-btn primary"
                  :disabled="!share?.canShare || pending['share:share']"
                  :title="share?.canShare ? '' : '今日已分享'"
                  @click="operateShare('share')"
                >
                  {{ pending['share:share'] ? '分享中…' : share?.canShare ? '分享有福同享礼包' : '今日已分享' }}
                </button>
                <button
                  type="button"
                  class="winter-btn"
                  :disabled="!share?.canClaimMilestones || pending['share:milestones']"
                  @click="operateShare('milestones')"
                >
                  领取福气值奖励
                </button>
              </div>
            </section>

            <section class="winter-card">
              <h3>福气值奖励</h3>
              <div class="milestone-grid">
                <div v-for="row in share?.milestones || []" :key="row.id" class="milestone-card" :class="{ claimed: row.state === 3, claimable: row.state === 2 }">
                  <span class="milestone-threshold">福气值 {{ row.threshold }}</span>
                  <div class="milestone-rewards">
                    <span v-for="(reward, idx) in row.rewards" :key="idx">
                      <img v-if="reward.image" :src="reward.image" alt="">
                      {{ reward.name }}×{{ reward.count }}
                    </span>
                  </div>
                  <small>{{ milestoneStateText(row.state) }}</small>
                </div>
              </div>
            </section>

            <section class="winter-card">
              <div class="logs-head">
                <h3>领取日志</h3>
                <div class="logs-tabs">
                  <button type="button" :class="{ active: logsTab === 0 }" @click="loadLogs(0)">我领取的</button>
                  <button type="button" :class="{ active: logsTab === 1 }" @click="loadLogs(1)">我分享的</button>
                </div>
              </div>
              <p class="logs-limit">今日我已领取 {{ share?.claimedCount ?? 0 }}/{{ share?.claimLimit ?? 0 }}</p>
              <p v-if="logsLoading" class="logs-empty">加载中…</p>
              <p v-else-if="!logs.length" class="logs-empty">暂无领取记录</p>
              <ul v-else class="logs-list">
                <li v-for="row in logs" :key="row.seq">
                  <span class="logs-actor">{{ row.actor?.name || '玩家' }}</span>
                  <span class="logs-kind">{{ logsTab === 0 ? '我领取了礼包' : '好友领取了我的礼包' }}</span>
                  <span v-if="row.score" class="logs-score">福气值 +{{ row.score }}</span>
                  <time>{{ formatTime(row.created_at) }}</time>
                </li>
              </ul>
            </section>
          </template>

          <!-- 规则 -->
          <template v-else>
            <section class="winter-card">
              <h3>雪乡围炉活动规则</h3>
              <ul class="rule-list">
                <li v-for="(line, idx) in data.rules || []" :key="idx">{{ line }}</li>
              </ul>
              <p v-if="!(data.rules || []).length" class="logs-empty">暂无活动规则文本</p>
            </section>
          </template>
        </main>
      </template>
      <div v-else class="activity-state detail-state">
        <strong>活动数据加载失败</strong><span>{{ error || '请稍后重试' }}</span>
        <button type="button" class="winter-btn" @click="refresh">重试</button>
      </div>
    </div>
  </ActivityShell>
</template>

<style scoped>
.winter-wish { color: var(--ui-ink); }
.winter-tabs {
  position: absolute;
  z-index: 6;
  top: calc(78px + env(safe-area-inset-top));
  left: 24px;
  right: 24px;
  display: flex;
  gap: 8px;
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-surface-solid) 88%, transparent);
  backdrop-filter: blur(12px);
}
.winter-tabs button {
  flex: 1;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  color: var(--ui-muted);
  background: transparent;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.winter-tabs button.active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.winter-content {
  position: absolute;
  inset: calc(132px + env(safe-area-inset-top)) 24px 24px;
  overflow-y: auto;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: color-mix(in srgb, var(--ui-surface-solid) 72%, transparent);
}
.winter-banner {
  position: relative;
  z-index: 8;
  margin: 0 24px 8px;
  padding: 8px 12px;
  display: flex;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 25%, transparent);
  border-radius: 10px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 12px;
}
.winter-banner.success {
  border-color: color-mix(in srgb, var(--ui-primary) 25%, transparent);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.winter-banner button {
  flex: none;
  border: 1px solid currentColor;
  border-radius: 7px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.winter-card {
  margin-bottom: 14px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.winter-card h3 {
  margin: 0 0 10px;
  font-size: 15px;
}
.winter-card h4 {
  margin: 12px 0 8px;
  color: var(--ui-muted);
  font-size: 12px;
}
.wish-hero__stats, .share-summary, .wish-hero__stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.share-summary { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.stat-box {
  padding: 10px;
  border-radius: 10px;
  background: var(--ui-bg-soft);
  text-align: center;
}
.stat-box span {
  display: block;
  color: var(--ui-muted);
  font-size: 11px;
}
.stat-box strong {
  display: block;
  margin-top: 4px;
  font-size: 20px;
  line-height: 1.2;
}
.stat-box small {
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 500;
}
.wish-rule-tip {
  margin: 12px 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}
.wish-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.winter-btn {
  padding: 9px 18px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.winter-btn.primary {
  border-color: transparent;
  color: #fff;
  background: var(--ui-primary);
}
.winter-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.wish-pending, .wish-reason {
  margin: 8px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}
.pool-group + .pool-group { margin-top: 10px; }
.reward-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
  gap: 8px;
}
.reward-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 6px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-soft);
  text-align: center;
  font-size: 12px;
}
.reward-card.special { border-color: rgba(186, 125, 27, 0.4); }
.reward-card img, .goods-item img, .currency-pill img, .cost-chip img, .milestone-rewards img {
  width: 34px;
  height: 34px;
  object-fit: contain;
}
.reward-card strong { font-size: 12px; }
.reward-card span { color: var(--ui-muted); font-size: 11px; }
.reward-card small { color: var(--ui-primary); font-size: 11px; }
.reward-lines { display: flex; flex-direction: column; gap: 6px; }
.reward-line { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.reward-line img { width: 26px; height: 26px; object-fit: contain; vertical-align: middle; }
.reward-new, .reward-special {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}
.reward-special { background: rgba(186, 125, 27, 0.16); color: #9a5c0a; }
.chip-list { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 12px;
}
.drop-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
}
.drop-row:first-of-type { border-top: 0; }
.drop-row p { margin: 3px 0 0; color: var(--ui-muted); }
.drop-count { flex: none; color: var(--ui-primary); font-weight: 700; }
.shop-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.shop-header h3 { margin-bottom: 4px; }
.shop-header p { margin: 0; color: var(--ui-muted); font-size: 12px; }
.currency-pill {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 12px;
}
.shop-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}
.goods-card { margin-bottom: 0; display: flex; flex-direction: column; gap: 8px; }
.goods-card__head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.goods-owned { color: var(--ui-muted); font-size: 11px; }
.goods-desc { margin: 0; color: var(--ui-muted); font-size: 12px; line-height: 1.5; }
.goods-items { display: flex; flex-wrap: wrap; gap: 8px; }
.goods-item { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; }
.goods-costs { display: flex; flex-wrap: wrap; gap: 6px; }
.cost-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  font-size: 12px;
}
.cost-chip img { width: 20px; height: 20px; }
.bonus-tip { margin: 0; color: var(--ui-primary); font-size: 11px; line-height: 1.5; }
.goods-footer { margin-top: auto; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.goods-footer small { color: var(--ui-muted); font-size: 11px; }
.milestone-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
.milestone-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-soft);
  font-size: 12px;
}
.milestone-card.claimable { border-color: var(--ui-primary); }
.milestone-card.claimed { opacity: 0.62; }
.milestone-threshold { font-weight: 700; }
.milestone-rewards { display: flex; flex-wrap: wrap; gap: 6px; }
.milestone-rewards span { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; }
.milestone-rewards img { width: 20px; height: 20px; }
.milestone-card small { color: var(--ui-primary); font-size: 11px; }
.logs-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.logs-tabs { display: flex; gap: 4px; }
.logs-tabs button {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 11px;
  cursor: pointer;
}
.logs-tabs button.active { color: var(--ui-primary); border-color: var(--ui-primary); background: var(--ui-primary-soft); }
.logs-limit { margin: 6px 0 10px; color: var(--ui-muted); font-size: 12px; }
.logs-empty { padding: 14px 0; color: var(--ui-muted); font-size: 12px; text-align: center; }
.logs-list { margin: 0; padding: 0; list-style: none; }
.logs-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
}
.logs-actor { font-weight: 700; }
.logs-kind { color: var(--ui-muted); }
.logs-score { color: var(--ui-primary); }
.logs-list time { margin-left: auto; color: var(--ui-muted); font-size: 11px; }
.rule-list { margin: 0; padding-left: 18px; color: var(--ui-ink); font-size: 13px; line-height: 1.85; }
@media (max-width: 720px) {
  .winter-tabs { left: 12px; right: 12px; }
  .winter-content { inset: calc(126px + env(safe-area-inset-top)) 12px 12px; padding: 10px; }
  .wish-hero__stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .share-summary { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .winter-banner { margin: 0 12px 8px; }
}
</style>