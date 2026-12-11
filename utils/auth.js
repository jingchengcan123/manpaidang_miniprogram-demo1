// 账号能力：会话读取、微信静默登录、退出登录、页面登录守卫。
// 只使用云服务的 cloud.auth，不做本地假会话。
const { cloud } = require('./cloud')

function userId(user) {
    if (!user) return ''
    return user.id || user.sub || user.user_id || ''
}

function displayName(user) {
    if (!user) return ''
    return user.name || user.nickName || ''
}

// 不同登录方法返回的 data 形状可能是 { user } 或 { session: { user } }。
function extractUser(data) {
    if (!data) return null
    if (data.user) return data.user
    if (data.session && data.session.user) return data.session.user
    return null
}

async function getSession() {
    const result = await cloud.auth.getSession()
    if (result.error) return { user: null, error: result.error }
    const session = result.data || null
    return { user: session && session.user ? session.user : null, session: session, error: null }
}

// 页面守卫：先等启动时的静默登录完成；仍无会话才去登录页重试。
async function requireSession(redirectPath) {
    const app = getApp()
    if (app && app.readyPromise) await app.readyPromise
    let user = app && app.globalData.user
    if (!user) {
        const result = await getSession()
        user = result.user
    }
    if (!user) {
        const path = redirectPath || getCurrentPath()
        wx.redirectTo({
            url: '/pages/login/login?redirect=' + encodeURIComponent(path),
        })
        return null
    }
    return user
}

function getCurrentPath() {
    const pages = getCurrentPages()
    const current = pages.length ? pages[pages.length - 1] : null
    if (!current) return ''
    const route = current.route || ''
    const options = current.options || {}
    const query = Object.keys(options)
        .filter(function (key) { return key !== 'redirect' })
        .map(function (key) {
            return encodeURIComponent(key) + '=' + encodeURIComponent(options[key])
        })
        .join('&')
    return '/' + route + (query ? '?' + query : '')
}

function signInWithWechat() {
    return new Promise(function (resolve) {
        wx.login({
            success: async function (loginResult) {
                const code = loginResult && loginResult.code
                if (!code) {
                    resolve({ user: null, error: { message: '微信登录凭证获取失败，请重试' } })
                    return
                }
                try {
                    const appid = wx.getAccountInfoSync().miniProgram.appId
                    const result = await cloud.auth.signInWithWechat(code, appid)
                    resolve({
                        user: extractUser(result.data),
                        error: result.error || null,
                    })
                } catch (e) {
                    resolve({ user: null, error: { message: '微信登录失败，请重试' } })
                }
            },
            fail: function (error) {
                resolve({ user: null, error: { message: (error && error.errMsg) || '微信登录失败' } })
            },
        })
    })
}

async function signOut() {
    const result = await cloud.auth.signOut()
    return result
}

module.exports = {
    cloud,
    userId,
    displayName,
    getSession,
    requireSession,
    signInWithWechat,
    signOut,
}
