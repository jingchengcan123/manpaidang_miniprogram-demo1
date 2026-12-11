Component({
    properties: {
        title: { type: String, value: '' },
        subtitle: { type: String, value: '' },
    },
    data: {
        roleIcon: '👕',
        isCoser: true,
    },
    lifetimes: {
        attached() {
            const role = getApp().globalData.role
            const isCoser = role !== 'photographer' && role !== 'makeup'
            this.setData({
                isCoser: isCoser,
                roleIcon: isCoser ? '👕' : (role === 'makeup' ? '🖌️' : '📷'),
            })
        },
    },
    methods: {
        // 左上角：回到上一步；没有上级页面时回到当前身份的主页。
        goBack() {
            const pages = getCurrentPages()
            if (pages.length > 1) {
                wx.navigateBack({ delta: 1 })
                return
            }
            wx.reLaunch({ url: getApp().homePath() })
        },
        // 右上角身份图标：直接回当前身份主页，不进身份页。
        goHome() {
            wx.reLaunch({ url: getApp().homePath() })
        },
    },
})
