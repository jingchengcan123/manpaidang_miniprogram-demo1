Page({
    data: {
        cn: '', event: '', slot: '', total: '0', deposit: '0', id: '',
    },
    onLoad(options) {
        this.setData({
            cn: decodeURIComponent(options.cn || ''),
            event: decodeURIComponent(options.event || ''),
            slot: decodeURIComponent(options.slot || ''),
            total: options.total || '0',
            deposit: options.deposit || '0',
            id: options.id || '',
        })
    },
    goOrders() {
        wx.redirectTo({ url: '/pages/customer-orders/customer-orders' })
    },
    goHome() {
        wx.redirectTo({ url: '/pages/customer-home/customer-home' })
    },
})
