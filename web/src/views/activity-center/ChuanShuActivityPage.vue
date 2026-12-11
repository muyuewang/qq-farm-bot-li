<script setup lang="ts">
import type { ActivityTabKey } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuPassTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

const props = withDefaults(defineProps<{ entryTab?: ActivityTabKey }>(), { entryTab: 'trip' })
const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activity, pass, loading, error, actionError, notice, pending, claimableCount } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)

const TABS: Array<{ key: ActivityTabKey, label: string }> = [
  { key: 'trip', label: '宠物旅行' },
  { key: 'pass', label: '川蜀纪行' },
  { key: 'map', label: '游历地图' },
  { key: 'memory', label: '旅行纪念' },
]

const activeTab = ref<ActivityTabKey>(props.entryTab)
const now = ref(Math.floor(Date.now() / 1000))

function accountId() {
  return String(currentAccountId.value || '')
}

/** 旅行中「自己」的那张头像：账号资料里的头像与昵称 */
const selfAvatar = computed(() => String(accountStore.currentAccount?.avatar || ''))
const selfName = computed(() => String(accountStore.currentAccount?.nick || accountStore.currentAccount?.name || '我'))

const remainingText = computed(() => {
  const end = activity.value?.endTime ?? 0
  if (!end)
    return ''
  const left = end - now.value
  if (left <= 0)
    return '活动已结束'
  const days = Math.floor(left / 86400)
  const hours = Math.floor((left % 86400) / 3600)
  return days > 0 ? `剩余 ${days} 天 ${hours} 小时` : `剩余 ${hours} 小时`
})

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

async function refresh() {
  const id = accountId()
  if (!id)
    return
  await travelStore.load(id, true)
  await travelStore.loadPass(id)
}

onMounted(() => {
  refresh()
  const timer = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000)
  }, 30000)
  window.addEventListener('beforeunload', () => clearInterval(timer), { once: true })
})

watch(activeTab, (tab) => {
  travelStore.clearFeedback()
  if (tab === 'pass' && !pass.value)
    travelStore.loadPass(accountId())
})

function place(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  travelStore.place(accountId(), input).then(() => {
    companion.value = null
  }).catch(() => {})
}
/**
 * 出发前还有狗在看家：先收回再出发。
 * 守护与旅行互斥，服务端会直接拒绝带着守护狗出发，所以顺序必须是 WithdrawDog → PlaceItem。
 */
async function recallAndPlace(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  if (activity.value?.guardDogId) {
    await travelStore.withdrawGuardDog(accountId())
    if (travelStore.actionError)
      return
  }
  place(input)
}
/** 行囊食物购买：缺货卡片点开弹层，确认后按 goods_id + 份数发 BuyGoods。 */
function buyFood(input: { goodsId: string, count: number }) {
  travelStore.buyFood(accountId(), input)
}
/** 领取宠物寄回的信件奖励（ClaimLetter），成功后 store 会刷新。 */
function claimLetter() {
  travelStore.claimLetter(accountId())
}
/** 收回守护中的宠物犬，收回后同一只狗才能出门旅行。 */
/** 启用看护：另一只狗在旅行中也能启用空闲的这只（守护与旅行只对同一只狗互斥）。 */
function deployDog(dogId: string) {
  if (!dogId)
    return
  travelStore.deployGuardDog(accountId(), dogId)
}
/** 明信片：用卡牌碎片解锁 / 查好友持卡（CardBookService） */
function unlockCard(cardId: string) {
  if (!cardId)
    return
  travelStore.unlockCard(accountId(), cardId)
}
function loadCardHolders(cardId: string) {
  if (!cardId)
    return
  travelStore.loadCardHolders(accountId(), cardId)
}
function withdrawDog() {
  travelStore.withdrawGuardDog(accountId())
}
function joinPartner(partner: { uid: string, inviteCode: string, nickname: string }) {
  companion.value = partner
  activeTab.value = 'trip'
}
function unjoinPartner() {
  companion.value = null
}
function invite(uid: string) {
  travelStore.sendInvite(accountId(), uid)
}
function accept(uid: string) {
  travelStore.replyInvite(accountId(), uid, true)
}
function reject(uid: string) {
  travelStore.replyInvite(accountId(), uid, false)
}
function claimPass() {
  travelStore.claimPass(accountId())
}
function claimInitial() {
  travelStore.claimInitial(accountId())
}
</script>

<template>
  <ActivityShell theme="day">
    <div class="chuanshu">
      <header class="chuanshu__head">
        <button type="button" class="chuanshu__back" aria-label="返回" @click="emit('back')">
          <span />
        </button>
        <div class="chuanshu__title">
          <h1>川蜀纪行</h1>
          <p>{{ remainingText || '川蜀纪行战令进行中' }}</p>
        </div>
        <button type="button" class="chuanshu__refresh" :disabled="loading" @click="refresh">
          {{ loading ? '刷新中…' : '刷新' }}
        </button>
      </header>

      <nav class="chuanshu__tabs" role="tablist">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          role="tab"
          class="chuanshu__tab"
          :class="{ 'chuanshu__tab--on': activeTab === tab.key }"
          :aria-selected="activeTab === tab.key"
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
          <em v-if="tab.key === 'pass' && claimableCount" class="chuanshu__badge">{{ claimableCount }}</em>
        </button>
      </nav>

      <div v-if="!currentAccountId" class="chuanshu__state">
        请先选择账号
      </div>
      <div v-else-if="loading && !activity" class="chuanshu__state">
        正在读取旅行状态…
      </div>
      <div v-else-if="error && !activity" class="chuanshu__state chuanshu__state--error">
        <span>{{ error }}</span>
        <button type="button" @click="refresh">
          重试
        </button>
      </div>

      <main v-else class="chuanshu__body">
        <div v-if="actionError" class="chuanshu__message chuanshu__message--error" role="status">
          {{ actionError }}
        </div>
        <div v-else-if="notice" class="chuanshu__message" role="status">
          {{ notice }}
        </div>

        <ChuanshuTripTab
          v-if="activeTab === 'trip'"
          :activity="activity"
          :pending="pendingMap"
          :action-error="actionError"
          :notice="notice"
          :companion="companion"
          :self-avatar="selfAvatar"
          :self-name="selfName"
          :letter-log="travelStore.letterLog"
          @place="place"
          @recall-place="recallAndPlace"
          @invite="invite"
          @accept="accept"
          @reject="reject"
          @join="joinPartner"
          @unjoin="unjoinPartner"
          @initial="claimInitial"
          @withdraw-dog="withdrawDog"
          @deploy-dog="deployDog"
          @claim-letter="claimLetter"
          @buy-food="buyFood"
        />
        <ChuanshuPassTab
          v-else-if="activeTab === 'pass'"
          :pass="pass"
          :pending="pendingMap.claimPass"
          @claim="claimPass"
        />
        <ChuanshuMapTab v-else-if="activeTab === 'map'" :activity="activity" />
        <ChuanshuMemoryTab
          v-else
          :activity="activity"
          :card-holders="travelStore.cardHolders"
          :pending="pendingMap"
          @unlock-card="unlockCard"
          @load-holders="loadCardHolders"
        />
      </main>
    </div>
  </ActivityShell>
</template>

<style scoped>
.chuanshu {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: color-mix(in srgb, var(--ui-bg-soft) 62%, var(--ui-surface-solid));
}
.chuanshu__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px 10px;
}
.chuanshu__back {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__back span {
  width: 8px;
  height: 8px;
  margin-left: 3px;
  border-left: 1.6px solid var(--ui-ink);
  border-bottom: 1.6px solid var(--ui-ink);
  transform: rotate(45deg);
}
.chuanshu__back:hover {
  border-color: var(--ui-border-strong);
}
.chuanshu__title {
  flex: 1;
  min-width: 0;
}
.chuanshu__title h1 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
}
.chuanshu__title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.chuanshu__refresh {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.chuanshu__tabs {
  display: flex;
  gap: 4px;
  padding: 0 18px;
  border-bottom: 1px solid var(--ui-border);
  overflow-x: auto;
  scrollbar-width: none;
}
.chuanshu__tabs::-webkit-scrollbar {
  display: none;
}
.chuanshu__tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 9px 12px 10px;
  border: none;
  font-size: 12.5px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
.chuanshu__tab:hover {
  color: var(--ui-ink);
}
.chuanshu__tab--on {
  color: var(--ui-ink);
  font-weight: 700;
}
.chuanshu__tab--on::after {
  content: '';
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--ui-ink);
}
.chuanshu__badge {
  display: grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  font-style: normal;
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  background: #c96a35;
}
.chuanshu__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px 20px;
}
.chuanshu__state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--ui-muted);
}
.chuanshu__state--error {
  color: var(--ui-danger);
}
.chuanshu__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__message {
  margin-bottom: 10px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 11.5px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.chuanshu__message--error {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  border-color: color-mix(in srgb, var(--ui-danger) 26%, transparent);
}
@media (max-width: 720px) {
  .chuanshu__head {
    padding: 12px 12px 8px;
  }
  .chuanshu__tabs {
    padding: 0 12px;
  }
  .chuanshu__body {
    padding: 12px 12px 18px;
  }
}
</style>
