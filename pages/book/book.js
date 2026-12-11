const auth = require('../../utils/auth')
const store = require('../../utils/store')

const SHOOT_TYPES = ['单人', '双人', '三人', '四人团片', '自行填写']

// 摄影 / 化妆师共用同一个 owner_id，但各存一条须知；必须按场次身份精确命中，
// 否则 Coser 取到另一条空须知，文字和图片都看不见。
function noticeKind(row) {
    try {
        const raw = JSON.parse((row && row.content) || '')
        if (raw && raw.kind) return raw.kind === 'makeup' ? 'makeup' : 'photographer'
    } catch (e) { /* 旧格式纯文本：按摄影处理 */ }
    return 'photographer'
}

// 须知内容兼容两种存储：新版 content 是含 _v/noticeText/noticeImages 的 JSON；旧版 content 是纯文本 + images 字段。
// lines 按真实换行拆开，渲染时一行一个 text 节点：不依赖 WXSS 的 white-space，
// 避免部分机型上 view 里的 \n 被合并成空格、须知挤成一坨。
function noticeLines(text) {
    return String(text || '').split(/\r?\n/)
}

function decodeNotice(row) {
    if (!row) return { text: '', images: [], lines: noticeLines('') }
    let raw = null
    try { raw = JSON.parse(row.content || '') } catch (e) { raw = null }
    if (raw && raw._v === 2) {
        const text = raw.noticeText || ''
        return {
            text: text,
            images: Array.isArray(raw.noticeImages) ? raw.noticeImages : [],
            lines: noticeLines(text),
        }
    }
    let images = []
    try { images = JSON.parse(row.images || '[]') } catch (e) { images = [] }
    const text = row.content || ''
    return { text: text, images: images, lines: noticeLines(text) }
}

Page({
    data: {
        cn: '',
        character: '',
        remark: '',
        events: [],
        eventNames: [],
        eventIndex: -1,
        slots: [],
        slotIndex: -1,
        packages: [],
        packageIndex: -1,
        shootTypes: SHOOT_TYPES,
        shootType: '',
        shootCustom: '',
        questionList: [],
        agreed: false,
        showNotice: false,
        noticeContent: '',
        noticeImages: [],
        noticeLines: [],
        submitting: false,
        unitPriceText: '0',
        totalText: '0',
        depositText: '0',
    },
    async onLoad(options) {
        const user = await auth.requireSession('/pages/book/book' + this.buildQuery(options))
        if (!user) return
        this.setData({ user: user })

        const [eventsRes, packagesRes, noticesRes, questionsRes, ordersRes, profilesRes] = await Promise.all([
            store.events.list(),
            store.packages.list(),
            store.notices.list(),
            store.questions.list(),
            store.orders.list(),
            store.profiles.list(),
        ])
        if (eventsRes.error || packagesRes.error || questionsRes.error) {
            wx.showToast({ title: '数据加载失败，请重试', icon: 'none' })
            return
        }

        const orders = ordersRes.data || []
        let events = eventsRes.data || []
        if (options.code) {
            const code = String(options.code).toUpperCase()
            events = events.filter(function (ev) { return (ev.code || '').toUpperCase() === code })
            if (events.length === 0) {
                wx.showToast({ title: '开单码无效或档期已删除', icon: 'none' })
            }
        }
        events = events.map(function (ev) {
            return Object.assign({}, ev, { slots: store.decorateSlots(ev, orders) })
        })

        let eventIndex = -1
        if (options.eventId) {
            eventIndex = events.findIndex(function (e) { return String(e.id) === String(options.eventId) })
        } else if (events.length === 1) {
            eventIndex = 0
        }
        const event = eventIndex >= 0 ? events[eventIndex] : null

        const ownerPackages = event
            ? (packagesRes.data || []).filter(function (p) { return p.owner_id === event.owner_id })
            : []
        const packages = ownerPackages.map(function (p) {
            const n = Number(p.price) || 0
            return Object.assign({}, p, { priceValue: n, priceText: store.money(n) })
        })

        const ownerNotices = event
            ? (noticesRes.data || []).filter(function (n) {
                return String(n.owner_id) === String(event.owner_id) &&
                    noticeKind(n) === (event.kind === 'makeup' ? 'makeup' : 'photographer')
            })
            : (noticesRes.data || [])
        const noticeInfo = decodeNotice(ownerNotices[0] || null)
        let noticeContent = noticeInfo.text
        let noticeImages = noticeInfo.images
        let noticeLineList = noticeInfo.lines

        const ownerQuestions = event
            ? (questionsRes.data || []).filter(function (q) { return q.owner_id === event.owner_id && q.enabled !== false })
            : []
        const questionList = ownerQuestions.map(function (q) {
            let optionList = []
            try { optionList = JSON.parse(q.options || '[]') } catch (e) { optionList = [] }
            return Object.assign({}, q, { optionList: optionList, value: '' })
        })

        let cn = ''
        if (!profilesRes.error) {
            const mine = (profilesRes.data || []).filter(function (p) {
                return p.user_id === auth.userId(user)
            })[0]
            cn = mine ? (mine.cn || '') : ''
        }

        this.setData({
            cn: cn,
            events: events,
            eventNames: events.map(function (e) { return e.name }),
            eventIndex: eventIndex,
            slots: event ? event.slots : [],
            packages: packages,
            questionList: questionList,
            noticeContent: noticeContent,
            noticeImages: noticeImages,
            noticeLines: noticeLineList,
        })
        this.recalc()
    },
    buildQuery(options) {
        if (options.code) return '?code=' + encodeURIComponent(options.code)
        if (options.eventId) return '?eventId=' + encodeURIComponent(options.eventId)
        return ''
    },
    onCN(e) { this.setData({ cn: e.detail.value }) },
    onCharacter(e) { this.setData({ character: e.detail.value }) },
    onRemark(e) { this.setData({ remark: e.detail.value }) },
    onEventChange(e) {
        const idx = Number(e.detail.value)
        const ev = this.data.events[idx]
        const self = this
        wx.showLoading({ title: '加载中' })
        Promise.all([
            store.packages.list(),
            store.notices.list(),
            store.questions.list(),
            store.orders.list(),
        ]).then(function (results) {
            wx.hideLoading()
            if (!ev || results[0].error || results[2].error) return
            const orders = results[3].data || []
            const packages = (results[0].data || []).filter(function (p) {
                return p.owner_id === ev.owner_id
            }).map(function (p) {
                const n = Number(p.price) || 0
                return Object.assign({}, p, { priceValue: n, priceText: store.money(n) })
            })
            const noticeInfo = decodeNotice((results[1].data || []).filter(function (n) {
                return String(n.owner_id) === String(ev.owner_id) &&
                    noticeKind(n) === (ev.kind === 'makeup' ? 'makeup' : 'photographer')
            })[0])
            let noticeContent = noticeInfo.text
            let noticeImages = noticeInfo.images
            let noticeLineList = noticeInfo.lines
            const questionList = (results[2].data || []).filter(function (q) {
                return q.owner_id === ev.owner_id && q.enabled !== false
            }).map(function (q) {
                let optionList = []
                try { optionList = JSON.parse(q.options || '[]') } catch (err) { optionList = [] }
                return Object.assign({}, q, { optionList: optionList, value: '' })
            })
            self.setData({
                eventIndex: idx,
                slots: store.decorateSlots(ev, orders),
                slotIndex: -1,
                packages: packages,
                packageIndex: -1,
                questionList: questionList,
                noticeContent: noticeContent,
                noticeImages: noticeImages,
                noticeLines: noticeLineList,
            })
            self.recalc()
        })
    },
    onSlotTap(e) {
        const idx = Number(e.currentTarget.dataset.index)
        if (this.data.slots[idx] && this.data.slots[idx].remain <= 0) {
            wx.showToast({ title: '该时段名额已满', icon: 'none' })
            return
        }
        this.setData({ slotIndex: idx })
    },
    onPackageTap(e) {
        this.setData({ packageIndex: Number(e.currentTarget.dataset.index) })
        this.recalc()
    },
    onShootTypeTap(e) { this.setData({ shootType: e.currentTarget.dataset.value }) },
    onShootCustom(e) { this.setData({ shootCustom: e.detail.value }) },
    onAnswerInput(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const list = this.data.questionList.slice()
        if (!list[idx]) return
        list[idx].value = e.detail.value
        this.setData({ questionList: list })
    },
    onAnswerChoice(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const list = this.data.questionList.slice()
        if (!list[idx]) return
        list[idx].value = e.currentTarget.dataset.value
        this.setData({ questionList: list })
    },
    recalc() {
        const p = this.data.packages[this.data.packageIndex]
        const unit = p ? p.priceValue : 0
        this.setData({
            unitPriceText: store.money(unit),
            totalText: store.money(unit),
            depositText: store.money(unit * 0.5),
        })
    },
    toggleAgree() { this.setData({ agreed: !this.data.agreed }) },
    openNotice() { this.setData({ showNotice: true }) },
    closeNotice() { this.setData({ showNotice: false }) },
    noop() {},
    confirmNotice() { this.setData({ agreed: true, showNotice: false }) },

    async submit() {
        const d = this.data
        if (!(d.cn || '').trim()) { wx.showToast({ title: '请填写你的 CN', icon: 'none' }); return }
        if (!(d.character || '').trim()) { wx.showToast({ title: '请填写出的角色名', icon: 'none' }); return }
        if (d.eventIndex < 0) { wx.showToast({ title: '请选择漫展场次', icon: 'none' }); return }
        if (d.slotIndex < 0) { wx.showToast({ title: '请选择预约时间', icon: 'none' }); return }
        if (d.packageIndex < 0) { wx.showToast({ title: '请选择修图套餐', icon: 'none' }); return }
        if (!d.shootType) { wx.showToast({ title: '请选择拍摄类型', icon: 'none' }); return }
        let shootValue = d.shootType
        if (d.shootType === '自行填写') {
            shootValue = (d.shootCustom || '').trim()
            if (!shootValue) { wx.showToast({ title: '请填写拍摄类型', icon: 'none' }); return }
        }
        for (let i = 0; i < d.questionList.length; i += 1) {
            const q = d.questionList[i]
            if (q.required && !(q.value || '').trim()) {
                wx.showToast({ title: '请回答：' + q.label, icon: 'none' })
                return
            }
        }
        if (!d.agreed) { wx.showToast({ title: '请先同意预约须知', icon: 'none' }); return }

        const ev = d.events[d.eventIndex]
        const slot = d.slots[d.slotIndex]
        if (!slot || slot.remain <= 0) { wx.showToast({ title: '该时段名额已满，请重新选择', icon: 'none' }); return }
        const pkg = d.packages[d.packageIndex]
        const total = Number(pkg.priceValue) || 0
        const deposit = Math.round(total * 50) / 100
        const answers = {}
        d.questionList.forEach(function (q) {
            if ((q.value || '').trim()) answers[q.label] = q.value.trim()
        })

        const payload = {
            cn: d.cn.trim(),
            character_name: d.character.trim(),
            event_id: ev.id,
            event_name: ev.name,
            slot: slot.time,
            code: ev.code || '',
            photographer_id: ev.owner_id || '',
            package_id: pkg.id,
            package_name: pkg.name,
            package_price: total,
            shoot_type: shootValue,
            total: total,
            deposit: deposit,
            status: 'pending',
            remark: (d.remark || '').trim(),
            agreed: true,
            answers: JSON.stringify(answers),
        }

        this.setData({ submitting: true })
        wx.showLoading({ title: '提交中' })
        const result = await store.orders.create(payload)
        wx.hideLoading()
        this.setData({ submitting: false })
        if (result.error) {
            wx.showToast({ title: result.error.message || '提交失败', icon: 'none' })
            return
        }
        try { wx.setStorageSync('lastCN', d.cn.trim()) } catch (e) { /* ignore */ }
        const created = result.data || {}
        wx.redirectTo({
            url: '/pages/book-result/book-result?total=' + store.money(total) +
                '&deposit=' + store.money(deposit) + '&cn=' + encodeURIComponent(d.cn.trim()) +
                '&event=' + encodeURIComponent(ev.name) + '&slot=' + encodeURIComponent(slot.time) +
                '&id=' + (created.id || ''),
        })
    },
})
