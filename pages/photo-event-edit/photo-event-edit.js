const auth = require('../../utils/auth')
const store = require('../../utils/store')

let slotKey = 0

Page({
    data: {
        id: null,
        name: '',
        eventDate: '',
        remark: '',
        code: '',
        slots: [],
        saving: false,
    },
    async onLoad(options) {
        const user = await auth.requireSession('/pages/photo-event-edit/photo-event-edit' + (options.id ? '?id=' + options.id : ''))
        if (!user) return
        wx.setNavigationBarTitle({ title: options.id ? '编辑场次' : '新建场次' })
        if (options.id) {
            wx.showLoading({ title: '加载中' })
            const res = await store.events.list()
            wx.hideLoading()
            if (res.error) {
                wx.showToast({ title: '加载失败', icon: 'none' })
                return
            }
            const ev = (res.data || []).find(function (x) { return String(x.id) === String(options.id) })
            if (!ev) {
                wx.showToast({ title: '场次不存在', icon: 'none' })
                return
            }
            let slots = []
            try { slots = JSON.parse(ev.slots || '[]') } catch (e) { slots = [] }
            slots = slots.map(function (s) {
                slotKey += 1
                return { key: 'k' + slotKey, time: s.time || '', capacity: s.capacity }
            })
            this.setData({
                id: ev.id,
                name: ev.name,
                eventDate: store.formatDate(ev.event_date),
                remark: ev.remark || '',
                code: ev.code || '',
                slots: slots,
            })
        }
    },
    onName(e) { this.setData({ name: e.detail.value }) },
    onRemark(e) { this.setData({ remark: e.detail.value }) },
    onDate(e) { this.setData({ eventDate: e.detail.value }) },
    addSlot() {
        slotKey += 1
        const slots = this.data.slots.concat([{ key: 'k' + slotKey, time: '', capacity: 2 }])
        this.setData({ slots: slots })
    },
    onSlotTime(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const slots = this.data.slots.slice()
        slots[idx].time = e.detail.value
        this.setData({ slots: slots })
    },
    onSlotCapacity(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const slots = this.data.slots.slice()
        slots[idx].capacity = e.detail.value
        this.setData({ slots: slots })
    },
    removeSlot(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const slots = this.data.slots.slice()
        slots.splice(idx, 1)
        this.setData({ slots: slots })
    },
    async save() {
        const name = (this.data.name || '').trim()
        const eventDate = this.data.eventDate
        if (!name) { wx.showToast({ title: '请填写漫展名称', icon: 'none' }); return }
        if (!eventDate) { wx.showToast({ title: '请选择举办日期', icon: 'none' }); return }
        const slots = this.data.slots
            .filter(function (s) { return (s.time || '').trim() !== '' })
            .map(function (s) {
                const cap = Number(s.capacity)
                return { time: s.time.trim(), capacity: Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : 1 }
            })

        let code = this.data.code
        if (!code) {
            const existing = await store.events.list()
            const used = (existing.data || []).map(function (ev) { return ev.code }).filter(Boolean)
            code = store.makeCode(used)
        }
        const payload = {
            name: name,
            event_date: eventDate,
            slots: JSON.stringify(slots),
            remark: (this.data.remark || '').trim(),
            code: code,
        }
        this.setData({ saving: true })
        wx.showLoading({ title: '保存中' })
        const result = this.data.id
            ? await store.events.update(this.data.id, payload)
            : await store.events.create(payload)
        wx.hideLoading()
        this.setData({ saving: false })
        if (result.error) {
            wx.showToast({ title: result.error.message || '保存失败', icon: 'none' })
            return
        }
        this.setData({ code: code })
        wx.showModal({
            title: '已保存',
            content: '开单码：' + code + '\n把码或转发卡片发给 coser 即可预约。',
            confirmText: '复制开单码',
            cancelText: '知道了',
            success(res) {
                if (res.confirm) {
                    wx.setClipboardData({ data: code })
                }
                wx.navigateBack()
            },
        })
    },
})
