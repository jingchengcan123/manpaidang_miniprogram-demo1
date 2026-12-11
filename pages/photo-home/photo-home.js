const auth = require('../../utils/auth')
const store = require('../../utils/store')

Page({
    data: {
        loading: true,
        stats: { events: 0, packages: 0, orders: 0, pending: 0 },
        recent: [],
    },
    async onShow() {
        const user = await auth.requireSession('/pages/photo-home/photo-home')
        if (!user) return
        this.loadData(user)
    },
    async loadData(user) {
        this.setData({ loading: true })
        const [eventsRes, packagesRes, ordersRes] = await Promise.all([
            store.events.list(),
            store.packages.list(),
            store.orders.list(),
        ])
        if (eventsRes.error || packagesRes.error || ordersRes.error) {
            const err = eventsRes.error || packagesRes.error || ordersRes.error
            wx.showToast({ title: '加载失败：' + (err.message || '请重试'), icon: 'none' })
            this.setData({ loading: false })
            return
        }
        const orders = ordersRes.data || []
        this.setData({
            loading: false,
            stats: {
                events: store.ownedBy(eventsRes.data, user).length,
                packages: store.ownedBy(packagesRes.data, user).length,
                orders: orders.length,
                pending: orders.filter(function (o) { return o.status === 'pending' }).length,
            },
            recent: orders.slice(0, 4).map(this.decorate),
        })
    },
    decorate(order) {
        const s = store.STATUS[order.status] || { label: order.status, color: '#64748b' }
        const bgMap = {
            pending: '#fff7e6', deposit_paid: '#e6f7f4', completed: '#f1f2f6', cancelled: '#f1f2f6',
        }
        return Object.assign({}, order, {
            statusLabel: s.label,
            statusColor: s.color,
            statusBg: bgMap[order.status] || '#f1f2f6',
            depositText: store.money(order.deposit),
            timeText: store.formatDate(order.created_at),
        })
    },
    go(e) {
        wx.redirectTo({ url: e.currentTarget.dataset.url })
    },
})
