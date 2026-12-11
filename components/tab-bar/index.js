const PHOTO_TABS = [
    { key: 'home', label: '首页', icon: '⌂', path: '/pages/photo-home/photo-home' },
    { key: 'events', label: '场次', icon: '◷', path: '/pages/photo-events/photo-events' },
    { key: 'packages', label: '套餐', icon: '¥', path: '/pages/photo-packages/photo-packages' },
    { key: 'orders', label: '订单', icon: '▤', path: '/pages/photo-orders/photo-orders' },
    { key: 'profile', label: '我的', icon: '', path: '/pages/profile/profile' },
]

const COSER_TABS = [
    { key: 'home', label: '首页', icon: '⌂', path: '/pages/customer-home/customer-home' },
    { key: 'notice', label: '须知', icon: '▣', path: '/pages/notice-view/notice-view' },
    { key: 'orders', label: '我的预约', icon: '▤', path: '/pages/customer-orders/customer-orders' },
    { key: 'profile', label: '我的', icon: '', path: '/pages/profile/profile' },
]

Component({
    properties: {
        current: { type: String, value: '' },
        role: { type: String, value: '' },
    },
    data: {
        items: COSER_TABS,
    },
    observers: {
        role(value) {
            const items = value === 'photographer' ? PHOTO_TABS : COSER_TABS
            this.setData({ items: items })
        },
    },
    lifetimes: {
        attached() {
            const role = this.data.role || (getApp().globalData.role === 'photographer' ? 'photographer' : 'coser')
            this.setData({ items: role === 'photographer' ? PHOTO_TABS : COSER_TABS })
        },
    },
    methods: {
        onTap(e) {
            const item = e.currentTarget.dataset.item
            if (!item || item.key === this.data.current) return
            wx.reLaunch({ url: item.path })
        },
    },
})
