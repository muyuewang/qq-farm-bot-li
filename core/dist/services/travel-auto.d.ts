/**
 * 宠物旅行自动化：自动领初始道具 + 自动领奖 + 自动出游。
 *
 * 设计约束（与项目里其它自动任务一致）：
 *   - 一轮串行、步间隔 800ms，整轮挂进 automation-lock 的同一把全局锁。
 *   - 初始道具（见面礼）没有「待领」状态字段，ClaimInitialItem 空请求且服务端幂等，
 *     进程内成功领一次后置位，后续轮次不再重复请求。
 *   - 只在服务端明确给出的状态上发写请求：status=1 才领结算、有 state=1 的信才领信、
 *     战令有可领档才领、没有任何狗在旅行（status=2 / dog.state=2）才出发。
 *   - 每次写完重读一次旅行状态，绝不用旧快照继续判断下一笔。
 *   - 单轮写入有上限、失败只记日志不重试同一笔；跳过原因按天去重，避免 10 分钟一轮刷满日志。
 *
 * 狗的「旅行加点」= TravelPetDog.speed（界面显示的「旅行加快 +X%」= speed/100），
 * 按降序依次挑选：循环到的第一只能出游的狗就用它；轮到守护中的狗先收回再让它自己出游
 * （不是只处理排名第一的那只——两只狗里「高加点在休息、低加点在守护」时旧逻辑会一直卡死）。
 * 出发成功后若农场没有守护犬，再从剩下的狗里按降序挑一只可看护的补上。
 * 休息中的狗（state=3 或 restRemainingSec>0，界面有倒计时）一律不能出游。
 */
export {};
/**
 * 同游白名单：只认合法 uid，去重。
 *
 * **空列表一律当「谁都不处理」**，绝不能解释成「全部好友」——
 * 这两条一旦把空列表当全部，自动邀请就会给所有好友群发，属于不可挽回的操作。
 */
export declare function travelWhiteList(value: any): string[];
/** 按旅行加点降序（同分按 id 降序，与配置表里越靠后的狗越高级一致）。 */
export declare function rankTravelDogs(dogs: any[]): any[];
/**
 * 除「正被守护」之外，这只狗本身是否具备出游条件。
 * 守护中只是被农场占用，收回后即可出游，所以召回判断要用这个函数；
 * 用户的诉求就是「循环到守护中的狗，收回，再去出游」。
 */
export declare function canTravelIgnoringGuard(dog: any): boolean;
/**
 * 能出游的狗：已解锁、状态空闲、不在休息倒计时、不疲劳、不在守护。
 * 休息判定同时看 state 与 restRemainingSec：服务端休息结束时间戳是权威值，
 * state 有可能先归 0 而倒计时还没走完（或反过来），两处任一命中都不出游。
 */
export declare function canTravel(dog: any): boolean;
/**
 * 能挑起看护位的狗：已解锁、不是本次出游的那只、不在旅行/守护/疲劳。
 *
 * 休息中的狗**也算**：2026-12-12 实网验证，休息剩余 182 分钟的斑点狗发 DeployDog
 * 服务端直接受理（200，current_dog_id 变成它）。「不能出游」不等于「不能看家」，
 * 早先把它排除会让「一只出游 + 一只休息」的号白丢一个守护位。
 */
export declare function canGuard(dog: any, tripDogId: string): boolean;
/** 已解锁的高等级食物优先；库存为 0 时只在允许该货币购买时作为候选。 */
export declare function pickTravelFood(state: any, automation: any): any | null;
/** 玩具只从有库存的里挑，优先稀有度高的；全没库存就返回 null（不带玩具出发）。 */
export declare function pickTravelToy(state: any): any | null;
//# sourceMappingURL=travel-auto.d.ts.map