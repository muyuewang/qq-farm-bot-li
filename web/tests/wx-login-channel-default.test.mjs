import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 渠道默认值必须来自后端 registry 的 default_channel，前端不能写死某个渠道：
// 写死 gameassist 时，新浏览器默认走手游助手渠道，而手游助手的设备身份是旧的随机值，
// 网关会直接判 403 -107；同一台机器手动切成应用宝又能登录，表现为「只有部分电脑能扫码」。
const modal = readFileSync(new URL('../src/components/AccountModal.vue', import.meta.url), 'utf8')

test('微信扫码渠道初始值不写死，由后端 default_channel 决定', () => {
  assert.doesNotMatch(modal, /wxChannel\s*=\s*ref\(\s*['"][a-z]+['"]\s*\)/, 'wxChannel 不应该带硬编码渠道初值')
  assert.match(modal, /default_channel/)
})

test('渠道选择只在后端默认不可用时才回退列表里的第一个可用项', () => {
  const select = modal.slice(modal.indexOf('async function loadWxChannels'))
  assert.match(select, /usable\(wxChannel\.value\)/)
  assert.match(select, /data\.data\.default_channel\s*\|\|/)
})
