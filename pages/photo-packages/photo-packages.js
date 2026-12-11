const auth = require('../../utils/auth')
const store = require('../../utils/store')

Page({
    data: {
        user: null,
        loading: true,
        error: '',
        list: [],
        showModal: false,
        editingId: null,
        form: { name: '', price: '', description: '' },
        saving: false,
    },
    async onShow() {
        const user = await auth.requireSession('/pages/photo-packages/photo-packages')
        if (!user) return
        this.setData({ user: user })
        this.loadData()
    },
    async loadData() {
        this.setData({ loading: true, error: '' })
        const res = await store.packages.list()
        if (res.error) {
            this.setData({ loading: false, error: '加载失败：' + (res.error.message || '请重试') })
            return
        }
        const list = store.ownedBy(res.data, this.data.user).map(function (p) {
            const n = Number(p.price) || 0
            return Object.assign({}, p, {
                priceText: store.money(n),
                depositText: store.money(n * 0.5),
            })
        })
        this.setData({ loading: false, list: list })
    },
    showAdd() {
        this.setData({
            showModal: true,
            editingId: null,
            form: { name: '', price: '', description: '' },
        })
    },
    editPkg(e) {
        const item = e.currentTarget.dataset.item
        this.setData({
            showModal: true,
            editingId: item.id,
            form: { name: item.name, price: String(item.price), description: item.description || '' },
        })
    },
    hideModal() { this.setData({ showModal: false }) },
    noop() {},
    onFormName(e) { this.setData({ 'form.name': e.detail.value }) },
    onFormPrice(e) { this.setData({ 'form.price': e.detail.value }) },
    onFormDesc(e) { this.setData({ 'form.description': e.detail.value }) },
    async savePkg() {
        const form = this.data.form
        const name = (form.name || '').trim()
        const price = Number(form.price)
        if (!name) { wx.showToast({ title: '请填写套餐名称', icon: 'none' }); return }
        if (!Number.isFinite(price) || price < 0) { wx.showToast({ title: '请填写有效单价', icon: 'none' }); return }
        const payload = {
            name: name,
            price: price,
            description: (form.description || '').trim(),
        }
        this.setData({ saving: true })
        wx.showLoading({ title: '保存中' })
        const result = this.data.editingId
            ? await store.packages.update(this.data.editingId, payload)
            : await store.packages.create(payload)
        wx.hideLoading()
        this.setData({ saving: false })
        if (result.error) {
            wx.showToast({ title: result.error.message || '保存失败', icon: 'none' })
            return
        }
        this.setData({ showModal: false })
        wx.showToast({ title: '已保存', icon: 'success' })
        this.loadData()
    },
    deletePkg(e) {
        const id = e.currentTarget.dataset.id
        const name = e.currentTarget.dataset.name
        wx.showModal({
            title: '删除套餐',
            content: '确定删除「' + name + '」吗？',
            confirmColor: '#e5484d',
            success: async (res) => {
                if (!res.confirm) return
                wx.showLoading({ title: '删除中' })
                const result = await store.packages.remove(id)
                wx.hideLoading()
                if (result.error) {
                    wx.showToast({ title: result.error.message || '删除失败', icon: 'none' })
                    return
                }
                wx.showToast({ title: '已删除', icon: 'success' })
                this.loadData()
            },
        })
    },
})
