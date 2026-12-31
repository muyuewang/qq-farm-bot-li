import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('餐厅任务面板补齐新道具图标并适配暗色模式', () => {
  const panel = read('src/components/RestaurantTaskPanel.vue')
  for (const id of ['1001', '1060', '1061', '6021', '6022', '6023', '80042', '80043', '390002', '390003', '390005', '390006'])
    assert.match(panel, new RegExp(`${id}:\\s*\\{ name:`), `缺少道具 ${id} 元数据`)
  assert.match(panel, /\.dark\s+\.task-page/)
  assert.match(panel, /var\(--ui-/)
})

test('餐厅策略面板补齐极速偷师、送花与安全预算配置及校验', () => {
  const panel = read('src/components/settings/RestaurantStrategyPanel.vue')
  for (const key of [
    'restaurant_auto_study_fast',
    'restaurant_auto_gift_decor',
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
  ]) {
    assert.match(panel, new RegExp(key), `缺少配置项 ${key}`)
  }
  assert.match(panel, /Number\(auto\.restaurant_restock_threshold\)\s*>=\s*Number\(auto\.restaurant_restock_target\)/)
  assert.match(panel, /automation:\s*\{\s*\.\.\.automation\.value\s*\}/, '立即执行应携带当前草稿')
  assert.match(panel, /id="restaurant-safety"/)
})

test('好友访问策略支持指定送花目标与好友列表预热兜底', () => {
  const policy = read('src/components/restaurant/RestaurantVisitPolicy.vue')
  assert.match(policy, /restaurant_decor_gift_gids/)
  assert.match(policy, /seedFromStore\(/)
  assert.match(policy, /\/api\/friends\/cache/)
  assert.match(policy, /\/api\/friends'/)
  assert.match(policy, /toggleDecorGift/)
})

test('餐厅页面补齐等级进度、经营预测、员工调岗与请求校验', () => {
  const view = read('src/views/Restaurant.vue')
  for (const token of [
    'restaurantLevelBar',
    'overviewForecast',
    'hasStaffEmploymentId',
    'changeStaffJob',
    'rebalanceStaffJobs',
    'candidateRoleKey',
    'defaultCandidateRole',
    'accountGeneration',
    'expected:',
    'dishId: recipe.recipeId',
    'liveBag?.usedSlots',
  ]) {
    assert.match(view, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `缺少 ${token}`)
  }
  for (const icon of ['1001', '1060', '1061', '6021', '80042', '80043', '390002', '390006', '101408', '101665'])
    assert.ok(fs.existsSync(path.join(ROOT, 'public/restaurant-assets/items', icon === '1060' || icon === '1061' || icon.startsWith('1014') || icon.startsWith('1016') ? `${icon}.svg` : `${icon}.png`)), `缺少素材 ${icon}`)
  assert.ok(fs.existsSync(path.join(ROOT, 'public/restaurant-assets/ui/icon-score.png')))
})

test('运行日志筛选补齐餐厅新增事件标签', () => {
  const filters = read('src/constants/log-filters.ts')
  for (const event of [
    'restaurant_auto_gift_decor',
    'restaurant_change_staff_job',
    'restaurant_rebalance_staff',
    'restaurant_battle_pass_empty_claim',
    'restaurant_study_pay_tuition',
  ]) {
    assert.match(filters, new RegExp(`'${event}'`), `缺少日志事件 ${event}`)
  }
  for (const text of ['好友餐厅送花', '调整员工岗位', '按配比调岗', '爆单计划空领', '结清偷师学费'])
    assert.match(filters, new RegExp(text))
})


test('餐厅活动菜单使用卡片进入详情，个人顶栏只保留个人/我的任务/仓库', () => {
  const view = read('src/views/Restaurant.vue')
  const sidebar = read('src/components/Sidebar.vue')
  assert.match(view, /const restaurantActivities = computed/)
  assert.match(view, /path: '\/restaurant\/opening'/)
  assert.match(view, /path: '\/restaurant\/battlepass'/)
  assert.match(view, /formatActivityPeriod\(/)
  assert.match(view, /activeSection === 'opening'/)
  assert.match(view, /activeSection === 'battlePass'/)
  assert.doesNotMatch(view, /expandedActivities/)
  const personalBlock = view.slice(view.indexOf('const PERSONAL_TABS'), view.indexOf('const CATALOG'))
  for (const key of ["'personal'", "'myTasks'", "'warehouse'"])
    assert.match(personalBlock, new RegExp(key))
  for (const key of ["'decor'", "'recipes'", "'mall'", "'work'", "'friends'"])
    assert.doesNotMatch(personalBlock, new RegExp(key))
  assert.match(sidebar, /\['opening', 'battlePass', 'tasks', 'warehouse'\]/)
  assert.match(view, /class="rest-activity-entry"/)
})
