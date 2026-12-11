// JING 原型 UI + 云端数据层。业务数据全部读写云数据库（events/orders/packages/notices/profiles），
// 本地不持久化任何业务数据；page / 表单草稿等仅是当前会话内的 UI 状态。
const store = require('../../utils/store')
const auth = require('../../utils/auth')
const cloud = require('../../utils/app-cloud')
const exporter = require('../../utils/schedule-export')

// 兼容旧数据：字符串问题 → 填空题对象
function normQuestions(list) {
    return (list || []).map(function (q) {
        // 旧数据是纯字符串问题，没有必填标记，默认视为选填，避免突然拦住 Coser 提交。
        if (typeof q === 'string') return { text: q, type: 'text', options: [], image: '', required: false }
        return {
            text: q.text || '',
            type: q.type === 'choice' ? 'choice' : 'text',
            options: Array.isArray(q.options) ? q.options : [],
            image: q.image || '',
            required: !!q.required,
        }
    }).filter(function (q) { return q.text })
}

// 订单答案解析：新格式 [{q,a}] 或旧格式 {题目: 答案}
function parseAnswers(raw) {
    let v = raw
    if (typeof raw === 'string') {
        try { v = JSON.parse(raw) } catch (e) { return [] }
    }
    if (Array.isArray(v)) {
        return v.map(function (x) { return { q: x.q || x.question || '', a: String(x.a || x.answer || '') } })
            .filter(function (x) { return x.q })
    }
    if (v && typeof v === 'object') {
        return Object.keys(v).map(function (k) { return { q: k, a: String(v[k]) } })
    }
    return []
}

// 三层身份：identity（具体身份）→ group（权限组）→ cloudRole（云端 profiles.role）。
// 化妆师与摄影师共用 group='photo'，因此自动继承摄影端全部页面与权限，无需逐个判断改写。
const ROLE_META = {
    photo: { label: '摄影师', icon: 'ico-camera', cloud: 'photographer', group: 'photo' },
    mua: { label: '化妆师', icon: 'ico-brush', cloud: 'makeup', group: 'photo' },
    coser: { label: 'Coser', icon: 'ico-user-a', cloud: 'coser', group: 'coser' },
}

function identityOfCloud(cloudRole) {
    if (cloudRole === 'photographer') return 'photo'
    if (cloudRole === 'makeup') return 'mua'
    if (cloudRole === 'coser') return 'coser'
    return ''
}

// 场次 / 订单 / 套餐 / 须知都带创建身份标记：同一账号切换摄影师与化妆师时互不相通。
function kindOfIdentity(identity) {
    if (identity === 'mua') return 'makeup'
    if (identity === 'photo') return 'photographer'
    return ''
}

// 人数快捷标签：单=单人、双=双人、三/四/五… 自由组合，覆盖 3 人 / 4 人等场景。
const COUNT_TOKENS = ['单', '双', '三', '四', '五']

function defaultState() {
    const cfg = cloud.defaultConfig()
    return {
        role: '', identity: '', roleLabel: '', roleIcon: 'ico-user-a',
        providerLabel: '摄影师',
        page: 'identity',
        pageStack: [],
        bootError: '',
        loading: true,
        consent: false,
        qAnswers: [],
        packageName: '普修',
        sessionEdit: -1,
        selectedSession: 0,
        currentOrderSession: 0,
        currentCoserId: '',
        customDepositMode: cfg.customDepositMode,
        customDepositValue: cfg.customDepositValue,
        slotChoice: '10:20—10:50',
        extraQuestions: cfg.extraQuestions,
        noticeText: cfg.noticeText,
        noticeImages: cfg.noticeImages,
        paidStates: [], balanceStates: [],
        orderRecords: [],
        sessions: [],
        packagesCloud: [],
        activeScheduleDate: '',
        editingSlot: -1,
        // 表单草稿（仅内存）
        formName: '', formStart: '', formEnd: '', formPlace: '', formNote: '',
        copyScheduleFrom: '', // 新建场次时选中的排期模板场次 id（空 = 不复制）
        codeInput: '', cnInput: '', characterInput: '',
        slotStart: '', slotEnd: '', slotCn: '', slotCharacter: '',
        // 排期表一行 = 一单：定金 / 尾款（线下客人补录用）
        slotDeposit: '', slotBalance: '',
        pkgNameInput: '', pkgPriceInput: '', questionInput: '',
        newQType: 'text', newQRequired: false, newQOptions: [], newQOptionInput: '', questionImage: '',
        qEditIndex: -1, // >=0 表示正在编辑第几道自定义问题，-1 为新增
        countChoice: '',
        // 化妆师场次的「妆面 / 需求」自由文本（摄影师场次用 countChoice 选服务方设定的张数）。
        // slotCountNote 是服务方在排期表那一行自己填的构成，两者互不干扰。
        slotCountNote: '',
        customCountInput: '',
        // 套餐方案：自定义方案名按身份隔离存云端；'' 恒为内置默认方案（显示名可改，不迁移数据）。
        plansCloud: [], activePlan: '', formPlan: '', planInput: '', planTarget: '', defaultPlanName: '',
        // 排期页点「调整套餐」时记下场次下标；方案名就地编辑的临时状态
        planSessionIndex: -1, planEditing: false, planEditValue: '', planEditName: '',
        // 方案行左滑露出的删除按钮：记录当前左滑的行下标，-1 表示全部收起
        planSwipeIndex: -1,
        optCountInput: '', optPriceInput: '', optEditPi: -1, optEditCi: -1,
        // 套餐类型名就地编辑：记录正在改名的行下标与临时名称
        pkgNameEditPi: -1, pkgNameEditValue: '',
        paidToggle: false, balanceToggle: false,
        myCn: '', cnDraft: '', photographerCnMap: {}, photographerCn: '', historyOpen: false, sessionHistoryOpen: false,
        bookingKind: '',
        cancelRefund: true, cancelAmountInput: '', cancelIncomePreview: '0.00',
        // 弹层 / 提示
        sheetShow: false, sheetType: '', sheetIndex: 0, sheetTitle: '',
        toastShow: false, toastText: '',
        // 派生
        tabActive: '', showBack: false, showTabbar: false,
        navTopPx: 88,
        // 主滚动容器位置：排期表增删行后全量 setData 会让 scroll-view 回到顶部，
        // 记住位置并在操作后恢复，避免长表格每次都从头滑起。
        viewportScrollTop: 0,
        dates: [], slots: [], copyDayOptions: [], dateShort: '', dateRange: '',
        sessionName: '', sessionPlace: '',
        sessionOrders: [], incomeTotal: '0.00',
        activeOrderGroups: [], historyOrderGroups: [], activeMyGroups: [], historyMyGroups: [],
        orderDayTabs: [], currentOrderDay: 0, activeDayGroups: [], historyDayGroups: [],
        myOrders: [], detailOrder: null, recentBookings: [],
        swipeOrderId: '',
        providerSwipeId: '', // 服务方场次订单页当前左滑展开的订单 id
        totalText: '0', depositText: '0.00', depositLabel: '总价 50%',
        bookingQuestionRows: [], packageRows: [],
        countLabel: '', countOptions: [],
        sessionCards: [], orderSessionCards: [], mySessionCards: [],
        orderSessionName: '', orderSessionRange: '', orderSessionCode: '',
        availableSlots: [],
    }
}

function dateList(s) {
    const a = String((s && s.startDate) || '2026-06-15').split('-').map(Number)
    const b = String((s && s.endDate) || (s && s.startDate) || '2026-06-15').split('-').map(Number)
    const dates = []
    const d = new Date(a[0], a[1] - 1, a[2])
    const end = new Date(b[0], b[1] - 1, b[2])
    for (; d <= end; d.setDate(d.getDate() + 1)) {
        dates.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
    }
    return dates
}

// 新建场次复制已有排期：按 DAY 序号映射到新场次的每一天（DAY1→DAY1、DAY2→DAY2…）。
// 只复制时间段，CN / 妆面 / 金额 / 订单绑定一律清空，避免把别的场次客人信息带过去。
function copiedSchedules(src, startDate, endDate) {
    const fromDays = dateList(src)
    const toDays = dateList({ startDate: startDate, endDate: endDate })
    const result = {}
    toDays.forEach(function (day, i) {
        const fromDay = fromDays[i]
        const rows = fromDay ? ((src.daySchedules || {})[fromDay] || []) : []
        result[day] = rows.map(function (slot) {
            return {
                start: slot.start, end: slot.end,
                cn: '', character: '', countNote: '', deposit: '', balance: '', orderId: '',
                // 复制出的格子标记为已清空，禁止 decorateSlot 用旧订单回填客人信息。
                _cnTouched: true, _characterTouched: true, _countNoteTouched: true,
                _depositTouched: true, _balanceTouched: true,
            }
        })
    })
    return result
}

// 不是今年的漫展要标出年份：2027年1月1日；今年内保持「6月15日」。
function dateLabel(d, year) {
    const p = String(d || '').split('-').map(Number)
    if (p.length < 3 || !p[0]) return String(d || '')
    return (p[0] !== year ? p[0] + '年' : '') + p[1] + '月' + p[2] + '日'
}

function shortDate(d) {
    return dateLabel(d, new Date().getFullYear())
}

function displayDateRange(s) {
    const dates = dateList(s)
    if (!dates.length) return ''
    const year = new Date().getFullYear()
    const first = dates[0].split('-').map(Number)
    const last = dates[dates.length - 1].split('-').map(Number)
    const a = dateLabel(dates[0], year)
    if (dates.length === 1) return a
    if (first[0] === last[0] && first[1] === last[1]) return a + '—' + last[2] + '日'
    return a + '—' + dateLabel(dates[dates.length - 1], year)
}

// Coser 订单卡片直接显示「预约的是第几天 + 当天日期」：
// 多日场次写 DAY1 · 11月27日，单日场次只写日期；旧订单没有 day 时回退到整个场次区间。
function bookingDayText(o, sessions) {
    const s = (sessions || []).filter(function (x) { return String(x.id) === String(o.sessionId) })[0]
    if (!s) return ''
    const dates = dateList(s)
    const day = String(o.day || '')
    const di = dates.indexOf(day)
    if (dates.length <= 1) return shortDate(day || dates[0] || '')
    if (di < 0) return displayDateRange(s)
    return 'DAY' + (di + 1) + ' · ' + shortDate(dates[di])
}

function money(n) {
    const v = Number(n)
    if (!Number.isFinite(v)) return '0.00'
    return v.toFixed(2)
}

// 取消前已收：尾款已确认 = 总价；否则视为已收定金（跑单不退还即收下定金）。
function receivedBeforeCancel(o) {
    const total = Number(o.amount) || 0
    const deposit = Number(o.deposit) || 0
    return o.balancePaid ? total : deposit
}

// 实际收入按确认进度累加：待确认定金 0 → 确认定金 +定金 → 确认尾款 +尾款（累计=总价）。
// 取消订单：收入 = 取消前已收 − 退还金额；不退还定金即定金照收，不再直接归零。
function orderIncome(o) {
    const total = Number(o.amount) || 0
    const deposit = Number(o.deposit) || 0
    if (o.cancelled) {
        const info = o.cancelInfo || {}
        const base = (info.received === null || info.received === undefined)
            ? deposit : (Number(info.received) || 0)
        const refund = info.refund ? (Number(info.amount) || 0) : 0
        return Math.max(0, base - refund)
    }
    if (o.balancePaid) return total
    if (o.paid) return deposit
    return 0
}

// 拍摄时间排序键：解析「10:20—10:50」的起始分钟。
function timeMinutes(t) {
    const m = String(t || '').match(/(\d{1,2}):(\d{2})/)
    return m ? (Number(m[1]) * 60 + Number(m[2])) : 9999
}

// 多天场次订单按 DAY1 / DAY2 分组，组内按当天拍摄时间升序；单天场次不显示分组标题。
function buildOrderGroups(orders, session) {
    const dates = dateList(session)
    const multi = dates.length > 1
    const buckets = {}
    orders.forEach(function (o) {
        let di = dates.indexOf(String(o.day || ''))
        if (di < 0) di = 0
        if (!buckets[di]) buckets[di] = []
        buckets[di].push(o)
    })
    return Object.keys(buckets).map(Number).sort(function (a, b) { return a - b }).map(function (di) {
        return {
            key: 'day' + di,
            label: multi ? 'DAY' + (di + 1) + ' · ' + shortDate(dates[di]) : '',
            orders: buckets[di].slice().sort(function (a, b) { return timeMinutes(a.time) - timeMinutes(b.time) }),
        }
    })
}

// 旧订单没有摄影师 CN 快照时，按 photographer_id 回查 profiles.cn。
function withPhotographerCn(o, cnMap) {
    return Object.assign({}, o, {
        photographerCn: o.photographerCn || (cnMap && cnMap[String(o.photographerId)]) || '',
    })
}

// 订单状态：已取消 / 已付全款 / 已确认定金 / 待确认定金
// 确认定金后显示已收定金；定金与尾款都确认后直接显示「已付全款」+ 全款总价。
// Coser 端订单带服务类型标签：拍摄 / 化妆（remark 快照，旧数据按服务方标签回退）。
function decorateOrder(o) {
    const cancelled = !!o.cancelled
    const balancePaid = !!o.balancePaid
    const paid = !!o.paid
    const total = Number(o.amount) || 0
    const deposit = Number(o.deposit) || 0
    let statusText = '待确认定金'
    let statusClass = 'pending'
    if (balancePaid) { statusText = '已付全款（¥' + money(total) + '）'; statusClass = 'balance' }
    else if (paid) { statusText = '已确认定金（¥' + money(deposit) + '）'; statusClass = 'paid' }
    let cancelText = ''
    if (cancelled) {
        statusText = '已取消'
        statusClass = 'cancelled'
        cancelText = o.cancelInfo
            ? (o.cancelInfo.refund ? '已取消 · 退还定金 ¥' + money(o.cancelInfo.amount) : '已取消 · 不退还定金')
            : '已取消'
    }
    const income = orderIncome(o)
    const isMakeup = (o.serviceType || (o.providerLabel === '化妆师' ? 'makeup' : '')) === 'makeup'
    return Object.assign({}, o, {
        cancelled: cancelled,
        balancePaid: balancePaid,
        paid: paid,
        statusText: statusText,
        statusClass: statusClass,
        cancelText: cancelText,
        amountText: money(o.amount),
        income: income,
        incomeText: money(income),
        serviceText: isMakeup ? '化妆订单' : '拍摄订单',
        serviceShort: isMakeup ? '化妆' : '拍摄',
        serviceClass: isMakeup ? 'makeup' : 'photo',
    })
}

// 排期行自动合并订单：CN / 角色名 / 张数(妆面) / 定金 / 尾款。
// 金额只出现在摄影端的排期页与导出图片中，coser 档期预览不展示。
// 化妆师端第 4 列是「妆面」（复用 countNote 字段），placeholder 随身份变化。
function decorateSlot(slot, orders, sessionId, isMua, day) {
    const time = slot.start + '—' + slot.end
    const list = orders || []
    // 线下补录的行绑定了 orderId，优先精确命中自己那条订单，避免同时间段多单串金额。
    const byId = slot.orderId
        ? list.filter(function (o) { return String(o.id) === String(slot.orderId) })[0]
        : null
    const match = byId || list.filter(function (o) {
        if (o.cancelled) return false
        if (String(o.sessionId) !== String(sessionId) || String(o.time) !== time) return false
        // 多日场次必须按日期区分：否则跨日期复制后，新日期的空行会按相同时间段
        // 匹配到另一天的订单，把 CN / 妆面 / 金额等客人信息带回来。
        const od = String(o.day || '')
        if (day && od && od !== day) return false
        return true
    })[0]
    const pkg = match ? String(match.package || '') : ''
    const bits = pkg.split(' · ')
    const count = bits.length > 1 ? bits[bits.length - 1] : ''
    // 套餐类型名：订单 package_name 去掉末尾的「 · 张数」后缀，如「调色单人 · 4图」→「调色单人」。
    const pkgTypeName = bits.length > 1 ? bits.slice(0, bits.length - 1).join(' · ').trim() : ''
    const total = match ? (Number(match.amount) || 0) : 0
    const deposit = match ? (Number(match.deposit) || 0) : 0
    // 张数列优先摄影师在排期行手填的构成，其次 Coser 预约时填的构成，最后回退套餐「N图」。
    const manual = String(slot.countNote || '').trim()
    const fromOrder = match ? String(match.countDetail || '').trim() : ''
    const rawCount = fromOrder || count
    // 摄影端自动带出「套餐类型名＋张数」（如「调色单人4图」），化妆师端仍只显示妆面原文；
    // 线下补录的订单本身已由摄影师填好构成（package 以「线下录入」开头），不再拼接，避免重复。
    let autoCount = rawCount
    if (!isMua && match && rawCount && pkgTypeName && pkg.indexOf('线下录入') < 0
        && fromOrder.indexOf(pkgTypeName) < 0) {
        autoCount = pkgTypeName + rawCount
    }
    const countText = manual || (match ? (autoCount || '—') : '')
    const autoCn = match ? String(match.cn || '') : ''
    const autoCharacter = match ? String(match.character || '') : ''
    const autoDeposit = match ? (deposit || '') : ''
    const autoBalance = match ? (Math.max(0, total - deposit) || '') : ''
    const has = function (v) { return v !== undefined && v !== null && String(v) !== '' }
    // 用户手动清空过某一格时，即便订单自动带出了值也要保持为空，否则输入框会被"弹回"原值，
    // 看起来就是「改不掉、删不掉」。标记随 daySchedules 一起存云端，下次进入依然生效。
    const touched = function (field) { return !!slot['_' + field + 'Touched'] }
    return {
        start: slot.start,
        end: slot.end,
        // Coser 端档期预览也读这个 cn 判断空位：服务方清空整行后必须保持空，
        // 不能因为旧订单还在就把 CN 回显成「已预约」。
        cn: touched('cn') ? String(slot.cn || '') : (slot.cn || (match ? match.cn : '') || ''),
        character: touched('character') ? String(slot.character || '') : (slot.character || (match ? match.character : '') || ''),
        countText: countText,
        depositText: match ? '¥' + money(deposit) : '',
        balanceText: match ? '¥' + money(Math.max(0, total - deposit)) : '',
        // 可编辑表格：已预约 / 已填写的信息直接以黑字显示在输入框里，仍可修改；
        // 点「保存排期并同步订单」时，没改动的行不会因为只有自动带出的值而被误建单
        //（保存逻辑按手填内容判断，且会优先绑定该时段已有订单做更新）。
        cnInput: touched('cn') ? String(slot.cn || '') : (has(slot.cn) ? String(slot.cn) : autoCn),
        characterInput: touched('character') ? String(slot.character || '') : (has(slot.character) ? String(slot.character) : autoCharacter),
        countInput: touched('countNote') ? String(slot.countNote || '') : (has(slot.countNote) ? String(slot.countNote) : (autoCount || '')),
        depositInput: touched('deposit') ? String(slot.deposit || '') : (has(slot.deposit) ? String(slot.deposit) : (autoDeposit !== '' ? String(autoDeposit) : '')),
        balanceInput: touched('balance') ? String(slot.balance || '') : (has(slot.balance) ? String(slot.balance) : (autoBalance !== '' ? String(autoBalance) : '')),
        cnPlaceholder: '填写 CN',
        characterPlaceholder: '角色名',
        countPlaceholder: isMua ? '什么妆' : '几单几双',
        depositPlaceholder: '定金',
        balancePlaceholder: '尾款',
    }
}

// 设备当前日期（YYYY-MM-DD）
function todayStr() {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function isHistorySession(s, today) {
    const end = (s && (s.endDate || s.startDate)) || ''
    return !!end && String(end).slice(0, 10) < today
}

// 订单归属场次的结束日期已过 → 归入历史订单
function isHistoryOrder(o, sessions, today) {
    const s = (sessions || []).filter(function (x) {
        return String(x.id) === String(o.sessionId)
    })[0]
    return s ? isHistorySession(s, today) : false
}

// 订单归属场次的结束日期；首页「最近预约」据此筛选未发生场次与近 7 天历史订单
function orderSessionEnd(o, sessions) {
    const s = (sessions || []).filter(function (x) {
        return String(x.id) === String(o.sessionId)
    })[0]
    return s ? String((s.endDate || s.startDate || '').slice(0, 10)) : ''
}

// 以今天为基准往前推 days 天，返回 YYYY-MM-DD（设备日期）
function daysBefore(today, days) {
    const p = String(today || '').split('-').map(Number)
    if (p.length < 3 || !p[0]) return ''
    const d = new Date(p[0], p[1] - 1, p[2])
    d.setDate(d.getDate() - days)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function scheduleFor(d, sessionIndex, day) {
    const s = d.sessions[sessionIndex] || d.sessions[0]
    if (!s) return []
    if (!s.daySchedules) s.daySchedules = {}
    if (!s.daySchedules[day]) s.daySchedules[day] = []
    return s.daySchedules[day]
}

function ordersForSession(d, sessionIndex) {
    const sid = d.sessions[sessionIndex] && d.sessions[sessionIndex].id
    return d.orderRecords.map(function (r, i) { return Object.assign({}, r, { index: i }) })
        .filter(function (r) { return String(r.sessionId) === String(sid) })
}

Page({
    data: defaultState(),

    async onLoad(options) {
        this.computeNavTop()
        this.pendingCode = String((options && options.code) || '').trim().toUpperCase()
        const app = getApp()
        const user = await app.readyPromise
        if (!user) {
            this.setData({ loading: false, bootError: '微信身份获取失败，请检查网络后重试' })
            return
        }
        await this.init(user)
    },

    // 自定义导航：按系统状态栏 + 胶囊按钮位置给内容留出顶部空间，
    // 否则标题被状态栏挡住、返回胶囊顶到最上面点不到。
    computeNavTop() {
        let top = 88
        try {
            const rect = wx.getMenuButtonBoundingClientRect()
            if (rect && rect.bottom) top = rect.bottom + 8
        } catch (e) {}
        this.setData({ navTopPx: top })
    },

    async retryBoot() {
        this.setData({ loading: true, bootError: '' })
        const app = getApp()
        const user = await app.retryBootstrap()
        if (!user) {
            this.setData({ loading: false, bootError: '微信身份获取失败，请检查网络后重试' })
            return
        }
        await this.init(user)
    },

    async init(user) {
        this.user = user
        // 身份尚未确定前，任何防抖写入都不应该落地
        clearTimeout(this._configTimer)
        this.setData({ loading: true, bootError: '' })
        const uid = auth.userId(user)
        // 身份存云端 profiles，不读本地缓存。
        const pRes = await store.profiles.list()
        let identity = ''
        if (!pRes.error) {
            const mine = store.profileOf(pRes.data, user)
            if (mine.length > 0) identity = identityOfCloud(mine[0].role)
        }
        const meta = ROLE_META[identity] || null
        const role = meta ? meta.group : ''
        if (meta) getApp().setRole(meta.cloud)
        // 归属信息要先就位，loadAll 才能按身份圈定场次 / 订单。
        this.update({
            currentCoserId: uid,
            identity: identity,
            role: role,
            roleLabel: meta ? meta.label : '',
            roleIcon: meta ? meta.icon : 'ico-user-a',
        })
        await this.loadAll()
        this.update({
            page: role === 'photo' ? 'home' : (role === 'coser' ? 'coserHome' : 'identity'),
            loading: false,
        })
        // 分享链接 / 扫码带入的开单码：coser 自动查询
        if (this.pendingCode && role === 'coser') {
            this.update({ codeInput: this.pendingCode })
            this.pendingCode = ''
            this.findCode()
        }
    },

    // 当前身份标记：摄影师 / 化妆师（coser 为空）。场次、订单、套餐、须知都按它隔离。
    kindOf() {
        return kindOfIdentity(this.data.identity)
    },

    // 数据圈定：RLS 关闭、全表可读，服务端不做隔离，这里按归属在客户端圈定。
    // 服务方（摄影师 / 化妆师）只看到自己创建、且身份匹配的场次与这些场次的订单：
    // 场次带创建身份标记（kind），同一账号下摄影师与化妆师的场次与订单互不相通。
    // Coser 端不过滤：按开单码查找需要全量场次，自己的订单在展示层按归属筛选。
    scopedData(sessions, orders) {
        const d = this.data
        sessions = sessions || []
        orders = orders || []
        if (d.role !== 'photo' || !d.currentCoserId) return { sessions: sessions, orders: orders }
        const myKind = this.kindOf()
        const ss = sessions.filter(function (s) {
            if (String(s.ownerId) !== String(d.currentCoserId)) return false
            return s.kind === myKind
        })
        const ids = {}
        ss.forEach(function (s) { ids[String(s.id)] = true })
        const oo = orders.filter(function (o) { return ids[String(o.sessionId)] })
        return { sessions: ss, orders: oo }
    },

    async loadAll() {
        const res = await cloud.loadAll(this.user, this.kindOf())
        if (res.error) {
            this.toast('云端数据加载失败，请重试')
            return
        }
        const cfg = res.config
        const sc = this.scopedData(res.sessions, res.orders)
        this.update({
            sessions: sc.sessions,
            orderRecords: sc.orders,
            packagesCloud: res.packages,
            myCn: res.myCn || '',
            photographerCnMap: res.profilesCnMap || {},
            noticeText: cfg.noticeText,
            noticeImages: cfg.noticeImages || [],
            extraQuestions: normQuestions(cfg.extraQuestions),
            customDepositMode: cfg.customDepositMode,
            customDepositValue: cfg.customDepositValue,
            plansCloud: cfg.plans || [],
            defaultPlanName: cfg.defaultPlanName || '',
            // 切换身份后回到默认方案；Coser 端由 findCode 按场次方案覆盖
            activePlan: '',
        })
    },

    // 会话内答案与题目一一对应
    setAnswer(i, value) {
        const list = this.data.qAnswers.slice()
        list[i] = value
        this.update({ qAnswers: list })
    },

    // 统一更新：先合并字段，再计算派生字段，一次性 setData。不写本地存储。
    update(patch) {
        Object.assign(this.data, patch || {})
        const derived = this.derive()
        Object.assign(this.data, derived)
        this.setData(Object.assign({}, patch || {}, derived))
    },
    // 记录主滚动容器位置。scroll-view 的 bindscroll 在用户滑动时持续回调，
    // 只更新实例字段不触发 setData，避免滑动时反复渲染。
    onViewportScroll(e) {
        this._viewportScrollTop = e.detail.scrollTop || 0
    },
    // 排期表增删行后恢复滚动位置：setData 会把 scroll-view 顶回 0，这里异步写回记住的位置。
    restoreViewportScroll() {
        const top = typeof this._viewportScrollTop === 'number' ? this._viewportScrollTop : 0
        this.setData({ viewportScrollTop: top })
        // scroll-view 只有 scroll-top 值发生变化才会滚动；同值再写一次确保回到原位。
        this.setData({ viewportScrollTop: top + 0.01 })
        setTimeout(() => this.setData({ viewportScrollTop: top }), 0)
    },

    derive() {
        const d = this.data
        const tabMap = {
            home: 'home', orders: 'orders', sessionOrders: 'orders',
            myOrders: 'orders', mySessionOrders: 'orders',
            coserHome: 'home', profile: 'profile',
        }
        const tabPages = ['home', 'orders', 'sessionOrders', 'myOrders', 'mySessionOrders', 'coserHome', 'profile']
        const tabActive = tabMap[d.page] || ''
        const showTabbar = tabPages.indexOf(d.page) >= 0
        // 一级页面（订单/我的）不显示返回
        const showBack = ['identity', 'home', 'coserHome', 'orders', 'myOrders', 'profile'].indexOf(d.page) < 0

        const s = d.sessions[d.selectedSession] || d.sessions[0] || {}
        const dates = dateList(s)
        let activeScheduleDate = d.activeScheduleDate
        if (dates.indexOf(activeScheduleDate) < 0) activeScheduleDate = dates[0] || ''
        const rawSlots = scheduleFor(d, d.selectedSession, activeScheduleDate)
        const isMua = d.identity === 'mua'
        const slots = rawSlots.map(function (slot) { return decorateSlot(slot, d.orderRecords, s.id, isMua, activeScheduleDate) })

        // coser 填完预约表提交后即出现在「我的订单」。
        // 收入 = 各订单实际到账（定金 / 尾款按确认累加，取消扣退还）；已过场次折叠进历史。
        const today = todayStr()
        const cnMap = d.photographerCnMap || {}
        const groupSession = d.sessions[d.currentOrderSession] || d.sessions[0] || {}
        const sessionOrders = ordersForSession(d, d.currentOrderSession)
            .map(function (o) { return withPhotographerCn(o, cnMap) })
            .map(decorateOrder)
            .map(function (o) {
                const ss = d.sessions.filter(function (x) { return String(x.id) === String(o.sessionId) })[0]
                return Object.assign({}, o, {
                    isHistory: isHistoryOrder(o, d.sessions, today),
                    sessionName: ss ? ss.name : (o.sessionName || ''),
                    sessionRange: ss ? displayDateRange(ss) : '',
                })
            })
        // 服务方左滑删除仅对「已取消 + 收入为 0」开放：与服务端 RLS 策略同一判定口径。
        const providerDeletable = function (o) {
            return !!o.cancelled && (Number(o.income) || 0) === 0
        }
        const activeSessionOrders = sessionOrders.filter(function (o) { return !o.isHistory })
            .map(function (o) { return Object.assign({}, o, { deletable: providerDeletable(o) }) })
        const historySessionOrders = sessionOrders.filter(function (o) { return o.isHistory })
            .map(function (o) { return Object.assign({}, o, { deletable: providerDeletable(o) }) })
        const incomeTotal = sessionOrders.reduce(function (sum, o) {
            return sum + (Number(o.income) || 0)
        }, 0)
        // Coser 的订单是全量归属筛选，不再局限于当前选中场次：跨场次预约也要出现在「我的订单」。
        const myOrders = d.orderRecords.map(function (r, i) { return Object.assign({}, r, { index: i }) })
            .filter(function (o) { return String(o.ownerId) === String(d.currentCoserId) })
            .map(function (o) { return withPhotographerCn(o, cnMap) })
            .map(decorateOrder)
            .map(function (o) {
                const ss = d.sessions.filter(function (x) { return String(x.id) === String(o.sessionId) })[0]
                return Object.assign({}, o, {
                    isHistory: isHistoryOrder(o, d.sessions, today),
                    sessionName: ss ? ss.name : (o.sessionName || ''),
                    sessionRange: ss ? displayDateRange(ss) : '',
                    bookingDayText: bookingDayText(o, d.sessions),
                })
            })
        const activeMyOrders = myOrders.filter(function (o) { return !o.isHistory })
        const historyMyOrders = myOrders.filter(function (o) { return o.isHistory })
        const activeOrderGroups = buildOrderGroups(activeSessionOrders, groupSession)
        const historyOrderGroups = buildOrderGroups(historySessionOrders, groupSession)
        // 多日场次：订单页用 DAY1 / DAY2 / DAY3 按钮切换日期，替代原来的纯文字分组标题。
        const orderDates = dateList(groupSession)
        const orderDayTabs = orderDates.length > 1 ? orderDates.map(function (d, i) {
            return { i: i, label: 'DAY' + (i + 1), date: shortDate(d) }
        }) : []
        let currentOrderDay = Number(d.currentOrderDay)
        if (!Number.isFinite(currentOrderDay) || currentOrderDay < 0 || currentOrderDay >= orderDates.length) currentOrderDay = 0
        const currentOrderDate = orderDates[currentOrderDay] || ''
        const inCurrentDay = function (o) {
            if (orderDates.length <= 1) return true
            return String(o.day || '') === currentOrderDate || (!o.day && currentOrderDay === 0)
        }
        const activeDayGroups = buildOrderGroups(activeSessionOrders.filter(inCurrentDay), groupSession)
        const historyDayGroups = buildOrderGroups(historySessionOrders.filter(inCurrentDay), groupSession)
        // 新「我的订单」页直接遍历 activeMyOrders / historyMyOrders（卡片顶部写漫展名）；
        // 分组派生保留给旧场次订单页，避免结构不兼容。
        const activeMyGroups = buildOrderGroups(activeMyOrders, groupSession)
        const historyMyGroups = buildOrderGroups(historyMyOrders, groupSession)

        // 套餐：只显示「当前方案」下的套餐。服务方在套餐管理页切换方案，
        // Coser 扫某场次码时按该场次应用的方案加载，所以两边都按 activePlan 过滤。
        // 删光套餐后就是空的，不再回退到示例套餐（否则删掉的会「冒回来」）。
        // 注意 i 必须保留在 packagesCloud 里的原始下标，编辑 / 删除套餐时才能命中正确行。
        const activePlan = d.activePlan || ''
        const allPkgs = d.packagesCloud || []
        const packageRows = []
        allPkgs.forEach(function (p, i) {
            if ((p.plan || '') !== activePlan) return
            const counts = Array.isArray(p.counts) ? p.counts : []
            packageRows.push({
                i: i, id: p.id, name: p.name, counts: counts,
                plan: p.plan || '',
                price: Number(p.price) || 0,
                priceText: money(p.price),
                countRows: counts.map(function (c, ci) {
                    return { ci: ci, count: c.count, label: c.count + '图', price: Number(c.price) || 0, priceText: money(c.price) }
                }),
            })
        })
        // 方案列表：内置默认方案（显示名可编辑，底层值恒为 ''）+ 该身份下的自定义方案。
        const defaultName = d.defaultPlanName || '默认方案'
        const planOptions = [{ i: 0, value: '', name: defaultName }].concat((d.plansCloud || []).map(function (n, i) {
            return { i: i + 1, value: n, name: n }
        }))
        const activePlanName = activePlan || defaultName
        // 创建/编辑场次表单里的方案显示名：默认方案底层值 ''，改名后跟随 defaultPlanName
        const formPlanName = d.formPlan || defaultName
        // 方案弹层里高亮当前选中项：给场次表单选方案时看 formPlan，套餐页看 activePlan
        const planSelected = d.planTarget === 'session' ? (d.formPlan || '') : activePlan
        // 当前套餐类型下的张数选项。Coser 未选套餐时 curPkg 为空，不回退到第一个，
        // 也不预选任何张数——套餐和张数都必须由 Coser 自己选，避免「无中生有」的默认值。
        const curPkg = packageRows.filter(function (p) { return p.name === d.packageName })[0] || null
        const countOptions = curPkg ? curPkg.countRows.map(function (r) {
            return { label: r.label, price: r.price, priceText: r.priceText }
        }) : []
        // Coser 预约页：化妆场次不显示张数（化妆师端无张数配置），摄影场次显示「张数」。
        const bookingIsMakeup = d.bookingKind === 'makeup'
        const bookingHasCounts = !bookingIsMakeup && (curPkg ? curPkg.countRows.length > 0 : true)
        let total = 0
        let countLabel = ''
        if (bookingIsMakeup) {
            // 化妆师：价格完全按套餐走，Coser 不自定价；妆面/需求由服务方自定义问题提供，不在这里硬编码。
            if (curPkg) total = curPkg.price
        } else if (curPkg) {
            if (!curPkg.countRows.length) {
                // 摄影师套餐还没设张数选项：按套餐价，张数留空
                total = curPkg.price
            } else {
                // 只在 Coser 明确选过张数时才计价；无选择时张数留空、总价按套餐基础价，不预选第一项。
                const chosen = countOptions.filter(function (o) { return o.label === d.countChoice })[0]
                if (chosen) { total = chosen.price; countLabel = chosen.label }
                else total = curPkg.price
            }
        }
        const deposit = d.customDepositMode === 'fixed'
            ? Number(d.customDepositValue) || 0
            : total * (Number(d.customDepositValue) || 50) / 100

        let detailOrder = null
        if (d.sheetShow && d.sheetType === 'order') {
            const ix = d.sheetIndex % Math.max(1, d.orderRecords.length)
            const rawOrder = withPhotographerCn(d.orderRecords[ix] || {}, cnMap)
            detailOrder = Object.assign(decorateOrder(rawOrder), {
                index: ix,
                answersList: parseAnswers(rawOrder.answers),
            })
            const ds = d.sessions.filter(function (x) { return String(x.id) === String(detailOrder.sessionId) })[0]
            const dDates = dateList(ds)
            const dDi = dDates.indexOf(String(detailOrder.day || ''))
            detailOrder.dayText = dDates.length > 1 && dDi >= 0
                ? 'DAY' + (dDi + 1) + ' · ' + shortDate(dDates[dDi])
                : (detailOrder.day ? shortDate(detailOrder.day) : '')
        }

        // 取消弹层里实时预览「取消后本单收入」
        let cancelIncomePreview = '0.00'
        if (d.sheetShow && d.sheetType === 'cancelOrder') {
            const co = d.orderRecords[d.sheetIndex % Math.max(1, d.orderRecords.length)]
            if (co) {
                const refund = d.cancelRefund ? (Number(d.cancelAmountInput) || 0) : 0
                cancelIncomePreview = money(Math.max(0, receivedBeforeCancel(co) - refund))
            }
        }

        const sessionCards = d.sessions.map(function (x, i) {
            // 首页场次卡片的「已预约」按订单实时统计：确认定金（含尾款）且未取消才算预约成功。
            // 不再读场次里那个从不更新的 pending 字段，取消的订单立即从计数里减掉。
            const booked = ordersForSession(d, i).filter(function (o) {
                return !o.cancelled && !!o.paid
            }).length
            return Object.assign({}, x, {
                i: i, range: displayDateRange(x), codeText: x.code || '',
                planText: x.plan || defaultName,
                booked: booked,
            })
        })
        // 首页「近期场次」只列未开始的场次，已过日期的折叠进「历史场次」。
        const activeSessionCards = sessionCards.filter(function (x) { return !isHistorySession(x, today) })
        const historySessionCards = sessionCards.filter(function (x) { return isHistorySession(x, today) })
        const orderSessionCards = d.sessions.map(function (x, i) {
            return Object.assign({}, x, {
                i: i, range: displayDateRange(x), count: ordersForSession(d, i).length,
                history: isHistorySession(x, today),
            })
        })
        const activeOrderSessionCards = orderSessionCards.filter(function (x) { return !x.history })
        const historyOrderSessionCards = orderSessionCards.filter(function (x) { return x.history })
        const mySessionCards = d.sessions.map(function (x, i) {
            return Object.assign({}, x, {
                i: i, range: displayDateRange(x),
                serviceText: x.kind === 'makeup' ? '化妆' : '拍摄',
                serviceClass: x.kind === 'makeup' ? 'makeup' : 'photo',
                count: ordersForSession(d, i).filter(function (o) {
                    return String(o.ownerId) === String(d.currentCoserId)
                }).length,
                history: isHistorySession(x, today),
            })
        }).filter(function (x) { return x.count > 0 })
        const activeMySessionCards = mySessionCards.filter(function (x) { return !x.history })
        const historyMySessionCards = mySessionCards.filter(function (x) { return x.history })
        const orderSession = d.sessions[d.currentOrderSession] || d.sessions[0] || {}
        const availableSlots = slots.filter(function (slot) { return !slot.cn })
        // 首页「最近预约」与「我的订单」完全同源：未发生的场次全部显示，
        // 已结束场次只保留结束日期在近 7 天内的订单；按日期 + 当天时间排序。
        const weekAgo = daysBefore(today, 7)
        const recentBookings = myOrders.filter(function (o) {
            // 提交预约只是「待确认定金」，先留在「我的订单」；服务方确认定金后才摆到首页「最近预约」。
            if (o.cancelled || !o.paid) return false
            const end = orderSessionEnd(o, d.sessions)
            return !end || end >= weekAgo
        }).sort(function (a, b) {
            const ea = orderSessionEnd(a, d.sessions)
            const eb = orderSessionEnd(b, d.sessions)
            const fa = ea >= today ? 0 : 1
            const fb = eb >= today ? 0 : 1
            if (fa !== fb) return fa - fb
            if (ea !== eb) return fa === 0 ? (ea < eb ? -1 : 1) : (ea > eb ? -1 : 1)
            return timeMinutes(a.time) - timeMinutes(b.time)
        })

        return {
            tabActive: tabActive,
            showTabbar: showTabbar,
            showBack: showBack,
            dates: dates,
            activeScheduleDate: activeScheduleDate,
            // 排期页「从其他日期复制」：列出同场次其他日期及已有时间段数
            copyDayOptions: dates.filter(function (day) { return day !== activeScheduleDate }).map(function (day) {
                const count = ((s.daySchedules || {})[day] || []).length
                return { date: day, count: count, label: shortDate(day) + ' · ' + count + ' 个时间段' }
            }),
            slots: slots.map(function (slot, i) { return Object.assign({}, slot, { index: i }) }),
            dateShort: shortDate(activeScheduleDate || (dates[0] || '2026-06-15')),
            dateRange: displayDateRange(s),
            sessionName: s.name || '',
            sessionPlace: s.place || '',
            sessionCode: s.code || '',
            sessionPlanText: s.plan || defaultName,
            sessionOrders: sessionOrders,
            activeSessionOrders: activeSessionOrders,
            historySessionOrders: historySessionOrders,
            activeOrderGroups: activeOrderGroups,
            historyOrderGroups: historyOrderGroups,
            orderDayTabs: orderDayTabs,
            currentOrderDay: currentOrderDay,
            activeDayGroups: activeDayGroups,
            historyDayGroups: historyDayGroups,
            incomeTotal: money(incomeTotal),
            myOrders: myOrders,
            activeMyOrders: activeMyOrders,
            historyMyOrders: historyMyOrders,
            activeMyGroups: activeMyGroups,
            historyMyGroups: historyMyGroups,
            detailOrder: detailOrder,
            cancelIncomePreview: cancelIncomePreview,
            recentBookings: recentBookings,
            totalText: String(total),
            depositText: money(deposit),
            depositLabel: d.customDepositMode === 'fixed' ? '固定金额' : '总价 ' + d.customDepositValue + '%',
            // coser 预约页：须知按真实换行逐行渲染，图片直接跟随显示
            bookingNoticeLines: String(d.noticeText || '').split(/\r?\n/),
            // coser 预约页：题目 + 当前答案（选择题为 chips，填空题为输入框）
            bookingQuestionRows: (d.extraQuestions || []).map(function (q, i) {
                return {
                    i: i, text: q.text, type: q.type, required: !!q.required,
                    options: q.options, image: q.image,
                    value: d.qAnswers[i] || '',
                }
            }),
            // 摄影套餐页：问题列表（类型说明 + 图片）
            questionRows: (d.extraQuestions || []).map(function (q, i, arr) {
                return {
                    i: i, text: q.text, type: q.type, image: q.image, required: !!q.required,
                    canUp: i > 0, canDown: i < arr.length - 1,
                    desc: (q.required ? '必填 · ' : '选填 · ') + (q.type === 'choice' ? '选择题 · ' + (q.options.join(' / ') || '未设置选项') : '填空题'),
                }
            }),
            packageRows: packageRows,
            countOptions: countOptions,
            planOptions: planOptions,
            activePlan: activePlan,
            activePlanName: activePlanName,
            formPlanName: formPlanName,
            planSelected: planSelected,
            bookingHasCounts: bookingHasCounts,
            bookingIsMakeup: bookingIsMakeup,
            countSheetTitle: bookingIsMakeup ? '妆面' : '张数',
            schCountLabel: isMua ? '妆面' : '张数 / 构成',
            countLabel: countLabel,
            copyScheduleLabel: (function () {
                const src = d.copyScheduleFrom && d.sessions.filter(function (s) { return String(s.id) === String(d.copyScheduleFrom) })[0]
                if (!src) return ''
                const days = dateList(src)
                let rows = 0
                days.forEach(function (day) { rows += ((src.daySchedules || {})[day] || []).length })
                return '已复制「' + (src.name || '未命名场次') + '」· ' + days.length + ' 天 / ' + rows + ' 个时段'
            })(),
            sessionCards: sessionCards,
            activeSessionCards: activeSessionCards,
            historySessionCards: historySessionCards,
            orderSessionCards: orderSessionCards,
            activeOrderSessionCards: activeOrderSessionCards,
            historyOrderSessionCards: historyOrderSessionCards,
            mySessionCards: mySessionCards,
            activeMySessionCards: activeMySessionCards,
            historyMySessionCards: historyMySessionCards,
            orderSessionName: orderSession.name || '',
            orderSessionRange: displayDateRange(orderSession),
            orderSessionCode: orderSession.code || '',
            availableSlots: availableSlots.map(function (slot, i) { return Object.assign({}, slot, { index: i }) }),
            countTokens: COUNT_TOKENS.slice(),
            paidStates: d.orderRecords.map(function (o) { return !!o.paid }),
            balanceStates: d.orderRecords.map(function (o) { return !!o.balancePaid }),
        }
    },

    // ---------- 导航 ----------
    go(e) {
        const page = typeof e === 'string' ? e : e.currentTarget.dataset.page
        if (page !== this.data.page) this.setData({ pageStack: this.data.pageStack.concat([this.data.page]) })
        this.update({ page: page, sheetShow: false })
    },
    backPage() {
        // 排期页是入口页：无论从近期场次、排期选择弹层还是「我的」进来，
        // 返回都回当前身份首页，不会被之前停留过的「我的」页截住。
        if (this.data.page === 'schedule') {
            this.setData({ pageStack: [] })
            this.update({ page: this.data.role === 'coser' ? 'coserHome' : 'home', sheetShow: false })
            return
        }
        // 场次订单页是「订单」tab 的下级页：返回固定回订单界面，不受旧栈里的首页影响。
        if (this.data.page === 'sessionOrders' || this.data.page === 'mySessionOrders') {
            this.setData({ pageStack: [] })
            this.update({ page: this.data.role === 'coser' ? 'myOrders' : 'orders', sheetShow: false })
            return
        }
        const stack = this.data.pageStack.slice()
        const target = stack.pop() || (this.data.role === 'photo' ? 'home' : (this.data.role === 'coser' ? 'coserHome' : 'identity'))
        this.setData({ pageStack: stack })
        this.update({ page: target, sheetShow: false })
    },
    goOrders() { this.update({ page: this.data.role === 'photo' ? 'orders' : 'myOrders' }) },
    goMyOrders() { this.update({ page: 'myOrders' }) },
    toggleHistory() { this.update({ historyOpen: !this.data.historyOpen }) },
    toggleSessionHistory() { this.setData({ sessionHistoryOpen: !this.data.sessionHistoryOpen }) },

    // ---------- 通用 ----------
    onInput(e) {
        const key = e.currentTarget.dataset.field
        if (!key) return
        const patch = {}
        patch[key] = e.detail.value
        this.update(patch)
        if (key === 'noticeText' || key === 'customDepositValue') this.syncConfig()
    },
    // 张数 / 拍摄构成：点「单 / 双 / 三 / 四 / 五」往自由文本里追加「1单」这类片段，
    // 数字可再手动改，例如改成「3单2双1三」；不做死的单双人单选，3 人 / 4 人也能表达。
    appendCountToken(e) {
        const target = e.currentTarget.dataset.target || 'customCountInput'
        if (target !== 'customCountInput' && target !== 'slotCountNote') return
        const token = e.currentTarget.dataset.token || ''
        const cur = String(this.data[target] || '').replace(/\s+$/, '')
        const patch = {}
        patch[target] = (cur ? cur + ' ' : '') + '1' + token
        this.update(patch)
    },
    // 日期选择器（原生弹窗）
    onDatePick(e) {
        const key = e.currentTarget.dataset.field
        if (!key) return
        const patch = {}
        patch[key] = e.detail.value
        // 新建场次选开始日期后，结束日期若为空 / 早于开始日期，补成同一天（单日漫展合法）
        if (key === 'formStart') {
            const end = String(this.data.formEnd || '')
            if (!end || end < e.detail.value) patch.formEnd = e.detail.value
        }
        this.update(patch)
    },
    setRoleFromData(e) { this.setRole(e.currentTarget.dataset.role) },
    async setRole(inputIdentity) {
        const identity = ROLE_META[inputIdentity] ? inputIdentity : 'coser'
        const meta = ROLE_META[identity]
        // 切换身份前取消还没落地的配置防抖写入：否则摄影师正在编辑的须知
        // 会在 400ms 后按「当前新身份」写库，看起来就是两个身份的配置互通了。
        clearTimeout(this._configTimer)
        wx.showLoading({ title: '设置身份' })
        const res = await store.ensureProfile(this.user, meta.cloud)
        wx.hideLoading()
        if (res.error) { this.toast('身份保存失败，请重试'); return }
        getApp().setRole(meta.cloud)
        this.setData({ pageStack: [] })
        this.update({
            role: meta.group, identity: identity,
            roleLabel: meta.label, roleIcon: meta.icon,
            page: meta.group === 'photo' ? 'home' : 'coserHome', sheetShow: false,
        })
        await this.loadAll()
        if (this.pendingCode && meta.group === 'coser') {
            this.update({ codeInput: this.pendingCode })
            this.pendingCode = ''
            this.findCode()
        }
    },
    toast(text) {
        const self = this
        this.setData({ toastText: text, toastShow: true })
        clearTimeout(this._toastTimer)
        this._toastTimer = setTimeout(function () { self.setData({ toastShow: false }) }, 1600)
    },
    closeSheet() { this.update({ sheetShow: false, qEditIndex: -1 }) },
    stop() {},

    // 当前身份的完整配置快照：须知 / 图片 / 自定义问题 / 定金规则 / 方案清单。
    // 所有写入口统一走这里，避免只带部分字段把别的字段（尤其方案清单）清掉。
    configSnapshot() {
        const d = this.data
        return {
            noticeText: d.noticeText,
            noticeImages: d.noticeImages || [],
            extraQuestions: d.extraQuestions || [],
            customDepositMode: d.customDepositMode,
            customDepositValue: d.customDepositValue,
            plans: d.plansCloud || [],
            defaultPlanName: d.defaultPlanName || '',
        }
    },
    // 输入时防抖保存：身份 kind 在「调度时」捕获，切身份后不会写错身份。
    syncConfig() {
        const self = this
        const kind = this.kindOf()
        if (!this.user || this.data.role !== 'photo' || !kind) return
        const snapshot = this.configSnapshot()
        clearTimeout(this._configTimer)
        this._configTimer = setTimeout(function () {
            cloud.saveConfig(self.user, snapshot, kind)
        }, 400)
    },
    // 结构性变更（加/删问题、切定金模式、建/删方案）立即落库，不等防抖。
    async writeConfigNow() {
        const kind = this.kindOf()
        if (!this.user || this.data.role !== 'photo' || !kind) return
        clearTimeout(this._configTimer)
        await cloud.saveConfig(this.user, this.configSnapshot(), kind)
    },

    // 我的 CN：从「我的」页点进独立编辑页，点「保存」才写云端 profiles.cn。
    openMyCnPage() {
        if (this.data.page !== 'myCn') this.setData({ pageStack: this.data.pageStack.concat([this.data.page]) })
        this.update({ cnDraft: this.data.myCn || '', page: 'myCn' })
    },
    async saveMyCnNow() {
        const cn = String(this.data.cnDraft || '').trim()
        wx.showLoading({ title: '保存中' })
        const res = await cloud.saveMyCn(this.user, cn)
        wx.hideLoading()
        if (res.error) { this.toast('保存失败，请重试'); return }
        this.update({ myCn: cn })
        this.backPage()
        this.toast('CN 已保存')
    },

    // ---------- 场次 ----------
    openSessionForm(e) {
        const ds = (e && e.currentTarget && e.currentTarget.dataset) || {}
        const i = typeof ds.i === 'number' ? ds.i : -1
        const s = i >= 0 ? this.data.sessions[i] : null
        this.update({
            sessionEdit: i,
            formName: s ? s.name : '',
            formStart: s ? s.startDate : '',
            formEnd: s ? s.endDate : (s ? s.startDate : ''),
            formPlace: s ? s.place : '',
            formNote: s ? (s.note || '') : '',
            formPlan: s ? (s.plan || '') : '',
            copyScheduleFrom: '',
            page: 'sessionForm',
        })
    },
    async saveSession() {
        const d = this.data
        const name = String(d.formName || '').trim()
        const startDate = d.formStart
        const endDate = d.formEnd
        const place = String(d.formPlace || '').trim()
        const note = String(d.formNote || '').trim()
        if (!name || !startDate || !endDate || !place) { this.toast('请填写场次名称、日期范围和地点'); return }
        // 漫展结束日期可以是同一天（单日场），但不能早于开始日期
        if (endDate < startDate) { this.toast('结束日期不能早于开始日期'); return }
        const editing = d.sessionEdit >= 0 ? d.sessions[d.sessionEdit] : null
        // 新建场次：按选中的模板场次复制排期；日期按新场次范围重新映射，不带客人信息。
        let daySchedules = editing ? (editing.daySchedules || {}) : {}
        if (!editing && d.copyScheduleFrom) {
            const src = (d.sessions || []).filter(function (s) { return String(s.id) === String(d.copyScheduleFrom) })[0]
            if (src) daySchedules = copiedSchedules(src, startDate, endDate)
        }
        const session = {
            name: name, date: displayDateRange({ startDate: startDate, endDate: endDate }),
            startDate: startDate, endDate: endDate, place: place, note: note,
            code: editing ? editing.code : String(Math.floor(100000 + Math.random() * 900000)),
            pending: editing ? (editing.pending || 0) : 0,
            daySchedules: daySchedules,
            // 创建身份标记：摄影师 / 化妆师的场次互不相通
            kind: d.identity === 'mua' ? 'makeup' : 'photographer',
            // 本场次应用的套餐方案（'' = 默认方案），Coser 扫码预约时按这套套餐计价
            plan: String(d.formPlan || ''),
        }
        wx.showLoading({ title: '保存中' })
        const res = await cloud.saveSession(session, editing)
        wx.hideLoading()
        if (res.error) { this.toast(res.error.message || '保存失败，请重试'); return }
        const sRes = await cloud.loadSessions()
        const sc = this.scopedData(sRes.rows, this.data.orderRecords)
        this.update({ sessions: sc.sessions, orderRecords: sc.orders, sessionEdit: -1, copyScheduleFrom: '', page: 'home' })
        this.toast('场次已保存')
    },
    // 新建场次的排期模板：只列当前身份已有的场次
    openCopyScheduleSheet() { this.openSheetRaw('copySchedule', 0) },
    pickCopySchedule(e) {
        const i = Number(e.currentTarget.dataset.i)
        const s = this.data.sessions[i]
        if (!s || !s.id) { this.toast('该场次尚未保存，不能复制'); return }
        this.update({ copyScheduleFrom: String(s.id), sheetShow: false })
        this.toast('已选择「' + (s.name || '未命名场次') + '」的排期')
    },
    clearCopySchedule() { this.update({ copyScheduleFrom: '', sheetShow: false }) },
    openSessionMore(e) { this.openSheetRaw('more', Number(e.currentTarget.dataset.i)) },
    // 删除场次：连带删除该场次下的全部订单，二次确认防误删
    deleteSessionFromSheet() {
        const self = this
        const s = this.data.sessions[this.data.sheetIndex]
        if (!s || !s.id) { this.toast('该场次尚未保存到云端'); return }
        wx.showModal({
            title: '删除场次',
            content: '将删除「' + (s.name || '未命名场次') + '」及其全部订单，删除后不可恢复。确认删除？',
            confirmText: '删除',
            confirmColor: '#E97878',
            success(res) {
                if (!res.confirm) return
                wx.showLoading({ title: '删除中' })
                cloud.deleteSession(s.id).then(function (delRes) {
                    wx.hideLoading()
                    if (delRes.error) { self.toast('删除失败，请重试'); return }
                    self.update({ sheetShow: false, selectedSession: 0, currentOrderSession: 0, activeScheduleDate: '' })
                    self.loadAll().then(function () { self.toast('场次已删除') })
                })
            },
        })
    },
    copyCode(e) {
        const code = e.currentTarget.dataset.code || ''
        if (!code) return
        wx.setClipboardData({ data: code, success: () => this.toast('开单码已复制') })
    },
    // 先选场次再排期：摄影首页快捷入口、排期页内「切换场次」共用
    openSchedulePicker() {
        if (!this.data.sessions.length) { this.toast('请先新建一个漫展场次'); return }
        this.update({ sheetShow: true, sheetType: 'scheduleSession', sheetIndex: 0, sheetTitle: '选择场次排期' })
    },
    chooseScheduleSession(e) {
        const i = Number(e.currentTarget.dataset.i)
        this.update({ selectedSession: i, activeScheduleDate: '', sheetShow: false, pageStack: [], page: 'schedule' })
    },
    openSchedule(e) {
        const i = Number(e.currentTarget.dataset.i || 0)
        this.update({ selectedSession: i, activeScheduleDate: '', pageStack: [], page: 'schedule' })
    },
    async exportSchedule() {
        const d = this.data
        const rows = d.slots.map(function (slot) {
            // 一律取表格里实际看到的值（含「手动清空」标记），不再从订单回显残留：
            // 服务方清空了 CN / 角色 / 张数 / 定金 / 尾款，导出的图片也必须跟着空。
            const moneyText = function (v) {
                const s = String(v || '').trim()
                if (!s) return ''
                const n = Number(s)
                return Number.isFinite(n) && n !== 0 ? '¥' + n.toFixed(2) : s
            }
            return {
                time: slot.start + '—' + slot.end,
                cn: slot.cnInput || '—',
                role: slot.characterInput || '可预约',
                count: slot.countInput || '',
                deposit: moneyText(slot.depositInput),
                balance: moneyText(slot.balanceInput),
            }
        })
        wx.showLoading({ title: '生成中' })
        const rendered = await exporter.render('scheduleCanvas', {
            title: '场次排期',
            subtitle: d.sessionName + ' · ' + d.dateShort + ' · ' + d.sessionPlace,
            rows: rows,
            makeup: d.identity === 'mua',
        })
        wx.hideLoading()
        if (rendered.error) { this.toast('生成图片失败'); return }
        const saved = await exporter.save(rendered.filePath)
        if (saved.error) { this.toast('保存相册失败，请检查权限'); return }
        this.toast('排期图片已保存到相册')
    },
    async persistSession() {
        const s = this.data.sessions[this.data.selectedSession]
        if (!s) return
        await cloud.saveSession(s, s)
    },
    addTimeSlot() {
        const d = this.data
        const dates = dateList(d.sessions[d.selectedSession])
        const day = d.activeScheduleDate || dates[0]
        const slots = scheduleFor(d, d.selectedSession, day)
        const start = slots.length ? slots[slots.length - 1].end : '10:00'
        const parts = String(start).split(':').map(Number)
        const total = parts[0] * 60 + parts[1] + 30
        const end = String(Math.floor(total / 60) % 24).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
        // 新增一行只带时间，其他信息后续直接在表格单元格里填；不再弹整行表单预填一堆字段。
        slots.push({ start: start, end: end, cn: '', character: '', countNote: '', deposit: '', balance: '', orderId: '' })
        this.update({
            sessions: d.sessions.slice(), editingSlot: slots.length - 1,
            slotStart: start, slotEnd: end,
            sheetShow: true, sheetType: 'timeSlot', sheetIndex: slots.length - 1,
            sheetTitle: '添加时间段',
        })
    },
    // 排期页内：把同场次另一天的时间段复制到当前日期（只复制起止时间，不复制客人信息）。
    openCopyDaySheet() {
        if (!this.data.copyDayOptions.length) { this.toast('本场次只有一天，暂无可复制的日期'); return }
        this.update({ sheetShow: true, sheetType: 'copyDay', sheetIndex: 0, sheetTitle: '从哪一天复制时间段' })
    },
    async pickCopyDay(e) {
        const from = e.currentTarget.dataset.date
        const d = this.data
        const s = d.sessions[d.selectedSession]
        const to = d.activeScheduleDate
        if (!s || !from || !to || from === to) return
        const srcRows = ((s.daySchedules || {})[from] || [])
        const targetRows = ((s.daySchedules || {})[to] || [])
        if (!srcRows.length) { this.toast('那一天还没有时间段'); return }
        const self = this
        wx.showModal({
            title: '复制时间段',
            content: '用 ' + shortDate(from) + ' 的 ' + srcRows.length + ' 个时间段替换 ' + shortDate(to) + ' 当前的 ' + targetRows.length + ' 个时间段；只复制时间，客人信息不会复制。',
            confirmText: '复制',
            success: async function (res) {
                if (!res.confirm) return
                const cur = self.data.sessions[self.data.selectedSession]
                if (!cur) return
                if (!cur.daySchedules) cur.daySchedules = {}
                cur.daySchedules[to] = srcRows.map(function (row) {
                    return {
                        start: row.start, end: row.end,
                        cn: '', character: '', countNote: '', deposit: '', balance: '', orderId: '',
                        // 标记这些格子已被"清空"，decorateSlot 不再用任何订单值回填，
                        // 确保复制过来的是纯空位，不带 24 号的客人信息。
                        _cnTouched: true, _characterTouched: true, _countNoteTouched: true,
                        _depositTouched: true, _balanceTouched: true,
                    }
                })
                self.update({ sessions: self.data.sessions.slice(), sheetShow: false })
                self.restoreViewportScroll()
                wx.showLoading({ title: '保存中' })
                await self.persistSession()
                wx.hideLoading()
                self.toast('已复制 ' + srcRows.length + ' 个时间段')
            },
        })
    },
    editTimeSlot(e) {
        const i = Number(e.currentTarget.dataset.i)
        const d = this.data
        const slot = scheduleFor(d, d.selectedSession, d.activeScheduleDate)[i]
        if (!slot) return
        // 点时间列只改时间；CN / 妆面 / 金额等直接在表格里编辑，避免两套入口互相覆盖。
        this.update({
            editingSlot: i, slotStart: slot.start, slotEnd: slot.end,
            sheetShow: true, sheetType: 'timeSlot', sheetIndex: i, sheetTitle: '编辑时间段',
        })
    },
    async saveTimeSlot() {
        const d = this.data
        if (!d.slotStart || !d.slotEnd || d.slotStart >= d.slotEnd) { this.toast('请设置有效的开始和结束时间'); return }
        const slots = scheduleFor(d, d.selectedSession, d.activeScheduleDate)
        const row = slots[d.editingSlot]
        if (!row) { this.update({ sheetShow: false }); return }
        row.start = d.slotStart
        row.end = d.slotEnd
        this.update({ sessions: d.sessions.slice(), sheetShow: false })
        this.restoreViewportScroll()
        wx.showLoading({ title: '保存中' })
        await this.persistSession()
        wx.hideLoading()
        this.toast('时间段已保存')
    },
    // 清空这一行已填的预约信息（CN / 角色 / 张数或妆面 / 定金 / 尾款）：
    // 线下补录的订单一并删除；Coser 自己提交的单保留，但表格不再回显它的信息（写入 touched 标记）。
    async clearSlotInfo() {
        const d = this.data
        const slots = scheduleFor(d, d.selectedSession, d.activeScheduleDate)
        const row = slots[d.editingSlot]
        if (!row) { this.update({ sheetShow: false }); return }
        wx.showLoading({ title: '清理中' })
        if (row.orderId) await cloud.removeManualOrder(row.orderId)
        ;['cn', 'character', 'countNote', 'deposit', 'balance'].forEach(function (field) {
            row[field] = ''
            row['_' + field + 'Touched'] = true
        })
        row.orderId = ''
        this.update({ sessions: d.sessions.slice(), sheetShow: false })
        this.restoreViewportScroll()
        await this.persistSession()
        const oRes = await cloud.loadOrders()
        const sc = this.scopedData(this.data.sessions, oRes.rows)
        wx.hideLoading()
        this.update({ orderRecords: oRes.error ? d.orderRecords : sc.orders })
        this.toast('这一行的预约信息已清空')
    },
    async deleteTimeSlot() {
        const d = this.data
        const slots = scheduleFor(d, d.selectedSession, d.activeScheduleDate)
        const removed = slots.splice(d.editingSlot, 1)[0]
        this.update({ sessions: d.sessions.slice(), sheetShow: false })
        this.restoreViewportScroll()
        wx.showLoading({ title: '保存中' })
        await this.persistSession()
        // 该行绑定过线下录入订单时一并删除，避免订单残留导致收入多算。
        if (removed && removed.orderId) {
            await cloud.removeManualOrder(removed.orderId)
            const oRes = await cloud.loadOrders()
            const sc = this.scopedData(this.data.sessions, oRes.rows)
            if (!oRes.error) this.update({ orderRecords: sc.orders })
        }
        wx.hideLoading()
        this.toast('时间段已删除')
    },
    // 排期表按单元格填写：只改内存里的档期行，点「保存排期并同步订单」才一次性写云端。
    // 逐格即时写云端在窄屏下既挤又容易生成重复单，这里用「填表 → 一次保存」的方式。
    onSlotCellInput(e) {
        const i = Number(e.currentTarget.dataset.i)
        const field = String(e.currentTarget.dataset.field || '')
        if (['cn', 'character', 'countNote', 'deposit', 'balance'].indexOf(field) < 0) return
        const d = this.data
        const slots = scheduleFor(d, d.selectedSession, d.activeScheduleDate)
        if (!slots[i]) return
        slots[i][field] = e.detail.value
        // 标记"这一格被用户编辑过（包括清空）"，后续 derive 不再用订单值把它弹回来。
        slots[i]['_' + field + 'Touched'] = true
        // 关键：输入时只写内存，绝不调用 update()。全量 setData 会把输入框 value 重新绑定、
        // 光标跳到开头、横向表格 scroll-left 归零，表现为「定金/尾款一输入页面就偏移」。
        // 值已写进 this.data.sessions，点「保存排期并同步订单」时读取；下次任意 update
        // 触发 derive 时会从内存里的值重新派生，显示依然正确。
    },
    // 有手填内容的行 = 线下客人，自动创建 / 更新一条订单；Coser 自己提交的订单不受影响。
    // 定金 + 尾款 = 订单总价，收入统计、导出图金额列都会自动对上。
    // 已预约的行（表格黑字）直接编辑保存，会更新到该时段对应的原订单，而不是新建。
    async saveScheduleTable() {
        const d = this.data
        const s = d.sessions[d.selectedSession]
        if (!s) return
        const day = d.activeScheduleDate || dateList(s)[0] || ''
        const slots = scheduleFor(d, d.selectedSession, day)
        const ctx = { photographerCn: d.myCn || '', providerLabel: d.roleLabel || '摄影师' }
        const sessionOrders = d.orderRecords.filter(function (o) {
            return String(o.sessionId) === String(s.id)
        })
        const editableFields = ['cn', 'character', 'countNote', 'deposit', 'balance']
        const targets = slots.filter(function (slot) {
            const filled = String(slot.cn || '').trim() || String(slot.character || '').trim()
                || String(slot.countNote || '').trim() || Number(slot.deposit) > 0 || Number(slot.balance) > 0
            // 被手动清空的整行也要进入同步，才能把绑定的线下订单删掉
            const edited = editableFields.some(function (f) { return !!slot['_' + f + 'Touched'] })
            return filled || edited
        })
        wx.showLoading({ title: '同步中' })
        for (let n = 0; n < targets.length; n += 1) {
            const slot = targets[n]
            const allEmpty = !String(slot.cn || '').trim() && !String(slot.character || '').trim()
                && !String(slot.countNote || '').trim() && !Number(slot.deposit) && !Number(slot.balance)
            if (allEmpty) {
                // 整行被清空：线下补录单删除；Coser 自己提交的单保留，只是不再在表格里回显。
                if (slot.orderId) await cloud.removeManualOrder(slot.orderId)
                slot.orderId = ''
                continue
            }
            // 绑定该时段已有的订单：优先用先前同步的 orderId，否则按「时间段 + 日期」匹配，
            // 多日场次不能只按时间段，否则跨日期复制后会绑到另一天的订单上。
            if (!slot.orderId) {
                const time = slot.start + '—' + slot.end
                const exist = sessionOrders.filter(function (o) {
                    if (o.cancelled || String(o.time) !== time) return false
                    const od = String(o.day || '')
                    return !od || od === day
                })[0]
                if (exist) slot.orderId = exist.id
            }
            const linked = sessionOrders.filter(function (o) {
                return String(o.id) === String(slot.orderId || '')
            })[0]
            // 合并：手填优先，没填的格子沿用该时段已有订单的金额，避免把 Coser 订单金额清零
            const merged = Object.assign({}, slot, {
                deposit: String(slot.deposit || '').trim() !== '' ? slot.deposit
                    : (linked ? String(Number(linked.deposit) || 0) : ''),
                balance: String(slot.balance || '').trim() !== '' ? slot.balance
                    : (linked ? String(Math.max(0, (Number(linked.amount) || 0) - (Number(linked.deposit) || 0))) : ''),
                countNote: String(slot.countNote || '').trim() !== '' ? slot.countNote
                    : (linked ? (linked.countDetail || '') : ''),
            })
            const res = await cloud.upsertManualOrder(s, merged, day, ctx)
            if (res.error) { wx.hideLoading(); this.toast('订单同步失败，请重试'); return }
            if (!slot.orderId && res.id) slot.orderId = res.id
        }
        await this.persistSession()
        const oRes = await cloud.loadOrders()
        const sc = this.scopedData(d.sessions, oRes.rows)
        wx.hideLoading()
        this.update({ orderRecords: oRes.error ? d.orderRecords : sc.orders, sessions: d.sessions.slice() })
        this.restoreViewportScroll()
        this.toast(targets.length ? '已保存排期，同步 ' + targets.length + ' 笔订单' : '排期已保存')
    },
    setActiveDate(e) { this.update({ activeScheduleDate: e.currentTarget.dataset.date }) },

    // ---------- 套餐方案（按身份隔离，可被多个场次复用） ----------
    // 一个方案 = 一组套餐；场次创建/编辑时选一个方案应用，Coser 扫该场次码只看到这套套餐。
    openPlanSheet(e) {
        const target = (e && e.currentTarget && e.currentTarget.dataset.target) || 'packages'
        this.update({
            planTarget: target, planInput: '', planSessionIndex: -1, planSwipeIndex: -1, planEditing: false,
            sheetShow: true, sheetType: 'plan', sheetTitle: '选择套餐方案',
        })
    },
    // 排期页「调整套餐」：调整当前场次的方案，选用 / 新建后写回场次并进入套餐管理。
    adjustSessionPlan() {
        const i = Number(this.data.selectedSession)
        const s = this.data.sessions[i]
        if (!s) { this.toast('请先新建场次'); return }
        this.update({
            planTarget: 'session', planSessionIndex: i, formPlan: s.plan || '', planInput: '', planSwipeIndex: -1, planEditing: false,
            sheetShow: true, sheetType: 'plan', sheetTitle: '调整「' + (s.name || '该场次') + '」的套餐方案',
        })
    },
    // 方案行「编辑」：点一下就把输入框盖在方案名上，行内保存 / 取消，不再用双击判定。
    startPlanEdit(e) {
        const ds = e.currentTarget.dataset
        if (this._planTap && this._planTap.timer) clearTimeout(this._planTap.timer)
        this._planTap = null
        this.update({
            planEditing: true,
            planEditValue: String(ds.value || ''),
            planEditName: String(ds.name || ''),
        })
    },
    cancelPlanEdit() { this.update({ planEditing: false, planEditValue: '', planEditName: '', planSwipeIndex: -1 }) },
    // 方案行左滑：向左拖露出右侧「删除」，向右拖收起；默认方案不提供删除。
    onPlanTouchStart(e) {
        // 默认方案没有删除按钮，不参与左滑；编辑中也不滑动，避免与输入框冲突
        if (this.data.planEditing || !e.currentTarget.dataset.value) { this._planTouch = null; return }
        this._planTouch = { x: e.touches[0].clientX, i: Number(e.currentTarget.dataset.i), moved: false }
    },
    onPlanTouchMove(e) {
        if (!this._planTouch) return
        const dx = e.touches[0].clientX - this._planTouch.x
        if (Math.abs(dx) > 12) this._planTouch.moved = true
        const i = this._planTouch.i
        if (dx < -24 && this.data.planSwipeIndex !== i) this.update({ planSwipeIndex: i })
        else if (dx > 24 && this.data.planSwipeIndex === i) this.update({ planSwipeIndex: -1 })
    },
    onPlanTouchEnd() {
        // 滑动结束后浏览器可能补发 tap，屏蔽一次以免误选方案
        if (this._planTouch && this._planTouch.moved) {
            this._planSwiped = true
            const self = this
            setTimeout(function () { self._planSwiped = false }, 300)
        }
        this._planTouch = null
    },
    async choosePlan(e) {
        if (this._planSwiped) { this._planSwiped = false; return }
        const value = String(e.currentTarget.dataset.value || '')
        const patch = { sheetShow: false }
        // 场次卡片入口：方案立即写回该场次，并跳到套餐管理页继续编辑套餐
        if (this.data.planTarget === 'session' && this.data.planSessionIndex >= 0) {
            const i = this.data.planSessionIndex
            const s = this.data.sessions[i]
            if (!s) return
            wx.showLoading({ title: '保存中' })
            const res = await cloud.saveSession(Object.assign({}, s, { plan: value }), s)
            if (res.error) { wx.hideLoading(); this.toast('保存失败，请重试'); return }
            const sRes = await cloud.loadSessions()
            const sc = this.scopedData(sRes.rows, this.data.orderRecords)
            wx.hideLoading()
            this.update({
                sessions: sc.sessions, orderRecords: sc.orders,
                activePlan: value, packageName: '', countChoice: '',
                planSessionIndex: -1, page: 'packages',
            })
            this.toast('已应用「' + (value || '默认方案') + '」，可在这里调整套餐')
            return
        }
        if (this.data.planTarget === 'session') {
            patch.formPlan = value
        } else {
            patch.activePlan = value
            // 切换方案后重置套餐选择，避免旧方案的套餐名残留
            const first = (this.data.packagesCloud || []).filter(function (p) {
                return (p.plan || '') === value
            })[0]
            patch.packageName = first ? first.name : ''
            patch.countChoice = ''
        }
        this.update(patch)
    },
    async addPlan() {
        const name = String(this.data.planInput || '').trim()
        if (!name) { this.toast('请输入方案名称'); return }
        if (name === '默认方案') { this.toast('「默认方案」已存在'); return }
        if ((this.data.plansCloud || []).indexOf(name) >= 0) { this.toast('该方案已存在'); return }
        const list = (this.data.plansCloud || []).concat([name])
        const patch = { plansCloud: list, planInput: '', sheetShow: false }
        // 从场次卡片进入：新方案同时应用到该场次，并直接进入套餐管理
        if (this.data.planTarget === 'session' && this.data.planSessionIndex >= 0) {
            const i = this.data.planSessionIndex
            const s = this.data.sessions[i]
            if (s) {
                wx.showLoading({ title: '保存中' })
                const res = await cloud.saveSession(Object.assign({}, s, { plan: name }), s)
                if (res.error) { wx.hideLoading(); this.toast('保存失败，请重试'); return }
                const sRes = await cloud.loadSessions()
                const sc = this.scopedData(sRes.rows, this.data.orderRecords)
                wx.hideLoading()
                patch.sessions = sc.sessions
                patch.orderRecords = sc.orders
                patch.activePlan = name
                patch.packageName = ''
                patch.countChoice = ''
                patch.planSessionIndex = -1
                patch.page = 'packages'
            }
        } else if (this.data.planTarget === 'session') {
            patch.formPlan = name
        } else {
            patch.activePlan = name
            patch.packageName = ''
            patch.countChoice = ''
        }
        this.update(patch)
        await this.writeConfigNow()
        this.toast('方案已创建，可开始添加套餐')
    },
    // 就地保存方案名：
    // · 内置默认方案（from ''）只改显示名 defaultPlanName，套餐与场次仍挂 ''，绝不新建方案。
    // · 自定义方案原地改名，套餐 description 与引用场次一起迁移。
    async confirmPlanEdit() {
        if (!this.data.planEditing) return
        const from = String(this.data.planEditValue || '')
        const to = String(this.data.planEditName || '').trim()
        const done = { planEditing: false, planEditValue: '', planEditName: '', planSwipeIndex: -1 }
        if (!to) { this.update(done); this.toast('请输入方案名称'); return }
        if ((this.data.plansCloud || []).indexOf(to) >= 0 && to !== from) { this.update(done); this.toast('该方案已存在'); return }
        if (to === (from || this.data.defaultPlanName || '默认方案')) { this.update(done); this.toast('名称没有变化'); return }
        const patch = Object.assign({}, done)
        if (!from) {
            // 默认方案：只换名字，不动任何套餐 / 场次数据
            patch.defaultPlanName = to
            this.update(patch)
            await this.writeConfigNow()
            this.toast('名称已更新')
            return
        }
        wx.showLoading({ title: '保存中' })
        const res = await cloud.renamePlan(this.data.currentCoserId, this.kindOf(), from, to)
        if (res.error) { wx.hideLoading(); this.update(done); this.toast('保存失败，请重试'); return }
        patch.plansCloud = (this.data.plansCloud || []).map(function (x) { return x === from ? to : x })
        if (this.data.activePlan === from) patch.activePlan = to
        if (this.data.formPlan === from) patch.formPlan = to
        Object.assign(this.data, patch)
        await this.writeConfigNow()
        const [pRes, sRes] = await Promise.all([
            cloud.loadPackages(this.user, '', this.kindOf()),
            cloud.loadSessions(),
        ])
        const sc = this.scopedData(sRes.rows, this.data.orderRecords)
        wx.hideLoading()
        this.update({ packagesCloud: pRes, sessions: sc.sessions, orderRecords: sc.orders })
        this.toast('名称已更新')
    },
    async removePlan(e) {
        const name = String(e.currentTarget.dataset.value || '')
        if (!name) return
        const self = this
        wx.showModal({
            title: '删除方案',
            content: '将删除「' + name + '」及其下全部套餐；已应用该方案的场次会回退到默认方案。确认删除？',
            confirmText: '删除', confirmColor: '#E97878',
            success(res) {
                if (!res.confirm) { self.update({ planSwipeIndex: -1 }); return }
                const list = (self.data.plansCloud || []).filter(function (x) { return x !== name })
                self.update({ plansCloud: list, activePlan: '', sheetShow: false, renameFrom: '', planInput: '', planSwipeIndex: -1 })
                wx.showLoading({ title: '删除中' })
                Promise.all([
                    cloud.deletePlanPackages(self.data.currentCoserId, self.kindOf(), name),
                    cloud.saveConfig(self.user, self.configSnapshot(), self.kindOf()),
                ]).then(async function () {
                    const [pRes, sRes] = await Promise.all([
                        cloud.loadPackages(self.user, '', self.kindOf()),
                        cloud.loadSessions(),
                    ])
                    const sc = self.scopedData(sRes.rows, self.data.orderRecords)
                    wx.hideLoading()
                    self.update({ packagesCloud: pRes, sessions: sc.sessions, orderRecords: sc.orders })
                    self.toast('方案已删除')
                })
            },
        })
    },

    // ---------- 套餐 / 须知 / 问题 / 定金 ----------
    // 服务方：添加套餐类型；化妆师套餐不带张数，添加时直接填价格
    addPackageType() {
        this.update({ pkgNameInput: '', pkgPriceInput: '', sheetShow: true, sheetType: 'packageType', sheetTitle: '添加套餐类型' })
    },
    async confirmPackageType() {
        const name = String(this.data.pkgNameInput || '').trim()
        if (!name) { this.toast('请输入套餐类型名称'); return }
        // 同名检查只在当前方案内做：不同方案可以有同名套餐（例如都有「精修」）
        const exists = this.data.packageRows.some(function (p) { return p.name === name })
        if (exists) { this.toast('该方案下已有同名类型'); return }
        wx.showLoading({ title: '保存中' })
        let res
        if (this.data.identity === 'mua') {
            const priceRaw = String(this.data.pkgPriceInput || '').trim()
            const price = priceRaw === '' ? 0 : Number(priceRaw)
            if (!Number.isFinite(price) || price < 0) {
                wx.hideLoading()
                this.toast('请填写有效价格'); return
            }
            res = await cloud.savePackage(name, price, this.kindOf(), this.data.activePlan || '')
        } else {
            res = await cloud.savePackageType(name, this.kindOf(), this.data.activePlan || '')
        }
        wx.hideLoading()
        if (res.error) { this.toast('保存失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update({ packagesCloud: pRes, sheetShow: false })
        this.toast('类型已添加')
    },
    // 套餐类型名就地改名：只改 packages.name，不影响方案归属 / 张数 / 价格
    editPackageName(e) {
        const i = Number(e.currentTarget.dataset.i)
        const pkg = this.data.packagesCloud[i]
        if (!pkg) return
        this.update({ pkgNameEditPi: i, pkgNameEditValue: pkg.name || '' })
    },
    cancelPackageName() { this.update({ pkgNameEditPi: -1, pkgNameEditValue: '' }) },
    async confirmPackageName() {
        const i = this.data.pkgNameEditPi
        const pkg = this.data.packagesCloud[i]
        const done = { pkgNameEditPi: -1, pkgNameEditValue: '' }
        if (!pkg) { this.update(done); return }
        const name = String(this.data.pkgNameEditValue || '').trim()
        if (!name) { this.update(done); this.toast('请输入类型名称'); return }
        if (name === pkg.name) { this.update(done); return }
        const exists = this.data.packageRows.some(function (p) { return p.name === name && p.id !== pkg.id })
        if (exists) { this.update(done); this.toast('该方案下已有同名类型'); return }
        wx.showLoading({ title: '保存中' })
        const res = await cloud.renamePackageType(pkg.id, name)
        wx.hideLoading()
        if (res.error) { this.update(done); this.toast('保存失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update(Object.assign(done, { packagesCloud: pRes }))
        this.toast('类型名已保存')
    },
    // 化妆师：直接编辑套餐价格
    editPackagePrice(e) {
        const pi = Number(e.currentTarget.dataset.pi)
        const pkg = this.data.packagesCloud[pi]
        if (!pkg) return
        this.update({ optEditPi: pi, pkgPriceInput: pkg.price ? String(pkg.price) : '', sheetShow: true, sheetType: 'packagePrice', sheetTitle: '编辑套餐价格' })
    },
    async savePackagePrice() {
        const pkg = this.data.packagesCloud[this.data.optEditPi]
        if (!pkg) { this.update({ sheetShow: false }); return }
        const price = Number(this.data.pkgPriceInput)
        if (!Number.isFinite(price) || price < 0) { this.toast('请填写有效价格'); return }
        wx.showLoading({ title: '保存中' })
        const res = await cloud.savePackagePrice(pkg.id, price)
        wx.hideLoading()
        if (res.error) { this.toast('保存失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update({ packagesCloud: pRes, sheetShow: false })
        this.toast('价格已保存')
    },
    // 摄影师：删除套餐类型
    async removePackageType(e) {
        const i = Number(e.currentTarget.dataset.i)
        const p = this.data.packagesCloud[i]
        if (!p || !p.id) { this.toast('该类型尚未保存到云端'); return }
        wx.showLoading({ title: '删除中' })
        const res = await cloud.deletePackageRow(p.id)
        wx.hideLoading()
        if (res.error) { this.toast('删除失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update({ packagesCloud: pRes })
        this.toast('类型已删除')
    },
    // 摄影师：添加 / 编辑某类型的张数选项
    addCountOption(e) {
        const pi = Number(e.currentTarget.dataset.i)
        this.update({ optEditPi: pi, optEditCi: -1, optCountInput: '', optPriceInput: '', sheetShow: true, sheetType: 'countOption', sheetTitle: '添加张数选项' })
    },
    editCountOption(e) {
        const pi = Number(e.currentTarget.dataset.pi)
        const ci = Number(e.currentTarget.dataset.ci)
        const pkg = this.data.packagesCloud[pi]
        const opt = pkg && pkg.counts && pkg.counts[ci]
        if (!opt) return
        this.update({
            optEditPi: pi, optEditCi: ci,
            optCountInput: String(opt.count), optPriceInput: String(opt.price),
            sheetShow: true, sheetType: 'countOption', sheetTitle: '编辑张数选项',
        })
    },
    async saveCountOption() {
        const d = this.data
        const count = Number(d.optCountInput)
        const price = Number(d.optPriceInput)
        if (!Number.isFinite(count) || count <= 0) { this.toast('请填写有效张数'); return }
        if (!Number.isFinite(price) || price < 0) { this.toast('请填写有效价格'); return }
        const pkg = d.packagesCloud[d.optEditPi]
        if (!pkg) { this.update({ sheetShow: false }); return }
        const counts = (pkg.counts || []).slice()
        const opt = { count: count, price: price }
        if (d.optEditCi >= 0) counts[d.optEditCi] = opt
        else counts.push(opt)
        counts.sort(function (a, b) { return a.count - b.count })
        wx.showLoading({ title: '保存中' })
        const res = await cloud.savePackageCounts(pkg.id, counts, this.kindOf(), pkg.plan || '')
        wx.hideLoading()
        if (res.error) { this.toast('保存失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update({ packagesCloud: pRes, sheetShow: false })
        this.toast('张数选项已保存')
    },
    async deleteCountOption() {
        const d = this.data
        const pkg = d.packagesCloud[d.optEditPi]
        if (!pkg) { this.update({ sheetShow: false }); return }
        const counts = (pkg.counts || []).slice()
        counts.splice(d.optEditCi, 1)
        wx.showLoading({ title: '删除中' })
        const res = await cloud.savePackageCounts(pkg.id, counts, this.kindOf(), pkg.plan || '')
        wx.hideLoading()
        if (res.error) { this.toast('删除失败，请重试'); return }
        const pRes = await cloud.loadPackages(this.user, '', this.kindOf())
        this.update({ packagesCloud: pRes, sheetShow: false })
        this.toast('选项已删除')
    },
    // ---------- 自定义问题（填空 / 选择 + 可选图片） ----------
    setNewQType(e) { this.update({ newQType: e.currentTarget.dataset.t }) },
    setNewQRequired(e) { this.update({ newQRequired: e.currentTarget.dataset.required === true || e.currentTarget.dataset.required === 'true' }) },
    addQOption() {
        const opt = String(this.data.newQOptionInput || '').trim()
        if (!opt) { this.toast('请输入选项内容'); return }
        this.update({ newQOptions: this.data.newQOptions.concat([opt]), newQOptionInput: '' })
    },
    removeQOption(e) {
        const list = this.data.newQOptions.slice()
        list.splice(Number(e.currentTarget.dataset.i), 1)
        this.update({ newQOptions: list })
    },
    uploadQuestionImage() {
        const self = this
        wx.chooseMedia({
            count: 1, mediaType: ['image'], sizeType: ['compressed'],
            success(res) {
                const f = res.tempFiles && res.tempFiles[0]
                if (!f) return
                if (f.size > 500 * 1024) { self.toast('图片过大，请压缩后重试'); return }
                wx.getFileSystemManager().readFile({
                    filePath: f.tempFilePath, encoding: 'base64',
                    success(r) { self.update({ questionImage: 'data:image/jpeg;base64,' + r.data }) },
                    fail() { self.toast('读取图片失败') },
                })
            },
        })
    },
    previewQuestionImage(e) {
        const url = e.currentTarget.dataset.url
        if (url) wx.previewImage({ urls: [url] })
    },
    // 预约须知配图：选图转 base64 存进 noticeImages，随配置按身份保存，最多 6 张。
    uploadNoticeImage() {
        const self = this
        if ((this.data.noticeImages || []).length >= 6) { this.toast('最多上传 6 张图片'); return }
        wx.chooseMedia({
            count: 6 - (this.data.noticeImages || []).length,
            mediaType: ['image'], sizeType: ['compressed'],
            success(res) {
                const files = res.tempFiles || []
                if (!files.length) return
                wx.showLoading({ title: '上传中' })
                const mgr = wx.getFileSystemManager()
                const jobs = files.map(function (f) {
                    return new Promise(function (resolve) {
                        if (f.size > 1024 * 1024) { resolve(null); return }
                        mgr.readFile({
                            filePath: f.tempFilePath, encoding: 'base64',
                            success: function (r) { resolve('data:image/jpeg;base64,' + r.data) },
                            fail: function () { resolve(null) },
                        })
                    })
                })
                Promise.all(jobs).then(function (urls) {
                    wx.hideLoading()
                    const ok = urls.filter(function (u) { return !!u })
                    if (!ok.length) { self.toast('图片过大或读取失败（单张需小于 1MB）'); return }
                    const list = (self.data.noticeImages || []).concat(ok)
                    self.update({ noticeImages: list })
                    self.writeConfigNow()
                    self.toast('已添加 ' + ok.length + ' 张图片')
                })
            },
        })
    },
    clearNoticeText() {
        this.update({ noticeText: '' })
        this.writeConfigNow()
        this.toast('须知文字已清空')
    },
    removeNoticeImage(e) {
        const i = Number(e.currentTarget.dataset.i)
        const list = (this.data.noticeImages || []).slice()
        if (i < 0 || i >= list.length) return
        list.splice(i, 1)
        this.update({ noticeImages: list })
        this.writeConfigNow()
        this.toast('图片已删除')
    },
    previewNoticeImage(e) {
        const url = e.currentTarget.dataset.url
        if (url) wx.previewImage({ current: url, urls: this.data.noticeImages || [url] })
    },
    // 编辑套餐管理里的自定义问题：复用添加弹层，预填原内容；保存时替换原条目。
    editQuestion(e) {
        const i = Number(e.currentTarget.dataset.i)
        const q = (this.data.extraQuestions || [])[i]
        if (!q) return
        this.update({
            qEditIndex: i,
            questionInput: q.text || '',
            newQType: q.type || 'text',
            newQRequired: !!q.required,
            newQOptions: (q.options || []).slice(),
            newQOptionInput: '',
            questionImage: q.image || '',
            sheetShow: true, sheetType: 'question', sheetTitle: '编辑问题',
        })
    },
    async confirmQuestion() {
        const d = this.data
        const text = String(d.questionInput || '').trim()
        if (!text) { this.toast('请输入问题内容'); return }
        if (d.newQType === 'choice' && d.newQOptions.length < 2) { this.toast('选择题请至少添加 2 个选项'); return }
        const q = { text: text, type: d.newQType, required: !!d.newQRequired, options: d.newQType === 'choice' ? d.newQOptions.slice() : [], image: d.questionImage || '' }
        const list = (d.extraQuestions || []).slice()
        const editIndex = Number(d.qEditIndex)
        const isEdit = editIndex >= 0 && editIndex < list.length
        if (isEdit) list[editIndex] = q
        else list.push(q)
        this.update({ extraQuestions: list, qEditIndex: -1, questionInput: '', newQType: 'text', newQRequired: false, newQOptions: [], newQOptionInput: '', questionImage: '', sheetShow: false })
        await this.writeConfigNow()
        this.toast(isEdit ? '问题已更新' : '问题已添加')
    },
    async removeQuestion(e) {
        const i = Number(e.currentTarget.dataset.i)
        const list = this.data.extraQuestions.slice()
        list.splice(i, 1)
        this.update({ extraQuestions: list })
        await this.writeConfigNow()
    },
    // 自定义问题排序：dir = -1 上移 / 1 下移；顺序与 Coser 预约页的题目顺序一致。
    async moveQuestion(e) {
        const ds = e.currentTarget.dataset
        const i = Number(ds.i)
        const j = i + Number(ds.dir)
        const list = this.data.extraQuestions.slice()
        if (i < 0 || j < 0 || j >= list.length) return
        const tmp = list[i]
        list[i] = list[j]
        list[j] = tmp
        this.update({ extraQuestions: list })
        await this.writeConfigNow()
    },
    async setDepositMode(e) {
        this.update({ customDepositMode: e.currentTarget.dataset.mode })
        await this.writeConfigNow()
    },

    // ---------- 订单 ----------
    // Coser 已取消订单左滑删除：只有本人已取消的单据能滑出删除按钮。
    onOrderSwipeStart(e) {
        const d = e.currentTarget.dataset
        this._orderSwipe = { id: d.id, cancelled: d.cancelled === true || d.cancelled === 'true', x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false }
        if (this.data.swipeOrderId && String(this.data.swipeOrderId) !== String(d.id)) this.setData({ swipeOrderId: '' })
    },
    onOrderSwipeMove(e) {
        const s = this._orderSwipe
        if (!s || !s.cancelled) return
        const dx = e.touches[0].clientX - s.x
        const dy = e.touches[0].clientY - s.y
        if (Math.abs(dy) > Math.abs(dx)) return
        if (dx < -24) s.moved = true
    },
    onOrderSwipeEnd() {
        const s = this._orderSwipe
        this._orderSwipe = null
        if (!s || !s.cancelled || !s.moved) return
        this.setData({ swipeOrderId: s.id })
    },
    // 卡片点击：若当前有滑开的删除按钮，先收起、不打开详情，避免误触
    openOrderFromCard(e) {
        if (this.data.swipeOrderId) { this.setData({ swipeOrderId: '' }); return }
        this.openOrder(e)
    },
    async deleteCancelledOrder(e) {
        const id = e.currentTarget.dataset.id
        const order = (this.data.orderRecords || []).filter(function (o) { return String(o.id) === String(id) })[0]
        if (!order || !order.cancelled) { this.setData({ swipeOrderId: '' }); return }
        const confirm = await new Promise(function (resolve) {
            wx.showModal({
                title: '删除订单', content: '删除后不可恢复，确定删除这条已取消的预约吗？',
                success: function (res) { resolve(!!res.confirm) }, fail: function () { resolve(false) },
            })
        })
        if (!confirm) { this.setData({ swipeOrderId: '' }); return }
        wx.showLoading({ title: '删除中' })
        const res = await cloud.removeAnyCancelledOrder(id)
        wx.hideLoading()
        if (res.error) { this.toast('删除失败，请重试'); return }
        const removed = res.data && res.data.removed
        if (!removed) {
            this.toast('无权限删除或订单状态已变更')
            this.setData({ swipeOrderId: '' })
            return
        }
        // 从内存移除并重新派生视图，保持首页计数与订单列表一致
        const orders = this.data.orderRecords.filter(function (o) { return String(o.id) !== String(id) })
        this.update({ orderRecords: orders, swipeOrderId: '', sheetShow: false })
        this.toast('已删除')
    },
    // ---------- 服务方（摄影 / 化妆）场次订单左滑删除 ----------
    // 仅「已取消 + 收入为 0」可滑出删除；与 orders_delete 策略同口径，前端先拦一道。
    onProviderSwipeStart(e) {
        const d = e.currentTarget.dataset
        this._providerSwipe = {
            id: d.id, deletable: d.deletable === true || d.deletable === 'true',
            x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false,
        }
        if (this.data.providerSwipeId && String(this.data.providerSwipeId) !== String(d.id)) this.setData({ providerSwipeId: '' })
    },
    onProviderSwipeMove(e) {
        const s = this._providerSwipe
        if (!s || !s.deletable) return
        const dx = e.touches[0].clientX - s.x
        const dy = e.touches[0].clientY - s.y
        if (Math.abs(dy) > Math.abs(dx)) return
        if (dx < -24) s.moved = true
    },
    onProviderSwipeEnd() {
        const s = this._providerSwipe
        this._providerSwipe = null
        if (!s || !s.deletable || !s.moved) return
        this.setData({ providerSwipeId: s.id })
    },
    openProviderOrderFromCard(e) {
        if (this.data.providerSwipeId) { this.setData({ providerSwipeId: '' }); return }
        this.openOrder(e)
    },
    async deleteProviderOrder(e) {
        const id = e.currentTarget.dataset.id
        const order = (this.data.orderRecords || []).filter(function (o) { return String(o.id) === String(id) })[0]
        // 双保险：只删已取消且收入为 0 的订单，防止误传 id 或旧数据残留。
        if (!order || !order.cancelled || (Number(orderIncome(order)) || 0) !== 0) {
            this.setData({ providerSwipeId: '' })
            return
        }
        const confirm = await new Promise(function (resolve) {
            wx.showModal({
                title: '删除订单', content: '删除后不可恢复，确定删除这条已取消且无收入的订单吗？',
                success: function (res) { resolve(!!res.confirm) }, fail: function () { resolve(false) },
            })
        })
        if (!confirm) { this.setData({ providerSwipeId: '' }); return }
        wx.showLoading({ title: '删除中' })
        const res = await cloud.removeAnyCancelledOrder(id)
        wx.hideLoading()
        if (res.error) { this.toast('删除失败，请重试'); return }
        const removed = res.data && res.data.removed
        if (!removed) {
            this.toast('仅可删除已取消且无收入的订单')
            this.setData({ providerSwipeId: '' })
            return
        }
        const orders = this.data.orderRecords.filter(function (o) { return String(o.id) !== String(id) })
        this.update({ orderRecords: orders, providerSwipeId: '', sheetShow: false })
        this.toast('已删除')
    },
    openSessionOrders(e) { this.update({ currentOrderSession: Number(e.currentTarget.dataset.i), pageStack: [], page: 'sessionOrders', historyOpen: false, currentOrderDay: 0 }) },
    setOrderDay(e) { this.update({ currentOrderDay: Number(e.currentTarget.dataset.i) }) },
    openMySessionOrders(e) { this.update({ currentOrderSession: Number(e.currentTarget.dataset.i), pageStack: [], page: 'mySessionOrders', historyOpen: false }) },
    openOrder(e) {
        const i = Number(e.currentTarget.dataset.i || 0)
        const states = this.data.paidStates.slice()
        const bStates = this.data.balanceStates.slice()
        this.update({
            paidToggle: !!states[i % Math.max(1, states.length)],
            balanceToggle: !!bStates[i % Math.max(1, bStates.length)],
            sheetShow: true, sheetType: 'order', sheetIndex: i, sheetTitle: '订单详情',
        })
    },
    toggleBalance() { this.update({ balanceToggle: !this.data.balanceToggle }) },
    // 摄影师取消订单（跑单）：可选择是否退还定金并填写具体金额
    openCancelOrder() {
        const ix = this.data.sheetIndex % Math.max(1, this.data.orderRecords.length)
        const order = this.data.orderRecords[ix]
        const deposit = order ? (Number(order.deposit) || 0) : 0
        this.update({
            sheetType: 'cancelOrder', sheetTitle: '取消订单',
            cancelRefund: true, cancelAmountInput: deposit ? String(deposit) : '',
        })
    },
    setCancelRefund(e) { this.update({ cancelRefund: e.currentTarget.dataset.v === 'yes' }) },
    async confirmCancelOrder() {
        const ix = this.data.sheetIndex % Math.max(1, this.data.orderRecords.length)
        const order = this.data.orderRecords[ix]
        if (!order) { this.update({ sheetShow: false }); return }
        let amount = 0
        if (this.data.cancelRefund) {
            const raw = String(this.data.cancelAmountInput || '').trim()
            if (raw === '') { this.toast('请填写退还金额，不退还请选「不退还」'); return }
            amount = Number(raw)
            if (!Number.isFinite(amount) || amount < 0) { this.toast('请填写有效金额'); return }
        }
        wx.showLoading({ title: '取消中' })
        const received = receivedBeforeCancel(order)
        const res = await cloud.cancelOrder(order.id, this.data.cancelRefund, amount, received)
        wx.hideLoading()
        if (res.error) { this.toast('取消失败，请重试'); return }
        const oRes = await cloud.loadOrders()
        const sc = this.scopedData(this.data.sessions, oRes.rows)
        this.update({ orderRecords: sc.orders, sheetShow: false })
        this.toast('订单已取消')
    },
    async saveOrderDetails() {
        const ix = this.data.sheetIndex % Math.max(1, this.data.orderRecords.length)
        const order = this.data.orderRecords[ix]
        if (!order) { this.update({ sheetShow: false }); return }
        // 尾款已确认视为定金也已确认；状态只在摄影端写入。
        let status = 'pending'
        if (this.data.balanceToggle) status = 'balance_paid'
        else if (this.data.paidToggle) status = 'deposit_paid'
        wx.showLoading({ title: '保存中' })
        const res = await cloud.setOrderStatus(order.id, status)
        wx.hideLoading()
        if (res.error) { this.toast('状态保存失败，请重试'); return }
        const oRes = await cloud.loadOrders()
        const sc = this.scopedData(this.data.sessions, oRes.rows)
        this.update({ orderRecords: sc.orders, sheetShow: false })
        this.toast('订单状态已保存')
    },

    // ---------- coser ----------
    async findCode() {
        const code = String(this.data.codeInput || '').trim().toUpperCase()
        // 每次查询从云端重拉场次：服务方刚改过 / 清空过的排期能立刻反映到 Coser 端，
        // 不再因为页面内存里的旧档期而「明明清空了却没有空位」。
        const fresh = await cloud.loadSessions()
        if (!fresh.error && fresh.rows) this.update({ sessions: fresh.rows })
        const i = this.data.sessions.findIndex(function (s) { return String(s.code).toUpperCase() === code })
        if (i < 0) { this.toast('未找到该开单码'); return }
        const s = this.data.sessions[i]
        // 场次身份标记：化妆师场次显示「化妆师」，预约页不显示张数而显示妆面需求
        const kind = s.kind === 'makeup' ? 'makeup' : 'photographer'
        const plan = s.plan || ''
        this.update({
            selectedSession: i, activeScheduleDate: '', page: 'photographerPreview',
            bookingKind: kind,
            providerLabel: kind === 'makeup' ? '化妆师' : '摄影师',
            activePlan: plan,
            customCountInput: '',
        })
        // 加载该服务方的套餐 / 须知 / 自定义问题 / 定金规则（按场次身份 + 场次应用的方案隔离）
        if (s && s.ownerId) {
            const owner = await cloud.loadOwnerData(s.ownerId, kind, plan)
            const cfg = owner.config
            const patch = {
                photographerCn: owner.photographerCn || '',
                providerLabel: owner.providerLabel || (kind === 'makeup' ? '化妆师' : '摄影师'),
                noticeText: cfg.noticeText,
                noticeImages: cfg.noticeImages || [],
                extraQuestions: normQuestions(cfg.extraQuestions),
                customDepositMode: cfg.customDepositMode,
                customDepositValue: cfg.customDepositValue,
                packagesCloud: owner.packages,
            }
            // 每次扫码都清空套餐 / 张数 / 需求，让 Coser 自己选；不预选第一个（避免「无中生有」的默认选择）
            patch.packageName = ''
            patch.countChoice = ''
            patch.customCountInput = ''
            this.update(patch)
        }
    },
    chooseBookingSlot(e) {
        const patch = {
            slotChoice: e.currentTarget.dataset.start + '—' + e.currentTarget.dataset.end,
            qAnswers: [], page: 'booking',
        }
        // 主页填过 CN 就自动带入预约表
        if (!this.data.cnInput && this.data.myCn) patch.cnInput = this.data.myCn
        this.update(patch)
    },
    // 预约页问题作答：填空输入 / 选择题点选
    onQuestionInput(e) { this.setAnswer(Number(e.currentTarget.dataset.i), e.detail.value) },
    chooseQOption(e) { this.setAnswer(Number(e.currentTarget.dataset.i), e.currentTarget.dataset.opt) },
    choosePackage(e) {
        this.update({ packageName: e.currentTarget.dataset.value, countChoice: '', sheetShow: false })
    },
    chooseCount(e) {
        this.update({ countChoice: e.currentTarget.dataset.label, sheetShow: false })
    },
    // 化妆师场次：只填「妆面 / 需求」自由文本，价格按套餐计算，Coser 不能再自定价格。
    confirmCustomCount() {
        const text = String(this.data.customCountInput || '').trim()
        if (!text) { this.toast('请填写妆面 / 需求'); return }
        this.update({ sheetShow: false })
        this.toast('妆面 / 需求已填写')
    },
    toggleConsent() { this.update({ consent: !this.data.consent }) },
    async submitBooking() {
        const d = this.data
        if (!d.consent) { this.toast('请先同意预约须知'); return }
        const s = d.sessions[d.selectedSession]
        if (!s) { this.toast('场次不存在，请重新查询'); return }
        // 套餐必选：摄影 / 化妆师场次都必须先选套餐类型，空值不能提交。
        if (!d.packageName) { this.toast('请先选择套餐类型'); return }
        // 摄影场次若服务方设了张数选项，张数也必选；化妆师场次无张数配置，不校验。
        if (!d.bookingIsMakeup && (d.countOptions || []).length && !d.countChoice) {
            this.toast('请选择张数'); return
        }
        const total = Number(d.totalText) || 0
        const deposit = Number(d.depositText) || 0
        // 必填题未作答则拦下提交，逐题提示是哪一道，避免 Coser 不知道漏了什么。
        const rows = d.bookingQuestionRows || []
        for (let i = 0; i < rows.length; i += 1) {
            if (rows[i].required && !String(d.qAnswers[rows[i].i] || '').trim()) {
                this.toast('请回答必填问题：' + (rows[i].i + 1) + '、' + rows[i].text)
                return
            }
        }
        // 答案与题目一一对应
        const qa = rows.map(function (row) {
            return { q: row.text, a: String(d.qAnswers[row.i] || '') }
        })
        wx.showLoading({ title: '提交中' })
        const res = await cloud.createOrder(s, d, total, deposit, qa)
        wx.hideLoading()
        if (res.error) { this.toast(res.error.message || '提交失败，请重试'); return }
        const oRes = await cloud.loadOrders()
        if (!oRes.error) {
            const sc = this.scopedData(this.data.sessions, oRes.rows)
            // 走 update 重算派生，首页「最近预约」提交后立即同步（setData 不会重算）。
            this.update({ orderRecords: sc.orders })
        }
        this.go('result')
    },

    // 按场次转发给好友（场次操作弹层里的「分享给好友」按钮触发）
    onShareAppMessage() {
        const d = this.data
        if (d.sheetType === 'more') {
            const s = d.sessions[d.sheetIndex]
            if (s) {
                return {
                    title: (s.name || '漫拍档') + ' · 开单码 ' + s.code,
                    path: '/pages/app/app?code=' + s.code,
                }
            }
        }
        return { title: '漫拍档', path: '/pages/app/app' }
    },

    // ---------- 弹层 ----------
    openSheet(e) { this.openSheetRaw(e.currentTarget.dataset.type, e.currentTarget.dataset.i === undefined ? 0 : Number(e.currentTarget.dataset.i)) },
    openSheetRaw(type, i) {
        const titles = {
            more: '场次操作', scheduleSession: '选择场次排期', timeSlot: '编辑接单时间段', switch: '切换身份',
            slots: '选择预约时段', choosepackage: '选择套餐类型', count: '', copyDay: '从哪一天复制时间段',
            plan: '选择套餐方案', countOption: '张数选项', packageType: '添加套餐类型',
            question: '添加自定义问题', copySchedule: '复制已有场次排期',
            order: '订单详情', cancelOrder: '取消订单', packagePrice: '编辑套餐价格', about: '关于 JING',
        }
        const patch = {
            sheetShow: true, sheetType: type, sheetIndex: i,
            sheetTitle: type === 'count' ? (this.data.countSheetTitle || '张数') : (titles[type] || ''),
        }
        // 从「＋ 添加问题」进入一律重置为新增，避免上一次编辑内容残留
        if (type === 'question') Object.assign(patch, {
            qEditIndex: -1, questionInput: '', newQType: 'text', newQRequired: false,
            newQOptions: [], newQOptionInput: '', questionImage: '',
        })
        this.update(patch)
    },
    switchRole(e) { this.update({ sheetShow: false, qEditIndex: -1 }); this.setRole(e.currentTarget.dataset.role) },
    async saveNotice() { this.update({ sheetShow: false }); await this.writeConfigNow(); this.toast('须知已保存') },
    editFromSheet() { this.update({ sheetShow: false }); this.openSessionForm({ currentTarget: { dataset: { i: this.data.sheetIndex } } }) },
    viewScheduleFromSheet() { this.update({ sheetShow: false, selectedSession: this.data.sheetIndex, activeScheduleDate: '', pageStack: [], page: 'schedule' }) },
    chooseSlotSheet(e) { this.update({ slotChoice: e.currentTarget.dataset.start + '—' + e.currentTarget.dataset.end, sheetShow: false }) },
    togglePaid() { this.update({ paidToggle: !this.data.paidToggle }) },
})
