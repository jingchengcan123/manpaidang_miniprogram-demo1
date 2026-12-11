const auth = require('../../utils/auth')
const store = require('../../utils/store')

const BG = {
    pending: '#fff7e6', deposit_paid: '#e6f7f4', completed: '#f1f2f6', cancelled: '#f1f2f6',
}

Page({
    data: {
        loading: true,
        error: '',
        list: [],
        swipeId: '',   // 当前左滑展开的订单 id，同时只展开一张卡片
    },
    async onShow() {
        const user = await auth.requireSession('/pages/customer-orders/customer-orders')
        if (!user) return
        this.loadData()
    },
    async loadData() {
        this.setData({ loading: true, error: '' })
        const res = await store.orders.list()
        if (res.error) {
            this.setData({ loading: false, error: '加载失败：' + (res.error.message || '请重试') })
            return
        }
        const list = (res.data || []).map(function (order) {
            const s = store.STATUS[order.status] || { label: order.status, color: '#64748b' }
            const raw = order.answers
            const answers = typeof raw === 'string' ? store.parseJSON(raw, {}) : (raw || {})
            const answerList = Object.keys(answers).map(function (label) {
                return { label: label, value: String(answers[label] === true ? '是' : answers[label] === false ? '否' : answers[label]) }
            })
            return Object.assign({}, order, {
                statusLabel: s.label,
                statusColor: s.color,
                statusBg: BG[order.status] || '#f1f2f6',
                totalText: store.money(order.total),
                depositText: store.money(order.deposit),
                timeText: store.formatDate(order.created_at),
                answerList: answerList,
                answersOpen: false,
                answerToggleText: answerList.length ? '查看我的回答（' + answerList.length + '）' : '',
            })
        })
        this.setData({ loading: false, list: list, swipeId: '' })
    },
    // 左滑删除：仅「已取消」订单可滑出删除按钮；其他状态点了也不会展开。
    onSwipeStart(e) {
        const d = e.currentTarget.dataset
        this._swipe = { id: d.id, cancelled: d.cancelled === true || d.cancelled === 'true', x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false }
        // 点到另一张卡片时，先收起之前展开的那张
        if (this.data.swipeId && String(this.data.swipeId) !== String(d.id)) this.setData({ swipeId: '' })
    },
    onSwipeMove(e) {
        const s = this._swipe
        if (!s || !s.cancelled) return
        const dx = e.touches[0].clientX - s.x
        const dy = e.touches[0].clientY - s.y
        // 横向位移明显大于纵向才算左滑，避免竖向滚动误触发
        if (Math.abs(dy) > Math.abs(dx)) return
        if (dx < -24) s.moved = true
    },
    onSwipeEnd() {
        const s = this._swipe
        this._swipe = null
        if (!s || !s.cancelled || !s.moved) return
        this.setData({ swipeId: s.id })
    },
    async deleteCancelledOrder(e) {
        const id = e.currentTarget.dataset.id
        const item = (this.data.list || []).filter(function (o) { return String(o.id) === String(id) })[0]
        // 双保险：前端再次确认是本人可见的已取消订单，防止误传 id
        if (!item || item.status !== 'cancelled') { this.setData({ swipeId: '' }); return }
        const confirm = await new Promise(function (resolve) {
            wx.showModal({
                title: '删除订单', content: '删除后不可恢复，确定删除这条已取消的预约吗？',
                success: function (res) { resolve(!!res.confirm) }, fail: function () { resolve(false) },
            })
        })
        if (!confirm) { this.setData({ swipeId: '' }); return }
        wx.showLoading({ title: '删除中' })
        const res = await store.orders.remove(id)
        wx.hideLoading()
        if (res.error) {
            wx.showToast({ title: '删除失败，请重试', icon: 'none' })
            return
        }
        const removed = res.data && res.data.removed
        if (!removed) {
            wx.showToast({ title: '无权限删除或订单状态已变更', icon: 'none' })
            this.loadData()
            return
        }
        this.setData({
            list: this.data.list.filter(function (o) { return String(o.id) !== String(id) }),
            swipeId: '',
        })
        wx.showToast({ title: '已删除', icon: 'success' })
    },
    toggleAnswers(e) {
        const id = e.currentTarget.dataset.id
        const list = this.data.list.map(function (item) {
            if (String(item.id) !== String(id)) return item
            const open = !item.answersOpen
            return Object.assign({}, item, {
                answersOpen: open,
                answerToggleText: open ? '收起我的回答' : '查看我的回答（' + item.answerList.length + '）',
            })
        })
        this.setData({ list: list })
    },
    goHome() { wx.redirectTo({ url: '/pages/customer-home/customer-home' }) },
})
