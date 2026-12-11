const auth = require('../../utils/auth')
const store = require('../../utils/store')
const scheduleExport = require('../../utils/schedule-export')

const BG = {
    pending: '#fff7e6', deposit_paid: '#e6f7f4', completed: '#f1f2f6', cancelled: '#f1f2f6',
}

Page({
    data: {
        loading: true,
        error: '',
        filter: 'all',
        list: [],
        all: [],
        exportEvents: [],
        exportNames: [],
        exportIndex: -1,
        exporting: false,
    },
    async onShow() {
        const user = await auth.requireSession('/pages/photo-orders/photo-orders')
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
        const all = (res.data || []).map(this.decorate)
        const eventMap = {}
        all.forEach(function (o) {
            if (o.status === 'cancelled') return
            if (!eventMap[o.event_id]) eventMap[o.event_id] = o.event_name
        })
        const exportEvents = Object.keys(eventMap).map(function (id) {
            return { id: id, name: eventMap[id] }
        })
        this.setData({
            loading: false,
            all: all,
            list: this.applyFilter(all, this.data.filter),
            exportEvents: exportEvents,
            exportNames: exportEvents.map(function (e) { return e.name }),
        })
    },
    decorate(order) {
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
            answerToggleText: answerList.length ? '查看问卷回答（' + answerList.length + '）' : '',
        })
    },
    toggleAnswers(e) {
        const id = e.currentTarget.dataset.id
        const list = this.data.list.map(function (item) {
            if (String(item.id) !== String(id)) return item
            const open = !item.answersOpen
            return Object.assign({}, item, {
                answersOpen: open,
                answerToggleText: open ? '收起回答' : '查看问卷回答（' + item.answerList.length + '）',
            })
        })
        this.setData({ list: list })
    },
    applyFilter(all, filter) {
        if (filter === 'all') return all
        return all.filter(function (o) { return o.status === filter })
    },
    setFilter(e) {
        const key = e.currentTarget.dataset.key
        this.setData({ filter: key, list: this.applyFilter(this.data.all, key) })
    },
    onExportEvent(e) { this.setData({ exportIndex: Number(e.detail.value) }) },
    async exportSchedule() {
        if (this.data.exporting) return
        const ev = this.data.exportEvents[this.data.exportIndex]
        if (!ev) { wx.showToast({ title: '请选择要导出的场次', icon: 'none' }); return }
        const rows = this.data.all.filter(function (o) {
            return o.status !== 'cancelled' && String(o.event_id) === String(ev.id)
        }).sort(function (a, b) {
            return String(a.slot).localeCompare(String(b.slot))
        }).map(function (o) {
            return { time: o.slot, cn: o.cn, role: o.character_name }
        })
        if (rows.length === 0) { wx.showToast({ title: '该场次暂无预约', icon: 'none' }); return }

        this.setData({ exporting: true })
        wx.showLoading({ title: '生成图片' })
        const rendered = await scheduleExport.render('scheduleCanvas', {
            title: ev.name + ' · 档期时间表',
            subtitle: '共 ' + rows.length + ' 位 coser · 按预约时段排序',
            rows: rows,
        })
        if (rendered.error) {
            wx.hideLoading()
            this.setData({ exporting: false })
            wx.showToast({ title: '生成图片失败', icon: 'none' })
            return
        }
        const saved = await scheduleExport.save(rendered.filePath)
        wx.hideLoading()
        this.setData({ exporting: false })
        if (saved.error) {
            wx.showToast({ title: '保存失败，请检查相册权限', icon: 'none' })
            return
        }
        wx.showToast({ title: '已保存到相册', icon: 'success' })
    },
    async changeStatus(e) {
        const id = e.currentTarget.dataset.id
        const status = e.currentTarget.dataset.status
        const label = store.statusLabel(status)
        const tip = status === 'deposit_paid'
            ? '确认已收到这位 coser 的微信转账定金（¥' + (e.currentTarget.dataset.deposit || '') + '）吗？'
            : '确定将该订单标记为「' + label + '」吗？'
        wx.showModal({
            title: status === 'deposit_paid' ? '确认收到定金' : '更新订单状态',
            content: tip,
            success: async (res) => {
                if (!res.confirm) return
                wx.showLoading({ title: '更新中' })
                const result = await store.orders.update(id, { status: status })
                wx.hideLoading()
                if (result.error) {
                    wx.showToast({ title: result.error.message || '更新失败', icon: 'none' })
                    return
                }
                wx.showToast({ title: '已更新', icon: 'success' })
                this.loadData()
            },
        })
    },
})
