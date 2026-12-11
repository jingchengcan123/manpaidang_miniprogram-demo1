const auth = require('./utils/auth')

App({
    globalData: {
        appName: '漫拍档',
        role: '',
        user: null,
    },
    onLaunch() {
        try {
            this.globalData.role = wx.getStorageSync('role') || ''
        } catch (e) {
            this.globalData.role = ''
        }
        // 无感登录：启动即静默换取微信身份，用户不需要点任何登录按钮。
        this.readyPromise = this.bootstrap()
    },
    async bootstrap() {
        const session = await auth.getSession()
        let user = session.user
        if (!user) {
            const result = await auth.signInWithWechat()
            user = result.user
        }
        this.setUser(user)
        return user
    },
    retryBootstrap() {
        this.readyPromise = this.bootstrap()
        return this.readyPromise
    },
    setRole(role) {
        this.globalData.role = role
        try { wx.setStorageSync('role', role) } catch (e) { /* ignore */ }
    },
    setUser(user) {
        this.globalData.user = user || null
    },
    homePath() {
        const role = this.globalData.role
        return (role === 'photographer' || role === 'makeup')
            ? '/pages/photo-home/photo-home'
            : '/pages/customer-home/customer-home'
    },
})
