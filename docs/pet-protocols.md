# 个人页宠物协议

个人 → 宠物页面上的每个动作都是一次 `gamepb.dogpb.DogService` RPC。本文结论来自
2026-09-14 的抓包复核（目录由解码脚本参数传入，
`pnpm -C core exec tsx ../tools/decode-latest-protocols.js <capture-dir> --all`）。

## 图鉴项的状态位

`GetDogInfoReply.dogs[]` 是 `DogInfo`，其中 `status`（字段 4）对所有图鉴项都返回 1，
`level`（字段 5）对所有项都返回 100，两者都不能用来判断玩家状态。真正的状态位是：

| 字段 | 含义 | 依据 |
| --- | --- | --- |
| `field_6` | 背包里有同 ID 的宠物卡时置 1，代表“可激活” | 激活前 `GetDogInfo` 只有 `field_6`，同一时刻 `ItemService.Bag` 里存在 `90031`（uid 3069）。 |
| `owned` | 已激活（可上场）的宠物置 1 | `ActivateDog` 之后 `field_6` 消失、`owned` 出现；`DeployDog` 只接受带 `owned` 的宠物。 |
| `field_10` | 疑似“新获得未查看”，激活后出现、`ViewDog` 后消失 | 语义未完全证明，当前不参与业务判断。 |

宠物本体是 `type = 8` 的道具（`ItemInfo.json`），所以“拥有卡片”和“已获得宠物”是两件事：
卡片只是激活材料，激活时会被服务端消耗。

## 激活

`ActivateDogRequest { dog_id = 1 }` / `ActivateDogReply { dog = 1 }`，回包字段 1 是激活
后的 `DogInfo`。抓包样本（ws_00148 / ws_00149，比熊犬 90031）：

```
请求 body: 08afbf05
回包 body: 0a1c 08afbf05 1209e6af94e7868ae78aac 188827 2001 2864 3001 3801 5001
           ^dog     id=90031  name=比熊犬        price  st  lv  f6  owned f10
```

激活成功后服务端紧接着推送 `ItemNotify`：宠物卡（`90031`，uid 3069）`delta = -1`，
证明卡片被消耗。`core/src/services/pets.ts` 的 `activateDog()` 在发请求前用
`field_6` 或背包卡片计算出的 `activatable` 做校验，发请求后再拉一次快照确认 `owned`。

## 上场与收回

- `DeployDogRequest { dog_id = 1 }` / `DeployDogReply { dog_id = 1 }`，只能对已激活的
  宠物调用；成功后 `GetDogInfoReply.current_dog_id` 变为该宠物 ID，并推送
  `DogSkinChangeNotify`。
- `WithdrawDogRequest {}`（真实请求体为空）/ `WithdrawDogReply { dog_id = 1 }`；收回后
  `current_dog_id` 缺失。

**守护与旅行的互斥只针对同一只狗**（2026-12-12 实网两次验证）：

| 场景 | 结果 |
| --- | --- |
| 一只狗在旅行中，对另一只空闲狗 `DeployDog` | 成功（抓包「看护和收回.har」） |
| 宠物**休息中**（state=0、休息剩余 182 分钟），对它 `DeployDog` | **成功**，`current_dog_id` 变为该宠物 ID |
| 选中的出游狗就是当前守护狗，直接 `PlaceItem` | 被拒，必须先 `WithdrawDog` |
| 对「休息中 + 守护中」的狗 `WithdrawDog` | 收回成功，但**休息倒计时不变**，收回后依旧是休息中、仍然不能出游 |

所以「不能出游」不等于「不能看家」：休息中的狗照样能挑守护位，
「有别的狗在看家所以不能出发」也是错的 —— 只有**选中的那只**在守护时才需要先收回。
前端早先把「农场有守护狗」当成出发前置条件，会在有可用狗时也弹「是否收回看家的狗狗」。

**因此「休息 + 守护」可以同时出现在同一只狗身上**（2026-12-12 实测：沐月-微信 比熊犬
`[守护][休息 139 分钟]`、非仙 斑点狗 `[守护][休息 158 分钟]`）。自动化换岗必须按这个事实做：

- 选狗时先看休息倒计时：**休息中的狗即使在看守也不收回**（收回也出不了门，纯浪费写请求）；
- 真的收回了才发现休息没走完（本地时间戳与服务器不一致时会发生）→ 按**收回后的新快照**
  重新从高到低扫，不能拿收回前的旧列表继续判断；
- 收回后一只都出不了门 → 把守护位还给原来那只，别让农场因为换岗空着。

## 狗粮

- `AddFoodRequest { item_id = 1, count = 2 }` 是宠物页狗盆的“确定”，回包的
  `protect_time` 是使用后的剩余秒数。走的是 `DogService` 而不是 `ItemService.Use`。
- `GetDogInfoReply.items[].status`（字段 3）是状态位不是库存，三种狗粮都可能返回 1；
  真实库存必须读 `ItemService.Bag`。

## 守护记录

`GetProtectLogsRequest { field_1 = 1, count = 2, field_3 = 3 }`，真实点击固定发送
`{ 0, 100, 0 }`；字段 1/3 的语义尚未证明，当前不解释成分页或筛选。
