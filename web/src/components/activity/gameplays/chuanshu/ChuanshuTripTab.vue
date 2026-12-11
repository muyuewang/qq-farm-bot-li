<script setup lang="ts">
import type { TravelActivityDto, TravelFoodDto, TravelInviteDto } from '@/stores/travel'
import { computed, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  activity: TravelActivityDto | null
  pending?: Record<string, boolean>
  actionError?: string
  notice?: string
}>()
const emit = defineEmits<{
  place: [{ foodId: string, toyId: string, dogId: string }]
  invite: [uid: string]
  accept: [uid: string]
  reject: [uid: string]
  initial: []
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
const sent = computed<TravelInviteDto[]>(() => props.activity?.invites.sent ?? [])
const inviteCode = computed(() => props.activity?.invites.inviteCode ?? '')
const busy = computed(() => props.pending ?? {})

function inviteState(state: number) {
  if (state === 6)
    return '已同行'
  if (state === 1)
    return '待接受'
  return '已发出'
}

function submitPlace() {
  if (!foodId.value || !toyId.value || !dogId.value)
    return
  emit('place', { foodId: foodId.value, toyId: toyId.value, dogId: dogId.value })
}

function submitInvite() {
  const uid = inviteUid.value.trim()
  if (!/^[1-9]\d{4,19}$/.test(uid))
    return
  emit('invite', uid)
  inviteUid.value = ''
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
        <span>邀请好友一起旅行，收到邀请可直接接受</span>
      </header>

      <div class="company__grid">
        <div class="company__col">
          <h4>收到的邀请 <em>{{ received.length }}</em></h4>
          <ul v-if="received.length" class="people">
            <li v-for="row in received" :key="row.uid" class="person">
              <img v-if="row.avatar" class="person__avatar" :src="row.avatar" alt="">
              <span v-else class="person__avatar person__avatar--text">{{ row.nickname.slice(0, 1) }}</span>
              <div class="person__meta">
                <b>{{ row.nickname || row.uid }}</b>
                <small>Lv.{{ row.level }} · {{ inviteState(row.state) }}</small>
              </div>
              <div class="person__actions">
                <button type="button" class="mini mini--primary" :disabled="busy.accept" @click="emit('accept', row.uid)">
                  接受
                </button>
                <button type="button" class="mini" :disabled="busy.refuse" @click="emit('reject', row.uid)">
                  拒绝
                </button>
              </div>
            </li>
          </ul>
          <p v-else class="empty-line">
            还没有收到同游邀请
          </p>
        </div>

        <div class="company__col">
          <h4>我发出的邀请 <em>{{ sent.length }}</em></h4>
          <ul v-if="sent.length" class="people">
            <li v-for="row in sent" :key="row.uid" class="person">
              <img v-if="row.avatar" class="person__avatar" :src="row.avatar" alt="">
              <span v-else class="person__avatar person__avatar--text">{{ row.nickname.slice(0, 1) }}</span>
              <div class="person__meta">
                <b>{{ row.nickname || row.uid }}</b>
                <small>Lv.{{ row.level }}</small>
              </div>
              <span class="person__state" :class="{ 'person__state--done': row.state === 6 }">
                {{ inviteState(row.state) }}
              </span>
            </li>
          </ul>
          <p v-else class="empty-line">
            还没邀请过好友
          </p>
        </div>
      </div>

      <div class="company__invite">
        <input
          v-model="inviteUid"
          type="text"
          inputmode="numeric"
          placeholder="输入好友 uid（数字）"
          class="company__input"
        >
        <button
          type="button"
          class="company__send"
          :disabled="busy.invite || !/^[1-9]\d{4,19}$/.test(inviteUid.trim())"
          @click="submitInvite"
        >
          {{ busy.invite ? '发送中…' : '邀请同游' }}
        </button>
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
.company__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}
.company__col h4 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 8px;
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
.empty-line {
  margin: 0;
  padding: 18px 10px;
  border: 1px dashed var(--ui-border);
  border-radius: 10px;
  font-size: 11.5px;
  color: var(--ui-subtle);
  text-align: center;
}
.company__invite {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--ui-border);
}
.company__input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  font-size: 12.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  outline: none;
}
.company__input:focus {
  border-color: color-mix(in srgb, var(--chuanshu-accent) 52%, var(--ui-border));
}
.company__send {
  padding: 8px 18px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  cursor: pointer;
}
.company__send:hover:not(:disabled) {
  border-color: var(--ui-border-strong);
}
.company__send:disabled {
  color: var(--ui-subtle);
  cursor: not-allowed;
}
</style>
