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
        form: { label: '', kind: 'text', options: '', required: false, enabled: true },
        saving: false,
    },
    async onShow() {
        const user = await auth.requireSession('/pages/photo-questions/photo-questions')
        if (!user) return
        this.setData({ user: user })
        this.loadData()
    },
    async loadData() {
        this.setData({ loading: true, error: '' })
        const res = await store.questions.list()
        if (res.error) {
            this.setData({ loading: false, error: '加载失败：' + (res.error.message || '请重试') })
            return
        }
        const list = store.ownedBy(res.data, this.data.user).map(function (q) {
            let optionList = []
            try { optionList = JSON.parse(q.options || '[]') } catch (e) { optionList = [] }
            return Object.assign({}, q, {
                optionList: optionList,
                optionText: optionList.join('、'),
            })
        })
        this.setData({ loading: false, list: list })
    },
    showAdd() {
        this.setData({
            showModal: true,
            editingId: null,
            form: { label: '', kind: 'text', options: '', required: false, enabled: true },
        })
    },
    editQ(e) {
        const item = e.currentTarget.dataset.item
        this.setData({
            showModal: true,
            editingId: item.id,
            form: {
                label: item.label,
                kind: item.kind || 'text',
                options: (item.optionList || []).join(','),
                required: !!item.required,
                enabled: item.enabled !== false,
            },
        })
    },
    hideModal() { this.setData({ showModal: false }) },
    noop() {},
    onLabel(e) { this.setData({ 'form.label': e.detail.value }) },
    onOptions(e) { this.setData({ 'form.options': e.detail.value }) },
    onKind(e) { this.setData({ 'form.kind': e.currentTarget.dataset.kind }) },
    toggleFlag(e) {
        const key = e.currentTarget.dataset.key
        const form = Object.assign({}, this.data.form)
        form[key] = !form[key]
        this.setData({ form: form })
    },
    async saveQ() {
        const form = this.data.form
        const label = (form.label || '').trim()
        if (!label) { wx.showToast({ title: '请填写问题内容', icon: 'none' }); return }
        let optionList = []
        if (form.kind === 'choice') {
            optionList = (form.options || '').split(/[,，]/).map(function (s) { return s.trim() }).filter(Boolean)
            if (optionList.length < 2) { wx.showToast({ title: '请至少填写两个选项', icon: 'none' }); return }
        }
        const editingId = this.data.editingId
        const current = editingId
            ? this.data.list.filter(function (q) { return String(q.id) === String(editingId) })[0]
            : null
        const payload = {
            label: label,
            kind: form.kind,
            options: JSON.stringify(optionList),
            required: !!form.required,
            enabled: !!form.enabled,
            sort_order: current ? current.sort_order : this.data.list.length,
        }
        this.setData({ saving: true })
        wx.showLoading({ title: '保存中' })
        const result = this.data.editingId
            ? await store.questions.update(this.data.editingId, payload)
            : await store.questions.create(payload)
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
    deleteQ(e) {
        const id = e.currentTarget.dataset.id
        const label = e.currentTarget.dataset.label
        wx.showModal({
            title: '删除问题',
            content: '确定删除「' + label + '」吗？',
            confirmColor: '#e5484d',
            success: async (res) => {
                if (!res.confirm) return
                wx.showLoading({ title: '删除中' })
                const result = await store.questions.remove(id)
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
