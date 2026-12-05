<script setup lang="ts">
import type { CloseFriendListDto, WireFieldDto } from '@/stores/close-friend'
import { NButton } from 'naive-ui/es/button'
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
const expanded = ref<Record<string, boolean>>({})

const weekly = computed(() => overview.value?.weekly ?? null)
const weeklyError = computed(() => overview.value?.weeklyError ?? '')

/** 已获 / 上限；上限来自回包 f5，缺省 500。 */
const weeklyPercent = computed(() => {
  const w = weekly.value
  if (!w || w.limit <= 0)
    return 0
  return Math.max(0, Math.min(100, Math.round((w.gained / w.limit) * 100)))
})

const weeklyFull = computed(() => !!weekly.value && weekly.value.remaining <= 0)

/** 周期结束倒计时：服务端给的是秒级绝对时间戳。 */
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

const lists = computed(() => [
  {
    key: 'friends',
    title: '密友关系',
    icon: 'i-carbon-friendship',
    hint: '已建立的密友关系',
    data: overview.value?.friends ?? null,
    error: overview.value?.friendsError ?? '',
  },
  {
    key: 'applications',
    title: '收到的申请',
    icon: 'i-carbon-user-follow',
    hint: '待处理的密友申请',
    data: overview.value?.applications ?? null,
    error: overview.value?.applicationsError ?? '',
  },
  {
    key: 'interactions',
    title: '互动记录',
    icon: 'i-carbon-chat',
    hint: '近期的密友互动流水',
    data: overview.value?.interactions ?? null,
    error: overview.value?.interactionsError ?? '',
  },
])

function listOf(data: CloseFriendListDto | null): CloseFriendListDto | null {
  return data
}

function isEmptyList(data: CloseFriendListDto | null) {
  return !data || data.count === 0
}

function toggle(key: string) {
  expanded.value = { ...expanded.value, [key]: !expanded.value[key] }
}

function isExpanded(key: string) {
  return !!expanded.value[key]
}

/** 把通用 wire 字段转成一行可读文本；嵌套 message 递归。 */
function fieldText(field: WireFieldDto): string {
  if (field.type === 'message') {
    const parts = (field.fields || []).map(sub => `${sub.field}=${fieldText(sub)}`)
    return parts.length > 0 ? `{ ${parts.join(', ')} }` : '{}'
  }
  if (field.type === 'string')
    return JSON.stringify(field.value)
  if (field.type === 'bytes')
    return `0x${(field.hex || '').slice(0, 24)}${(field.hex || '').length > 24 ? '…' : ''}`
  if (field.type === 'fixed64' || field.type === 'fixed32')
    return `0x${field.hex || ''}`
  return String(field.value ?? '')
}

async function load(force = false) {
  if (!currentAccountId.value)
    return
  await closeFriendStore.fetchOverview(currentAccountId.value, force)
  if (error.value)
    toast.error(error.value)
}

function handleRefresh() {
  load(true)
}

watch(currentAccountId, () => {
  expanded.value = {}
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
      <div class="cf-toolbar__text">
        <p class="cf-hint">
          密友数据全部来自游戏服务端；本页只读，不会代为申请或投放互动道具。
        </p>
      </div>
      <NButton
        secondary
        size="small"
        :loading="loading"
        :disabled="!currentAccountId || !currentAccountRunning"
        title="重新读取密友数据"
        @click="handleRefresh"
      >
        <template #icon>
          <span class="i-carbon-renew" />
        </template>
        刷新
      </NButton>
    </div>

    <div v-if="!currentAccountId" class="cf-empty">
      <EmptyState title="请先选择账号" description="选择账号后读取密友数据" icon="i-carbon-user-avatar" bare />
    </div>
    <div v-else-if="!currentAccountRunning" class="cf-empty">
      <EmptyState title="账号未运行" description="启动账号后即可读取密友数据" icon="i-carbon-connection-signal-off" bare />
    </div>
    <div v-else-if="loading && !overview" class="cf-empty">
      <EmptyState title="正在读取" description="正在向游戏服务端拉取密友数据…" icon="i-carbon-loading" bare />
    </div>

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

          <p class="cf-note">
            每周一 00:00 结算。额度上限 500 取自游戏内显示；服务端回包只给「剩余」，已获部分是本地用上限减出来的。
          </p>
        </template>

        <p v-else class="cf-muted">未取到额度数据</p>
      </section>

      <!-- 三个列表 -->
      <section v-for="list in lists" :key="list.key" class="cf-card">
        <header class="cf-card__head">
          <span class="cf-card__icon" :class="list.icon" />
          <h3>{{ list.title }}</h3>
          <span v-if="list.data && list.data.count > 0" class="cf-badge">{{ list.data.count }} 条</span>
          <span v-else-if="list.data" class="cf-badge cf-badge--muted">0 条</span>
        </header>

        <p v-if="list.error" class="cf-error">{{ list.error }}</p>

        <template v-else-if="isEmptyList(listOf(list.data))">
          <p class="cf-muted">
            服务端返回空列表。该账号当前没有{{ list.title }}，因此条目结构无法从数据中还原。
          </p>
        </template>

        <template v-else>
          <ul class="cf-entries">
            <li v-for="entry in list.data!.entries" :key="entry.index" class="cf-entry">
              <div class="cf-entry__head">
                <span class="cf-entry__no">#{{ entry.index + 1 }}</span>
                <span class="cf-entry__size">{{ entry.size }} B</span>
              </div>
              <ul class="cf-fields">
                <li v-for="(field, fi) in entry.fields" :key="fi">
                  <span class="cf-field-no">f{{ field.field }}</span>
                  <span class="cf-field-val">{{ fieldText(field) }}</span>
                </li>
              </ul>
            </li>
          </ul>
        </template>

        <div v-if="list.data" class="cf-raw">
          <button type="button" class="cf-raw__toggle" @click="toggle(list.key)">
            <span class="i-carbon-code" />
            {{ isExpanded(list.key) ? '收起原始报文' : '查看原始报文' }}
          </button>
          <div v-if="isExpanded(list.key)" class="cf-raw__body">
            <p v-if="list.data.pageInfo" class="cf-raw__line">
              <strong>分页字段：</strong>
              <code>{{ list.data.pageInfo.fields.map(f => `f${f.field}=${fieldText(f)}`).join(' ') || '（空）' }}</code>
            </p>
            <p class="cf-raw__line">
              <strong>回包 hex：</strong>
              <code class="cf-raw__hex">{{ list.data.rawHex || '（空回包）' }}</code>
            </p>
          </div>
        </div>
      </section>

      <p class="cf-footnote">
        条目结构待补：现有抓包里的账号没有建立任何密友关系，三个列表接口都返回空，
        所以字段语义无法反推。这里只原样透出服务端报文，不做猜测；
        等有一次带真实关系与投放记录的抓包，就能补齐字段名和文案。
      </p>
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

.cf-empty {
  padding-top: 8px;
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

.cf-note {
  margin: 12px 0 0;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.6;
}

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

.cf-entries {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cf-entry {
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-surface) 92%, var(--ui-muted));
}

.cf-entry__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  color: var(--ui-muted);
  font-size: 11px;
}

.cf-entry__no {
  color: var(--ui-text);
  font-weight: 600;
}

.cf-fields {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cf-fields li {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.6;
}

.cf-field-no {
  flex: 0 0 auto;
  min-width: 30px;
  color: var(--ui-muted);
  font-family: var(--ui-font-mono, ui-monospace, monospace);
}

.cf-field-val {
  min-width: 0;
  color: var(--ui-text);
  word-break: break-all;
}

.cf-raw {
  margin-top: 10px;
}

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
  margin: 0 0 4px;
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

.cf-raw__hex {
  color: var(--ui-text);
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
