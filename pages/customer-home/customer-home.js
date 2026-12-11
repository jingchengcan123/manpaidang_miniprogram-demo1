const auth = require('../../utils/auth')
const store = require('../../utils/store')

Page({
    data: {
        loading: true,
        error: '',
        searchError: '',
        code: '',
        matched: null,
        list: [],
        all: [],
    },
    async onLoad(options) {
        if (options.code) {
            this.setData({ code: String(options.code).toUpperCase() })
        }
    },
    async onShow() {
        const user = await auth.requireSession('/pages/customer-home/customer-home')
        if (!user) return
        await this.loadData()
        if (this.data.code) this.searchCode()
    },
    async loadData() {
        this.setData({ loading: true, error: '' })
        const [eventsRes, ordersRes] = await Promise.all([
            store.events.list(),
            store.orders.list(),
        ])
        if (eventsRes.error || ordersRes.error) {
            const err = eventsRes.error || ordersRes.error
            this.setData({ loading: false, error: '加载失败：' + (err.message || '请重试') })
            return
        }
        const orders = ordersRes.data || []
        const all = (eventsRes.data || []).map(function (ev) {
            const slots = store.decorateSlots(ev, orders)
            const totalRemain = slots.reduce(function (sum, s) { return sum + s.remain }, 0)
            return Object.assign({}, ev, {
                dateText: store.formatDate(ev.event_date),
                slots: slots,
                slotCount: slots.length,
                totalRemain: totalRemain,
            })
        })
        this.setData({ loading: false, all: all, list: all })
    },
    onCode(e) { this.setData({ code: (e.detail.value || '').toUpperCase(), searchError: '' }) },
    searchCode() {
        const code = (this.data.code || '').trim().toUpperCase()
        if (!code) { this.setData({ searchError: '请输入开单码', matched: null }); return }
        const matched = this.data.all.filter(function (ev) {
            return (ev.code || '').toUpperCase() === code
        })[0]
        if (!matched) {
            this.setData({ searchError: '没有找到该开单码对应的档期，请核对后重试', matched: null })
            return
        }
        this.setData({ searchError: '', matched: matched })
        wx.showToast({ title: '已找到档期', icon: 'success' })
    },
    goBook(e) {
        wx.redirectTo({ url: '/pages/book/book?eventId=' + e.currentTarget.dataset.id })
    },
    goNotice() { wx.redirectTo({ url: '/pages/notice-view/notice-view' }) },
    goOrders() { wx.redirectTo({ url: '/pages/customer-orders/customer-orders' }) },
})
