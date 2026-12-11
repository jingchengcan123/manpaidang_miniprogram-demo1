// 云服务客户端：全应用唯一实例，供 Auth / Database / Storage 共用。
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram')
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics')

const cloud = createMiniProgramWorkBuddyCloud({
    endpoint: 'https://mp-api.app.workbuddy.host',
    publishableKey: 'wbpk_kY4e5mNIabpPcUUelOWqY3_MEtORWyIyHNXU9MKnW4cH42PZMvm65dW',
    workBuddyOAuthClientId: 'cb_jq6QyEPkOkJXPcpz0JxS_wbapp_kY4e5mNIabpPcUUelOWqY3',
    wx: createDiagnosticWx(wx),
})

module.exports = { cloud }
