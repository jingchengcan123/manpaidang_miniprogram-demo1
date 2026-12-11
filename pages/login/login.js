const app = getApp()
const store = require('../../utils/store')

// 无感登录的中转页：身份获取与账号建档都不需要用户操作。
Page({
    data: {
        checking: true,
        role: 'coser',
        roleLabel: '我是 coser',
        roleIcon: '👕',
        redirect: '',
        error: '',
        initFailed: false,
    },
    async onLoad(options) {
        let role = ''
        try { role = wx.getStorageSync('pendingRole') || '' } catch (e) { role = '' }
        role = role === 'photographer' ? 'photographer' : 'coser'
        const redirect = options.redirect ? decodeURIComponent(options.redirect) : ''
        this.setData({
            role: role,
            roleLabel: role === 'photographer' ? '我是摄影' : '我是 coser',
            roleIcon: role === 'photographer' ? '📷' : '👕',
            redirect: redirect && redirect.indexOf('/pages/login/') !== 0 ? redirect : '',
        })

        const user = await app.readyPromise
        if (!user) {
            this.setData({ checking: false, initFailed: true, error: '微信身份获取失败，请重试' })
            return
        }
        await this.enterApp(user)
    },
    async enterApp(user) {
        this.setData({ checking: true, error: '', initFailed: false })
        const profileResult = await store.ensureProfile(user, this.data.role)
        if (profileResult.error) {
            this.setData({
                checking: false,
                initFailed: true,
                error: '账号初始化失败：' + ((profileResult.error && profileResult.error.message) || '请重试'),
            })
            return
        }
        app.setRole(this.data.role)
        const target = this.data.redirect || (this.data.role === 'photographer'
            ? '/pages/photo-home/photo-home'
            : '/pages/customer-home/customer-home')
        wx.reLaunch({ url: target })
    },
    async retry() {
        this.setData({ checking: true, error: '', initFailed: false })
        const user = await app.retryBootstrap()
        if (!user) {
            this.setData({ checking: false, initFailed: true, error: '微信身份获取失败，请重试' })
            return
        }
        await this.enterApp(user)
    },
    backToRole() {
        wx.reLaunch({ url: '/pages/role/role' })
    },
})
