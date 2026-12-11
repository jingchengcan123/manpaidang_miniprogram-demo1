const auth = require('../../utils/auth')
const store = require('../../utils/store')

// 须知按身份各存一条，且新版内容放在 content 的 JSON 里；旧页面只读 content 字符串 + images 字段，
// 所以文字显示成整段 JSON、图片永远是空的。这里按身份解析，摄影 / 化妆各展示一份。
function noticeKind(row) {
    try {
        const raw = JSON.parse((row && row.content) || '')
        if (raw && raw.kind) return raw.kind === 'makeup' ? 'makeup' : 'photographer'
    } catch (e) { /* 旧格式纯文本按摄影处理 */ }
    return 'photographer'
}

function splitLines(text) {
    return String(text || '').split(/\r?\n/)
}

function decodeNotice(row) {
    if (!row) return { text: '', images: [], lines: [] }
    let raw = null
    try { raw = JSON.parse(row.content || '') } catch (e) { raw = null }
    if (raw && raw._v === 2) {
        const text = raw.noticeText || ''
        return {
            text: text,
            images: Array.isArray(raw.noticeImages) ? raw.noticeImages : [],
            lines: splitLines(text),
        }
    }
    let images = []
    try { images = JSON.parse(row.images || '[]') } catch (e) { images = [] }
    const text = row.content || ''
    return { text: text, images: images, lines: splitLines(text) }
}

Page({
    data: {
        loading: true,
        sections: [],
    },
    async onLoad(options) {
        const user = await auth.requireSession('/pages/notice-view/notice-view' + (options.eventId ? '?eventId=' + options.eventId : ''))
        if (!user) return
        const [noticesRes, eventsRes] = await Promise.all([
            store.notices.list(),
            options.eventId ? store.events.list() : Promise.resolve({ data: [], error: null }),
        ])
        const all = noticesRes.error ? [] : (noticesRes.data || [])
        const event = options.eventId && !eventsRes.error
            ? (eventsRes.data || []).find(function (ev) { return String(ev.id) === String(options.eventId) })
            : null
        const rows = event
            ? all.filter(function (n) { return String(n.owner_id) === String(event.owner_id) })
            : all
        const kinds = event
            ? [event.kind === 'makeup' ? 'makeup' : 'photographer']
            : ['photographer', 'makeup']

        const sections = kinds.map(function (kind) {
            const matched = rows.filter(function (n) { return noticeKind(n) === kind })
            const chosen = matched.filter(function (n) { return !!n.content })[0] || matched[0]
            const info = decodeNotice(chosen)
            return {
                kind: kind,
                label: kind === 'makeup' ? '化妆师预约须知' : '摄影师预约须知',
                lines: info.lines,
                images: info.images,
                empty: !info.text && !info.images.length,
            }
        })
        const usable = sections.filter(function (s) { return !s.empty })
        this.setData({ sections: usable.length ? usable : sections, loading: false })
    },
    previewImage(e) {
        const si = Number(e.currentTarget.dataset.s)
        const ii = Number(e.currentTarget.dataset.i)
        const sec = (this.data.sections || [])[si]
        if (!sec || !sec.images[ii]) return
        wx.previewImage({ current: sec.images[ii], urls: sec.images })
    },
})
