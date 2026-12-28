export {};

const catalog = require('./catalog');

function num(value: any): number {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'object') {
        if (typeof value.toNumber === 'function') {
            try { return value.toNumber(); } catch { /* fallthrough */ }
        }
        if (typeof value.toString === 'function') return Number(value.toString()) || 0;
    }
    return Number(value) || 0;
}

function str(value: any): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object' && typeof value.toString === 'function') return value.toString();
    return String(value);
}

function tsMs(value: any): number {
    const n = num(value);
    if (n <= 0) return 0;
    return n < 100000000000 ? n * 1000 : n;
}

const CUISINE_NAMES: Record<number, string> = catalog.cuisines || {};
const DISHES: Record<string, any> = catalog.dishes || {};
const ITEMS: Record<string, any> = catalog.items || {};
const FURNITURE: Record<string, any> = catalog.furniture || {};
const ROLE_NAMES: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '安保' };
const RECIPE_STATUS_NAMES: Record<number, string> = { 0: '未掌握', 1: '待研发', 2: '已掌握', 3: '等级不足', 4: '研发中' };
const SOURCE_NAMES: Record<number, string> = { 1: '系统员工', 2: '好友候选', 3: '陌生人' };
const STAFF_STATE_NAMES: Record<number, string> = { 0: '未知', 1: '可雇佣', 2: '工作中', 3: '冷却中' };
const HIRE_STATE_NAMES: Record<number, string> = { 0: '未知', 1: '可求职' };
const STUDY_STATUS_NAMES: Record<number, string> = { 0: '未知', 1: '偷师中', 2: '已完成', 3: '已结算' };
const STUDY_END_NAMES: Record<number, string> = {
    0: '—', 1: '到期结束', 2: '熟练度已满', 3: '已召回', 4: '菜系变更', 5: '被请离',
    6: '已研发', 7: '已放弃',
};
const FURNITURE_TYPE_CODES: Record<string, number> = {
    '桌椅': 1, '灶台': 2, '出餐台': 3, '地板': 4, '墙纸': 5, '门': 6,
    '学艺台': 7, '地毯': 8, '摆件': 9, '墙饰': 10, '招牌': 11,
};
const ITEM_ICONS: Record<string, string> = {
    '1034': '/restaurant-assets/items/1034.png',
    '1035': '/restaurant-assets/items/1035.png',
    '1036': '/restaurant-assets/items/1036.png',
    '1104': '/restaurant-assets/items/1104.png',
    '6020': '/restaurant-assets/items/6020.png',
    '80041': '/restaurant-assets/items/80041.png',
};

function cuisineName(id: number): string {
    return CUISINE_NAMES[num(id)] || `菜系 ${id || '未选择'}`;
}
function dishInfo(id: number): any {
    const key = String(num(id));
    const meta = DISHES[key];
    if (!meta) {
        return {
            recipeId: num(id), name: num(id) ? `菜品 ${num(id)}` : '未上架',
            type: 'main', typeName: '主菜', cuisineId: 0, cuisineName: '—',
            level: 0, cond: '', price: 0, cost: 0, profit: 0, exp: 0, desc: '', ingredients: [],
            icon: `/restaurant-assets/dishes/${key}.png`, hasIcon: false,
        };
    }
    return {
        recipeId: num(id),
        name: meta.name,
        type: meta.type,
        typeName: meta.type === 'side' ? '配餐' : '主菜',
        cuisineId: num(meta.cuisineId),
        cuisineName: meta.cuisineId ? cuisineName(meta.cuisineId) : '通用配餐',
        level: num(meta.level),
        cond: meta.cond || '',
        price: num(meta.price),
        cost: num(meta.cost),
        profit: num(meta.profit),
        exp: num(meta.exp),
        desc: meta.desc || '',
        ingredients: Array.isArray(meta.ingredients) ? meta.ingredients : [],
        icon: `/restaurant-assets/dishes/${key}.png`,
        hasIcon: true,
    };
}
function dishName(id: number): string {
    const n = num(id);
    return n ? dishInfo(n).name : '未上架';
}
function itemName(id: number): string {
    const n = num(id);
    return ITEMS[String(n)]?.name || `道具 ${n}`;
}
function itemIcon(id: number): string {
    return ITEM_ICONS[String(num(id))] || '';
}
function furnitureInfo(id: any): any {
    const key = str(id);
    const meta = FURNITURE[key];
    if (!meta) {
        return {
            cfgId: key, baseId: key, name: '未知道具', type: '未知', typeCode: 0, category: '基础设施',
            score: 0, icon: `/restaurant-assets/furniture/${key}.png`, hasIcon: false,
        };
    }
    return {
        cfgId: key,
        baseId: str(meta.baseId),
        name: str(ITEMS[key]?.name) || str(meta.type),
        type: meta.type,
        typeCode: FURNITURE_TYPE_CODES[str(meta.type)] || 0,
        category: meta.category,
        score: num(meta.score) + num(meta.skinScore),
        icon: meta.icon,
        hasIcon: true,
    };
}
function roleName(role: number): string {
    return ROLE_NAMES[num(role)] || `职位 ${num(role) || '未知'}`;
}
function recipeStatusName(status: number): string {
    return RECIPE_STATUS_NAMES[num(status)] || `状态 ${num(status) || '未知'}`;
}
function sourceName(type: number): string {
    return SOURCE_NAMES[num(type)] || `来源 ${num(type) || '未知'}`;
}
function staffStateName(state: number): string {
    return STAFF_STATE_NAMES[num(state)] || `状态 ${num(state) || '未知'}`;
}

function mapPerson(p: any): any {
    if (!p) return null;
    return {
        uid: str(p.gid),
        name: str(p.name),
        avatar: str(p.avatar_url),
        avatarId: num(p.avatar_id),
        quality: 0,
        source: num(p.source),
        characterId: num(p.character_id),
    };
}

function mapBuff(b: any): any {
    if (!b) return null;
    return {
        type: num(b.type),
        grade: num(b.grade),
        effectValue: num(b.effect_value),
        dayStart: num(b.day_start),
        name: str(b.name) || `增益 #${num(b.type)}`,
        endTime: num(b.end_time),
        endTimeMs: tsMs(b.end_time),
        cfgId: num(b.cfg_id),
        scopeKind: num(b.scope_kind),
        scopeRole: num(b.scope_role),
    };
}
function mapBuffs(list: any): any[] {
    return (Array.isArray(list) ? list : []).map(mapBuff).filter(Boolean);
}

function mapEmployee(e: any): any {
    if (!e) return null;
    const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(e, key);
    if (!hasOwn('staff_id') && (hasOwn('employment_id') || hasOwn('shop') || hasOwn('expect_wage'))) return mapEmployment(e);
    const expireAt = num(e.end_at);
    const person = mapPerson(e.profile);
    return {
        id: num(e.staff_id) || num(e.employment_id),
        person,
        name: person?.name || `员工 ${num(e.cfg_id) || num(e.staff_id) || ''}`.trim(),
        avatar: person?.avatar || '',
        role: num(e.job),
        roleName: roleName(e.job),
        expireAt,
        expireAtMs: tsMs(expireAt),
        expired: expireAt > 0 && tsMs(expireAt) < Date.now(),
        option: 0,
        staffCfgId: num(e.cfg_id),
        instanceId: str(e.staff_id),
        employmentId: str(e.employment_id),
        canChangeJob: !!e.can_change_job,
        buffs: mapBuffs(e.buffs),
        quality: 0,
        sourceName: person ? sourceName(person.source) : '',
    };
}

function mapEmployment(e: any): any {
    if (!e) return null;
    const person = mapPerson(e.profile);
    const startSec = num(e.start_at);
    const endSec = num(e.end_at);
    return {
        employmentId: str(e.employment_id),
        person,
        name: person?.name || '员工',
        avatar: person?.avatar || '',
        shop: mapRestaurantBrief(e.shop),
        shopName: str(e.shop?.name),
        role: num(e.job),
        job: num(e.job),
        jobName: roleName(e.job),
        roleName: roleName(e.job),
        buffs: mapBuffs(e.buffs),
        specialty: mapBuffs(e.buffs).map((b: any) => b.name).join('、'),
        startAt: startSec,
        endAt: endSec,
        dayStart: startSec,
        dayEnd: endSec,
        startMs: tsMs(startSec),
        endMs: tsMs(endSec),
        expectWage: num(e.expect_wage),
        actualWage: num(e.actual_wage),
        settledWage: num(e.settled_wage),
        status: num(e.status),
        workSec: num(e.work_sec),
        reason: num(e.reason),
    };
}

function mapDishSlot(s: any, kindHint: number): any {
    const kind = num(s.slot_type) || kindHint;
    const dishId = num(s.dish_id);
    const dish = dishId ? dishInfo(dishId) : null;
    return {
        slotId: num(s.slot_id),
        active: !!s.unlocked && num(s.capacity) > 0,
        unlocked: !!s.unlocked,
        kind,
        kindName: kind === 1 ? '主菜' : '配餐',
        dishId,
        dishName: dish?.name || '未上架',
        dishIcon: dish?.icon || '',
        stock: num(s.remaining),
        maxStock: num(s.capacity),
    };
}

function mapSlots(slots: any): any[] {
    if (!slots) return [];
    return [
        ...(slots.main_slot || []).map((s: any) => mapDishSlot(s, 1)),
        ...(slots.side_slot || []).map((s: any) => mapDishSlot(s, 2)),
    ].sort((a: any, b: any) => a.slotId - b.slotId);
}

function mapOrder(o: any): any {
    const endMs = num(o.checkout_at_ms);
    const main = dishInfo(o.main_dish_id);
    const side = dishInfo(o.side_dish_id);
    return {
        orderId: num(o.order_id),
        tableId: num(o.place_id),
        placeId: num(o.place_id),
        clientOrderId: num(o.client_order_id),
        mainDishId: num(o.main_dish_id),
        mainDishName: main.name,
        mainDishIcon: main.icon,
        sideDishId: num(o.side_dish_id),
        sideDishName: side.name,
        sideDishIcon: side.icon,
        startMs: num(o.created_at_ms),
        endMs,
        remainingSec: endMs > 0 ? Math.max(0, Math.ceil((endMs - Date.now()) / 1000)) : 0,
        guestSeq: 0,
    };
}

function mapDecor(d: any): any {
    return {
        score: num(d?.total_score),
        secondaryScore: num(d?.furniture_score) + num(d?.skin_score),
        furnitureScore: num(d?.furniture_score),
        expansionScore: num(d?.expansion_score),
        skinScore: num(d?.skin_score),
        level: num(d?.decor_level),
        nextLevelScore: num(d?.next_decor_level_score),
        buffs: (d?.buffs || []).map((b: any) => ({ type: num(b.type), effectValue: num(b.effect_value) })),
    };
}

function mapStats(s: any): any {
    return {
        tenThousand: num(s?.field_2),
        total: num(s?.field_3),
        count: num(s?.field_4),
        updatedAt: num(s?.field_1),
    };
}

function mapRecipeProgress(rp: any): any {
    if (!rp) return null;
    const research = rp.research_progress;
    const trial = rp.trial_progress;
    const startMs = num(research?.start_at_ms);
    const durationMs = num(research?.duration_ms);
    const endMs = num(research?.end_at_ms);
    const status = num(rp.recipe_state);
    const dishId = num(rp.dish_id);
    const dish = dishInfo(dishId);
    return {
        recipeId: dishId,
        name: dish.name,
        type: dish.type,
        typeName: dish.typeName,
        cuisineId: dish.cuisineId,
        cuisineName: dish.cuisineName,
        level: dish.level,
        requirementLevel: dish.level,
        profit: dish.profit,
        exp: dish.exp,
        price: dish.price,
        cost: dish.cost,
        desc: dish.desc,
        ingredients: dish.ingredients,
        icon: dish.icon,
        status,
        statusName: recipeStatusName(status),
        hasRedDot: !!rp.has_red_dot,
        learnSource: num(rp.learn_source),
        proficiency: num(rp.proficiency),
        seen: !!rp.researchable_red_dot_viewed,
        researchStartMs: startMs,
        researchDurationMs: durationMs,
        researchEndMs: endMs,
        researchRemainingSec: status === 4 && endMs > 0 ? Math.max(0, Math.ceil((endMs - Date.now()) / 1000)) : 0,
        trialProgress: trial ? {
            failCount: num(trial.fail_count),
            canReveal: !!trial.can_reveal,
            ingredientIds: (trial.ingredient_ids || []).map(num),
        } : { failCount: 0, canReveal: false, ingredientIds: [] },
        canResearch: status === 1,
        canTrial: status === 1,
        mastered: status === 2,
        levelLocked: status === 3,
    };
}

function mapRecipeOverview(reply: any): any {
    const rawMap = reply?.recipes || {};
    const recipes = Object.keys(rawMap).map((key: string) => {
        const value = rawMap[key];
        return mapRecipeProgress(value && value.dish_id !== undefined ? value : { dish_id: key, ...value });
    }).filter(Boolean);
    return {
        cuisineId: num(reply?.cuisine_id),
        cuisineChangesUsed: num(reply?.cuisine_changes_used),
        settings: {
            restockThresholdPermyriad: num(reply?.settings?.restock_threshold_permyriad),
            lowStockThresholdPermyriad: num(reply?.settings?.low_stock_threshold_permyriad),
        },
        recipes,
    };
}

function mapLayout(layout: any): any {
    if (!layout) return { layoutId: 0, name: '', active: false, hasSavedLayout: false, lastSaveAt: 0, version: 0, placements: [], covers: [] };
    return {
        layoutId: num(layout.layout_id),
        name: str(layout.name),
        active: !!layout.active,
        hasSavedLayout: !!layout.has_saved_layout,
        lastSaveAt: num(layout.last_save_at),
        version: num(layout.version),
        expansionLevel: 0,
        updatedSec: num(layout.last_save_at),
        placements: (layout.furnitures || []).map((f: any) => {
            const itemId = num(f.item_id);
            const skinId = num(f.skin?.skin_id);
            const furniture = furnitureInfo(skinId || itemId);
            return {
                instanceId: num(f.instance_id),
                furnitureCfgId: itemId,
                itemId,
                skinId,
                level: num(f.level),
                pos: {
                    category: num(f.placement?.zone_id),
                    zoneId: num(f.placement?.zone_id),
                    subcategory: num(f.placement?.position_x),
                    x: num(f.placement?.position_x),
                    y: num(f.placement?.position_y),
                    direction: num(f.placement?.direction),
                },
                uniqueKey: str(f.instance_id),
                furnitureName: furniture.name,
                furnitureType: furniture.type,
                furnitureCategory: furniture.category,
                furnitureIcon: furniture.icon,
                hasIcon: furniture.hasIcon,
            };
        }),
        covers: (layout.covers || []).map((c: any) => ({ itemId: num(c.item_id), cellCount: (c.cell_ids || []).length })),
    };
}

function mapExpansion(e: any): any {
    return { x: num(e?.x), y: num(e?.y), count: num(e?.count) };
}

function mapBusinessForecast(f: any): any {
    if (!f) return null;
    return {
        sellOutAtMs: num(f.sell_out_at_ms),
        coinPerHour: num(f.coin_per_hour),
        expPerHour: num(f.exp_per_hour),
        ordersPerHour: num(f.orders_per_hour),
    };
}

function mapHireOption(o: any): any {
    const durationSec = num(o.hire_sec);
    return {
        optionId: num(o.tier_id),
        cost: num(o.wage),
        wage: num(o.wage),
        durationSec,
        durationName: durationSec === 21600 ? '6 小时' : durationSec === 43200 ? '12 小时' : durationSec === 86400 ? '24 小时' : `${Math.round(durationSec / 3600)} 小时`,
    };
}

function mapRestaurantBrief(r: any): any {
    if (!r) return null;
    return {
        name: str(r.name),
        level: num(r.level),
        exp: num(r.exp),
        createdAtMs: tsMs(r.created_at),
        cuisineId: num(r.cuisine_id),
        characterId: num(r.character_id),
        buildLevel: num(r.build_level),
        decorLevel: num(r.build_level),
        decorScore: num(r.build_score),
        coin: num(r.coin),
    };
}

function mapCandidate(c: any): any {
    const person = mapPerson(c.target);
    const state = num(c.state);
    const workingJob = num(c.working_job);
    const job = workingJob ? { role: workingJob, roleName: roleName(workingJob), specialty: mapBuffs(c.buffs).map((b: any) => b.name).join('、') } : null;
    const source = person?.source || (c.employer_shop || c.shop ? 2 : 1);
    const restaurant = mapRestaurantBrief(c.shop || c.employer_shop);
    const employerShop = mapRestaurantBrief(c.employer_shop);
    return {
        type: source,
        typeName: sourceName(source),
        staffCfgId: num(c.cfg_id),
        state,
        stateName: staffStateName(state),
        field8: state,
        availableUntil: num(c.end_at),
        availableUntilMs: tsMs(c.end_at),
        person,
        name: person?.name || (num(c.cfg_id) ? `员工 ${num(c.cfg_id)}` : '候选人'),
        avatar: person?.avatar || '',
        host: mapRestaurantBrief(c.shop),
        restaurant,
        employerShop,
        job,
        workingJob,
        buffs: mapBuffs(c.buffs),
        options: (c.hire_costs || []).map(mapHireOption),
        hireable: state === 1 && num(c.cfg_id) > 0,
    };
}

function mapItemChanges(list: any): any[] {
    if (!Array.isArray(list)) return [];
    return list.map((x: any) => {
        const id = num(x?.id ?? x?.item_id);
        const amount = num(x?.count ?? x?.amount);
        return { itemId: id, name: itemName(id), amount, amountText: String(amount), icon: itemIcon(id) };
    });
}

function mapFriends(): any[] {
    try {
        const list = require('../friend').getFriendsListCacheOnly();
        if (!Array.isArray(list)) return [];
        return list.map((f: any) => ({
            gid: String(f.gid || ''),
            name: str(f.name),
            avatarUrl: str(f.avatarUrl),
            level: num(f.level),
            closeFriendLevel: num(f.closeFriendLevel ?? f.closeFriend?.relationLevel),
        }));
    } catch {
        return [];
    }
}

function mapTask(entry: any, sourceGroup?: string): any {
    const taskId = num(entry?.id ?? entry?.task_id);
    const progress = num(entry?.progress);
    const target = num(entry?.total_progress ?? entry?.target);
    const isClaimed = !!entry?.is_claimed;
    const isUnlocked = !!entry?.is_unlocked;
    const idText = String(taskId);
    const groupName = sourceGroup === 'daily' || sourceGroup === '每日任务'
        ? '每日任务'
        : sourceGroup === 'growth' || sourceGroup === '成长任务'
            ? '成长任务'
            : idText.startsWith('6') ? '每日任务' : '成长任务';
    return {
        taskId,
        desc: str(entry?.desc),
        progress,
        target,
        totalProgress: target,
        isClaimed,
        isUnlocked,
        claimState: isClaimed ? 1 : 0,
        state: num(entry?.task_type),
        group: num(entry?.group),
        sort: 0,
        canClaim: isUnlocked && !isClaimed && target > 0 && progress >= target,
        completed: target > 0 && progress >= target,
        groupName,
        rewards: mapItemChanges(entry?.rewards || []),
        extraRewards: mapItemChanges(entry?.extra_rewards || []),
        shareMultiple: num(entry?.share_multiple),
    };
}

function mapTasks(root: any): any[] {
    const info = root?.task_info || root;
    if (!info) return [];
    const list: any[] = [];
    for (const entry of info.growth_tasks || []) list.push(mapTask(entry, '成长任务'));
    for (const entry of info.daily_tasks || []) list.push(mapTask(entry, '每日任务'));
    for (const entry of info.tasks || []) list.push(mapTask(entry));
    const tasks = list.filter((t: any) => /^[56]\d{5}$/.test(String(t.taskId)));
    const seen = new Set();
    return tasks.filter((t: any) => {
        if (seen.has(t.taskId)) return false;
        seen.add(t.taskId);
        return true;
    });
}

function mapBag(reply: any, bagType = 3): any {
    const physical = Array.isArray(reply?.physical_items) ? reply.physical_items : [];
    return {
        bagType: num(reply?.global_scene_id) || bagType,
        capacity: num(reply?.max_grid_num),
        usedSlots: num(reply?.curr_grid_num),
        items: physical.map((x: any) => {
            const id = num(x.id ?? x.item_id);
            return {
                itemId: id,
                name: itemName(id),
                count: num(x.count),
                icon: itemIcon(id),
                tabId: num(x.tab_id),
            };
        }),
    };
}

function mapStudyCandidate(c: any): any {
    const dishId = num(c.dish_id ?? c.recipe_id);
    const dish = dishInfo(dishId);
    const preview = c.preview || {};
    const tuition = preview.max_tuition ? mapItemChanges([preview.max_tuition])[0] : null;
    const planStudySec = num(preview.plan_study_sec);
    const expectedProficiency = num(preview.expected_proficiency);
    const proficiencyCap = num(c.proficiency_cap);
    return {
        recipeId: dishId,
        dishId,
        dish,
        totalProficiency: num(c.total_proficiency),
        proficiencyCap,
        expectedProficiency,
        durationSec: planStudySec,
        rawDuration: planStudySec,
        mastery: proficiencyCap || expectedProficiency,
        cost: tuition,
        isMyCuisine: !!c.is_my_cuisine,
        savedCost: c.saved_cost ? mapItemChanges([c.saved_cost])[0] : null,
    };
}

function mapStudyDispatch(d: any, friends: any[] = []): any {
    const hostGid = str(d.host_gid);
    const host = friends.find((f: any) => String(f.gid) === hostGid);
    const dishId = num(d.dish_id);
    const dish = dishInfo(dishId);
    const elapsed = num(d.learned_sec);
    const duration = num(d.plan_study_sec);
    const status = num(d.state);
    const expected = num(d.expected_proficiency);
    const pending = num(d.pending_proficiency);
    const gained = num(d.gained_proficiency);
    return {
        dispatchId: num(d.dispatch_id),
        status,
        statusName: STUDY_STATUS_NAMES[status] || `状态 ${status || '未知'}`,
        endReason: num(d.end_reason),
        endReasonName: STUDY_END_NAMES[num(d.end_reason)] || '',
        hostGid,
        hostName: host?.name || `好友 ${hostGid}`,
        recipeId: dishId,
        dish,
        startMs: num(d.start_at),
        elapsedSec: elapsed,
        durationSec: duration,
        remainingSec: status === 1 ? Math.max(0, duration - elapsed) : 0,
        masteryLevel: expected,
        gainedMastery: gained,
        pendingMastery: pending,
        expectedMastery: expected,
        targetMastery: expected || num(d.total_proficiency) || Math.max(1, num(d.expected_proficiency)),
        protectionEndAt: num(d.protection_end_at),
        recallReadyAt: num(d.recall_ready_at),
        tuition: d.tuition ? mapItemChanges([d.tuition])[0] : null,
        canRecall: status === 1,
        active: status === 1,
    };
}

function mapStudyCandidates(reply: any): any[] {
    return (reply?.candidates || []).map(mapStudyCandidate).filter((c: any) => c.recipeId > 0);
}

function mapHostLearners(reply: any): any[] {
    return (reply?.learners || []).map((entry: any) => {
        const l = entry?.learner || {};
        const person = mapPerson(l.profile);
        const dishId = num(l.dish_id);
        const dish = dishInfo(dishId);
        const tuition = entry?.payable_tuition ? mapItemChanges([entry.payable_tuition])[0] : null;
        return {
            gid: person?.uid || '',
            name: person?.name || '好友',
            avatar: person?.avatar || '',
            dishId,
            dishName: dish.name,
            learnedSec: num(l.learned_sec),
            planStudySec: num(l.plan_study_sec),
            expectedProficiency: num(l.expected_proficiency),
            pendingProficiency: num(l.pending_proficiency),
            payableTuition: tuition,
            amount: tuition?.amount || 0,
            tuitionName: tuition?.name || '',
        };
    });
}

function mapHostTuition(reply: any): any {
    const earned = reply?.daily_tuition_earned ? mapItemChanges([reply.daily_tuition_earned])[0] : null;
    const cap = reply?.daily_tuition_cap ? mapItemChanges([reply.daily_tuition_cap])[0] : null;
    return { earned, cap };
}

function mapFurnitureItem(goods: any, reply: any, isSkin: boolean): any {
    const goodsId = num(goods?.id);
    const itemId = num(goods?.item_id);
    const furniture = furnitureInfo(itemId);
    const typeCode = furniture.typeCode;
    const limitMap = reply?.limit_by_furniture_type || {};
    const ownedMap = reply?.owned_by_furniture_type || {};
    const skinIds = (reply?.skin_ids || []).map(num);
    const conds = Array.isArray(goods?.conds) ? goods.conds : [];
    let unlockRestaurantLevel = 0;
    let unlockDecorLevel = 0;
    for (const cond of conds) {
        const t = num(cond?.type);
        const p = num(cond?.param);
        if (t === 7 && p > unlockRestaurantLevel) unlockRestaurantLevel = p;
        if (t === 8 && p > unlockDecorLevel) unlockDecorLevel = p;
    }
    const price = num(goods?.price);
    const discountPrice = num(goods?.discount_price);
    const typeLimit = num(limitMap[String(typeCode)]);
    const typeOwned = num(ownedMap[String(typeCode)]);
    const limit = isSkin ? (num(goods?.limit_count) || 1) : (typeLimit || num(goods?.limit_count));
    const owned = isSkin
        ? (skinIds.includes(itemId) || !!goods?.owned ? 1 : 0)
        : (typeOwned || (goods?.owned ? num(goods?.item_count) : 0));
    return {
        cfgId: goodsId,
        goodsId,
        price: discountPrice > 0 && discountPrice < price ? discountPrice : price,
        originalPrice: price,
        discountPrice,
        limit,
        owned,
        boughtNum: num(goods?.bought_num),
        itemCount: num(goods?.item_count),
        unlocked: !!goods?.unlocked,
        furnitureCfgId: itemId,
        category: furniture.category,
        name: furniture.name,
        furnitureType: furniture.type,
        furnitureTypeCode: typeCode,
        furnitureIcon: furniture.icon,
        hasIcon: furniture.hasIcon,
        isSkin,
        unlockDecorLevel,
        unlockRestaurantLevel,
        conds: conds.map((c: any) => ({ type: num(c.type), param: num(c.param) })),
    };
}

function mapBuildInventory(reply: any): any {
    const items: any[] = [];
    for (const goods of reply?.furniture_goods || []) {
        const mapped = mapFurnitureItem(goods, reply, false);
        if (mapped.furnitureCfgId > 0) items.push(mapped);
    }
    for (const goods of reply?.skin_goods || []) {
        const mapped = mapFurnitureItem(goods, reply, true);
        if (mapped.furnitureCfgId > 0) items.push(mapped);
    }
    const seen = new Set();
    const deduped = items.filter((x: any) => {
        const key = `${x.cfgId}:${x.furnitureCfgId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const categories = ['全部', '基础设施', '摆件', '墙饰', '地毯'];
    for (const item of deduped) {
        if (item.category && !categories.includes(item.category)) categories.push(item.category);
    }
    return {
        owned: (reply?.furnitures || []).map((f: any) => ({
            instanceId: num(f.instance_id),
            furnitureCfgId: num(f.item_id),
            itemId: num(f.item_id),
            skinId: num(f.skin?.skin_id),
            level: num(f.level),
            ...furnitureInfo(num(f.skin?.skin_id) || num(f.item_id)),
        })),
        items: deduped,
        categories,
    };
}

function mapFurnitureLimits(reply: any): any[] {
    return (reply?.limits || []).map((entry: any) => ({
        decorLevel: num(entry?.level),
        limits: (entry?.limit || []).map((x: any) => ({ category: num(x.type), type: num(x.type), limit: num(x.count) })),
    }));
}

function mapDecorChange(preview: any): any {
    if (!preview) return null;
    return {
        oldScore: num(preview.before_total),
        newScore: num(preview.after_total),
        oldDecorLevel: num(preview.before_build_level),
        newDecorLevel: num(preview.after_build_level),
        beforeBuffs: (preview.before_buffs || []).map((b: any) => ({ type: num(b.type), effectValue: num(b.effect_value) })),
        afterBuffs: (preview.after_buffs || []).map((b: any) => ({ type: num(b.type), effectValue: num(b.effect_value) })),
    };
}

function mapLayoutPreview(reply: any): any {
    const costs = mapItemChanges(reply?.costs || []);
    return {
        placements: (reply?.change?.added || []).map((p: any) => {
            const itemId = num(p.item_id);
            const skinId = num(p.skin?.skin_id);
            const info = furnitureInfo(skinId || itemId);
            return {
                instanceId: num(p.instance_id),
                furnitureCfgId: itemId,
                skinId,
                pos: {
                    zoneId: num(p.placement?.zone_id),
                    x: num(p.placement?.position_x),
                    y: num(p.placement?.position_y),
                    direction: num(p.placement?.direction),
                },
                ...info,
            };
        }),
        costs,
        cost: costs[0] || null,
        decorChange: mapDecorChange(reply?.score_preview),
    };
}

function mapTrash(t: any): any {
    const itemId = num(t?.item?.id);
    return {
        trashId: num(t?.trash_id),
        placerGid: str(t?.placer_gid),
        appearanceId: num(t?.appearance_id),
        itemId,
        itemName: itemId ? itemName(itemId) : '',
        itemCount: num(t?.item?.count),
    };
}

function mapSocial(s: any): any {
    if (!s) return { trashes: [], socialItems: [], canCleanTrash: false, moochStatus: null };
    return {
        moochStatus: s.mooch_status ? {
            enabled: !!s.mooch_status.enabled,
            canMooch: !!s.mooch_status.can_mooch,
            nextMoochAtMs: num(s.mooch_status.next_mooch_at_ms),
            blockReason: num(s.mooch_status.block_reason),
            stageId: num(s.mooch_status.stage_id),
        } : null,
        trashes: (s.trashes || []).map(mapTrash),
        socialItems: (s.social_items || []).map((x: any) => ({
            instanceId: num(x.instance_id),
            itemId: num(x.item_id),
            placerGid: str(x.placer_gid),
            expiresAt: num(x.expires_at),
            x: num(x.x),
            y: num(x.y),
        })),
        canCleanTrash: !!s.can_clean_trash,
    };
}

function mapLearners(list: any): any[] {
    return (list || []).map((l: any) => {
        const person = mapPerson(l.profile);
        const dishId = num(l.dish_id);
        const dish = dishInfo(dishId);
        return {
            gid: person?.uid || '',
            name: person?.name || '好友',
            avatar: person?.avatar || '',
            dispatchId: num(l.dispatch_id),
            dishId,
            dishName: dish.name,
            learnedSec: num(l.learned_sec),
            planStudySec: num(l.plan_study_sec),
            protectionEndAt: num(l.protection_end_at),
            expectedProficiency: num(l.expected_proficiency),
            pendingProficiency: num(l.pending_proficiency),
            canExpose: !!l.can_expose,
        };
    });
}

function mapRestaurant(raw: any): any {
    const profile = raw?.profile || {};
    return {
        status: num(raw?.status),
        info: {
            name: str(profile.name),
            level: num(profile.level),
            exp: num(profile.exp),
            createdAtMs: tsMs(profile.created_at),
            avatar: num(profile.character_id),
            characterId: num(profile.character_id),
        },
        cuisineId: 0,
        cuisineName: '',
        decor: mapDecor(raw?.score),
        stats: { tenThousand: 0, total: 0, count: 0, updatedAt: 0 },
        layout: mapLayout(raw?.layout),
        expansion: mapExpansion(raw?.expansion),
        employees: (raw?.staffs || []).map(mapEmployee).filter(Boolean),
        slots: mapSlots(raw?.dish_slots),
        orders: (raw?.open_orders || []).map(mapOrder),
        businessForecast: mapBusinessForecast(raw?.business_forecast),
        learners: mapLearners(raw?.learners),
        social: mapSocial(raw?.social),
    };
}

function mapVisitor(view: any): any {
    const brief = view?.brief;
    const score = view?.score;
    return {
        info: {
            name: str(brief?.name),
            level: num(brief?.level),
            exp: num(brief?.exp),
            createdAtMs: tsMs(brief?.created_at),
            avatar: num(brief?.character_id),
            characterId: num(brief?.character_id),
            buildLevel: num(brief?.build_level),
            buildScore: num(brief?.build_score),
            coin: num(brief?.coin),
        },
        cuisineId: num(brief?.cuisine_id),
        cuisineName: cuisineName(num(brief?.cuisine_id)),
        decor: {
            score: num(score?.total_score || brief?.build_score),
            level: num(score?.decor_level || brief?.build_level),
            nextLevelScore: 0,
            buffs: (score?.buffs || []).map((b: any) => ({ type: num(b.type), effectValue: num(b.effect_value) })),
        },
        employees: (view?.staffs || []).map(mapEmployee).filter(Boolean),
        slots: mapSlots(view?.dish_slots),
        layout: mapLayout(view?.layout),
        expansion: mapExpansion(view?.expansion),
        learners: mapLearners(view?.learners),
        social: mapSocial(view?.social),
        businessForecast: mapBusinessForecast(view?.business_forecast),
        studyCandidates: [],
    };
}

function mapEmploymentRecords(reply: any): any[] {
    return (reply?.records || []).map((r: any) => {
        const person = mapPerson(r.profile);
        return {
            employmentId: str(r.employment_id),
            person,
            name: person?.name || '员工',
            role: num(r.job),
            job: num(r.job),
            roleName: roleName(r.job),
            startAt: num(r.start_at),
            endAt: num(r.end_at),
            startMs: tsMs(r.start_at),
            endMs: tsMs(r.end_at),
            workSec: num(r.work_sec),
            reason: num(r.reason),
            baseWage: num(r.base_wage),
            employeeBase: num(r.employee_base),
            employeePenalty: num(r.employee_penalty),
            employeeFinal: num(r.employee_final),
            employerRefund: num(r.employer_refund),
            claimableRewards: mapItemChanges(r.claimable_rewards || []),
            claimedAt: num(r.claimed_at),
        };
    });
}

module.exports = {
    num, str, tsMs, cuisineName, dishInfo, dishName, itemName, itemIcon, furnitureInfo, roleName, recipeStatusName,
    sourceName, staffStateName, mapPerson, mapBuff, mapBuffs, mapEmployee, mapEmployment, mapSlots, mapDishSlot,
    mapOrder, mapDecor, mapStats, mapRecipeProgress, mapRecipeOverview, mapLayout, mapExpansion, mapBusinessForecast,
    mapHireOption, mapRestaurantBrief, mapCandidate, mapItemChanges, mapFriends, mapTask, mapTasks, mapBag,
    mapStudyCandidate, mapStudyCandidates, mapStudyDispatch, mapHostLearners, mapHostTuition,
    mapFurnitureItem, mapBuildInventory, mapFurnitureLimits, mapDecorChange, mapLayoutPreview, mapTrash, mapSocial,
    mapLearners, mapVisitor, mapRestaurant, mapEmploymentRecords,
};
