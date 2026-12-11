const auth = require('../../utils/auth')
const store = require('../../utils/store')

Page({
    data: {
        loading: true,
        error: '',
        list: [],
    },
    async onShow() {
        const user = await auth.requireSession('/pages/photo-events/photo-events')
        if (!user) return
        this.loadData(user)
    },
    async loadData(user) {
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
        const list = store.ownedBy(eventsRes.data, user).map(function (ev) {
            const bookedCount = orders.filter(function (o) {
                return String(o.event_id) === String(ev.id) && o.status !== 'cancelled'
            }).length
            return Object.assign({}, ev, {
                dateText: store.formatDate(ev.event_date),
                slots: store.decorateSlots(ev, orders),
                bookedCount: bookedCount,
            })
        })
        this.setData({ loading: false, list: list })
    },
    addEvent() {
        wx.redirectTo({ url: '/pages/photo-event-edit/photo-event-edit' })
    },
    editEvent(e) {
        wx.redirectTo({ url: '/pages/photo-event-edit/photo-event-edit?id=' + e.currentTarget.dataset.id })
    },
    copyCode(e) {
        const code = e.currentTarget.dataset.code
        if (!code) return
        wx.setClipboardData({
            data: code,
            success() { wx.showToast({ title: '开单码已复制', icon: 'success' }) },
        })
    },
    onShareAppMessage(e) {
        const dataset = (e && e.target && e.target.dataset) || {}
        const code = dataset.code || ''
        const name = dataset.name || '漫展场次'
        return {
            title: '『' + name + '』档期开放中，点我填写预约',
            path: '/pages/book/book' + (code ? '?code=' + code : ''),
        }
    },
    deleteEvent(e) {
        const id = e.currentTarget.dataset.id
        const name = e.currentTarget.dataset.name
        wx.showModal({
            title: '删除场次',
            content: '确定删除「' + name + '」吗？已有订单会保留，但会失去场次关联。',
            confirmColor: '#e5484d',
            success: async (res) => {
                if (!res.confirm) return
                wx.showLoading({ title: '删除中' })
                const result = await store.events.remove(id)
                wx.hideLoading()
                if (result.error) {
                    wx.showToast({ title: result.error.message || '删除失败', icon: 'none' })
                    return
                }
                wx.showToast({ title: '已删除', icon: 'success' })
                const user = await auth.getSession().then(function (r) { return r.user })
                if (user) this.loadData(user)
            },
        })
    },
})
