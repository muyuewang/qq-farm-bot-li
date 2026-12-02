# 版本更新 SOP：解包 → 对比 → 落地

> 游戏发新版（种子 / 图鉴 / 头像框 / 道具 / 活动 / TSDK 有变）时照这份走。  
> 活动协议那种要自己解包的，另见 [new-activity-playbook.md](new-activity-playbook.md)；TSDK 的深层约定见 [tsdk-runtime.md](tsdk-runtime.md)。  
> 本文命令都在仓库根目录执行，路径用正斜杠（Git Bash / PowerShell 都认）。

## 0. 总览

| 步骤 | 干什么          | 命令 / 入口                              | 产物                                                         |
| -- | ------------ | ------------------------------------ | ---------------------------------------------------------- |
| 1  | 解包新版本        | `tools/wxapkg-unpack.js`             | `APP/src/settings.*.json`、`APP/tsdk/tsdk.wasm`、各 bundle 清单 |
| 2  | 从清单读版本号      | `settings.assets.bundleVers`         | mainscene / plant / mcRes / resources 版本                   |
| 3  | 拉新配置         | `tools/download-game-config.js`      | `tools/json/*.json` + `allconfig/`                         |
| 4  | 与仓库对比        | `tools/diff-game-config.js`          | 新增 / 消失 / 字段变更清单                                           |
| 5  | 按差异落地        | 见 §5 五个专题                            | `core/src/gameConfig/*`、`plant_images/`、`seed_images/`     |
| 6  | 新 TSDK（仅在变时） | 手工替换 + 哈希                            | `core/src/utils/tsdk*.wasm` + `tsdk-runtime.ts`            |
| 7  | 新活动（仅在有时）    | 见 new-activity-playbook              | 服务 / 自动任务 / 前端                                             |
| 8  | 回归验证         | `pnpm build:core`、`node --test`、实机登录 | 绿                                                          |
| 9  | 提交推送         | `git add -f core/dist web/dist`      | commit                                                     |

原则：**先解包拿到「官方原样数据」，再和仓库比，只改有差异的部分。** 不要凭记忆改配置，也不要整体覆盖——整体覆盖会把项目自己维护的表（`InvalidPlants` 之类）冲掉。

---

## 0.5 更省事的一条路：面板里的「官方资源同步」

上面的 1→5 步是「离线手工版」，适合要读 wasm、要扒协议、要看字段级的场合。**如果只是官方上新了种子 / 图鉴 / 图标 / 牧场道具**，直接用系统设置页的「官方资源同步」：

| 用法 | 说明 |
| --- | --- |
| 自动识别 | 面板会扫本机 QQ / 微信小游戏缓存，读到最新 `settings.json` 与 `bundleVers`，点「开始同步」即可 |
| 手动导入 | 拿不到缓存时，把 `APP/src/settings.*.json` 内容粘进面板的导入框 |
| 写入位置 | 只写 `data/game-config-sync/`，不碰 `core/src/gameConfig`，Git 永远是干净的 |
| 生效方式 | 同步完自动热重载：主进程 `loadConfigs()` + 给每个 Worker 广播 `reload_config`，不用重启 |
| 回退 | 面板上「恢复内置配置」= 删掉覆盖层目录再热重载，回到仓库里的表 |

覆盖的表：mainscene 的 `ItemInfo / Plant / Goods / RoleLevel / Land / mutant_effect / BuffCfg / Illustrated / LandLevelNeed` + 10 张藏品表（`collections/*`）+ mcRes 的 9 张牧场表（`ranch/*`）+ 物品图标与变异贴图。

**它有明确边界，下面这些永远走手工 SOP：**

- `InvalidPlants` / `MutantGroupSource` / `EventPlants` / `LandLevel` / `ranch/BigFarmLevel` —— 这些是本项目自建或已停止下发的表，CDN 上没有，同步器不会碰。
- 活动协议、TSDK wasm、头像框换版 —— 需要解包读二进制，见 §6 与 [tsdk-runtime.md](tsdk-runtime.md)。
- 同步是**整份文件覆盖**、不合并行。官方表里没有的本地补丁行会被盖掉（例如 `BuffCfg` 里手工加的行）；要保留就别让这张表进覆盖层。

判断口径：**能用「官方 CDN 有同名配置」解决的走面板，需要「读二进制 / 改代码」的走手工。**

---

## 1. 第一步：解包新版本

### 1.1 定位包目录

微信 PC 端（radium）的小程序包按 AppID 分目录，里面每个**数字子目录就是一个版本**，取数字最大那个：

```text
C:\Users\<你>\AppData\Roaming\Tencent\xwechat\radium\users\<hash>\applet\packages\wx5306c5978fdb76e4\
    85\   85 版
    89\   89 版 ← 最新，解这个
```

`wx5306c5978fdb76e4` 是本项目用的微信 AppID（见 `core/src/utils/tsdk-runtime.ts` 的 `MINI_PROGRAM_APP_IDS`）。QQ 端 AppID 是 `1112386029`，包体位置随 QQ 版本变化，确认后同样传 `--appid` 即可。

### 1.2 解包

```bash
node tools/wxapkg-unpack.js \
  --appid wx5306c5978fdb76e4 \
  --in  "C:/Users/fengxin/AppData/Roaming/Tencent/xwechat/radium/users/784999ab826b2dd63f42283105d620ea/applet/packages/wx5306c5978fdb76e4/89" \
  --out "C:/tmp/wx89"
```

输出（每个分包一个目录）：

```text
wx89/APP/                      __APP__.wxapkg   → src/settings.*.json、tsdk/tsdk.wasm、assets/resources/
wx89/cocos-js_assets/
wx89/cocos-js_chunks/
wx89/subpackages_main/
wx89/subpackages_mcboot/
```

`_subpackages_internal_.wxapkg`（约 160KB）索引不自洽，**解不开是已知现象**，里面只有代码片段，不影响配置更新。

### 1.3 已修掉的两个格式坑（知道就行，脚本自动处理）

| 现象                                         | 原因                                                                          | 处理                                       |
| ------------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------- |
| 文件名里夹 `0x01`，后续 offset/size 全错             | 打包器插标记字节，长度字段**不含**它                                                        | `readEntryName` 吃掉标记但不计长度，按整包自洽性选严格/宽松模式 |
| `settings.json` 尾部少 `}`、`tsdk.wasm` 少 1 字节 | 部分条目**前置 1 字节**（settings 是 `0xBC`、resources 清单是 `0x4A`、tsdk 是 `0x0E`），长度不含它 | 按扩展名魔数判断是否需要右移 1 字节（`looksLikeContent`）  |

修完后 `settings.json`、`config.*.json` 都能直接 `JSON.parse`，第 2 步不用再手工补字节。

### 1.4 解包后立刻自检

```bash
node -e "
const fs=require('fs'),c=require('crypto');
const d='C:/tmp/wx89/APP';
const s=JSON.parse(fs.readFileSync(d+'/src/settings.07a1a.json','utf8'));
const w=fs.readFileSync(d+'/tsdk/tsdk.wasm');
console.log('settings OK, bundleVers:', JSON.stringify(s.assets.bundleVers));
console.log('tsdk:', w.length, 'B', c.createHash('sha256').update(w).digest('hex'));
"
```

三项对上才算解包成功：`settings` 能解析、`bundleVers` 有值、`tsdk.wasm` 哈希打得出。哈希和 `core/src/utils/tsdk-runtime.ts` 里的 `TSDK_SHA256` 比一下，就能立刻判断 TSDK 有没有换（§6）。

---

## 2. 第二步：读版本号

版本号全在 `settings.assets.bundleVers`，**别手抄**，不同 bundle 各管一摊：

| bundle      | 影响什么                                  | 本项目相关工具                                   |
| ----------- | ------------------------------------- | ----------------------------------------- |
| `mainscene` | 种子、道具、图鉴、Buff、土地、等级（`config/*` 149 张） | `download-game-config.js` 默认              |
| `mcRes`     | 牧场整套（`mcconfig/*` 37 张）               | `download-game-config.js --bundle mcRes`  |
| `plant`     | 作物 6 阶段贴图                             | `fetch-crop-phases.js` 的 `BUNDLE_VERSION` |
| `resources` | 少量 `config/game/*`（NetCode、Language）  | 一般不用动                                     |

89 版实测：`mainscene f7b25`、`plant d60b9`、`resources 50e0e`、`mcRes c3770`。

---

## 3. 第三步：拉新配置并与仓库对比

### 3.1 拉 mainscene（种子 / 图鉴 / 道具 / Buff）

```bash
node tools/download-game-config.js \
  --source "C:/tmp/wx89/APP" \
  --output "C:/tmp/json89"
```

`--source` 直接指解包出来的 `APP` 目录即可（里面就有 `src/settings.*.json`）。输出：

- 根目录 8 张常用表：`ItemInfo` `Goods` `Plant` `RoleLevel` `Land` `MutantEffect` `BuffCfg` `Illustrated`
- `allconfig/` 其余 141 张（含 `AvatarFrame`、`Activity*`、`MilkTea*`、`Skin*` 等）

脚本会做交叉校验（种子/果实能否在 ItemInfo 找到、土地坐标唯一、等级经验递增），任一不过直接失败并保留旧文件——**失败就先解决数据问题，不要跳过校验**。

### 3.2 拉牧场（`mcconfig/*`）

```bash
node tools/download-game-config.js \
  --source "C:/tmp/wx89/APP" \
  --output "C:/tmp/mc89" \
  --bundle mcRes
```

得到 37 张：`MCItemInfo`（牧场道具，含新种子/头像框）、`MCTask`、`MCIllustrated`（牧场图鉴）、`MCAnimalConfig`、`MCGoods`、`MCShop`……

> 牧场表和 mainscene 的承载方式不同：mainscene 是 `cc.TextAsset`（base64 + XOR 密文），mcRes 是 `cc.JsonAsset`（明文数组）。脚本两种都认；遇到既不是字典也不是配置数组的资源（图片、预制体）会打 `[跳过]` 继续，不会整批失败。

### 3.3 对比

```bash
# 先把牧场表并进同一个对比目录
cp "C:/tmp/mc89/allconfig/"*.json "C:/tmp/json89/allconfig/"

# 全表对比
node tools/diff-game-config.js --new "C:/tmp/json89"

# 只看关心的几张
node tools/diff-game-config.js --new "C:/tmp/json89" --only ItemInfo,Plant,MCItemInfo
```

输出长这样（89 版实测）：

```text
[ranch/MCItemInfo.json] 1176 → 1186 (+10)  新增 10 / 消失 0 / 变更 2
    + id=20307 红薯种子 type=5
    + id=1032 蜜薯 type=19
    + id=2165 金魔方头像框 type=10
    ~ id=1049003 黄金·星语铃花 type=17
        desc: "…卖给商人后，出售可以获得金豆豆。" → "…卖给商人后，可以获得金豆豆。"
[结论] 2 张表有差异。
```

读法：

- `+` 新增主键 → 新道具 / 新种子 / 新头像框，**按 §5 分类落地**；
- `-` 消失 → 别急着删，先确认是不是被改名（同名不同 id）；
- `~` 同 id 字段变 → 通常只改文案/数值，直接覆盖即可；
- `新增字段 xxx` → 服务端加了字段，**要判断项目代码是否该读它**（新活动常这么埋钩子）。

三张表永远显示「新目录缺失」，属正常：`EventPlants`、`MutantGroupSource`、`LandLevel` 在当前 CDN 里已不再下发，仓库里的是历史遗留，**保留别删**。

末尾还会列出「仓库未收录的表」（89 版 165 张）。这些是可选池：做新活动时才把对应的 `Activity*` / `MilkTea*` 拷进 `core/src/gameConfig/`。

---

## 4. 第四步：落地前先认类型

`ItemInfo.type` 是本项目里最常查的一张对照表，认错会写错逻辑：

| type | 含义     | 落点                                      |
| ---- | ------ | --------------------------------------- |
| 5    | 种子     | `plant_images/` 阶段图 + `seed_images/` 图标 |
| 6    | 果实     | 一般不用图，界面取 `Plant` 的果实 id                |
| 10   | 头像框    | 头像相关 UI；需要 `AvatarFrame.json` 配合        |
| 11   | 礼包     | 只在活动兑换目录出现                              |
| 17   | 黄金变异果实 | `seed_images_named/mutant/`             |
| 18   | 特殊果实   | 按活动逻辑处理                                 |
| 19   | 活动货币   | 余额从服务端读，不落配置                            |



---

## 5. 第五步：五个专题的落地清单

### 5.1 新种子 / 新作物

差异会同时出现在 `MCItemInfo`（或 `ItemInfo`）的 `type=5` 和 `Plant.json`。要动四处：

1. **配置**：把 `Plant.json`（mainscene）或 `MCItemInfo.json`（牧场）覆盖到 `core/src/gameConfig/`。
2. **种子图标**：
   ```bash
   node tools/download-game-images.js \
     --input  "C:/tmp/json89" \
     --output core/src/gameConfig/seed_images_named/seed_images \
     --source "C:/tmp/wx89/APP"
   ```
   产物是 `<item_id>.png`（例：红薯种子 `20307.png`）。已存在且哈希一致会跳过。
3. **生长阶段贴图**（农场作物才需要）：
   ```bash
   node tools/fetch-crop-phases.js Crop_533 "core/src/gameConfig/plant_images/Crop_533"
   ```
   先确认 `Plant.json` 里新作物的 `asset_name`（形如 `Crop_533`），6 张图落到 `1.png`–`6.png`。`plant` bundle 版本变了要先把 `BUNDLE_VERSION`（或环境变量 `PLANT_BUNDLE_VERSION`）改成新的。
4. **登记 manifest**（不登记前端读不到）：
   ```bash
   node -e "
   const fs=require('fs');
   const p='core/src/gameConfig/plant_images/manifest.json';
   const m=JSON.parse(fs.readFileSync(p,'utf8'));
   const k=process.argv[1];
   m[k]=Object.fromEntries([1,2,3,4,5,6].map(n=>[n,\`/game-config/plant_images/\${k}/\${n}.png\`]));
   fs.writeFileSync(p,JSON.stringify(m,null,2)+'\n');
   console.log('已登记',k);
   " Crop_533
   ```
   macOS 原生 `sed -i` 差异大，统一用上面这段 node，`indent=2` 不能省（否则整个文件被压成一行，diff 炸掉）。

**大图不入库**：`plant_images/*.png` 约 31MB，仓库只存 `milk-tea-phase-sources.json` 清单（file + sourceUrl + sha256）。新增阶段图后要往清单里补 6 条，别人 clone 后跑 `node tools/fetch-plant-images.cjs` 还原。

### 5.2 新图鉴

两套，别混：

| 图鉴   | 表                                                                                                                                | 落点                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 农场图鉴 | `Illustrated.json` + `collections/Collection*.json`（Item/Group/Series/Score/ScoreReward/Condition/Params/Pedestal/StarLevelNeed） | `core/src/gameConfig/`、`collections/` |
| 牧场图鉴 | `mcconfig/MCIllustrated.json`                                                                                                    | `core/src/gameConfig/ranch/`          |

步骤：

1. 覆盖 `Illustrated.json`（mainscene）与 `MCIllustrated.json`（mcRes）；
2. 若 `collections/` 有新系列，整目录同步——**这 9 张表必须同版本**，只换一半会出现「有系列没奖励」；
3. 图鉴图标 `icon_res` 多为 `spine/v2/collection/...`（spine 资源，不是 png），`download-game-images.js` 不下这类；界面用不到就先不补图，不要伪造占位图；
4. 验证：`node --test core/tests/*illustrated*`（若有），或启动后打开图鉴页看新条目是否出现、星数是否正确。

### 5.3 新头像（头像框）

差异表现为 `ItemInfo`/`MCItemInfo` 里 `type=10` 的新条目（89 版实例：`id=2165 金魔方头像框`）。

1. 配置：覆盖 `ItemInfo.json` / `MCItemInfo.json`；
2. 图标：同 §5.1 第 2 步，`icon_res` 形如 `gui/texture/avatarDetail/img_avatar_xxx/spriteFrame`，脚本按 spriteFrame → ImageAsset 解析，落 `<id>.png`；
3. 头像框属性表：`allconfig/AvatarFrame.json`，项目若要用（`avatarframepb` 协议已有：`AvatarFramesOwnedRequest` / `AvatarFrameRedDotNotify`）才拷进 `core/src/gameConfig/`；
4. 活动界面要用的头像图，放 `web/public/activity-assets/<活动名>/`，用语义名（`avatar-1.png`），别用 CDN uuid。

### 5.4 新道具 / Buff / 商城

- `ItemInfo.json`、`BuffCfg.json`、`Goods.json` 直接覆盖；
- **`BuffCfg` 要核对条数**：89 版从 57 → 51（服务端删了 6 条旧 Buff），如果代码里有按 id 硬编码的 Buff，会读到 `undefined`，跑一遍相关测试；
- 商城 `Goods.json` 变了要顺带看 `Mall.json`（allconfig），只改一边会出现「货架有商品但点不进去」。

### 5.5 新牧场表

`core/src/gameConfig/ranch/` 现有 10 张（`MCItemInfo`、`MCTask`、`MCAnimalConfig`、`MCAnimalMutation`、`MCCanConfig`、`MCFacilityConfig`、`MCMutantInfo`、`MCRanchFacilityConfig`、`MCRanchWeightTier`、`BigFarmLevel`）。mcRes 里还有 27 张项目没用的（`MCShop`、`MCGoods`、`MCOrder`、`MCEmployeeCfg`……），按需拷，不要一把全塞。

---

## 6. 第六步：新 TSDK（**只在哈希变了时**做）

判断：包内 `APP/tsdk/tsdk.wasm` 的 sha256 是否还等于 `core/src/utils/tsdk-runtime.ts` 的 `TSDK_SHA256`。相等 → 跳过本节。

### 6.1 替换

```bash
# 两个文件内容一致，但文件名必须分开（QQ / 微信各读各的）
cp "C:/tmp/wx89/APP/tsdk/tsdk.wasm" core/src/utils/tsdk.wasm
cp "C:/tmp/wx89/APP/tsdk/tsdk.wasm" core/src/utils/tsdk-wx.wasm
sha256sum core/src/utils/tsdk.wasm core/src/utils/tsdk-wx.wasm
```

89 版实测两个哈希相同（`a7bedecd…`，160,875 B），说明微信与 QQ 同源；**不同源时各用各的包，不要合并成一个文件**。

### 6.2 改 `tsdk-runtime.ts`

```ts
const TSDK_VERSION = 'v3.9.0.1796041765';   // 抄包内的 build 号，别手编
const TSDK_SHA256  = 'a7bedecd…';
const TSDK_BUILDS = Object.freeze({
    qq: { file: 'tsdk.wasm',    version: TSDK_VERSION, sha256: TSDK_SHA256 },
    wx: { file: 'tsdk-wx.wasm', version: TSDK_VERSION, sha256: TSDK_SHA256 },
});
```

**二进制和版本号必须同一次改**：`version` 会被 `writeCString` 写进 wasm 再上报，只改其一会让 ACE 初始化直接失败。

### 6.3 验证顺序

1. `pnpm build:core` 起得来，不报「TSDK 文件校验失败」；
2. 单账号登录 + 心跳 10 分钟不掉；
3. 日志出现「新版 TSDK 初始化成功: <version>」；
4. 三处过时断言要一起改：`TSDK_VERSION` 期望值、凭据字节数（`EXPECTED_QQ_CREDENTIAL_BYTES`，重算两次一致再固化）、双端哈希断言（同源时改为「文件分开、内容一致」）。

---

## 7. 第七步：新活动

配置侧只需把 `allconfig/Activity*.json`（或 `MilkTea*`、`MapleMarket*`）按需拷进 `core/src/gameConfig/`。协议、服务、自动任务、前端全套流程见 [new-activity-playbook.md](new-activity-playbook.md)，速查顺序：

```text
抓包 → decode-latest-protocols --all --shape → 差分 GetGroup 定状态槽
     → 写 proto → 服务层 → 五个注册点 → 自动任务 → 前端三件套 → 三件套测试
```

---

## 8. 第八步：回归验证

```bash
pnpm build:core          # 编译 + 记录构建指纹
pnpm -C core test        # 或 node --test core/tests/*.test.js
pnpm typecheck:web
pnpm build:web
```



注意本项目 core 全量测试**本来就有若干项红**（公益小红花、客户端版本、TSDK、QQ/微信登录）。改动前先跑一遍记下失败集合，改完只比「集合有没有变大」，别被既有红点带偏。

重点盯这几类：

- 种子/作物：种植 → 成熟 → 收获全链路，背包数量与回包一致；
- 图鉴：新条目出现在对应系列，星数与 `CollectionStarLevelNeed` 对得上；
- 头像框：切换生效、红点通知能收到；
- 牧场：新种子能种、能收、能卖，`MCTask` 进度正常。

---

## 9. 第九步：提交推送

```bash
git status --short
git add -A
git add -f core/dist web/dist    # 被 .gitignore 忽略但历史跟踪，不带会漏产物
git commit -m "feat(config): 对齐客户端 <N> 版静态配置（<新内容摘要>）"
git push
```

拆分建议：**配置文件一个提交，代码改动另一个提交**。换 TSDK 单独一个提交——出问题要能二分。

提交信息里带上版本号和条数变化，例如：

```text
feat(config): 对齐客户端 89 版静态配置（金魔方），TSDK 升到 3.9.0.1796041765

- MCItemInfo 1176 → 1186：新增蜜薯/福气币/金魔方种子/金魔方头像框等 10 项
- Plant / Illustrated / ItemInfo 同步；BuffCfg 57 → 51（服务端删 6 条）
- 新增 Crop_533 六阶段贴图，plant_images/manifest 登记
- tsdk.wasm / tsdk-wx.wasm 换为 89 版，两端同源（sha256 a7bedecd…）
```

---

## 10. 89 版实测数据（下次对照用）

| 项目 | 值 |
| --- | --- |
| 微信包版本目录 | `.../wx5306c5978fdb76e4/89` |
| `__APP__` 解出文件 | 91 个 |
| bundle 版本 | mainscene `f7b25`、plant `d60b9`、resources `50e0e`、mcRes `c3770` |
| mainscene 配置 | 8 张常用表 + `allconfig` 141 张 |
| mcRes `mcconfig` | 37 张（JsonAsset） |
| `MCItemInfo` | 1176 → 1186（+10，含头像框 2165、种子 20307/20533） |
| `BuffCfg` | 57 → 51 |
| TSDK | 160,875 B，sha256 `a7bedecd9690d9e4b83a990976d462dd3be3e7312729ba7987942106c69527eb`，QQ/微信同源 |
| 解不开的分包 | `_subpackages_internal_.wxapkg`（索引不自洽，不影响） |

---

## 11. 坑速查

| 症状 | 原因 / 做法 |
| --- | --- |
| `download-game-config` 报「未找到包含 assets.server 的 settings」 | `--source` 指错层：要指到含 `src/settings.*.json` 的目录（解包的 `APP`），不是它的上一层 |
| `Plant 引用了不存在的 seed ItemInfo` | `ItemInfo` 与 `Plant` 不是同一版，重拉一次，别手工补 |
| 牧场表拉不到 / 只有 18 张 | 没用 `--bundle mcRes`，或旧版脚本不认 `cc.JsonAsset` |
| 对比里三张表永远「新目录缺失」 | `EventPlants`/`MutantGroupSource`/`LandLevel` 已不再下发，保留仓库旧文件即可 |
| 图片下载一半失败 | 报告里看 `PATH_NOT_FOUND`/`PATH_AMBIGUOUS`，资源确实下架了就别硬补，界面会自己隐藏 |
| `plant_images/manifest.json` 变成一行 | 用 `JSON.stringify(…, null, 2)` 重写，或 `git checkout` 后重做 |
| 换完 TSDK 起不来 | 九成是忘了同步 `version`，或两个 wasm 文件的哈希没更新 |
| 提交后 CI 缺产物 | `core/dist`、`web/dist` 被忽略但被跟踪，必须 `git add -f` |
