<script setup lang="ts">
import type { TravelActivityDto, TravelFoodDto, TravelInviteDto } from '@/stores/travel'
import { computed, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  activity: TravelActivityDto | null
  pending?: Record<string, boolean>
  actionError?: string
  notice?: string
  /** 接受邀请后待出发的同游伙伴，出发时原样带给服务端 */
  companion?: { uid: string, inviteCode: string, nickname: string } | null
}>()
const emit = defineEmits<{
  place: [{ foodId: string, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }]
  invite: [uid: string]
  accept: [uid: string]
  reject: [uid: string]
  initial: []
  join: [{ uid: string, inviteCode: string, nickname: string }]
  unjoin: []
}>()

const foodId = ref('')
const toyId = ref('')
const dogId = ref('')
const inviteUid = ref('')
const nowTick = ref(Date.now())

let timer: ReturnType<typeof setInterval> | null = null
timer = setInterval(() => { nowTick.value = Date.now() }, 1000)
onUnmounted(() => { if (timer) clearInterval(timer) })

const foods = computed<TravelFoodDto[]>(() => props.activity?.foods ?? [])
const toys = computed(() => props.activity?.toys ?? [])
const dogs = computed(() => props.activity?.dogs ?? [])
const trip = computed(() => props.activity?.trip ?? null)
const running = computed(() => trip.value?.status === 1)

watch(() => props.activity, (value) => {
  if (!value)
    return
  if (!foodId.value)
    foodId.value = value.foods.find(food => food.owned > 0)?.id || value.foods[0]?.id || ''
  if (!toyId.value)
    toyId.value = value.toys[0]?.id || ''
  if (!dogId.value)
    dogId.value = value.trip.dogId || value.dogs[value.dogs.length - 1]?.id || ''
}, { immediate: true })

/** 后端给的是服务端时间算出的剩余秒数，这里用本地时钟往前推。 */
const baseRemaining = ref(0)
const baseAt = ref(0)
watch(() => trip.value?.endTime, () => {
  baseRemaining.value = trip.value?.remainingSec ?? 0
  baseAt.value = Date.now()
}, { immediate: true })

const remaining = computed(() => {
  if (!running.value)
    return 0
  const elapsed = Math.floor((nowTick.value - baseAt.value) / 1000)
  return Math.max(0, baseRemaining.value - elapsed)
})
const progress = computed(() => {
  const minutes = trip.value?.travelMinutes ?? 0
  if (!minutes || !running.value)
    return 0
  return Math.min(100, Math.max(0, ((minutes * 60 - remaining.value) / (minutes * 60)) * 100))
})
const clock = computed(() => {
  const total = remaining.value
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
})

const received = computed<TravelInviteDto[]>(() => props.activity?.invites.received ?? [])
const inviteCode = computed(() => props.activity?.invites.inviteCode ?? '')
const busy = computed(() => props.pending ?? {})

const friendKeyword = ref('')
const expanded = ref(false)
const uidOpen = ref(false)
const failedAvatars = ref(new Set<string>())
const VISIBLE_LIMIT = 8

/** 好友状态位：实测 ListSentInvites 的 entry.field 5。 */
const FRIEND_STATE = { INVITABLE: 1, TRAVELING: 3, COMPANION: 6 }

function inviteState(state: number) {
  if (state === FRIEND_STATE.COMPANION)
    return '已同行'
  if (state === FRIEND_STATE.TRAVELING)
    return '旅行中'
  return '可邀请'
}

/** 服务端给的是加载时刻的服务器时间，这里用本地时钟往前推，保证倒计时不掉线。 */
const loadedAt = ref(Date.now())
watch(() => props.activity, () => { loadedAt.value = Date.now() }, { immediate: true })
const tickSinceLoad = computed(() => Math.max(0, Math.floor((nowTick.value - loadedAt.value) / 1000)))

/** 好友已旅行时长：后端算好 elapsedSec，前端只加本地流逝的秒数。 */
function elapsedOf(row: TravelInviteDto) {
  if (!row.beginTime || row.state !== FRIEND_STATE.TRAVELING)
    return 0
  return Math.max(0, (row.elapsedSec || 0) + tickSinceLoad.value)
}

function durationText(sec: number) {
  const total = Math.max(0, Math.floor(sec))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours > 0)
    return `${hours}时${minutes}分`
  if (minutes > 0)
    return `${minutes}分`
  return `${total}秒`
}

/** 出发后 60 分钟内的邀请窗口剩余秒数。 */
const inviteLeft = computed(() => {
  const deadline = props.activity?.invites.inviteDeadline ?? 0
  if (!deadline)
    return 0
  return Math.max(0, deadline - ((props.activity?.serverTime ?? 0) + tickSinceLoad.value))
})

const inviteOpen = computed(() => (props.activity?.invites.inviteOpen ?? false) && inviteLeft.value > 0)
const alreadyCompanion = computed(() => props.activity?.invites.alreadyCompanion ?? false)
const companionCount = computed(() => props.activity?.invites.companionCount ?? 0)

const friends = computed<TravelInviteDto[]>(() => props.activity?.invites.sent ?? [])
const filteredRows = computed<TravelInviteDto[]>(() => {
  const keyword = friendKeyword.value.trim().toLowerCase()
  if (!keyword)
    return friends.value
  return friends.value.filter(row => (
    (row.nickname || '').toLowerCase().includes(keyword) || String(row.uid).includes(keyword)
  ))
})
const visibleRows = computed<TravelInviteDto[]>(() => (
  expanded.value ? filteredRows.value : filteredRows.value.slice(0, VISIBLE_LIMIT)
))
const hiddenCount = computed(() => Math.max(0, filteredRows.value.length - visibleRows.value.length))

function markAvatarFailed(uid: string) {
  failedAvatars.value = new Set(failedAvatars.value).add(uid)
}

function inviteBlocked(): boolean {
  return !!busy.value.invite || alreadyCompanion.value || !inviteOpen.value
}

function inviteFriend(uid: string) {
  if (inviteBlocked() || !/^[1-9]\d{4,19}$/.test(uid))
    return
  emit('invite', uid)
}

function submitPlace() {
  if (!foodId.value || !toyId.value || !dogId.value)
    return
  emit('place', {
    foodId: foodId.value,
    toyId: toyId.value,
    dogId: dogId.value,
    companionUid: props.companion?.uid,
    inviteCode: props.companion?.inviteCode,
  })
}

function submitInvite() {
  const uid = inviteUid.value.trim()
  if (!/^[1-9]\d{4,19}$/.test(uid))
    return
  emit('invite', uid)
  inviteUid.value = ''
  uidOpen.value = false
}
</script>

<template>
  <div class="trip">
    <section class="hero" :class="{ 'hero--running': running }">
      <div class="hero__top">
        <div class="hero__who">
          <span class="hero__avatar">{{ running ? '旅' : '家' }}</span>
          <div>
            <b>{{ running ? '宠物正在旅途中' : '宠物在家等你' }}</b>
            <p>{{ running ? `已出门 ${trip?.travelMinutes ?? 0} 分钟，返回后带回明信片` : '选好食物和玩具就能出发' }}</p>
          </div>
        </div>
        <span v-if="running" class="hero__clock">{{ clock }}</span>
        <button v-else type="button" class="hero__ghost" :disabled="busy.initial" @click="emit('initial')">
          {{ busy.initial ? '领取中…' : '领初始道具' }}
        </button>
      </div>

      <div v-if="running" class="hero__progress">
        <i :style="{ width: `${progress}%` }" />
      </div>

      <dl class="hero__facts">
        <div>
          <dt>宠物</dt>
          <dd>{{ trip?.dogName || '—' }}</dd>
        </div>
        <div>
          <dt>食物</dt>
          <dd>{{ trip?.food?.name || '—' }}{{ trip?.food ? ` ×${trip.food.count}` : '' }}</dd>
        </div>
        <div>
          <dt>玩具</dt>
          <dd>{{ trip?.toy?.name || '—' }}{{ trip?.toy ? ` ×${trip.toy.count}` : '' }}</dd>
        </div>
        <div>
          <dt>我的邀请码</dt>
          <dd class="hero__code">{{ inviteCode ? inviteCode.slice(0, 8) : '—' }}</dd>
        </div>
      </dl>
    </section>

    <section class="picker">
      <header class="picker__head">
        <h3>准备出发</h3>
        <span>食物决定去向，玩具影响事件</span>
      </header>

      <div v-if="companion" class="coop">
        <span class="coop__dot" />
        <span class="coop__text">与 <b>{{ companion.nickname }}</b> 结伴出发（须在邀请窗口内）</span>
        <button type="button" class="coop__off" @click="emit('unjoin')">
          取消同游
        </button>
      </div>

      <div class="picker__group">
        <span class="picker__label">食物</span>
        <div class="chips">
          <button
            v-for="food in foods"
            :key="food.id"
            type="button"
            class="chip"
            :class="{ 'chip--on': foodId === food.id, 'chip--out': food.owned <= 0 }"
            @click="foodId = food.id"
          >
            <b>{{ food.name }}</b>
            <small>{{ food.owned > 0 ? `库存 ${food.owned}` : '无库存' }}</small>
          </button>
        </div>
      </div>

      <div class="picker__group">
        <span class="picker__label">玩具</span>
        <div class="chips">
          <button
            v-for="toy in toys"
            :key="toy.id"
            type="button"
            class="chip"
            :class="{ 'chip--on': toyId === toy.id }"
            @click="toyId = toy.id"
          >
            <b>{{ toy.name }}</b>
            <small>{{ toy.desc || toy.type }}</small>
          </button>
        </div>
      </div>

      <div class="picker__group">
        <span class="picker__label">宠物犬</span>
        <div class="chips">
          <button
            v-for="dog in dogs"
            :key="dog.id"
            type="button"
            class="chip"
            :class="{ 'chip--on': dogId === dog.id }"
            @click="dogId = dog.id"
          >
            <b>速度 {{ dog.speed }}</b>
            <small>技能 {{ dog.skills.join(' / ') || '—' }}</small>
          </button>
        </div>
      </div>

      <div class="picker__foot">
        <p v-if="actionError" class="feedback feedback--error">
          {{ actionError }}
        </p>
        <p v-else-if="notice" class="feedback">
          {{ notice }}
        </p>
        <button
          type="button"
          class="picker__go"
          :disabled="running || busy.place || !foodId || !toyId || !dogId"
          @click="submitPlace"
        >
          {{ running ? '旅途中，等待归家' : busy.place ? '出发中…' : '出发旅行' }}
        </button>
      </div>
    </section>

    <section class="company">
      <header class="picker__head">
        <h3>同游</h3>
        <span>{{ alreadyCompanion ? '已有同行，不能再邀请好友' : '邀请好友一起旅行，同游可加速行程' }}</span>
      </header>

      <div v-if="running && !alreadyCompanion" class="window" :class="{ 'window--closed': !inviteOpen }">
        <span>宠物出门旅行 1 小时内可邀请好友</span>
        <b v-if="inviteOpen">{{ durationText(inviteLeft) }}</b>
        <b v-else>窗口已关闭</b>
      </div>

      <div class="company__grid">
        <div class="company__col">
          <div class="company__head">
            <h4>收到的邀请 <em>{{ received.length }}</em></h4>
          </div>
          <ul v-if="received.length" class="people">
            <li v-for="row in received" :key="row.uid" class="person person--linked">
              <img
                v-if="row.avatar && !failedAvatars.has(String(row.uid))"
                class="person__avatar"
                :src="row.avatar"
                alt=""
                @error="markAvatarFailed(String(row.uid))"
              >
              <span v-else class="person__avatar person__avatar--text">{{ (row.nickname || row.uid).slice(0, 1) }}</span>
              <div class="person__meta">
                <b>{{ row.nickname || row.uid }}</b>
                <small>
                  总时长 {{ ((row.durationSec || 0) / 3600).toFixed(1) }} 时
                  <template v-if="row.durationMin"> · 约 {{ Math.round(row.durationMin / 60) }} 小时</template>
                </small>
              </div>
              <div class="person__actions">
                <button
                  type="button"
                  class="mini mini--primary"
                  :disabled="busy.accept || running"
                  @click="emit('join', { uid: String(row.uid), inviteCode: row.inviteCode, nickname: row.nickname || String(row.uid) }); emit('accept', String(row.uid))"
                >
                  {{ running ? '行程中' : '去准备' }}
                </button>
                <button type="button" class="mini" :disabled="busy.refuse" @click="emit('reject', String(row.uid))">
                  忽略
                </button>
              </div>
            </li>
          </ul>
          <p v-else class="empty-line">
            还没有收到同游邀请
          </p>
        </div>

        <div class="company__col">
          <div class="company__head">
            <h4>好友 <em>{{ filteredRows.length }}</em></h4>
            <div class="company__tools">
              <input
                v-model="friendKeyword"
                type="search"
                class="company__search"
                placeholder="搜索好友"
              >
              <button
                v-if="!alreadyCompanion"
                type="button"
                class="company__uid"
                :class="{ 'company__uid--on': uidOpen }"
                @click="uidOpen = !uidOpen"
              >
                按 uid
              </button>
            </div>
          </div>

          <div v-if="uidOpen && !alreadyCompanion" class="company__invite">
            <input
              v-model="inviteUid"
              type="text"
              inputmode="numeric"
              placeholder="好友 uid（数字）"
              class="company__input"
              @keyup.enter="submitInvite"
            >
            <button
              type="button"
              class="mini mini--primary"
              :disabled="inviteBlocked() || !/^[1-9]\d{4,19}$/.test(inviteUid.trim())"
              @click="submitInvite"
            >
              {{ busy.invite ? '发送中…' : '邀请' }}
            </button>
          </div>

          <div v-if="alreadyCompanion" class="locked">
            <span class="locked__mark">同行</span>
            <p class="locked__title">
              已有同行，不能再邀请好友哦
            </p>
            <p class="locked__hint">
              {{ companionCount }} 位好友正在与你同游，行程结束后可再邀请
            </p>
          </div>

          <template v-else>
            <ul v-if="visibleRows.length" class="people">
              <li
                v-for="row in visibleRows"
                :key="row.uid"
                class="person"
                :class="{ 'person--busy': row.state === FRIEND_STATE.TRAVELING }"
              >
                <img
                  v-if="row.avatar && !failedAvatars.has(String(row.uid))"
                  class="person__avatar"
                  :src="row.avatar"
                  alt=""
                  @error="markAvatarFailed(String(row.uid))"
                >
                <span v-else class="person__avatar person__avatar--text">{{ (row.nickname || row.uid).slice(0, 1) }}</span>
                <div class="person__meta">
                  <b>{{ row.nickname || row.uid }}</b>
                  <small>
                    <template v-if="row.level">Lv.{{ row.level }}</template>
                    <template v-else>UID {{ row.uid }}</template>
                    <template v-if="row.state === FRIEND_STATE.TRAVELING">
                      · 已出发 {{ durationText(elapsedOf(row)) }}
                    </template>
                  </small>
                </div>
                <button
                  v-if="row.state === FRIEND_STATE.INVITABLE"
                  type="button"
                  class="mini mini--primary mini--invite"
                  :disabled="inviteBlocked()"
                  :title="inviteOpen ? '' : '已超出出发后 60 分钟的邀请窗口'"
                  @click="inviteFriend(String(row.uid))"
                >
                  {{ busy.invite ? '邀请中…' : '邀请同游' }}
                </button>
                <span
                  v-else-if="row.state === FRIEND_STATE.TRAVELING"
                  class="person__state person__state--busy"
                >
                  旅行中 {{ durationText(elapsedOf(row)) }}
                </span>
                <span v-else class="person__state person__state--done">
                  {{ inviteState(row.state) }}
                </span>
              </li>
            </ul>
            <p v-else-if="friendKeyword.trim()" class="empty-line">
              没找到匹配的好友
            </p>
            <p v-else class="empty-line">
              好友列表为空，可用右上角「按 uid」邀请
            </p>

            <button
              v-if="!expanded && hiddenCount > 0"
              type="button"
              class="company__more"
              @click="expanded = true"
            >
              展开其余 {{ hiddenCount }} 位
            </button>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.trip {
  --chuanshu-accent: #c96a35;
  --chuanshu-accent-soft: #fbeee2;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.hero {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background:
    radial-gradient(circle at 88% 6%, color-mix(in srgb, var(--chuanshu-accent) 12%, transparent), transparent 54%),
    var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.hero__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.hero__who {
  display: flex;
  align-items: center;
  gap: 11px;
}
.hero__avatar {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex: none;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 700;
  color: var(--chuanshu-accent);
  background: var(--chuanshu-accent-soft);
}
.hero__who b {
  font-size: 14px;
  color: var(--ui-ink);
}
.hero__who p {
  margin: 3px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.hero__clock {
  font-size: 20px;
  font-weight: 700;
  color: var(--chuanshu-accent);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.5px;
}
.hero__ghost {
  padding: 6px 13px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  cursor: pointer;
}
.hero__ghost:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.hero__progress {
  height: 5px;
  margin: 13px 0 0;
  border-radius: 999px;
  background: var(--ui-surface-soft);
  overflow: hidden;
}
.hero__progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, color-mix(in srgb, var(--chuanshu-accent) 62%, transparent), var(--chuanshu-accent));
  transition: width 0.6s ease;
}
.hero__facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
  margin: 13px 0 0;
  padding: 11px 0 0;
  border-top: 1px dashed var(--ui-border);
}
.hero__facts dt {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.hero__facts dd {
  margin: 3px 0 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}
.hero__code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--chuanshu-accent);
}
.picker,
.company {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.picker__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.picker__head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-ink);
}
.picker__head span {
  font-size: 11px;
  color: var(--ui-subtle);
}
.coop {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px;
  padding: 6px 11px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 26%, transparent);
  border-radius: 9px;
  font-size: 11.5px;
  color: var(--chuanshu-accent);
  background: var(--chuanshu-accent-soft);
}
.coop__dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--chuanshu-accent);
}
.coop__text {
  flex: 1;
  min-width: 0;
}
.coop__text b {
  font-weight: 600;
}
.coop__off {
  flex: none;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 32%, transparent);
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--chuanshu-accent);
  background: transparent;
  cursor: pointer;
}
.coop__off:hover {
  background: color-mix(in srgb, var(--chuanshu-accent) 12%, transparent);
}
.picker__group {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
}
.picker__label {
  width: 54px;
  flex: none;
  padding-top: 7px;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  flex: 1;
  min-width: 0;
}
.chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 6px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-soft);
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.chip b {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-ink);
}
.chip small {
  font-size: 10px;
  color: var(--ui-subtle);
}
.chip:hover {
  border-color: var(--ui-border-strong);
}
.chip--on {
  border-color: color-mix(in srgb, var(--chuanshu-accent) 58%, var(--ui-border));
  background: var(--chuanshu-accent-soft);
}
.chip--out b {
  color: var(--ui-subtle);
}
.picker__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
}
.feedback {
  margin: 0;
  font-size: 11.5px;
  color: var(--ui-primary);
}
.feedback--error {
  color: var(--ui-danger);
}
.picker__go {
  margin-left: auto;
  padding: 8px 22px;
  border: none;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  background: var(--chuanshu-accent);
  cursor: pointer;
  transition: filter 0.16s ease, transform 0.16s ease;
}
.picker__go:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.picker__go:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  cursor: not-allowed;
}
.window {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 12px;
  padding: 7px 12px;
  border: 1px solid color-mix(in srgb, var(--chuanshu-accent) 26%, transparent);
  border-radius: 9px;
  font-size: 11.5px;
  color: var(--chuanshu-accent);
  background: var(--chuanshu-accent-soft);
}
.window b {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.window--closed {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
}
.locked {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 22px 16px;
  border: 1px dashed color-mix(in srgb, var(--chuanshu-accent) 30%, var(--ui-border));
  border-radius: 10px;
  text-align: center;
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 48%, transparent);
}
.locked__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  font-size: 10.5px;
  font-weight: 700;
  color: #fff;
  background: var(--chuanshu-accent);
}
.locked__title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}
.locked__hint {
  margin: 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.company__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}
.company__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 8px;
  min-height: 24px;
}
.company__col h4 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-muted);
}
.company__col h4 em {
  font-style: normal;
  font-size: 11px;
  color: var(--ui-subtle);
}
.people {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.person {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.person:hover {
  border-color: var(--ui-border-strong);
}
.person--linked {
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 46%, var(--ui-surface-soft));
  border-color: color-mix(in srgb, var(--chuanshu-accent) 24%, var(--ui-border));
}
.person__avatar {
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 50%;
  object-fit: cover;
}
.person__avatar--text {
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.person__meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.person__meta b {
  font-size: 12.5px;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.person__meta small {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.person__actions {
  display: flex;
  gap: 5px;
}
.person__state {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.person__state--done {
  color: var(--ui-primary);
}
.person__state--busy {
  flex: none;
  padding: 3px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.person--busy .person__avatar {
  opacity: 0.7;
}
.mini {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.mini:hover:not(:disabled) {
  border-color: var(--ui-border-strong);
  color: var(--ui-ink);
}
.mini--primary {
  border-color: transparent;
  color: #fff;
  background: var(--chuanshu-accent);
}
.mini--primary:hover:not(:disabled) {
  filter: brightness(1.06);
}
.mini--primary:disabled {
  color: #fff;
  background: color-mix(in srgb, var(--chuanshu-accent) 42%, var(--ui-surface-soft));
  cursor: not-allowed;
}
.mini--invite {
  flex: none;
  padding: 4px 12px;
  font-weight: 600;
}
.empty-line {
  margin: 0;
  padding: 18px 10px;
  border: 1px dashed var(--ui-border);
  border-radius: 10px;
  font-size: 11.5px;
  color: var(--ui-subtle);
  text-align: center;
}
.company__tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.company__search {
  width: 112px;
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  outline: none;
  appearance: none;
  transition: border-color 0.15s ease, width 0.18s ease;
}
.company__search:focus {
  width: 148px;
  border-color: color-mix(in srgb, var(--chuanshu-accent) 52%, var(--ui-border));
}
.company__search::-webkit-search-cancel-button {
  appearance: none;
}
.company__uid {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.15s ease, border-color 0.15s ease, background 0.15s ease;
}
.company__uid:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.company__uid--on {
  color: var(--chuanshu-accent);
  border-color: color-mix(in srgb, var(--chuanshu-accent) 46%, var(--ui-border));
  background: var(--chuanshu-accent-soft);
}
.company__invite {
  display: flex;
  gap: 6px;
  margin: 0 0 8px;
}
.company__input {
  flex: 1;
  min-width: 0;
  padding: 5px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  outline: none;
}
.company__input:focus {
  border-color: color-mix(in srgb, var(--chuanshu-accent) 52%, var(--ui-border));
}
.company__more {
  width: 100%;
  margin-top: 7px;
  padding: 6px 0;
  border: 1px dashed var(--ui-border);
  border-radius: 9px;
  font-size: 11px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
}
.company__more:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
</style>
