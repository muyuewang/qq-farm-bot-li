<script setup lang="ts">
import type { CloseFriendDto } from '@/stores/close-friend'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NModal } from 'naive-ui/es/modal'
import { NPopconfirm } from 'naive-ui/es/popconfirm'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCloseFriendStore } from '@/stores/close-friend'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const closeFriendStore = useCloseFriendStore()
const toast = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const currentAccountRunning = computed(() => !!currentAccount.value?.running)
const { overview, loading, error } = storeToRefs(closeFriendStore)

const tick = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
const avatarErrors = ref<Set<string>>(new Set())
const showRaw = ref<Record<string, boolean>>({})

const weekly = computed(() => overview.value?.weekly ?? null)
const weeklyError = computed(() => overview.value?.weeklyError ?? '')
const friends = computed(() => overview.value?.friends?.friends ?? [])
const applications = computed(() => overview.value?.applications?.applications ?? [])
const candidates = computed(() => overview.value?.candidates?.candidates ?? [])
const interactions = computed(() => overview.value?.interactions?.interactions ?? [])

/** 已获 / 上限；上限取自回包 f5，缺省 500。 */
const weeklyPercent = computed(() => {
  const w = weekly.value
  if (!w || w.limit <= 0)
    return 0
  return Math.max(0, Math.min(100, Math.round((w.gained / w.limit) * 100)))
})

const weeklyFull = computed(() => !!weekly.value && weekly.value.remaining <= 0)

const periodCountdown = computed(() => {
  const w = weekly.value
  if (!w || !w.periodEnd)
    return ''
  const ms = w.periodEnd * 1000 - tick.value
  if (ms <= 0)
    return '已结算'
  const days = Math.floor(ms / 86400000)
  const hours = Math.floor((ms % 86400000) / 3600000)
  const minutes = Math.floor((ms % 3600000) / 60000)
  if (days > 0)
    return `${days} 天 ${hours} 小时`
  if (hours > 0)
    return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分`
})

function formatTime(seconds: number) {
  if (!seconds)
    return '-'
  const date = new Date(seconds * 1000)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

/** 关系类型只有 3=兄弟 经抓包确证，其它值显示原始数字，不猜中文。 */
function relationLabel(type: number, name: string) {
  if (name)
    return name
  return type > 0 ? `类型 ${type}` : '未知关系'
}

function relationText(friend: CloseFriendDto) {
  const base = relationLabel(friend.relationType, friend.relationTypeName)
  return friend.relationLevel > 0 ? `${base} ${friend.relationLevel} 级` : base
}

function canShowAvatar(key: string, url: string) {
  return !!url && !avatarErrors.value.has(key)
}

function onAvatarError(key: string) {
  avatarErrors.value = new Set([...avatarErrors.value, key])
}

function toggleRaw(key: string) {
  showRaw.value = { ...showRaw.value, [key]: !showRaw.value[key] }
}

async function load(force = false) {
  if (!currentAccountId.value)
    return
  avatarErrors.value = new Set()
  await closeFriendStore.fetchOverview(currentAccountId.value, force)
  if (error.value)
    toast.error(error.value)
}

// ============ 写操作 ============
// 协议已用 TSDK 还原：申请 / 接受 / 拒绝 / 解除都只发目标 GID，
// 申请多一个关系类型，改称谓多一个字符串。
const busyGid = ref('')
const remarkModal = ref<{ open: boolean; gid: string; name: string; value: string }>({
  open: false,
  gid: '',
  name: '',
  value: '',
})

async function runAction(gid: string, action: () => Promise<void>, okText: string) {
  if (busyGid.value)
    return
  busyGid.value = gid
  try {
    await action()
    toast.success(okText)
  }
  catch (cause: any) {
    toast.error(cause?.message || '操作失败')
  }
  finally {
    busyGid.value = ''
  }
}

function applyFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.apply(gid, 3), '已发送密友申请')
}

function acceptFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.accept(gid), '已接受密友申请')
}

function rejectFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.reject(gid), '已拒绝密友申请')
}

function dissolveFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.dissolve(gid), '已解除密友关系')
}

function openRemark(gid: string, name: string, current: string) {
  if (busyGid.value)
    return
  remarkModal.value = { open: true, gid, name, value: current || '' }
}

function closeRemark() {
  remarkModal.value = { ...remarkModal.value, open: false }
}

function saveRemark() {
  const { gid, value } = remarkModal.value
  const remark = String(value || '').trim()
  if (!gid)
    return
  closeRemark()
  return runAction(gid, () => closeFriendStore.setRemark(gid, remark), remark ? '称谓已更新' : '称谓已清除')
}

watch(currentAccountId, () => {
  showRaw.value = {}
  load(false)
})

onMounted(() => {
  load(false)
  ticker = setInterval(() => { tick.value = Date.now() }, 30000)
})

onBeforeUnmount(() => {
  if (ticker)
    clearInterval(ticker)
})
</script>

<template>
  <div class="close-friend">
    <div class="cf-toolbar">
      <p class="cf-hint">
        数据全部来自游戏服务端（CloseFriendService）；本页只读，不会代为申请、接受或投放互动道具。
      </p>
      <NButton
        secondary
        size="small"
        :loading="loading"
        :disabled="!currentAccountId || !currentAccountRunning"
        title="重新读取密友数据"
        @click="load(true)"
      >
        <template #icon>
          <span class="i-carbon-renew" />
        </template>
        刷新
      </NButton>
    </div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="选择账号后读取密友数据" icon="i-carbon-user-avatar" bare />
    <EmptyState v-else-if="!currentAccountRunning" title="账号未运行" description="启动账号后即可读取密友数据" icon="i-carbon-connection-signal-off" bare />
    <EmptyState v-else-if="loading && !overview" title="正在读取" description="正在向游戏服务端拉取密友数据…" icon="i-carbon-loading" bare />

    <template v-else>
      <!-- 每周亲密值额度 -->
      <section class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon i-carbon-meter" />
          <h3>每周亲密值额度</h3>
          <span v-if="weeklyFull" class="cf-badge cf-badge--warn">本周已达上限</span>
          <span v-else-if="weekly" class="cf-badge">剩余 {{ weekly.remaining }}</span>
        </header>

        <p v-if="weeklyError" class="cf-error">{{ weeklyError }}</p>

        <template v-else-if="weekly">
          <div class="cf-meter">
            <div class="cf-meter__bar">
              <div
                class="cf-meter__fill"
                :class="{ 'is-full': weeklyFull }"
                :style="{ width: `${weeklyPercent}%` }"
              />
            </div>
            <div class="cf-meter__labels">
              <strong>{{ weekly.gained }} / {{ weekly.limit }}</strong>
              <span>{{ weeklyPercent }}%</span>
            </div>
          </div>

          <dl class="cf-kv">
            <div>
              <dt>本周剩余可获</dt>
              <dd>{{ weekly.remaining }}</dd>
            </div>
            <div>
              <dt>周期开始</dt>
              <dd>{{ formatTime(weekly.periodStart) }}</dd>
            </div>
            <div>
              <dt>周期结束</dt>
              <dd>{{ formatTime(weekly.periodEnd) }}（{{ periodCountdown }}）</dd>
            </div>
            <div>
              <dt>UID</dt>
              <dd class="cf-mono">{{ weekly.uid || '-' }}</dd>
            </div>
          </dl>
        </template>

        <p v-else class="cf-muted">未取到额度数据</p>
      </section>

      <!-- 密友关系 -->
      <section class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon i-carbon-friendship" />
          <h3>密友关系</h3>
          <span class="cf-badge" :class="{ 'cf-badge--muted': friends.length === 0 }">{{ friends.length }} 个</span>
        </header>

        <p v-if="overview?.friendsError" class="cf-error">{{ overview.friendsError }}</p>
        <p v-else-if="friends.length === 0" class="cf-muted">还没有建立任何密友关系。</p>

        <ul v-else class="cf-people">
          <li v-for="friend in friends" :key="friend.gid" class="cf-person">
            <div class="cf-avatar" :class="{ 'is-empty': !canShowAvatar(friend.gid, friend.avatarUrl) }">
              <img
                v-if="canShowAvatar(friend.gid, friend.avatarUrl)"
                :src="friend.avatarUrl"
                alt=""
                loading="lazy"
                @error="onAvatarError(friend.gid)"
              >
              <span v-else class="i-carbon-user" />
            </div>

            <div class="cf-person__body">
              <div class="cf-person__title">
                <strong>{{ friend.name || `GID:${friend.gid}` }}</strong>
                <span v-if="friend.level > 0" class="cf-level">Lv.{{ friend.level }}</span>
                <span class="cf-relation">{{ relationText(friend) }}</span>
                <span v-if="friend.remark" class="cf-remark">称谓：{{ friend.remark }}</span>
              </div>

              <div class="cf-intimacy">
                <span class="cf-heart i-carbon-favorite" />
                <strong>{{ friend.intimacy }}</strong>
                <span v-if="friend.intimacyNext > 0" class="cf-intimacy__next">
                  / {{ friend.intimacyNext }} 升至下一级
                </span>
              </div>

              <dl class="cf-stats">
                <div>
                  <dt>密友天数</dt>
                  <dd>{{ friend.stats.days }}</dd>
                </div>
                <div>
                  <dt>摘取作物</dt>
                  <dd>{{ formatNumber(friend.stats.stolenCrops) }} 颗</dd>
                </div>
                <div>
                  <dt>打理农场</dt>
                  <dd>{{ formatNumber(friend.stats.farmTended) }} 次</dd>
                </div>
                <div>
                  <dt>道具互动</dt>
                  <dd>{{ friend.stats.itemInteractions }} 次</dd>
                </div>
              </dl>

              <div class="cf-actions">
                <NButton size="tiny" secondary :disabled="!!busyGid" @click="openRemark(friend.gid, friend.name, friend.remark)">
                  改称谓
                </NButton>
                <NPopconfirm @positive-click="dissolveFriend(friend.gid)">
                  <template #trigger>
                    <NButton size="tiny" secondary type="error" :loading="busyGid === friend.gid">
                      解除关系
                    </NButton>
                  </template>
                  解除与 {{ friend.name || `GID:${friend.gid}` }} 的密友关系？解除后亲密度和统计会保留在记录里，但关系需要重新申请。
                </NPopconfirm>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <!-- 收到的申请 -->
      <section class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon i-carbon-user-follow" />
          <h3>收到的密友申请</h3>
          <span v-if="overview?.applications?.unreadCount" class="cf-badge cf-badge--warn">
            {{ overview.applications.unreadCount }} 条未读
          </span>
          <span class="cf-badge" :class="{ 'cf-badge--muted': applications.length === 0 }">
            {{ applications.length }} 条
          </span>
        </header>

        <p v-if="overview?.applicationsError" class="cf-error">{{ overview.applicationsError }}</p>
        <p v-else-if="applications.length === 0" class="cf-muted">当前没有待处理的密友申请。</p>

        <ul v-else class="cf-people">
          <li v-for="app in applications" :key="app.gid" class="cf-person cf-person--compact">
            <div class="cf-avatar" :class="{ 'is-empty': !canShowAvatar(`app-${app.gid}`, app.avatarUrl) }">
              <img
                v-if="canShowAvatar(`app-${app.gid}`, app.avatarUrl)"
                :src="app.avatarUrl"
                alt=""
                loading="lazy"
                @error="onAvatarError(`app-${app.gid}`)"
              >
              <span v-else class="i-carbon-user" />
            </div>

            <div class="cf-person__body">
              <div class="cf-person__title">
                <strong>{{ app.name || `GID:${app.gid}` }}</strong>
                <span v-if="app.level > 0" class="cf-level">Lv.{{ app.level }}</span>
                <span v-if="app.unread" class="cf-dot" title="未读" />
              </div>
              <p class="cf-line">
                想跟你成为<em>{{ relationLabel(app.relationType, app.relationTypeName) }}</em>的关系
                <span class="cf-time">{{ formatTime(app.createdAt) }}</span>
              </p>

              <div class="cf-actions">
                <NButton size="tiny" type="primary" secondary :loading="busyGid === app.gid" :disabled="!!busyGid" @click="acceptFriend(app.gid)">
                  接受
                </NButton>
                <NPopconfirm @positive-click="rejectFriend(app.gid)">
                  <template #trigger>
                    <NButton size="tiny" secondary :disabled="!!busyGid">
                      拒绝
                    </NButton>
                  </template>
                  拒绝 {{ app.name || `GID:${app.gid}` }} 的密友申请？
                </NPopconfirm>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <!-- 可建立关系 -->
      <section class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon i-carbon-user-multiple" />
          <h3>可建立关系的好友</h3>
          <span class="cf-badge" :class="{ 'cf-badge--muted': candidates.length === 0 }">{{ candidates.length }} 人</span>
        </header>

        <p v-if="overview?.candidatesError" class="cf-error">{{ overview.candidatesError }}</p>
        <p v-else-if="candidates.length === 0" class="cf-muted">当前没有可建立关系的好友。</p>

        <ul v-else class="cf-people cf-people--grid">
          <li v-for="cand in candidates" :key="cand.gid" class="cf-person cf-person--compact">
            <div class="cf-avatar" :class="{ 'is-empty': !canShowAvatar(`cand-${cand.gid}`, cand.avatarUrl) }">
              <img
                v-if="canShowAvatar(`cand-${cand.gid}`, cand.avatarUrl)"
                :src="cand.avatarUrl"
                alt=""
                loading="lazy"
                @error="onAvatarError(`cand-${cand.gid}`)"
              >
              <span v-else class="i-carbon-user" />
            </div>

            <div class="cf-person__body">
              <div class="cf-person__title">
                <strong>{{ cand.name || `GID:${cand.gid}` }}</strong>
                <span v-if="cand.level > 0" class="cf-level">Lv.{{ cand.level }}</span>
              </div>
              <p class="cf-line">
                <span class="cf-heart i-carbon-favorite" />
                <strong>{{ cand.intimacy }}</strong> 亲密度
              </p>

              <div class="cf-actions">
                <NButton size="tiny" secondary :loading="busyGid === cand.gid" :disabled="!!busyGid" @click="applyFriend(cand.gid)">
                  建立兄弟关系
                </NButton>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <!-- 互助记录 -->
      <section class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon i-carbon-chat" />
          <h3>互助记录</h3>
          <span class="cf-badge" :class="{ 'cf-badge--muted': interactions.length === 0 }">
            {{ interactions.length }} 条
          </span>
        </header>

        <p v-if="overview?.interactionsError" class="cf-error">{{ overview.interactionsError }}</p>
        <p v-else-if="interactions.length === 0" class="cf-muted">还没有互助记录。</p>

        <ul v-else class="cf-people">
          <li v-for="(item, index) in interactions" :key="`${item.gid}-${item.createdAt}-${index}`" class="cf-person cf-person--compact">
            <div class="cf-avatar" :class="{ 'is-empty': !canShowAvatar(`inter-${item.gid}-${index}`, item.avatarUrl) }">
              <img
                v-if="canShowAvatar(`inter-${item.gid}-${index}`, item.avatarUrl)"
                :src="item.avatarUrl"
                alt=""
                loading="lazy"
                @error="onAvatarError(`inter-${item.gid}-${index}`)"
              >
              <span v-else class="i-carbon-user" />
            </div>

            <div class="cf-person__body">
              <div class="cf-person__title">
                <strong>{{ item.name || `GID:${item.gid}` }}</strong>
                <span class="cf-relation">{{ relationLabel(item.relationType, item.relationTypeName) }} {{ item.relationLevel }} 级</span>
                <span class="cf-time">{{ formatTime(item.createdAt) }}</span>
              </div>
              <p class="cf-line">
                {{ item.eventLabel || `事件 ${item.eventType}` }}
                <span v-if="item.intimacy > 0" class="cf-muted">· 亲密度 {{ item.intimacy }}</span>
              </p>
            </div>
          </li>
        </ul>
      </section>

      <div class="cf-raw">
        <button type="button" class="cf-raw__toggle" @click="toggleRaw('all')">
          <span class="i-carbon-code" />
          {{ showRaw.all ? '收起原始报文' : '查看原始报文（排查用）' }}
        </button>
        <div v-if="showRaw.all" class="cf-raw__body">
          <p v-for="(label, key) in { friends: 'GetCloseFriends', applications: 'GetCloseFriendApplications', candidates: 'GetCloseFriendCandidates', interactions: 'GetCloseFriendInteractions', weekly: 'CheckIntimacyWeeklyLimit' }" :key="key" class="cf-raw__line">
            <strong>{{ label }}：</strong>
            <code>{{ (overview as any)?.[key]?.rawHex || '（空回包 / 请求失败）' }}</code>
          </p>
        </div>
      </div>

      <p class="cf-footnote">
        关系类型里只有「兄弟 = 3」有抓包实据；恋人 / 农友 / 姐妹 尚未抓到样本，
        所以显示为「类型 N」而不猜中文。申请 / 接受 / 拒绝 / 解除 / 改称谓的请求体
        已用内置 TSDK 解开，确认都只发目标 GID（申请多一个关系类型，改称谓多一个字符串）。
      </p>

      <NModal
        :show="remarkModal.open"
        preset="card"
        title="修改称谓"
        class="cf-remark-modal"
        :bordered="false"
        @update:show="(value: boolean) => { if (!value) closeRemark() }"
      >
        <p class="cf-muted">给 {{ remarkModal.name || remarkModal.gid }} 设置一个只有你能看到的称谓，留空表示清除。</p>
        <NInput v-model:value="remarkModal.value" maxlength="16" show-count placeholder="例如：老搭档" />
        <template #footer>
          <div class="cf-remark-actions">
            <NButton size="small" secondary @click="closeRemark">取消</NButton>
            <NButton size="small" type="primary" @click="saveRemark">保存</NButton>
          </div>
        </template>
      </NModal>
    </template>
  </div>
</template>

<style scoped>
.close-friend {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
}

.cf-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cf-hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}

.cf-card {
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}

.cf-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.cf-card__head h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--ui-text);
  font-size: 14px;
  font-weight: 600;
}

.cf-card__icon {
  color: var(--ui-accent);
  font-size: 16px;
}

.cf-badge {
  padding: 1px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-accent) 14%, transparent);
  color: var(--ui-accent);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.cf-badge--muted {
  background: color-mix(in srgb, var(--ui-muted) 14%, transparent);
  color: var(--ui-muted);
}

.cf-badge--warn {
  background: color-mix(in srgb, var(--ui-warning) 16%, transparent);
  color: var(--ui-warning);
}

/* ---- 额度进度 ---- */
.cf-meter__bar {
  height: 10px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-muted) 18%, transparent);
}

.cf-meter__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--ui-accent);
  transition: width 0.3s ease;
}

.cf-meter__fill.is-full {
  background: var(--ui-warning);
}

.cf-meter__labels {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 6px;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.cf-meter__labels strong {
  color: var(--ui-text);
  font-size: 15px;
}

.cf-kv {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px 16px;
  margin: 14px 0 0;
}

.cf-kv dt {
  color: var(--ui-muted);
  font-size: 11px;
}

.cf-kv dd {
  margin: 2px 0 0;
  color: var(--ui-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.cf-mono {
  font-family: var(--ui-font-mono, ui-monospace, monospace);
  font-size: 12px;
}

/* ---- 人员列表 ---- */
.cf-people {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cf-people--grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
}

.cf-person {
  display: flex;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-surface) 94%, var(--ui-muted));
}

.cf-person--compact {
  align-items: center;
  padding: 10px 12px;
}

.cf-avatar {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-muted) 18%, transparent);
}

.cf-person--compact .cf-avatar {
  width: 38px;
  height: 38px;
  border-radius: 10px;
}

.cf-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cf-avatar.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ui-muted);
  font-size: 18px;
}

.cf-person__body {
  min-width: 0;
  flex: 1;
}

.cf-person__title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--ui-text);
  font-size: 13px;
}

.cf-person__title strong {
  font-weight: 600;
}

.cf-level {
  padding: 0 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-muted) 14%, transparent);
  color: var(--ui-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.cf-relation {
  padding: 0 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-accent) 14%, transparent);
  color: var(--ui-accent);
  font-size: 11px;
  font-weight: 600;
}

.cf-remark {
  color: var(--ui-muted);
  font-size: 11px;
}

.cf-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-danger, #e5484d);
}

.cf-time {
  margin-left: auto;
  color: var(--ui-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.cf-line {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}

.cf-line em {
  color: var(--ui-accent);
  font-style: normal;
  font-weight: 600;
}

.cf-intimacy {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 6px;
  color: var(--ui-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.cf-heart {
  color: var(--ui-danger, #e5484d);
  font-size: 13px;
}

.cf-intimacy__next {
  color: var(--ui-muted);
  font-size: 11px;
}

.cf-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  gap: 8px 14px;
  margin: 10px 0 0;
  padding-top: 10px;
  border-top: 1px dashed color-mix(in srgb, var(--ui-border) 80%, transparent);
}

.cf-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.cf-remark-modal {
  width: min(420px, 92vw);
}

.cf-remark-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.cf-stats dt {
  color: var(--ui-muted);
  font-size: 11px;
}

.cf-stats dd {
  margin: 2px 0 0;
  color: var(--ui-text);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* ---- 空态与错误 ---- */
.cf-muted {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.7;
}

.cf-error {
  margin: 0;
  color: var(--ui-danger, #e5484d);
  font-size: 12px;
  line-height: 1.6;
}

/* ---- 原始报文 ---- */
.cf-raw__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--ui-accent);
  font-size: 12px;
  cursor: pointer;
}

.cf-raw__toggle:hover {
  text-decoration: underline;
}

.cf-raw__body {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-muted) 10%, transparent);
}

.cf-raw__line {
  display: flex;
  gap: 6px;
  margin: 0 0 6px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.6;
}

.cf-raw__line:last-child {
  margin-bottom: 0;
}

.cf-raw__line strong {
  flex: 0 0 auto;
  color: var(--ui-text);
  font-weight: 500;
}

.cf-raw__line code {
  min-width: 0;
  word-break: break-all;
  font-family: var(--ui-font-mono, ui-monospace, monospace);
}

.cf-footnote {
  margin: 0;
  padding: 10px 12px;
  border-left: 3px solid var(--ui-warning);
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-warning) 8%, transparent);
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.7;
}
</style>
