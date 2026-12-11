const app = getApp()
const store = require('../../utils/store')

Page({
    data: {
        checking: true,
        error: '',
    },
    async onLoad(options) {
        const user = await app.readyPromise
        if (!user) {
            this.setData({ checking: false, error: '微信身份获取失败，请重试' })
            return
        }
        // 从个人中心进入时强制显示身份页；正常启动已选过身份则直接进主页。
        if (options && options.force === '1') {
            this.setData({ checking: false })
            return
        }
        const res = await store.profiles.list()
        if (!res.error) {
            const mine = store.profileOf(res.data, user)
            if (mine.length > 0 && mine[0].role) {
                app.setRole(mine[0].role)
                // 静默补齐摄影默认套餐与须知，不阻塞进入。
                store.ensureProfile(user, mine[0].role)
                wx.reLaunch({ url: app.homePath() })
                return
            }
        }
        this.setData({ checking: false })
    },
    chooseRole(e) {
        const role = e.currentTarget.dataset.role
        try { wx.setStorageSync('pendingRole', role) } catch (err) { /* ignore */ }
        app.setRole(role)
        wx.vibrateShort && wx.vibrateShort({ type: 'light' })
        wx.navigateTo({ url: '/pages/login/login' })
    },
    async retry() {
        this.setData({ checking: true, error: '' })
        const user = await app.retryBootstrap()
        if (!user) {
            this.setData({ checking: false, error: '微信身份获取失败，请重试' })
            return
        }
        const res = await store.profiles.list()
        if (!res.error) {
            const mine = store.profileOf(res.data, user)
            if (mine.length > 0 && mine[0].role) {
                app.setRole(mine[0].role)
                // 静默补齐摄影默认套餐与须知，不阻塞进入。
                store.ensureProfile(user, mine[0].role)
                wx.reLaunch({ url: app.homePath() })
                return
            }
        }
        this.setData({ checking: false })
    },
})
