// 原型单页应用的云端适配层：把原型状态映射到现有云表，不改表结构。
// events.slots 原为 JSON 字段，此处用来承载多天档期；notices.content 承载须知/自定义问题/定金规则。
const store = require('./store')
const auth = require('./auth')

const V = 2

// jsonb 列经 SDK 返回时可能已是对象/数组，也可能是 JSON 字符串，两种都要兼容。
function parse(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback
    if (typeof value === 'object') return value
    try { return JSON.parse(value) } catch (e) { return fallback }
}

function priceOf(name) {
    if (name === '调色') return 199
    if (name === '精修') return 399
    return 299
}

// ---------------- 场次 ----------------
// 场次带创建身份标记：photographer / makeup。同一账号切换身份时，
// 摄影师与化妆师的场次互不相通；旧数据没有标记则对两个身份都可见。
function encodeSession(s) {
    return {
        name: s.name,
        event_date: s.startDate,
        code: s.code,
        remark: s.note || '',
        slots: JSON.stringify({
            _v: V,
            kind: s.kind || '',
            plan: s.plan || '',
            startDate: s.startDate,
            endDate: s.endDate,
            place: s.place,
            note: s.note || '',
            pending: s.pending || 0,
            daySchedules: s.daySchedules || {},
        }),
    }
}

function decodeSession(row) {
    const meta = parse(row.slots, null)
    if (meta && meta._v === V) {
        return {
            id: row.id,
            ownerId: row.owner_id,
            kind: meta.kind || '',
            plan: meta.plan || '',
            name: row.name || '',
            startDate: meta.startDate || row.event_date || '',
            endDate: meta.endDate || meta.startDate || row.event_date || '',
            place: meta.place || '',
            note: meta.note || row.remark || '',
            code: row.code || '',
            pending: meta.pending || 0,
            daySchedules: meta.daySchedules || {},
        }
    }
    // 兼容旧版：slots 是 [{ time, capacity }] 数组，单日期。
    const date = row.event_date || ''
    const legacy = Array.isArray(meta) ? meta : []
    const days = {}
    if (date) {
        days[date] = legacy.map(function (x) {
            const parts = String(x.time || '').split(/[-—~至]/)
            return { start: parts[0] || '', end: parts[1] || parts[0] || '', cn: '', character: '' }
        })
    }
    return {
        id: row.id, ownerId: row.owner_id, kind: '', plan: '', name: row.name || '',
        startDate: date, endDate: date, place: '', note: row.remark || '',
        code: row.code || '', pending: 0, daySchedules: days,
    }
}

async function loadSessions() {
    const res = await store.events.list()
    if (res.error) return { error: res.error, rows: [] }
    return { error: null, rows: (res.data || []).map(decodeSession) }
}

async function saveSession(session, existing) {
    const payload = encodeSession(session)
    if (existing && existing.id) return store.events.update(existing.id, payload)
    return store.events.create(payload)
}

// 删除场次：连同该场次下的全部订单一起清理，避免订单残留成孤儿数据。
async function deleteSession(id) {
    if (!id) return { error: { message: '场次不存在' } }
    const listRes = await store.orders.list()
    const targets = listRes.error ? [] : (listRes.data || []).filter(function (r) {
        return String(r.event_id) === String(id)
    })
    for (let i = 0; i < targets.length; i += 1) {
        await store.orders.remove(targets[i].id)
    }
    return store.events.remove(id)
}

// ---------------- 订单 ----------------
function decodeOrder(o) {
    // 状态：pending 待确认定金 → deposit_paid 已确认定金 → balance_paid 已确认尾款 / cancelled 已取消
    // remark 承载：服务类型（拍摄 / 化妆）、摄影师 CN 快照、拍摄日期（多天场次分 DAY）、取消结算信息。
    const status = o.status || 'pending'
    const meta = parse(o.remark, null)
    const info = (meta && typeof meta === 'object') ? meta : {}
    let cancelInfo = null
    if (status === 'cancelled') {
        cancelInfo = {
            refund: !!info.refund,
            amount: Number(info.amount) || 0,
            // null 表示旧数据没记录「取消前已收」，页面按定金回退。
            received: (info.received === undefined || info.received === null) ? null : (Number(info.received) || 0),
        }
    }
    return {
        id: o.id,
        // 归属：优先 remark 里下单时落下的 coserId（跨账号 / 旧数据兜底），
        // 其次数据库自动填的 coser_id；photographer_id 是服务方，绝不能当 coser 归属。
        ownerId: info.coserId || info.coser_id || o.coser_id || '',
        sessionId: String(o.event_id || ''),
        code: o.code || '',
        cn: o.cn || '',
        character: o.character_name || '',
        time: o.slot || '',
        package: o.package_name || '',
        amount: Number(o.total || o.package_price) || 0,
        deposit: Number(o.deposit) || 0,
        status: status,
        cancelled: status === 'cancelled',
        cancelInfo: cancelInfo,
        balancePaid: status === 'balance_paid' || status === 'completed',
        paid: status === 'deposit_paid' || status === 'balance_paid' || status === 'completed',
        answers: o.answers || '',
        photographerId: o.photographer_id || '',
        photographerCn: info.photographerCn || '',
        // 服务方身份标签：摄影师 / 化妆师；旧订单缺省按摄影师显示
        providerLabel: info.providerLabel || '',
        // 服务类型快照：makeup 化妆 / photographer 拍摄；旧订单按 providerLabel 回退
        serviceType: info.serviceType || (info.providerLabel === '化妆师' ? 'makeup' : ''),
        day: info.day || '',
        // 服务方在排期表为线下客人补录的订单
        manual: !!info.manual,
        // 张数 / 拍摄构成自由文本（如「3单2双1三」「6单普修，4单调色」）
        countDetail: info.countDetail || '',
    }
}

async function loadOrders() {
    const res = await store.orders.list()
    if (res.error) return { error: res.error, rows: [] }
    return { error: null, rows: (res.data || []).map(decodeOrder) }
}

async function createOrder(s, d, total, deposit, qa) {
    // orders.package_id 是 bigint NOT NULL 且无默认值，必须显式给出。
    let packageId = 0
    const packages = d.packagesCloud || []
    for (let i = 0; i < packages.length; i += 1) {
        if (packages[i].name === d.packageName && Number(packages[i].id)) {
            packageId = Number(packages[i].id)
            break
        }
    }
    const isMakeup = s.kind === 'makeup'
    // 张数 / 构成的「有效值」由 Coser 在「张数」选择里填写，写进订单快照，
    // 服务方排期表第 4 列（张数 / 妆面）直接显示它。化妆场次不重复拼进套餐名。
    const countDetail = String(d.countLabel || '').trim()
    const packageName = d.packageName + (!isMakeup && countDetail ? ' · ' + countDetail : '')
    const payload = {
        cn: d.cnInput || '',
        character_name: d.characterInput || '',
        event_id: s.id,
        event_name: s.name || '',
        slot: d.slotChoice || '',
        code: s.code || '',
        package_id: packageId,
        package_name: packageName,
        package_price: total,
        shoot_type: '',
        // 色调偏好已从全站移除，但 orders.tone 是 NOT NULL 列，显式写空串满足约束。
        tone: '',
        total: total,
        deposit: deposit,
        status: 'pending',
        agreed: true,
        // [{q: 题目, a: 回答}]，题目与回答一一对应
        answers: JSON.stringify(qa || []),
        photographer_id: s.ownerId || '',
        // 快照：服务类型（拍摄 / 化妆）+ 服务方 CN + 拍摄日期（多天场次按 DAY 分组）
        remark: JSON.stringify({
            _v: V,
            coserId: d.currentCoserId || '',
            serviceType: s.kind === 'makeup' ? 'makeup' : 'photographer',
            photographerCn: d.photographerCn || (d.photographerCnMap && d.photographerCnMap[String(s.ownerId)]) || '',
            providerLabel: d.providerLabel || '摄影师',
            day: d.activeScheduleDate || '',
            // 单=单人、双=双人、三/四…；Coser 在「张数 / 妆面」里填的有效值，排期表直接显示
            countDetail: countDetail,
        }),
    }
    // coser_id 默认由数据库 auth.uid() 填入；拿到客户端归属时显式写入兜底，
    // 但空值绝不写，避免覆盖默认值导致订单归属丢失、首页「最近预约」读不到。
    if (d.currentCoserId) payload.coser_id = d.currentCoserId
    return store.orders.create(payload)
}

// 摄影师保存定金 / 尾款确认进度（仅摄影端调用，Coser 端只读）。
// pending 待确认定金 → deposit_paid 已确认定金 → balance_paid 已确认尾款
async function setOrderStatus(id, status) {
    if (!id) return { error: { message: '订单不存在' } }
    return store.orders.update(id, { status: status })
}

// 摄影师取消订单（跑单）：是否退还定金 + 具体金额 + 取消前已收金额存 orders.remark。
// 本单收入 = 取消前已收 − 退还金额（不退还即定金照收），不再直接归零。
async function cancelOrder(id, refund, amount, received) {
    if (!id) return { error: { message: '订单不存在' } }
    // 保留原 remark 里的摄影师 CN / 拍摄日期快照
    const listRes = await store.orders.list()
    const rows = listRes.error ? [] : (listRes.data || [])
    const row = rows.filter(function (r) { return String(r.id) === String(id) })[0]
    const meta = row ? parse(row.remark, null) : null
    const info = (meta && typeof meta === 'object') ? meta : {}
    const remark = Object.assign({}, info, {
        _v: V, _cancel: true,
        refund: !!refund,
        amount: Number(amount) || 0,
        received: Number(received) || 0,
    })
    return store.orders.update(id, { status: 'cancelled', remark: JSON.stringify(remark) })
}

// 服务方在排期表为「没用程序的线下客人」补录一单。
// 定金 + 尾款 = 订单总价，与「已确认定金 +定金 / 已确认尾款 +尾款」的收入模型自洽。
// slot.orderId 存在时更新（保留原状态 / 取消信息，不覆盖摄影师在订单详情里的操作），
// 否则新建并把 id 回传，由页面写回档期行以便下次继续编辑。
async function upsertManualOrder(session, slot, day, ctx) {
    const deposit = Number(slot.deposit) || 0
    const balance = Number(slot.balance) || 0
    const total = deposit + balance
    const countNote = String(slot.countNote || '').trim()
    const payload = {
        cn: String(slot.cn || '').trim(),
        character_name: String(slot.character || '').trim(),
        event_id: session.id,
        event_name: session.name || '',
        slot: String(slot.start || '') + '—' + String(slot.end || ''),
        code: session.code || '',
        package_id: 0,
        package_name: '线下录入' + (countNote ? ' · ' + countNote : ''),
        package_price: total,
        shoot_type: '',
        // 色调偏好已从全站移除，但 orders.tone 是 NOT NULL 列，显式写空串满足约束。
        tone: '',
        total: total,
        deposit: deposit,
        agreed: true,
        answers: '[]',
        photographer_id: session.ownerId || '',
        remark: JSON.stringify({
            _v: V,
            manual: true,
            serviceType: session.kind === 'makeup' ? 'makeup' : 'photographer',
            photographerCn: (ctx && ctx.photographerCn) || '',
            providerLabel: (ctx && ctx.providerLabel) || '摄影师',
            countDetail: countNote,
            day: day || '',
        }),
    }
    if (slot.orderId) {
        // 保留取消结算信息（_cancel / refund / amount / received）等已有 remark 字段，
        // 只覆盖本次表格里可编辑的内容，避免取消过的订单被重新编辑后收入算错。
        const listRes = await store.orders.list()
        const row = (listRes.error ? [] : (listRes.data || [])).filter(function (r) {
            return String(r.id) === String(slot.orderId)
        })[0]
        const info = row ? (parse(row.remark, null) || {}) : {}
        payload.remark = JSON.stringify(Object.assign({}, info, {
            _v: V, manual: true,
            serviceType: session.kind === 'makeup' ? 'makeup' : 'photographer',
            photographerCn: (ctx && ctx.photographerCn) || '',
            providerLabel: (ctx && ctx.providerLabel) || '摄影师',
            countDetail: countNote,
            day: day || '',
        }))
        // Coser 自己提交的订单不动套餐名（保留「普修 · 6图」这类信息），只更新表格里编辑的内容
        if (info.manual) payload.package_name = '线下录入' + (countNote ? ' · ' + countNote : '')
        else delete payload.package_name
        return store.orders.update(slot.orderId, payload)
    }
    payload.status = 'pending'
    const res = await store.orders.create(payload)
    return { data: res.data, error: res.error, id: res.data && res.data.id }
}

// 删除排期行时清理它绑定的线下录入订单；只删 manual 订单，绝不误删 Coser 自己提交的订单。
async function removeManualOrder(id) {
    if (!id) return { error: null }
    const listRes = await store.orders.list()
    if (listRes.error) return { error: listRes.error }
    const row = (listRes.data || []).filter(function (r) { return String(r.id) === String(id) })[0]
    if (!row) return { error: null }
    const info = parse(row.remark, null)
    if (!info || !info.manual) return { error: null }
    return store.orders.remove(id)
}

// Coser 删除自己已取消的订单：RLS 策略 orders_delete 已限定 coser_id=auth.uid() 且 status=cancelled，
// 即使前端传错 id，服务端也会拒绝，不会误删他人的或未取消的订单。
async function removeAnyCancelledOrder(id) {
    if (!id) return { error: { message: '订单不存在' } }
    const res = await store.orders.remove(id)
    if (!res.error && (!res.data || !res.data.removed)) {
        return { error: { message: '订单不存在或状态不允许删除' } }
    }
    return res
}

// profiles 全表可读（RLS 关闭）：user_id → CN，用于旧订单回查摄影师 CN。
async function loadProfilesCn() {
    const res = await store.profiles.list()
    if (res.error) return {}
    const map = {}
    ;(res.data || []).forEach(function (p) {
        if (p.user_id) map[String(p.user_id)] = p.cn || ''
    })
    return map
}

// ---------------- 我的 CN（profiles.cn，摄影师 / coser 通用） ----------------
async function loadMyCn(user) {
    const res = await store.profiles.list()
    if (res.error) return ''
    const mine = store.profileOf(res.data, user)
    return mine.length > 0 ? (mine[0].cn || '') : ''
}

async function saveMyCn(user, cn) {
    const res = await store.profiles.list()
    if (res.error) return res
    const mine = store.profileOf(res.data, user)
    if (mine.length === 0) return store.profiles.create({ role: '', cn: cn })
    return store.profiles.update(mine[0].id, { cn: cn })
}

// ---------------- 配置：须知 / 自定义问题 / 定金规则 ----------------
// 须知按创建身份（photographer / makeup）隔离：同一个人切换身份时互不相通。
// 旧数据没有 kind，一律归摄影师端。
function configKind(row) {
    const raw = parse(row && row.content, null)
    return (raw && typeof raw === 'object' && raw.kind) ? raw.kind : 'photographer'
}

function defaultConfig() {
    return {
        noticeText: '',
        noticeImages: [],
        extraQuestions: ['你希望的拍摄风格？'],
        customDepositMode: 'percent',
        customDepositValue: 50,
        // 自定义套餐方案名；空字符串恒为内置的「默认方案」，不存进这里。
        plans: [],
        // 内置默认方案的自定义显示名；只是个名字，套餐仍挂在 '' 上，改名不迁移数据。
        defaultPlanName: '',
    }
}

function decodeConfig(row) {
    if (!row) return defaultConfig()
    const raw = parse(row.content, null)
    if (raw && raw._v === V) {
        return {
            id: row.id,
            noticeText: raw.noticeText || defaultConfig().noticeText,
            noticeImages: Array.isArray(raw.noticeImages) ? raw.noticeImages : [],
            extraQuestions: Array.isArray(raw.extraQuestions) ? raw.extraQuestions : [],
            customDepositMode: raw.customDepositMode === 'fixed' ? 'fixed' : 'percent',
            customDepositValue: Number(raw.customDepositValue) || 50,
            plans: Array.isArray(raw.plans) ? raw.plans.filter(function (x) { return !!x }) : [],
            defaultPlanName: String(raw.defaultPlanName || ''),
        }
    }
    let images = []
    try { images = JSON.parse(row.images || '[]') } catch (e) { images = [] }
    return Object.assign(defaultConfig(), { id: row.id, noticeText: row.content || '', noticeImages: images })
}

// ownerId 为空时读「当前服务方自己」的配置（按 kind 区分摄影师 / 化妆师）；指定时按场次归属读取。
// 严格按 kind 命中：找不到就返回干净默认值，绝不回退读取别的身份的配置行
//（旧代码有「找不到就取第一行的兼容回退」，会把摄影师的须知 / 自定义问题带到化妆师端，
//  再被保存成一条新的化妆师配置，看起来就像两个身份互通了）。
async function loadConfig(user, ownerId, kind) {
    const want = kind || 'photographer'
    const res = await store.notices.list()
    if (res.error) return defaultConfig()
    const rows = res.data || []
    const rowsOfOwner = ownerId
        ? rows.filter(function (r) { return String(r.owner_id) === String(ownerId) })
        : store.ownedBy(rows, user)
    const row = rowsOfOwner.filter(function (r) { return configKind(r) === want })[0] || null
    return decodeConfig(row)
}

// 只服务方身份能写自己的配置；coser 端（kind 为空）直接拒绝，避免污染服务方数据。
async function saveConfig(user, cfg, kind) {
    if (!kind) return { error: null }
    const res = await store.notices.list()
    const mine = res.error ? [] : store.ownedBy(res.data || [], user)
    const payload = {
        content: JSON.stringify({
            _v: V,
            kind: kind,
            noticeText: cfg.noticeText,
            noticeImages: cfg.noticeImages || [],
            extraQuestions: cfg.extraQuestions || [],
            customDepositMode: cfg.customDepositMode,
            customDepositValue: cfg.customDepositValue,
            plans: cfg.plans || [],
            defaultPlanName: cfg.defaultPlanName || '',
        }),
        images: '[]',
    }
    // 按 kind 命中对应身份的配置行更新；没有就新建，避免摄影师保存覆盖化妆师的须知。
    const target = mine.filter(function (r) { return configKind(r) === kind })[0]
    if (target) return store.notices.update(target.id, payload)
    return store.notices.create(payload)
}

// ---------------- 套餐（类型 + 每类张数选项 + 所属方案，存 description 的 JSON） ----------------
// 套餐按「创建身份 kind」+「套餐方案 plan」两级隔离：
//   kind = photographer / makeup；plan = '' 表示内置「默认方案」，其余为自定义方案名。
// 一个方案就是一组套餐，可被多个场次复用；旧数据没有 plan，一律归默认方案。
function packageDescription(kind, counts, plan) {
    return JSON.stringify({
        _v: V,
        kind: kind || 'photographer',
        plan: plan || '',
        counts: (counts || []).filter(function (c) { return Number(c.count) > 0 })
            .map(function (c) { return { count: Number(c.count), price: Number(c.price) || 0 } }),
    })
}

function decodePackage(p) {
    const raw = parse(p.description, [])
    let kind = ''
    let plan = ''
    let list = []
    if (Array.isArray(raw)) {
        list = raw
    } else if (raw && typeof raw === 'object') {
        kind = raw.kind || ''
        plan = raw.plan || ''
        list = Array.isArray(raw.counts) ? raw.counts : []
    }
    list = list.filter(function (c) { return Number(c.count) > 0 })
        .map(function (c) { return { count: Number(c.count), price: Number(c.price) || 0 } })
    return {
        id: p.id,
        name: p.name || '',
        price: list.length ? list[0].price : (Number(p.price) || 0),
        counts: list,
        kind: kind || 'photographer',
        plan: plan || '',
        ownerId: p.owner_id,
    }
}

// plan 不传（undefined）时返回该身份的全部套餐；传了则只返回该方案（'' = 默认方案）。
async function loadPackages(user, ownerId, kind, plan) {
    const res = await store.packages.list()
    if (res.error) return []
    const all = res.data || []
    let rows
    if (ownerId) {
        rows = all.filter(function (p) { return String(p.owner_id) === String(ownerId) })
    } else {
        // 只返回自己的套餐：删光后回退到全表会把别人的套餐「冒」出来。
        rows = store.ownedBy(all, user)
    }
    let mapped = rows.map(decodePackage)
    if (kind) mapped = mapped.filter(function (p) { return p.kind === kind })
    if (plan !== undefined) mapped = mapped.filter(function (p) { return p.plan === (plan || '') })
    return mapped
}

async function savePackageType(name, kind, plan) {
    return store.packages.create({ name: name, price: 0, description: packageDescription(kind, [], plan) })
}

// 更新张数选项时要把原方案名一起写回，否则套餐会掉回默认方案。
async function savePackageCounts(id, counts, kind, plan) {
    return store.packages.update(id, {
        description: packageDescription(kind, counts, plan),
        price: (counts || []).filter(function (c) { return Number(c.count) > 0 }).length
            ? Number(counts.filter(function (c) { return Number(c.count) > 0 })[0].price) || 0
            : 0,
    })
}

// 化妆师套餐不带张数，直接一个价格（只写 price，不动 description 里的方案归属）。
async function savePackagePrice(id, price) {
    return store.packages.update(id, { price: Number(price) || 0 })
}

// 改套餐类型名：只改 packages.name，方案归属 / 张数 / 价格都留在 description 里不动。
async function renamePackageType(id, name) {
    return store.packages.update(id, { name: String(name || '').trim() })
}

async function deletePackageRow(id) {
    return store.packages.remove(id)
}

// coser 进入某场次预约前，按该场次归属 + 身份 + 该场次应用的方案读取须知 / 问题 / 定金 / 套餐。
async function loadOwnerData(ownerId, kind, plan) {
    const want = kind || 'photographer'
    const [config, packages, cnMap] = await Promise.all([
        loadConfig(null, ownerId, want),
        loadPackages(null, ownerId, want, plan || ''),
        loadProfilesCn(),
    ])
    return {
        config: config, packages: packages,
        photographerCn: cnMap[String(ownerId)] || '',
        providerLabel: want === 'makeup' ? '化妆师' : '摄影师',
    }
}

async function savePackage(name, price, kind, plan) {
    return store.packages.create({ name: name, price: price, description: packageDescription(kind, [], plan) })
}

// 删除自定义方案：清掉该方案下的套餐，并把应用了该方案的场次回退到默认方案，
// 避免 Coser 扫码后看到一套已经被删空的套餐。
async function deletePlanPackages(ownerId, kind, plan) {
    if (!plan) return { error: null }
    const [pkgRes, evtRes] = await Promise.all([store.packages.list(), store.events.list()])
    if (pkgRes.error) return pkgRes
    const pkgRows = (pkgRes.data || []).filter(function (p) { return String(p.owner_id) === String(ownerId) })
        .map(decodePackage)
        .filter(function (p) { return p.kind === kind && p.plan === plan })
    for (let i = 0; i < pkgRows.length; i += 1) {
        const r = await store.packages.remove(pkgRows[i].id)
        if (r.error) return r
    }
    if (!evtRes.error) {
        const evtRows = (evtRes.data || []).filter(function (e) { return String(e.owner_id) === String(ownerId) })
            .map(decodeSession)
            .filter(function (s) { return s.kind === kind && s.plan === plan })
        for (let i = 0; i < evtRows.length; i += 1) {
            const s = Object.assign({}, evtRows[i], { plan: '' })
            const r = await store.events.update(s.id, encodeSession(s))
            if (r.error) return r
        }
    }
    return { error: null }
}

// 编辑方案名：方案名同时存在于配置清单、套餐 description 和应用该方案的场次里，
// 三处必须一起更新，否则改名后套餐会「掉回默认方案」、Coser 扫码看到空套餐。
// from '' 代表内置默认方案，同样可以编辑成自定义名（原默认方案的套餐 / 场次一起迁移）。
async function renamePlan(ownerId, kind, from, to) {
    if (!to || from === to) return { error: null }
    const [pkgRes, evtRes] = await Promise.all([store.packages.list(), store.events.list()])
    if (pkgRes.error) return pkgRes
    const pkgRows = (pkgRes.data || []).filter(function (p) { return String(p.owner_id) === String(ownerId) })
        .map(decodePackage)
        .filter(function (p) { return p.kind === kind && p.plan === from })
    for (let i = 0; i < pkgRows.length; i += 1) {
        const p = pkgRows[i]
        const r = await store.packages.update(p.id, { description: packageDescription(p.kind, p.counts, to) })
        if (r.error) return r
    }
    if (!evtRes.error) {
        const evtRows = (evtRes.data || []).filter(function (e) { return String(e.owner_id) === String(ownerId) })
            .map(decodeSession)
            .filter(function (s) { return s.kind === kind && s.plan === from })
        for (let i = 0; i < evtRows.length; i += 1) {
            const s = Object.assign({}, evtRows[i], { plan: to })
            const r = await store.events.update(s.id, encodeSession(s))
            if (r.error) return r
        }
    }
    return { error: null }
}

// ---------------- 一次性加载 ----------------
// kind 为当前身份（photographer / makeup / ''）：服务方的套餐与须知按身份隔离加载。
// 服务方加载该身份全部套餐（页面再按当前方案过滤，切换方案不必重新请求）；
// coser 端不加载服务方自己的套餐 / 配置，只在 findCode 里按场次方案读取。
async function loadAll(user, kind) {
    const [sessionsRes, ordersRes, packagesRes, configRes, myCn, profilesCnMap] = await Promise.all([
        loadSessions(),
        loadOrders(),
        kind ? loadPackages(user, '', kind) : Promise.resolve([]),
        kind ? loadConfig(user, '', kind) : Promise.resolve(defaultConfig()),
        loadMyCn(user),
        loadProfilesCn(),
    ])
    return {
        sessions: sessionsRes.rows,
        orders: ordersRes.rows,
        packages: packagesRes,
        config: configRes,
        myCn: myCn,
        profilesCnMap: profilesCnMap,
        error: sessionsRes.error || ordersRes.error || null,
    }
}

module.exports = {
    loadAll, loadSessions, saveSession, deleteSession, loadOrders, createOrder, setOrderStatus, cancelOrder,
    upsertManualOrder, removeManualOrder, removeAnyCancelledOrder,
    loadConfig, saveConfig, loadPackages, loadOwnerData, loadMyCn, saveMyCn,
    savePackageType, savePackageCounts, deletePackageRow, savePackage, savePackagePrice, renamePackageType, deletePlanPackages, renamePlan,
    priceOf, defaultConfig,
}
