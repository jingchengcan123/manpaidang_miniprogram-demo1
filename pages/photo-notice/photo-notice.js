const auth = require('../../utils/auth')
const store = require('../../utils/store')

const fs = wx.getFileSystemManager()

Page({
    data: {
        user: null,
        loading: true,
        id: null,
        content: '',
        images: [],
        saving: false,
    },
    async onLoad() {
        const user = await auth.requireSession('/pages/photo-notice/photo-notice')
        if (!user) return
        this.setData({ user: user })
        const res = await store.notices.list()
        const mine = store.ownedBy(res.data, user)
        if (!res.error && mine.length > 0) {
            const n = mine[0]
            let images = []
            try { images = JSON.parse(n.images || '[]') } catch (e) { images = [] }
            this.setData({ id: n.id, content: n.content || '', images: images, loading: false })
        } else {
            this.setData({ loading: false })
        }
    },
    onContent(e) { this.setData({ content: e.detail.value }) },
    chooseImage() {
        const self = this
        wx.chooseMedia({
            count: 6 - this.data.images.length,
            mediaType: ['image'],
            sourceType: ['album', 'camera'],
            sizeType: ['compressed'],
            success(res) {
                const files = res.tempFiles || []
                if (files.length === 0) return
                wx.showLoading({ title: '处理中' })
                Promise.all(files.map(function (f) { return self.compressToBase64(f.tempFilePath) }))
                    .then(function (items) {
                        wx.hideLoading()
                        const tooBig = items.some(function (s) { return s.length > 1.5 * 1024 * 1024 })
                        if (tooBig) {
                            wx.showToast({ title: '图片过大，请换一张或截图后重试', icon: 'none' })
                            return
                        }
                        const merged = self.data.images.concat(items)
                        if (merged.length > 6) {
                            wx.showToast({ title: '最多上传 6 张图片', icon: 'none' })
                            return
                        }
                        self.setData({ images: merged })
                    })
                    .catch(function () {
                        wx.hideLoading()
                        wx.showToast({ title: '图片处理失败', icon: 'none' })
                    })
            },
        })
    },
    compressToBase64(filePath) {
        const self = this
        return new Promise(function (resolve, reject) {
            // 先压缩到合适尺寸，避免数据库存储过大
            wx.compressImage({
                src: filePath,
                quality: 65,
                compressedWidth: 1080,
                success(comp) {
                    self.readAsDataUri(comp.tempFilePath).then(resolve).catch(reject)
                },
                fail() {
                    self.readAsDataUri(filePath).then(resolve).catch(reject)
                },
            })
        })
    },
    readAsDataUri(path) {
        return new Promise(function (resolve, reject) {
            try {
                const bytes = fs.readFileSync(path, 'binary')
                const b = new Uint8Array(bytes.length)
                for (let i = 0; i < bytes.length; i++) b[i] = bytes.charCodeAt(i) & 0xff
                let mime = 'image/jpeg'
                if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) mime = 'image/png'
                else if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) mime = 'image/gif'
                else if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) mime = 'image/webp'
                const data = fs.readFileSync(path, 'base64')
                resolve('data:' + mime + ';base64,' + data)
            } catch (e) {
                reject(e)
            }
        })
    },
    removeImage(e) {
        const idx = Number(e.currentTarget.dataset.index)
        const images = this.data.images.slice()
        images.splice(idx, 1)
        this.setData({ images: images })
    },
    previewImage(e) {
        wx.previewImage({
            current: this.data.images[Number(e.currentTarget.dataset.index)],
            urls: this.data.images,
        })
    },
    async save() {
        const payload = {
            content: this.data.content || '',
            images: JSON.stringify(this.data.images),
            updated_at: new Date().toISOString(),
        }
        this.setData({ saving: true })
        wx.showLoading({ title: '保存中' })
        const result = this.data.id
            ? await store.notices.update(this.data.id, payload)
            : await store.notices.create(payload)
        wx.hideLoading()
        this.setData({ saving: false })
        if (result.error) {
            wx.showToast({ title: result.error.message || '保存失败', icon: 'none' })
            return
        }
        wx.showToast({ title: '已保存', icon: 'success' })
        if (!this.data.id && result.data) {
            this.setData({ id: result.data.id })
        }
    },
})
