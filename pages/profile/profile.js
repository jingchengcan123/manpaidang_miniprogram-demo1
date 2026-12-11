const app = getApp()
const auth = require('../../utils/auth')
const store = require('../../utils/store')

Page({
    data: {
        role: 'coser',
        isPhoto: false,
        roleLabel: 'coser',
        nickname: '',
        avatarIcon: '👕',
        cn: '',
        saving: false,
    },
    async onShow() {
        const user = await auth.requireSession('/pages/profile/profile')
        if (!user) return
        const isPhoto = app.globalData.role === 'photographer'
        const nickname = auth.displayName(user)
        const res = await store.profiles.list()
        let profile = null
        if (!res.error) {
            profile = (res.data || []).filter(function (p) {
                return p.user_id === auth.userId(user)
            })[0]
        }
        this.setData({
            role: isPhoto ? 'photographer' : 'coser',
            isPhoto: isPhoto,
            roleLabel: isPhoto ? '摄影' : 'coser',
            nickname: nickname,
            avatarIcon: isPhoto ? '📷' : '👕',
            cn: profile ? (profile.cn || '') : '',
        })
    },
    onCN(e) { this.setData({ cn: e.detail.value }) },
    async saveCN() {
        const user = await auth.getSession().then(function (r) { return r.user })
        if (!user) return
        const res = await store.profiles.list()
        if (res.error || !(res.data || []).length) {
            wx.showToast({ title: '资料未就绪，请重新进入', icon: 'none' })
            return
        }
        const mine = (res.data || []).filter(function (p) { return p.user_id === auth.userId(user) })[0]
        if (!mine) return
        this.setData({ saving: true })
        const result = await store.profiles.update(mine.id, { cn: (this.data.cn || '').trim() })
        this.setData({ saving: false })
        if (result.error) {
            wx.showToast({ title: result.error.message || '保存失败', icon: 'none' })
            return
        }
        try { wx.setStorageSync('lastCN', (this.data.cn || '').trim()) } catch (e) { /* ignore */ }
        wx.showToast({ title: '已保存', icon: 'success' })
    },
    go(e) { wx.redirectTo({ url: e.currentTarget.dataset.url }) },
    switchRole() { wx.reLaunch({ url: '/pages/role/role?force=1' }) },
    async logout() {
        wx.showModal({
            title: '退出登录',
            content: '确定退出当前账号吗？',
            confirmColor: '#e5484d',
            success: async (res) => {
                if (!res.confirm) return
                await auth.signOut()
                try {
                    wx.removeStorageSync('role')
                    wx.removeStorageSync('pendingRole')
                    wx.removeStorageSync('lastCN')
                } catch (e) { /* ignore */ }
                app.setUser(null)
                await app.retryBootstrap()
                wx.reLaunch({ url: '/pages/role/role?force=1' })
            },
        })
    },
})
