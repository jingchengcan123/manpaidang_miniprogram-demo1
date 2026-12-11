# -*- coding: utf-8 -*-
"""把小程序真实 WXML / WXSS 转换为网页可用的模板与样式。

- WXSS: rpx -> px（750rpx = 390px，即 iPhone 屏宽），page 选择器 -> :root
- WXML: 保留 view/text/block 等标签与全部 class，仅做 HTML 兼容替换
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, '..', 'comic-photo-miniapp')
OUT = ROOT

RPX = 0.52  # 390 / 750


def convert_css(text):
    text = re.sub(r'(\d+(?:\.\d+)?)rpx', lambda m: ('%.2f' % (float(m.group(1)) * RPX)).rstrip('0').rstrip('.') + 'px', text)
    text = re.sub(r'\bpage\s*\{', ':root {', text, count=1)
    return text


def convert_wxml(text):
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    text = re.sub(r'<image\b', '<img', text)
    text = re.sub(r'<scroll-view\b', '<div', text)
    text = re.sub(r'</scroll-view>', '</div>', text)
    text = re.sub(r'<picker\b', '<div data-picker="1" bindtap="onDatePick"', text)
    text = re.sub(r'</picker>', '</div>', text)
    text = re.sub(r'<block\b', '<div class="wx-block"', text)
    text = re.sub(r'</block>', '</div>', text)
    text = re.sub(r'<canvas\b', '<canvas', text)
    # 自闭合 textarea -> 成对
    text = re.sub(r'<textarea([^>]*?)/>', r'<textarea\1></textarea>', text)
    # 去掉小程序专用属性
    text = re.sub(r'\s(?:wx:key|open-type|adjust-position|placeholder-class|mode)="[^"]*"', '', text)
    text = re.sub(r'\sfocus(?=[\s/>])', ' ', text)
    text = re.sub(r'\sscroll-[xy](?=[\s/>])', ' ', text)
    return text


def web_overrides(text):
    """网页原型专用修正：Coser 端订单页不展示任何金额/收入字段。

    小程序源码里 Coser 订单卡片与详情带了「订单金额」，属于服务方视角的字段，
    Coser 只需要看档期、套餐与状态。这里在生成阶段去掉，保持源码不动。
    """
    # 1) Coser 首页「最近预约」卡片：去掉金额
    text = text.replace(
        "{{item.package || '套餐'}}　·　¥{{item.amountText}}",
        "{{item.package || '套餐'}}")

    # 2) 我的订单（进行中 / 历史）卡片：金额行连同其上分隔线一起去掉
    row_item = ('<view class="row small"><text>订单金额</text>'
                '<text class="income-value">¥{{item.amountText}}</text></view>')
    text = re.sub(r'<view class="line"></view>\s*' + re.escape(row_item), '', text)
    text = text.replace(row_item, '')

    # 3) 我的订单（分组视图）：同样连分隔线一起去掉
    row_order = ('<view class="row small"><text>订单金额</text>'
                 '<text class="income-value">¥{{order.amountText}}</text></view>')
    text = re.sub(r'<view class="line"></view>\s*' + re.escape(row_order), '', text)
    text = text.replace(row_order, '')

    # 4) 订单详情：Coser 视角保留「套餐」，只去掉金额部分
    old_detail = ('<view class="small">套餐：{{detailOrder.package}}　·　'
                  '{{role === \'photo\' ? \'本单收入\' : \'订单金额\'}} '
                  '¥{{role === \'photo\' ? detailOrder.incomeText : detailOrder.amountText}}</view>')
    new_detail = ('<view class="small">套餐：{{detailOrder.package}}'
                  '<text wx:if="{{page !== \'myOrders\' && page !== \'mySessionOrders\'}}">'
                  '　·　{{role === \'photo\' ? \'本单收入\' : \'订单金额\'}} '
                  '¥{{role === \'photo\' ? detailOrder.incomeText : detailOrder.amountText}}</text></view>')
    text = text.replace(old_detail, new_detail)

    # 5) 空字段不再留下悬空的分隔符（Coser 只填了日期/角色之一时最常见）
    text = text.replace(
        "{{item.bookingDayText || item.sessionRange}}　·　{{item.character}}　·　{{item.time}}",
        "{{item.bookingDayText || item.sessionRange}}"
        "{{item.character ? '　·　' + item.character : ''}}"
        "{{item.time ? '　·　' + item.time : ''}}")
    text = text.replace(
        "{{order.character}}　·　{{order.time}}　·　{{order.package}}",
        "{{order.character}}"
        "{{order.time ? '　·　' + order.time : ''}}"
        "{{order.package ? '　·　' + order.package : ''}}")

    # 6) 结果页/详情：空值不再带出孤立的「·」，角色为空时给占位
    text = text.replace(
        "{{sessionName}} · {{slotChoice}}",
        "{{sessionName}}{{slotChoice ? ' · ' + slotChoice : ''}}")
    # 总价行不再重复张数（下方已有独立的「张数 / 妆面」行）
    text = text.replace(
        "{{packageName}}{{countLabel && !bookingIsMakeup ? ' · ' + countLabel : ''}}　·　总价 ¥{{totalText}}",
        "{{packageName ? packageName + '　·　' : ''}}总价 ¥{{totalText}}")
    text = text.replace(
        "CN：{{detailOrder.cn}}　·　角色：{{detailOrder.character}}",
        "CN：{{detailOrder.cn}}　·　角色：{{detailOrder.character || '未填写'}}")

    # 6.1) 详情页日期标签跟随服务类型，避免化妆单写「拍摄日期」
    text = text.replace(
        '<view wx:if="{{detailOrder.dayText}}" class="small" style="margin-top:16rpx">拍摄日期：{{detailOrder.dayText}}</view>',
        '<view wx:if="{{detailOrder.dayText}}" class="small" style="margin-top:16rpx">'
        '{{detailOrder.serviceClass === \'makeup\' ? \'妆面日期\' : \'拍摄日期\'}}：'
        '{{detailOrder.dayText}}</view>')

    # 7) 场次卡的地点行：过长时省略，避免最后一行只剩一个字
    text = text.replace(
        '<view class="small">{{item.range}}　·　{{item.place}}</view>',
        '<view class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'
        '{{item.range}}　·　{{item.place}}</view>')

    return text


def main():
    wxml_path = os.path.join(SRC, 'pages', 'app', 'app.wxml')
    if not os.path.exists(wxml_path):
        # 单独 clone 本仓库时没有小程序源码：template.js / wxss.css 已随仓库提供，无需生成
        print('未找到小程序源码：' + os.path.normpath(SRC))
        print('本仓库已包含生成好的 template.js 与 wxss.css，可直接运行 index.html；')
        print('仅当要与小程序最新代码同步时，才需要把 comic-photo-miniapp 放在同级目录后重跑本脚本。')
        return
    wxml = open(wxml_path, encoding='utf-8').read()
    css = open(os.path.join(SRC, 'app.wxss'), encoding='utf-8').read()
    page_css_path = os.path.join(SRC, 'pages', 'app', 'app.wxss')
    if os.path.exists(page_css_path):
        css += '\n' + open(page_css_path, encoding='utf-8').read()

    with open(os.path.join(OUT, 'template.js'), 'w', encoding='utf-8') as f:
        f.write('// 由 build.py 自动生成，请勿手改\n')
        f.write('window.__WXML__ = ' + json.dumps(web_overrides(convert_wxml(wxml)), ensure_ascii=False) + ';\n')

    with open(os.path.join(OUT, 'wxss.css'), 'w', encoding='utf-8') as f:
        f.write('/* 由 build.py 自动生成：app.wxss 原样转换（rpx -> px） */\n')
        f.write(convert_css(css))

    print('template.js / wxss.css 已生成')


if __name__ == '__main__':
    main()
