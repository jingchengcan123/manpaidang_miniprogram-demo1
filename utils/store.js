// 云端数据访问层：账号档案 / 场次 / 套餐 / 须知 / 问题 / 订单。
// owner 由服务端 auth.uid() 决定，客户端不提交 owner_id / user_id。
const { cloud } = require('./cloud')
const { createTableAccess } = require('./workbuddy-data-access')
const { userId } = require('./auth')

const profiles = createTableAccess(cloud, {
    table: 'profiles',
    columns: ['id', 'user_id', 'role', 'nickname', 'cn', 'created_at'],
    orderBy: { column: 'id', ascending: true },
})

const events = createTableAccess(cloud, {
    table: 'events',
    columns: ['id', 'owner_id', 'name', 'event_date', 'code', 'slots', 'remark', 'created_at'],
    orderBy: { column: 'event_date', ascending: false },
})

const packages = createTableAccess(cloud, {
    table: 'packages',
    columns: ['id', 'owner_id', 'name', 'price', 'description', 'created_at'],
    orderBy: { column: 'id', ascending: true },
})

const notices = createTableAccess(cloud, {
    table: 'notices',
    columns: ['id', 'owner_id', 'content', 'images', 'updated_at'],
    orderBy: { column: 'id', ascending: true },
})

const questions = createTableAccess(cloud, {
    table: 'questions',
    columns: ['id', 'owner_id', 'label', 'kind', 'options', 'required', 'enabled', 'sort_order', 'created_at'],
    orderBy: { column: 'sort_order', ascending: true },
})

const orders = createTableAccess(cloud, {
    table: 'orders',
    columns: ['id', 'cn', 'character_name', 'event_id', 'event_name', 'slot', 'code',
        'package_id', 'package_name', 'package_price', 'shoot_type',
        'total', 'deposit', 'status', 'remark', 'agreed', 'answers',
        'coser_id', 'photographer_id', 'created_at'],
    orderBy: { column: 'id', descending: true },
})

const STATUS = {
    pending: { label: '待确认', color: '#d97706' },
    deposit_paid: { label: '已交定金', color: '#0d9488' },
    completed: { label: '已完成', color: '#64748b' },
    cancelled: { label: '已取消', color: '#94a3b8' },
}

function statusLabel(status) {
    return (STATUS[status] && STATUS[status].label) || status || '待确认'
}

function formatDate(value) {
    if (!value) return ''
    const d = new Date(value)
    if (isNaN(d.getTime())) return String(value).slice(0, 10)
    const m = d.getMonth() + 1
    const day = d.getDate()
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day)
}

function money(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '0'
    return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

// 只看属于当前账号的记录（公开读的表需要在客户端过滤归属）。
function ownedBy(list, user) {
    const uid = userId(user)
    return (list || []).filter(function (row) { return String(row.owner_id) === String(uid) })
}

// profiles 表用 user_id 归属，不能用 owner_id 过滤 —— 否则每次登录都会误判为无档案。
function profileOf(list, user) {
    const uid = userId(user)
    return (list || []).filter(function (row) { return String(row.user_id) === String(uid) })
}

function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms) })
}

function parseJSON(text, fallback) {
    try { return JSON.parse(text || '') } catch (e) { return fallback }
}

// 6 位开单码：去掉易混淆字符，避免 coser 输错。
function makeCode(existingCodes) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const used = {};
    (existingCodes || []).forEach(function (code) { if (code) used[code] = true })
    for (let attempt = 0; attempt < 40; attempt += 1) {
        let code = ''
        for (let i = 0; i < 6; i += 1) {
            code += chars.charAt(Math.floor(Math.random() * chars.length))
        }
        if (!used[code]) return code
    }
    return String(Date.now()).slice(-6)
}

// 按订单占用情况计算每个时段剩余名额。
function decorateSlots(event, orders) {
    let slots = parseJSON(event && event.slots, [])
    const booked = {}
    ;(orders || []).forEach(function (order) {
        if (String(order.event_id) !== String(event.id)) return
        if (order.status === 'cancelled') return
        booked[order.slot] = (booked[order.slot] || 0) + 1
    })
    return slots.map(function (slot) {
        const capacity = Number(slot.capacity || 0)
        const taken = booked[slot.time] || 0
        return {
            time: slot.time || '',
            capacity: capacity,
            remain: Math.max(0, capacity - taken),
        }
    })
}

// 登录后确保账号档案存在。云端会话刚建立时 token 可能短暂未同步，
// 这里做有限重试；并发创建撞唯一约束时，重新读取即视为成功。
// 不再自动补默认套餐 / 须知：删光后就是空的，重新登录也不会「冒」出示例数据。
async function ensureProfile(user, role) {
    if (!user) return { error: { message: '未登录' } }
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
        // 数据库请求依赖 SDK 内部 token，先刷新一次会话再操作。
        try {
            const sessionRes = await cloud.auth.getSession()
            if (sessionRes.error) {
                lastError = sessionRes.error
            } else if (sessionRes.data && sessionRes.data.user) {
                user = sessionRes.data.user
            }
        } catch (e) { /* 用传入的 user 继续尝试 */ }

        const listRes = await profiles.list()
        if (!listRes.error) {
            const mine = profileOf(listRes.data, user)
            if (mine.length > 0) {
                if (role && String(mine[0].role) !== String(role)) {
                    const updated = await profiles.update(mine[0].id, { role: role })
                    if (!updated.error) return { error: null }
                    lastError = updated.error
                } else {
                    return { error: null }
                }
            } else {
                const created = await profiles.create({
                    role: role || 'coser',
                    nickname: user.name || user.nickName || '',
                    cn: '',
                })
                if (!created.error) return { error: null }
                lastError = created.error
                const recheck = await profiles.list()
                if (!recheck.error && profileOf(recheck.data, user).length > 0) return { error: null }
            }
        } else {
            lastError = listRes.error
        }
        if (attempt < 2) await delay(300 * (attempt + 1))
    }
    return { error: lastError || { message: '账号初始化失败，请重试' } }
}

module.exports = {
    cloud, profiles, events, packages, notices, questions, orders,
    STATUS, statusLabel, formatDate, money,
    ownedBy, profileOf, parseJSON, makeCode, decorateSlots, ensureProfile,
}
