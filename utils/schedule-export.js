// 时间表导出：Canvas 绘制「时间 / CN / 角色名 / 张数构成(妆面) / 定金 / 尾款」六列表格并保存到相册。
// 摄影师列是「张数 / 构成」（支持「3单2双1三」「6单普修，4单调色」等长文本，两行绘制）；
// 化妆师列是「妆面」（如「日常妆 / 全妆」），定金 / 尾款只放数字，列宽更窄。
// 后三列由订单自动带出，仅摄影师 / 化妆师导出图片时可见；使用旧版 canvas API 避免 Skyline 兼容差异。

const PAGE_W = 1000
const TOP_H = 170
const HEAD_H = 72
const ROW_H = 72
const BOTTOM_H = 96
const PAD = 36

// 摄影师：六列按内容比例分配；张数列最宽（放「几单几双几三」），金额列由订单自动填入。
const COLS_PHOTO = [
    { key: 'time', label: '时间', ratio: 0.19 },
    { key: 'cn', label: 'CN', ratio: 0.16 },
    { key: 'role', label: '角色名', ratio: 0.18 },
    { key: 'count', label: '张数 / 构成', ratio: 0.26 },
    { key: 'deposit', label: '定金', ratio: 0.105 },
    { key: 'balance', label: '尾款', ratio: 0.105 },
]

// 化妆师：第 4 列换成「妆面」，定金 / 尾款只放数字，收窄。
const COLS_MAKEUP = [
    { key: 'time', label: '时间', ratio: 0.20 },
    { key: 'cn', label: 'CN', ratio: 0.18 },
    { key: 'role', label: '角色名', ratio: 0.20 },
    { key: 'count', label: '妆面', ratio: 0.22 },
    { key: 'deposit', label: '定金', ratio: 0.10 },
    { key: 'balance', label: '尾款', ratio: 0.10 },
]

function columnsOf(options) {
    return options && options.makeup ? COLS_MAKEUP : COLS_PHOTO
}

function contentHeight(rowCount) {
    return TOP_H + HEAD_H + rowCount * ROW_H + BOTTOM_H
}

// 逐字符测量，超出列宽就截断加省略号；不依赖 measureText 的返回值类型。
function fitText(ctx, value, maxWidth) {
    const text = String(value == null ? '' : value)
    let out = ''
    for (let i = 0; i < text.length; i += 1) {
        const next = out + text.charAt(i)
        let width = 0
        try { width = ctx.measureText(next).width || 0 } catch (e) { width = next.length * 20 }
        if (width > maxWidth) break
        out = next
    }
    if (out.length < text.length) {
        return out.slice(0, Math.max(0, out.length - 1)) + '…'
    }
    return out
}

// 按列宽逐字符拆成最多 maxLines 行；放不下的内容在最后一行截断加省略号。
// 调用前需先 setFontSize，measureText 依赖当前字号。
function wrapLines(ctx, value, maxWidth, maxLines) {
    const text = String(value == null ? '' : value)
    const lines = []
    let rest = text
    for (let n = 0; n < maxLines && rest.length; n += 1) {
        let out = ''
        for (let i = 0; i < rest.length; i += 1) {
            const next = out + rest.charAt(i)
            let width = 0
            try { width = ctx.measureText(next).width || 0 } catch (e) { width = next.length * 18 }
            if (width > maxWidth) break
            out = next
        }
        if (!out.length) break
        lines.push(out)
        rest = rest.slice(out.length)
    }
    if (rest.length && lines.length) {
        const last = lines[lines.length - 1]
        lines[lines.length - 1] = last.slice(0, Math.max(0, last.length - 1)) + '…'
    }
    return lines
}

// 旧版 canvas 没有可靠的 textAlign，用 measureText 自己算水平居中，避免各端差异。
function centerText(ctx, value, centerX, y) {
    const text = String(value == null ? '' : value)
    let width = 0
    try { width = ctx.measureText(text).width || 0 } catch (e) { width = text.length * 20 }
    ctx.fillText(text, centerX - width / 2, y)
}

function draw(ctx, options) {
    const rows = options.rows || []
    const COLS = columnsOf(options)
    const height = contentHeight(rows.length)
    const colW = COLS.map(function (c) { return (PAGE_W - PAD * 2) * c.ratio })

    ctx.setFillStyle('#F7F7F9')
    ctx.fillRect(0, 0, PAGE_W, height)
    ctx.setFillStyle('#34C759')
    ctx.fillRect(0, 0, PAGE_W, 10)

    ctx.setFillStyle('#111111')
    ctx.setFontSize(38)
    centerText(ctx, fitText(ctx, options.title || '档期时间表', PAGE_W - PAD * 2), PAGE_W / 2, 86)
    ctx.setFillStyle('#8A8A91')
    ctx.setFontSize(22)
    centerText(ctx, fitText(ctx, options.subtitle || '', PAGE_W - PAD * 2), PAGE_W / 2, 134)

    const tableTop = TOP_H
    ctx.setFillStyle('#EAF8EE')
    ctx.fillRect(PAD, tableTop, PAGE_W - PAD * 2, HEAD_H)
    ctx.setFillStyle('#239342')
    ctx.setFontSize(24)
    let x = PAD
    COLS.forEach(function (col, i) {
        centerText(ctx, col.label, x + colW[i] / 2, tableTop + HEAD_H / 2 + 9)
        x += colW[i]
    })

    rows.forEach(function (row, index) {
        const y = tableTop + HEAD_H + index * ROW_H
        ctx.setFillStyle(index % 2 === 0 ? '#ffffff' : '#FBFBFC')
        ctx.fillRect(PAD, y, PAGE_W - PAD * 2, ROW_H)
        ctx.setFillStyle('#E8E8ED')
        ctx.fillRect(PAD, y + ROW_H - 1, PAGE_W - PAD * 2, 1)

        ctx.setFillStyle('#333333')
        ctx.setFontSize(22)
        let cx = PAD
        COLS.forEach(function (col, i) {
            const value = col.key === 'role' ? (row.role || row.character || row.character_name || '可预约') : row[col.key]
            if (col.key === 'count') {
                // 张数构成文本较长：缩小字号并最多两行，避免「6单普修，4单调色」被截没。
                ctx.setFontSize(18)
                const lines = wrapLines(ctx, value, colW[i] - 20, 2)
                const baseY = y + ROW_H / 2 - (lines.length - 1) * 11 + 6
                lines.forEach(function (ln, li) { centerText(ctx, ln, cx + colW[i] / 2, baseY + li * 22) })
                ctx.setFontSize(22)
            } else {
                centerText(ctx, fitText(ctx, value, colW[i] - 20), cx + colW[i] / 2, y + ROW_H / 2 + 9)
            }
            cx += colW[i]
        })
    })

    ctx.setFillStyle('#E8E8ED')
    ctx.fillRect(PAD, tableTop, 1, HEAD_H + rows.length * ROW_H)
    ctx.fillRect(PAD + PAGE_W - PAD * 2 - 1, tableTop, 1, HEAD_H + rows.length * ROW_H)
    let vx = PAD
    COLS.forEach(function (col, i) {
        vx += colW[i]
        if (i < COLS.length - 1) ctx.fillRect(vx, tableTop, 1, HEAD_H + rows.length * ROW_H)
    })

    ctx.setFillStyle('#8A8A91')
    ctx.setFontSize(20)
    centerText(ctx, '由「漫拍档」生成', PAGE_W / 2, tableTop + HEAD_H + rows.length * ROW_H + 52)
}

function render(canvasId, options) {
    return new Promise(function (resolve) {
        try {
            const rows = options.rows || []
            const ctx = wx.createCanvasContext(canvasId)
            draw(ctx, options)
            ctx.draw(false, function () {
                wx.canvasToTempFilePath({
                    canvasId: canvasId,
                    x: 0,
                    y: 0,
                    width: PAGE_W,
                    height: contentHeight(rows.length),
                    destWidth: PAGE_W * 2,
                    destHeight: contentHeight(rows.length) * 2,
                    fileType: 'png',
                    success: function (res) { resolve({ filePath: res.tempFilePath }) },
                    fail: function (err) { resolve({ error: err }) },
                })
            })
        } catch (e) {
            resolve({ error: { message: (e && e.message) || '生成图片失败' } })
        }
    })
}

function save(filePath) {
    return new Promise(function (resolve) {
        wx.saveImageToPhotosAlbum({
            filePath: filePath,
            success: function () { resolve({}) },
            fail: function (err) {
                const msg = (err && err.errMsg) || ''
                if (msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0) {
                    wx.showModal({
                        title: '需要相册权限',
                        content: '请在设置中允许保存到相册',
                        confirmText: '去设置',
                        success: function (res) {
                            if (!res.confirm) { resolve({ error: err }); return }
                            wx.openSetting({
                                success: function (setting) {
                                    const ok = setting && setting.authSetting && setting.authSetting['scope.writePhotosAlbum']
                                    if (ok) {
                                        wx.saveImageToPhotosAlbum({
                                            filePath: filePath,
                                            success: function () { resolve({}) },
                                            fail: function (e2) { resolve({ error: e2 }) },
                                        })
                                    } else {
                                        resolve({ error: err })
                                    }
                                },
                                fail: function (e2) { resolve({ error: e2 }) },
                            })
                        },
                    })
                    return
                }
                resolve({ error: err })
            },
        })
    })
}

module.exports = { render, save, contentHeight }
