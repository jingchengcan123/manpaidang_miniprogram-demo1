/* 漫拍档 · 网页版高保真原型
   界面结构来自小程序真实 app.wxml，样式来自 app.wxss（rpx -> px 换算），
   本文件只补：模板渲染、状态、事件。 */

(function () {
  'use strict';

  /* ============ 1. 极简 WXML 渲染器 ============ */
  var tpl = document.createElement('template');
  tpl.innerHTML = window.__WXML__;

  var exprCache = {};
  function evalExpr(expr, scope) {
    var fn = exprCache[expr];
    if (!fn) {
      try {
        fn = new Function('s', 'with (s) { return (' + expr + '); }');
      } catch (e) {
        fn = function () { return ''; };
      }
      exprCache[expr] = fn;
    }
    try { return fn(scope); } catch (e) { return ''; }
  }

  var MUSTACHE = /\{\{([\s\S]*?)\}\}/g;
  function interp(str, scope) {
    if (str.indexOf('{{') < 0) return str;
    return str.replace(MUSTACHE, function (_, expr) {
      var v = evalExpr(expr, scope);
      return v === undefined || v === null || v === false ? '' : String(v);
    });
  }
  function hasMustache(str) { return str.indexOf('{{') >= 0; }

  function camel(name) {
    return name.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
  }

  function datasetOf(el) {
    var out = {};
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name.indexOf('data-') === 0) out[camel(a.name.slice(5))] = a.value;
    }
    return out;
  }

  function tagNameOf(node) {
    return node.tagName.toLowerCase();
  }

  // 渲染一组兄弟节点（处理 wx:if / elif / else 链）
  function renderList(nodes, scope, parent) {
    var chainMatched = null;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.nodeType === 3) {
        var t = node.nodeValue;
        if (t.trim()) {
          parent.appendChild(document.createTextNode(interp(t, scope)));
          chainMatched = null;
        }
        continue;
      }
      if (node.nodeType !== 1) continue;

      var isIf = node.hasAttribute('wx:if');
      var isElif = node.hasAttribute('wx:elif');
      var isElse = node.hasAttribute('wx:else');
      var val = node.getAttribute('wx:if') || node.getAttribute('wx:elif') || '';

      if (isIf) {
        chainMatched = !!evalExpr(stripBraces(val), scope);
        if (chainMatched) renderElement(node, scope, parent);
        continue;
      }
      if (isElif) {
        if (chainMatched === false) {
          chainMatched = !!evalExpr(stripBraces(val), scope);
          if (chainMatched) renderElement(node, scope, parent);
        }
        continue;
      }
      if (isElse) {
        if (chainMatched === false) {
          chainMatched = true;
          renderElement(node, scope, parent);
        }
        continue;
      }
      chainMatched = null;
      renderElement(node, scope, parent);
    }
  }

  function stripBraces(v) {
    var m = /^\s*\{\{([\s\S]*)\}\}\s*$/.exec(v || '');
    return m ? m[1] : "'" + String(v || '').replace(/'/g, "\\'") + "'";
  }

  function renderElement(node, scope, parent) {
    var forExpr = node.getAttribute('wx:for');
    if (forExpr) {
      var list = evalExpr(stripBraces(forExpr), scope) || [];
      var itemName = node.getAttribute('wx:for-item') || 'item';
      var indexName = node.getAttribute('wx:for-index') || 'index';
      for (var k = 0; k < list.length; k++) {
        var clone = node.cloneNode(true);
        clone.removeAttribute('wx:for');
        clone.removeAttribute('wx:for-item');
        clone.removeAttribute('wx:for-index');
        var s = Object.create(scope);
        s[itemName] = list[k];
        s[indexName] = k;
        renderElement(clone, s, parent);
      }
      return;
    }

    var tag = tagNameOf(node);
    var el;
    if (tag === 'canvas') {
      el = document.createElement('canvas');
    } else {
      el = document.createElement(tag);
    }

    // 属性
    for (var i = 0; i < node.attributes.length; i++) {
      var attr = node.attributes[i];
      var name = attr.name;
      if (name.indexOf('wx:') === 0 || name.indexOf('bind') === 0 || name.indexOf('catch') === 0) continue;
      var raw = attr.value;
      var value = hasMustache(raw) ? interp(raw, scope) : raw;
      if (name === 'disabled') {
        if (value === 'true' || value === '1') el.setAttribute('disabled', '');
        continue;
      }
      el.setAttribute(name, value);
    }

    // 事件
    bindEvents(node, el, scope);

    // 输入框值
    if (tag === 'input' || tag === 'textarea') {
      var v = el.getAttribute('value');
      if (v != null) el.value = v;
    }

    renderList(node.childNodes, scope, el);
    parent.appendChild(el);
  }

  function bindEvents(node, el, scope) {
    for (var i = 0; i < node.attributes.length; i++) {
      var attr = node.attributes[i];
      var n = attr.name;
      if (n.indexOf('bind') !== 0 && n.indexOf('catch') !== 0) continue;
      var type = n.replace(/^(bind|catch)/, '');
      var handlerName = attr.value;
      var stop = n.indexOf('catch') === 0;
      var evt = type === 'tap' ? 'click' : (type === 'input' ? 'input' : (type === 'change' ? 'change' : (type === 'confirm' ? 'keydown' : type)));
      (function (handlerName, stop, type) {
        el.addEventListener(evt, function (e) {
          if (stop) e.stopPropagation();
          if (type === 'confirm') {
            if (e.key !== 'Enter') return;
          }
          var fn = handlers[handlerName];
          var payload = datasetOf(el);
          if (type === 'input' || type === 'change') payload.value = e.target.value;
          if (type === 'tap') payload._event = e;
          if (typeof fn === 'function') fn(payload, e);
        });
      })(handlerName, stop, type);
    }
  }

  /* ============ 2. 数据 ============ */
  /* 缓存按角色分区：任何一个角色的缓存里都不含另一端的业务数据。
     旧版单键快照仅用于一次性迁移。 */
  var KEY_LEGACY = 'mpd_web_v1';
  var STORE = {
    photo: 'mpd_v2:photo',
    makeup: 'mpd_v2:makeup',
    coser: 'mpd_v2:coser',
    ui: 'mpd_v2:ui'
  };
  var KEY = STORE.photo;

  function seed() {
    var today = new Date();
    function fmt(d) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    var s1 = new Date(today.getTime() + 9 * 864e5);
    var s2 = new Date(today.getTime() + 14 * 864e5);
    var s3 = new Date(today.getTime() + 15 * 864e5);
    var p1 = new Date(today.getTime() - 21 * 864e5);
    var p2 = new Date(today.getTime() - 20 * 864e5);

    function days(a, b) {
      var out = {};
      var cur = new Date(a + 'T00:00:00');
      var end = new Date(b + 'T00:00:00');
      while (cur <= end) {
        out[fmt(cur)] = [{ start: '10:00', end: '10:30' }, { start: '11:00', end: '11:30' }];
        cur = new Date(cur.getTime() + 864e5);
      }
      return out;
    }

    return {
      loading: false,
      bootError: '',
      page: 'identity',
      stack: [],
      role: '',
      myCn: '',
      cnDraft: '',
      navTopPx: 56,
      viewportScrollTop: 0,
      tabActive: 'home',
      sessionHistoryOpen: false,
      historyOpen: false,
      sessionEdit: -1,
      formName: '', formStart: '', formEnd: '', formPlace: '', formNote: '', formPlanName: '默认方案',
      copyScheduleLabel: '',
      v: 2,
      /* 每个身份一份独立档案：方案 / 须知 / 问题 / 定金规则互不相通 */
      doc: {
        photo: {
          activePlan: '默认方案',
          planNames: ['默认方案'],
          plans: {
            '默认方案': [
              { id: 'p1', name: '调色', price: 199, counts: [{ id: 'c1', count: '6', price: 199 }, { id: 'c2', count: '9', price: 299 }] },
              { id: 'p2', name: '精修', price: 399, counts: [{ id: 'c3', count: '6', price: 399 }, { id: 'c4', count: '9', price: 599 }] }
            ]
          },
          noticeText: '1. 请提前 10 分钟到场，迟到超过 20 分钟视为放弃。\n2. 定金支付后锁定档期，尾款现场结清。\n3. 因个人原因取消，定金不予退还。',
          noticeImages: [],
          questions: [
            { id: 'q1', text: '你希望的拍摄风格？', type: 'text', options: [], required: false, image: '' },
            { id: 'q2', text: '亮调还是暗调', type: 'choice', options: ['亮调', '暗调'], required: false, image: '' }
          ],
          depositMode: 'percent',
          depositValue: '30'
        },
        makeup: {
          activePlan: '默认方案',
          planNames: ['默认方案'],
          plans: {
            '默认方案': [
              { id: 'mp1', name: '日常妆', price: 299, counts: [] },
              { id: 'mp2', name: '漫展妆', price: 399, counts: [] }
            ]
          },
          noticeText: '1. 请素颜到店，现场提供基础护肤。\n2. 定金支付后锁定档期，妆面完成后结清尾款。\n3. 假睫毛、美瞳等耗材费用另计。',
          noticeImages: [],
          questions: [
            { id: 'mq1', text: '是否需要提供假睫毛？', type: 'choice', options: ['需要', '不需要'], required: true, image: '' }
          ],
          depositMode: 'fixed',
          depositValue: '100'
        }
      },
      sessions: [
        {
          id: 's1', owner: 'photo', name: '冬ComiC 圣诞场', startDate: fmt(s1), endDate: fmt(s3),
          place: '上海新国际博览中心', plan: '默认方案', code: 'K7M2QX', note: '',
          days: days(fmt(s1), fmt(s3))
        },
        {
          id: 's2', owner: 'photo', name: '萤火虫动漫嘉年华', startDate: fmt(p1), endDate: fmt(p2),
          place: '广州保利世贸博览馆', plan: '默认方案', code: 'B3NR8T', note: '',
          days: days(fmt(p1), fmt(p2))
        },
        {
          id: 's3', owner: 'makeup', name: 'CP31 妆娘档期', startDate: fmt(s1), endDate: fmt(s3),
          place: '上海国家会展中心', plan: '默认方案', code: 'M4K7ZD', note: '',
          days: days(fmt(s1), fmt(s3))
        },
        {
          id: 's4', owner: 'makeup', name: '萤火虫妆面档', startDate: fmt(p1), endDate: fmt(p2),
          place: '广州保利世贸博览馆', plan: '默认方案', code: 'H8QW2N', note: '',
          days: days(fmt(p1), fmt(p2))
        }
      ],
      codeInput: '',
      activeSession: 0,
      activeScheduleDate: '',
      orderSessionIndex: 0,
      currentOrderDay: '',
      providerSwipeId: '',
      swipeOrderId: '',
      slotDraft: {},
      orders: [
        {
          id: 'o1', sessionId: 's1', day: fmt(s1), slotIndex: 0, code: 'K7M2QX',
          cn: '阿柚', character: '明日香', countText: '9 张', packageName: '精修',
          total: 599, deposit: 180, paid: true, balance: false, refund: 0, cancelled: false,
          owner: 'photo', service: 'photo', answers: [{ q: '你希望的拍摄风格？', a: '外景自然光' }]
        },
        {
          id: 'o2', sessionId: 's1', day: fmt(s1), slotIndex: 1, code: 'K7M2QX',
          cn: '小满', character: '绫波丽', countText: '6 张', packageName: '调色',
          total: 199, deposit: 60, paid: false, balance: false, refund: 0, cancelled: false,
          owner: 'photo', service: 'photo', answers: []
        },
        {
          id: 'o3', sessionId: 's2', day: fmt(p1), slotIndex: 0, code: 'B3NR8T',
          cn: 'Kira', character: '初音未来', countText: '9 张', packageName: '精修',
          total: 599, deposit: 180, paid: true, balance: true, refund: 0, cancelled: false,
          owner: 'photo', service: 'photo', answers: [{ q: '亮调还是暗调', a: '亮调' }]
        },
        {
          id: 'o4', sessionId: 's3', day: fmt(s1), slotIndex: 0, code: 'M4K7ZD',
          cn: '奈奈', character: '芙莉莲', countText: '', packageName: '漫展妆',
          total: 399, deposit: 100, paid: true, balance: false, refund: 0, cancelled: false,
          owner: 'makeup', service: 'makeup', answers: [{ q: '是否需要提供假睫毛？', a: '需要' }]
        },
        {
          id: 'o5', sessionId: 's3', day: fmt(s1), slotIndex: 1, code: 'M4K7ZD',
          cn: '阿岚', character: '', countText: '', packageName: '日常妆',
          total: 299, deposit: 0, paid: false, balance: false, refund: 0, cancelled: false,
          owner: 'makeup', service: 'makeup', answers: []
        }
      ],
      booking: { sessionIndex: -1, day: '', slotIndex: -1, packageName: '', countLabel: '', cn: '', character: '', answers: [], consent: false },
      sheetShow: false, sheetType: '', sheetTitle: '',
      sheetData: {},
      toastShow: false, toastText: '',
      paidToggle: false, balanceToggle: false,
      cancelRefund: true, cancelAmountInput: '',
      detailOrderId: '',
      planTarget: 'packages', planEditing: false, planEditValue: '', planEditName: '', planInput: '',
      planSwipeIndex: -1, planSelected: '', planSessionIndex: -1,
      pkgNameEditPi: -1, pkgNameEditValue: '',
      newQRequired: false, questionInput: '', newQType: 'text', newQOptions: [], newQOptionInput: '', questionImage: '', qEditIndex: -1,
      optCountInput: '', optPriceInput: '', optEditCi: -1, pkgPriceInput: '', pkgNameInput: '',
      countChoice: '', customCountInput: '', countOptions: [], availableSlots: [],
      codeInput: ''
    };
  }

  /* —— 按角色拆分缓存 ——
     摄影师 / 化妆师各存自己的场次、订单与配置；Coser 只存自己的 CN。
     这样即便直接读 localStorage，也拿不到另一端的经营数据。 */
  function splitState() {
    function pack(kind) {
      var ses = state.sessions.filter(function (x) { return (x.owner || 'photo') === kind; });
      var ids = {};
      ses.forEach(function (x) { ids[x.id] = 1; });
      return {
        doc: state.doc[kind],
        sessions: ses,
        orders: state.orders.filter(function (o) { return ids[o.sessionId]; })
      };
    }
    return {
      photo: pack('photo'),
      makeup: pack('makeup'),
      coser: { myCn: state.myCn },
      ui: {
        role: state.role, page: state.page, stack: state.stack,
        activeSession: state.activeSession, orderSessionIndex: state.orderSessionIndex,
        activeScheduleDate: state.activeScheduleDate, currentOrderDay: state.currentOrderDay,
        booking: state.booking, detailOrderId: state.detailOrderId,
        sessionHistoryOpen: state.sessionHistoryOpen, historyOpen: state.historyOpen
      }
    };
  }

  function mergeFromStore() {
    var fresh = seed();
    function read(k) {
      try { return JSON.parse(localStorage.getItem(STORE[k]) || 'null'); } catch (e) { return null; }
    }
    var p = read('photo'), m = read('makeup'), c = read('coser'), u = read('ui');
    if (!p || !m || !p.doc || !m.doc) return null;
    fresh.doc.photo = p.doc;
    fresh.doc.makeup = m.doc;
    fresh.sessions = (p.sessions || []).concat(m.sessions || []);
    fresh.orders = (p.orders || []).concat(m.orders || []);
    fresh.myCn = c && c.myCn ? c.myCn : '';
    if (u) {
      if (['photo', 'mua', 'coser', ''].indexOf(u.role) >= 0) fresh.role = u.role;
      if (u.page) fresh.page = u.page;
      if (Array.isArray(u.stack)) fresh.stack = u.stack;
      if (typeof u.activeSession === 'number') fresh.activeSession = u.activeSession;
      if (typeof u.orderSessionIndex === 'number') fresh.orderSessionIndex = u.orderSessionIndex;
      if (typeof u.activeScheduleDate === 'string') fresh.activeScheduleDate = u.activeScheduleDate;
      if (typeof u.currentOrderDay === 'string') fresh.currentOrderDay = u.currentOrderDay;
      if (u.booking && typeof u.booking === 'object') fresh.booking = u.booking;
      if (typeof u.detailOrderId === 'string') fresh.detailOrderId = u.detailOrderId;
      fresh.sessionHistoryOpen = !!u.sessionHistoryOpen;
      fresh.historyOpen = !!u.historyOpen;
    }
    return fresh;
  }

  var state;
  try {
    state = mergeFromStore();
    if (!state) {
      // 迁移旧版单键快照；没有则用演示数据
      var legacy = localStorage.getItem(KEY_LEGACY);
      state = legacy ? JSON.parse(legacy) : seed();
      if (!state || !state.sessions || state.v !== 2) state = seed();
    }
  } catch (e) { state = seed(); }

  function save() {
    try {
      var parts = splitState();
      localStorage.setItem(STORE.photo, JSON.stringify(parts.photo));
      localStorage.setItem(STORE.makeup, JSON.stringify(parts.makeup));
      localStorage.setItem(STORE.coser, JSON.stringify(parts.coser));
      localStorage.setItem(STORE.ui, JSON.stringify(parts.ui));
      localStorage.removeItem(KEY_LEGACY);
    } catch (e) { /* ignore */ }
  }

  function toast(text) {
    state.toastShow = true;
    state.toastText = text;
    render();
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      state.toastShow = false;
      render();
    }, 1600);
  }

  /* ============ 3. 派生数据 ============ */
  function pad(n) { return String(n).padStart(2, '0'); }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function rangeText(a, b) {
    if (!a) return '';
    if (a === b) return a;
    return a + ' — ' + b;
  }
  function dayShort(d) { return d ? d.slice(5).replace('-', '.') : ''; }
  function weekday(d) {
    var names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    var t = new Date(d + 'T00:00:00');
    return isNaN(t.getTime()) ? '' : names[t.getDay()];
  }

  function orderIncome(o) {
    if (o.cancelled) return Math.max(0, (o.paid ? o.deposit : 0) + (o.balance ? o.total - o.deposit : 0) - (o.refund || 0));
    return (o.paid ? o.deposit : 0) + (o.balance ? o.total - o.deposit : 0);
  }
  function statusOf(o) {
    if (o.cancelled) return { text: '已取消', cls: 'cancelled' };
    if (o.paid && o.balance) return { text: '已完成', cls: 'balance' };
    if (o.paid) return { text: '已交定金', cls: 'paid' };
    return { text: '待确认定金', cls: 'pending' };
  }

  /* 顶部安全区：iPhone 灵动岛底部约 40px（见 shell.css .island），
     内容需从 56px 起排，避免标题/头像被灵动岛压住 */
  var SAFE_TOP = 56;

  function buildVm() {
    var vm = {};
    var i, j, s, d;
    // 预约流程（Coser 侧）当前选中的场次：可能属于任一服务方
    var bkS = state.sessions[state.booking.sessionIndex] || null;
    // Coser 是客人角色：不产生、不统计、不返回任何收入数据
    var isCoser = isCoserRole();
    var coserView = isCoser || ['myOrders', 'mySessionOrders'].indexOf(state.page) >= 0;

    // 身份
    vm.role = state.role;
    vm.identity = state.role === 'mua' ? 'mua' : 'photo';
    vm.roleLabel = state.role === 'photo' ? '摄影师' : (state.role === 'mua' ? '化妆师' : (state.role === 'coser' ? 'Coser' : ''));
    vm.roleIcon = state.role === 'coser' ? 'ico-user-a' : (state.role === 'mua' ? 'ico-brush' : 'ico-camera');

    // 页面框架
    vm.page = state.page;
    vm.loading = state.loading;
    vm.bootError = state.bootError;
    vm.navTopPx = SAFE_TOP;
    vm.viewportScrollTop = 0;
    vm.showTabbar = ['home', 'orders', 'profile', 'coserHome', 'myOrders'].indexOf(state.page) >= 0;
    vm.showBack = ['sessionForm', 'schedule', 'packages', 'orders', 'sessionOrders', 'photographerPreview', 'booking', 'mySessionOrders', 'myCn'].indexOf(state.page) >= 0;
    vm.tabActive = state.page === 'profile' ? 'profile' : (['orders', 'sessionOrders', 'myOrders', 'mySessionOrders'].indexOf(state.page) >= 0 ? 'orders' : 'home');

    // 场次卡片
    var cards = providerSessions().map(function (s, idx) {
      var booked = state.orders.filter(function (o) { return o.sessionId === s.id && !o.cancelled; }).length;
      return {
        i: idx, name: s.name, range: rangeText(s.startDate, s.endDate),
        place: s.place, planText: s.plan, codeText: s.code, booked: booked, endDate: s.endDate
      };
    });
    var today = todayStr();
    vm.sessionCards = cards;
    vm.activeSessionCards = cards.filter(function (c) { return c.endDate >= today; });
    vm.historySessionCards = cards.filter(function (c) { return c.endDate < today; });
    vm.sessionHistoryOpen = state.sessionHistoryOpen;

    // 当前场次
    s = getSession();
    vm.sessionName = s ? s.name : '';
    vm.sessionPlace = s ? s.place : '';
    vm.sessionCode = s ? s.code : '';
    vm.sessionPlanText = s ? s.plan : '';
    vm.dateRange = s ? rangeText(s.startDate, s.endDate) : '';
    var dates = s ? Object.keys(s.days) : [];
    vm.dates = dates;
    vm.activeScheduleDate = state.activeScheduleDate && dates.indexOf(state.activeScheduleDate) >= 0 ? state.activeScheduleDate : (dates[0] || '');
    state.activeScheduleDate = vm.activeScheduleDate;
    // 档期预览 / 填写预约：时段以预约选中的日期为准
    if ((state.page === 'photographerPreview' || state.page === 'booking') && state.booking.day) {
      vm.activeScheduleDate = state.booking.day;
    }
    vm.dateShort = vm.activeScheduleDate ? (vm.activeScheduleDate + ' ' + weekday(vm.activeScheduleDate)) : '';

    // 档期预览 / 填写预约 / 预约结果：标题与场次信息取「预约的那一场」
    if (bkS && ['photographerPreview', 'booking', 'result'].indexOf(state.page) >= 0) {
      vm.sessionName = bkS.name;
      vm.sessionPlace = bkS.place;
      vm.sessionCode = bkS.code;
      vm.sessionPlanText = bkS.plan;
      vm.dateRange = rangeText(bkS.startDate, bkS.endDate);
    }

    // 排期表行
    var rows = [];
    if (s && s.days[vm.activeScheduleDate]) {
      s.days[vm.activeScheduleDate].forEach(function (slot, idx) {
        var order = providerOrders().filter(function (o) {
          return o.sessionId === s.id && o.day === vm.activeScheduleDate && o.slotIndex === idx && !o.cancelled;
        })[0];
        var draft = (state.slotDraft || {})[s.id + '|' + vm.activeScheduleDate + '|' + idx] || {};
        rows.push({
          index: idx, start: slot.start, end: slot.end,
          cn: draft.cn !== undefined ? draft.cn : (order ? order.cn : ''),
          cnInput: draft.cn !== undefined ? draft.cn : (order ? order.cn : ''), cnPlaceholder: '填写 CN',
          characterInput: draft.character !== undefined ? draft.character : (order ? order.character : ''), characterPlaceholder: '角色名',
          countInput: draft.countNote !== undefined ? draft.countNote : (order ? order.countText : ''), countPlaceholder: state.role === 'mua' ? '妆面' : '张数',
          depositInput: draft.deposit !== undefined ? draft.deposit : (order && order.paid ? String(order.deposit) : ''), depositPlaceholder: '定金',
          balanceInput: draft.balance !== undefined ? draft.balance : (order && order.balance ? String(order.total - order.deposit) : ''), balancePlaceholder: '尾款'
        });
      });
    }
    vm.slots = rows;
    vm.schCountLabel = state.role === 'mua' ? '妆面' : '张数';

    vm.copyDayOptions = dates.filter(function (x) { return x !== vm.activeScheduleDate; }).map(function (x) {
      return { date: x, label: x + ' ' + weekday(x) };
    });

    // 套餐
    vm.activePlanName = curDoc().activePlan;
    var planSource = (bkS && ['photographerPreview', 'booking', 'result'].indexOf(state.page) >= 0)
      ? (docOfSession(bkS).plans[bkS.plan] || [])
      : currentPlanItems();
    var planItems = planSource;
    vm.packageRows = planItems.map(function (p, idx) {
      return {
        i: idx, id: p.id, name: p.name, price: p.price, priceText: p.price,
        countRows: (p.counts || []).map(function (c) { return { label: String(c.count) + ' 张', priceText: c.price, count: c.count }; })
      };
    });
    vm.pkgNameEditPi = state.pkgNameEditPi;
    vm.pkgNameEditValue = state.pkgNameEditValue;

    // 须知 / 问题
    vm.noticeText = curDoc().noticeText;
    vm.noticeImages = curDoc().noticeImages;
    vm.questionRows = curDoc().questions.map(function (q, idx) {
      return {
        i: idx, text: q.text, image: q.image,
        desc: (q.required ? '必填' : '选填') + ' · ' + (q.type === 'choice' ? '选择题 · ' + q.options.join(' / ') : '填空题'),
        canUp: idx > 0, canDown: idx < curDoc().questions.length - 1
      };
    });
    vm.customDepositMode = curDoc().depositMode;
    vm.customDepositValue = curDoc().depositValue;

    // 订单列表（服务方）
    var orderCards = providerSessions().map(function (s2, idx) {
      var n = state.orders.filter(function (o) { return o.sessionId === s2.id && !o.cancelled; }).length;
      return {
        i: idx, name: s2.name, count: n, range: rangeText(s2.startDate, s2.endDate),
        place: s2.place, code: s2.code, endDate: s2.endDate
      };
    });
    vm.activeOrderSessionCards = orderCards.filter(function (c) { return c.endDate >= today; });
    vm.historyOrderSessionCards = orderCards.filter(function (c) { return c.endDate < today; });
    vm.historyOpen = state.historyOpen;

    var os = getOrderSession();
    vm.orderSessionName = os ? os.name : '';
    vm.orderSessionRange = os ? rangeText(os.startDate, os.endDate) : '';
    var osOrders = os ? providerOrders().filter(function (o) { return o.sessionId === os.id; }) : [];
    vm.incomeTotal = osOrders.reduce(function (sum, o) { return sum + orderIncome(o); }, 0);

    function orderCardVO(o, idx) {
      var st = statusOf(o);
      return {
        id: o.id, index: idx, code: o.code, cn: o.cn, character: o.character,
        time: (os && os.days[o.day] && os.days[o.day][o.slotIndex]) ? (os.days[o.day][o.slotIndex].start + '—' + os.days[o.day][o.slotIndex].end) : '',
        package: o.packageName + (o.countText ? ' · ' + o.countText : ''),
        statusText: st.text, statusClass: st.cls,
        incomeText: orderIncome(o), amountText: o.total,
        serviceClass: o.service, serviceText: o.service === 'makeup' ? '化妆' : '拍摄',
        cancelled: o.cancelled, deletable: o.cancelled && orderIncome(o) === 0,
        providerLabel: providerLabelOf(os), photographerCn: providerCnOf(os)
      };
    }
    vm.sessionOrders = osOrders;
    vm.sessionOrderCards = osOrders.map(orderCardVO);

    // DAY 分组
    var dayKeys = os ? Object.keys(os.days).filter(function (k) { return os.days[k].length; }) : [];
    vm.orderDayTabs = dayKeys.map(function (k, idx) { return { i: idx, label: 'DAY' + (idx + 1), date: k.slice(5) }; });
    var curDay = state.currentOrderDay || (dayKeys[0] || '');
    vm.currentOrderDay = dayKeys.indexOf(curDay) >= 0 ? curDay : (dayKeys[0] || '');
    state.currentOrderDay = vm.currentOrderDay;
    var dayIdx = dayKeys.indexOf(vm.currentOrderDay);
    vm.activeDayGroups = dayCardsFor(vm.currentOrderDay, freshOrderCards);
    vm.historyDayGroups = dayCsForHistory();
    function freshOrderCards() {
      return osOrders.filter(function (o) { return !o.cancelled; }).map(function (o) {
        return orderCardVO(o, osOrders.indexOf(o));
      });
    }
    function dayCardsFor(day, cardsAll) {
      var list = osOrders.filter(function (o) { return o.day === day; }).map(function (o) { return orderCardVO(o, osOrders.indexOf(o)); });
      return list.length ? [{ key: day, orders: list }] : [];
    }
    function dayCsForHistory() {
      var hist = osOrders.filter(function (o) { return o.cancelled; }).map(function (o) { return orderCardVO(o, osOrders.indexOf(o)); });
      return hist.length ? [{ key: 'h', orders: hist }] : [];
    }
    vm.providerSwipeId = state.providerSwipeId;

    // Coser 最近预约
    var mine = state.orders.filter(function (o) { return o.coser; });
    vm.recentBookings = mine.slice(0, 3).map(function (o, idx) {
      var ss = state.sessions.filter(function (x) { return x.id === o.sessionId; })[0];
      var st = statusOf(o);
      return {
        index: idx, id: o.id, sessionName: ss ? ss.name : '漫展场次', code: o.code, cn: o.cn,
        serviceClass: o.service, serviceText: o.service === 'makeup' ? '化妆' : '拍摄',
        statusClass: st.cls, statusText: st.text,
        bookingDayText: o.day, sessionRange: ss ? rangeText(ss.startDate, ss.endDate) : '',
        character: o.character, time: (ss && ss.days[o.day] && ss.days[o.day][o.slotIndex]) ? ss.days[o.day][o.slotIndex].start : '',
        package: o.packageName,
        providerLabel: providerLabelOf(ss), photographerCn: providerCnOf(ss)
      };
    });

    // Coser 我的订单
    vm.myOrders = mine;
    vm.activeMyOrders = mine.filter(function (o) { return !o.cancelled; }).map(function (o, idx) {
      var ss = state.sessions.filter(function (x) { return x.id === o.sessionId; })[0];
      var st = statusOf(o);
      return {
        index: idx, id: o.id, sessionName: ss && ss.name, code: o.code, cn: o.cn,
        serviceClass: o.service, serviceText: o.service === 'makeup' ? '化妆' : '拍摄',
        statusClass: st.cls, statusText: st.text,
        bookingDayText: o.day, character: o.character,
        time: (ss && ss.days[o.day] && ss.days[o.day][o.slotIndex]) ? ss.days[o.day][o.slotIndex].start : '',
        package: o.packageName + (o.countText ? ' · ' + o.countText : ''),
        providerLabel: providerLabelOf(ss), photographerCn: providerCnOf(ss), cancelled: o.cancelled
      };
    });
    vm.historyMyOrders = mine.filter(function (o) { return o.cancelled; }).map(function (o, idx) {
      var ss = state.sessions.filter(function (x) { return x.id === o.sessionId; })[0];
      var st = statusOf(o);
      return {
        index: idx, id: o.id, sessionName: ss && ss.name, code: o.code, cn: o.cn,
        serviceClass: o.service, serviceText: o.service === 'makeup' ? '化妆' : '拍摄',
        statusClass: st.cls, statusText: st.text,
        bookingDayText: o.day, character: o.character, time: '', package: o.packageName,
        providerLabel: providerLabelOf(ss), photographerCn: providerCnOf(ss), cancelled: true
      };
    });
    if (state.page === 'mySessionOrders') {
      vm.activeMyGroups = vm.activeMyOrders.length ? [{ key: 'a', label: '', orders: vm.activeMyOrders }] : [];
      vm.historyMyGroups = vm.historyMyOrders.length ? [{ key: 'h', label: '', orders: vm.historyMyOrders }] : [];
    }
    vm.swipeOrderId = state.swipeOrderId;
    vm.myCn = state.myCn; vm.cnDraft = state.cnDraft;

    // 预约
    var bk = state.booking;
    var bs = bkS;
    vm.bookingIsMakeup = ownerOfSession(bs) === 'makeup';
    vm.packageName = bk.packageName || '';
    vm.countLabel = bk.countLabel || '';
    vm.cnInput = bk.cn; vm.characterInput = bk.character;
    vm.slotChoice = bk.slotText || '';
    vm.consent = bk.consent;
    var bDoc = docOfSession(bs);
    vm.bookingNoticeLines = bDoc.noticeText ? bDoc.noticeText.split('\n') : [];
    vm.bookingQuestionRows = bDoc.questions.map(function (q, idx) {
      return {
        i: idx, text: q.text, required: q.required, image: q.image,
        type: q.type, options: q.options || [], value: bk.answers[idx] || ''
      };
    });
    var pkgSel = null;
    if (bs) {
      (docOfSession(bs).plans[bs.plan] || []).forEach(function (p) { if (p.name === bk.packageName) pkgSel = p; });
    }
    var total = pkgSel ? pkgSel.price : 0;
    if (pkgSel && pkgSel.counts.length && bk.countLabel) {
      pkgSel.counts.forEach(function (c) { if (String(c.count) + ' 张' === bk.countLabel) total = c.price; });
    }
    vm.totalText = total;
    vm.depositLabel = bDoc.depositMode === 'fixed' ? '固定金额' : '按总价 ' + bDoc.depositValue + '%';
    vm.depositText = bDoc.depositMode === 'fixed'
      ? Number(bDoc.depositValue || 0)
      : Math.round(total * Number(bDoc.depositValue || 0) / 100);

    // 弹层
    vm.sheetShow = state.sheetShow;
    vm.sheetTitle = state.sheetTitle;
    vm.sheetType = state.sheetType;
    vm.sheetData = state.sheetData;
    vm.planOptions = curDoc().planNames.map(function (n, idx) {
      return { i: idx, name: n, value: n };
    });
    vm.planEditing = state.planEditing; vm.planEditValue = state.planEditValue;
    vm.planEditName = state.planEditName; vm.planInput = state.planInput;
    vm.planTarget = state.planTarget; vm.planSelected = state.planSelected;
    vm.planSwipeIndex = state.planSwipeIndex;
    vm.planSessionIndex = state.planSessionIndex;
    vm.availableSlots = state.availableSlots;
    vm.countOptions = state.countOptions;
    vm.customCountInput = state.customCountInput;
    vm.countChoice = state.countChoice;
    vm.optCountInput = state.optCountInput; vm.optPriceInput = state.optPriceInput;
    vm.optEditCi = state.optEditCi; vm.pkgPriceInput = state.pkgPriceInput; vm.pkgNameInput = state.pkgNameInput;
    vm.newQRequired = state.newQRequired; vm.questionInput = state.questionInput;
    vm.newQType = state.newQType; vm.newQOptions = state.newQOptions; vm.newQOptionInput = state.newQOptionInput;
    vm.questionImage = state.questionImage; vm.qEditIndex = state.qEditIndex;
    vm.paidToggle = state.paidToggle; vm.balanceToggle = state.balanceToggle;
    vm.cancelRefund = state.cancelRefund; vm.cancelAmountInput = state.cancelAmountInput;
    vm.cancelIncomePreview = (function () {
      var o = state.orders.filter(function (x) { return x.id === state.detailOrderId; })[0];
      if (!o) return 0;
      var received = (o.paid ? o.deposit : 0) + (o.balance ? o.total - o.deposit : 0);
      return Math.max(0, received - (state.cancelRefund ? Number(state.cancelAmountInput || 0) : 0));
    })();
    vm.toastShow = state.toastShow; vm.toastText = state.toastText;
    vm.codeInput = state.codeInput;

    // 订单详情
    var dOrder = state.orders.filter(function (o) { return o.id === state.detailOrderId; })[0];
    if (dOrder) {
      var ds = state.sessions.filter(function (x) { return x.id === dOrder.sessionId; })[0];
      var dst = statusOf(dOrder);
      vm.detailOrder = {
        id: dOrder.id, code: dOrder.code, cn: dOrder.cn, character: dOrder.character,
        statusClass: dst.cls, statusText: dst.text,
        serviceClass: dOrder.service, serviceText: dOrder.service === 'makeup' ? '化妆' : '拍摄',
        dayText: dOrder.day,
        time: (ds && ds.days[dOrder.day] && ds.days[dOrder.day][dOrder.slotIndex]) ? (ds.days[dOrder.day][dOrder.slotIndex].start + '—' + ds.days[dOrder.day][dOrder.slotIndex].end) : '',
        package: dOrder.packageName + (dOrder.countText ? ' · ' + dOrder.countText : ''),
        countDetail: dOrder.countText,
        incomeText: coserView ? '' : orderIncome(dOrder),
        amountText: coserView ? '' : dOrder.total,
        cancelled: dOrder.cancelled, cancelText: dOrder.cancelled ? '该订单已取消，未退还部分计入收入' : '',
        answersList: dOrder.answers || [],
        providerLabel: providerLabelOf(ds), photographerCn: providerCnOf(ds)
      };
    } else {
      vm.detailOrder = null;
    }

    // Coser 身份兜底：收入与经营统计一律不产生、不返回
    if (isCoser) {
      ['sessionOrders', 'sessionOrderCards', 'activeDayGroups', 'historyDayGroups', 'orderDayTabs']
        .forEach(function (k) { vm[k] = []; });
      vm.incomeTotal = 0;
      // 服务方页面即便被强制渲染，也只给空壳，不含任何场次与订单
      if (PROVIDER_PAGES.indexOf(state.page) >= 0) {
        ['sessionCards', 'activeSessionCards', 'historySessionCards', 'activeOrderSessionCards',
          'historyOrderSessionCards', 'slots'].forEach(function (k) { vm[k] = []; });
        vm.sessionName = '';
        vm.sessionPlace = '';
        vm.sessionCode = '';
        vm.sessionPlanText = '';
        vm.dateRange = '';
        vm.orderSessionName = '';
        vm.orderSessionRange = '';
      }
    }

    // 合并状态
    for (var k in state) if (Object.prototype.hasOwnProperty.call(state, k) && vm[k] === undefined) vm[k] = state[k];
    return vm;
  }

  /* ============ 4. 渲染 ============ */
  var appEl = document.getElementById('app');
  var railEl = document.getElementById('railNav');

  /* 服务方专属页面：Coser 身份不得进入，避免看到收入、他人订单与经营配置 */
  var PROVIDER_PAGES = ['home', 'sessionForm', 'packages', 'schedule', 'orders', 'sessionOrders'];

  function isCoserRole() { return state.role === 'coser'; }

  var RAIL = [
    { page: 'identity', label: '身份选择' },
    { page: 'home', label: '服务方首页', provider: true },
    { page: 'sessionForm', label: '创建 / 编辑场次', provider: true },
    { page: 'packages', label: '套餐 / 须知 / 问题', provider: true },
    { page: 'schedule', label: '场次排期', provider: true },
    { page: 'orders', label: '我的订单（服务方）', provider: true },
    { page: 'sessionOrders', label: '场次订单与收入', provider: true },
    { page: 'coserHome', label: 'Coser 预约首页' },
    { page: 'photographerPreview', label: '档期预览' },
    { page: 'booking', label: '填写预约' },
    { page: 'result', label: '预约结果' },
    { page: 'myOrders', label: '我的订单（Coser）' },
    { page: 'profile', label: '我的' },
    { page: 'myCn', label: '我的 CN' }
  ];

  function render() {
    var vm = buildVm();
    appEl.innerHTML = '';
    renderList(tpl.content.childNodes, vm, appEl);

    railEl.innerHTML = RAIL.filter(function (it) {
      return !it.provider || !isCoserRole();
    }).map(function (it) {
      return '<button class="nav-item ' + (state.page === it.page ? 'active' : '') + '" data-nav="' + it.page + '">' +
        it.label + '</button>';
    }).join('');

    save();
  }

  document.addEventListener('click', function (e) {
    var nav = e.target.closest('[data-nav]');
    if (nav) {
      handlers.go({ page: nav.getAttribute('data-nav') });
    }
  });

  /* ============ 5. 事件 ============ */
  function nowId(prefix) { return prefix + Date.now().toString(36); }
  /* ===== 身份作用域：所有服务方读写都必须经过这几个入口 ===== */
  function ownerKey() { return state.role === 'mua' ? 'makeup' : 'photo'; }
  function ownerOfSession(s) { return (s && s.owner) || 'photo'; }
  function curDoc() { return state.doc[ownerKey()]; }
  function docOfSession(s) { return state.doc[ownerOfSession(s)] || state.doc.photo; }
  function providerSessions() {
    var k = ownerKey();
    return state.sessions.filter(function (s) { return ownerOfSession(s) === k; });
  }
  function providerOrders() {
    var k = ownerKey();
    var ids = {};
    providerSessions().forEach(function (s) { ids[s.id] = 1; });
    return state.orders.filter(function (o) { return ids[o.sessionId]; });
  }
  function getSession() {
    var list = providerSessions();
    if (state.activeSession >= list.length) state.activeSession = 0;
    return list[state.activeSession] || list[0] || null;
  }
  function getOrderSession() {
    var list = providerSessions();
    if (state.orderSessionIndex >= list.length) state.orderSessionIndex = 0;
    return list[state.orderSessionIndex] || list[0] || null;
  }
  function belongsToProvider(o) {
    if (!o) return false;
    var s = state.sessions.filter(function (x) { return x.id === o.sessionId; })[0];
    return !!s && ownerOfSession(s) === ownerKey();
  }
  function providerLabelOf(s) { return ownerOfSession(s) === 'makeup' ? '化妆师' : '摄影师'; }
  function providerCnOf(s) {
    if (ownerOfSession(s) === 'makeup') return 'MANA';
    return (state.role === 'photo' && state.myCn) ? state.myCn : 'JING';
  }
  function resetProviderView() {
    state.activeSession = 0;
    state.orderSessionIndex = 0;
    state.activeScheduleDate = '';
    state.currentOrderDay = '';
    state.detailOrderId = '';
    state.slotDraft = {};
    state.providerSwipeId = '';
    state.swipeOrderId = '';
    state.sessionEdit = -1;
    state.qEditIndex = -1;
    state.pkgNameEditPi = -1;
    state.planEditing = false;
    state.planSelected = '';
    state.planSwipeIndex = -1;
    state.sessionHistoryOpen = false;
    state.historyOpen = false;
    var d = state.doc[state.role === 'mua' ? 'makeup' : 'photo'];
    if (d && d.planNames.indexOf(d.activePlan) < 0) d.activePlan = d.planNames[0];
  }
  function findOrder(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    return o && belongsToProvider(o) ? o : null;
  }
  function currentPlanItems() { var d = curDoc(); return d.plans[d.activePlan] || []; }

  var handlers = {
    /* ---- 基础 ---- */
    stop: function () { },
    retryBoot: function () { state.bootError = ''; render(); },
    backPage: function () {
      var prev = state.stack.pop();
      if (prev) { state.page = prev; } else { state.page = state.role === 'coser' ? 'coserHome' : 'home'; }
      render();
    },
    go: function (d) {
      var target = d.page;
      if (PROVIDER_PAGES.indexOf(target) >= 0 && isCoserRole()) {
        toast('Coser 身份不进入服务方页面');
        target = 'coserHome';
      }
      if (target === state.page) return;
      state.sheetShow = false;
      state.stack.push(state.page);
      state.page = target;
      if (target === 'packages') state.planTarget = 'packages';
      if (target === 'sessionForm') { state.sessionEdit = -1; }
      if (target === 'myOrders') state.historyOpen = false;
      render();
    },
    goOrders: function () {
      // 订单 tab 按角色分流：Coser 只能进自己的订单，服务方进脚本方订单
      handlers.go({ page: isCoserRole() ? 'myOrders' : 'orders' });
    },
    goMyOrders: function () { handlers.go({ page: 'myOrders' }); },

    openSheet: function (d) {
      var type = d.type || '';
      state.sheetShow = true;
      state.sheetType = type;
      if (type === 'switch') state.sheetTitle = '切换身份';
      if (type === 'about') state.sheetTitle = '关于小程序';
      if (type === 'slots') {
        var bk = state.booking;
        var s = state.sessions[bk.sessionIndex];
        var list = [];
        if (s && s.days[bk.day]) {
          s.days[bk.day].forEach(function (sl, idx) {
            var taken = state.orders.some(function (o) {
              return o.sessionId === s.id && o.day === bk.day && o.slotIndex === idx && !o.cancelled;
            });
            if (!taken) list.push({ start: sl.start, end: sl.end, index: idx });
          });
        }
        state.availableSlots = list;
        state.sheetTitle = '选择时段';
      }
      if (type === 'question') {
        state.sheetTitle = state.qEditIndex >= 0 ? '编辑问题' : '添加问题';
        if (state.qEditIndex < 0) {
          state.questionInput = ''; state.newQType = 'text'; state.newQOptions = []; state.newQRequired = false; state.questionImage = ''; state.newQOptionInput = '';
        }
      }
      if (type === 'count') {
        state.sheetTitle = state.role === 'mua' ? '妆面 / 需求' : '选择张数';
        var s2 = state.sessions[state.booking.sessionIndex];
        var pkg = null;
        if (s2) (docOfSession(s2).plans[s2.plan] || []).forEach(function (p) { if (p.name === state.booking.packageName) pkg = p; });
        state.countOptions = pkg ? pkg.counts.map(function (c) { return { label: String(c.count) + ' 张', priceText: c.price }; }) : [];
      }
      if (type === 'order') {
        state.sheetTitle = '订单详情';
        var o = findOrder(state.detailOrderId);
        if (o) {
          state.paidToggle = o.paid;
          state.balanceToggle = o.balance;
        }
      }
      if (type === 'cancelOrder') {
        state.sheetTitle = '取消订单';
        state.cancelRefund = true;
        var o2 = findOrder(state.detailOrderId);
        state.cancelAmountInput = o2 ? String(o2.deposit) : '';
      }
      if (type === 'packageType') state.sheetTitle = '添加套餐类型';
      if (type === 'countOption') {
        state.sheetTitle = '张数选项';
        state.optCountInput = (d.count !== undefined ? String(d.count) : '');
        state.optPriceInput = (d.price !== undefined ? String(d.price) : '');
        state.optEditCi = d.ci !== undefined ? Number(d.ci) : -1;
        state.sheetData = { pi: Number(d.pi || 0) };
      }
      if (type === 'packagePrice') {
        state.sheetTitle = '编辑价格';
        var pkgPrice = currentPlanItems()[Number(d.pi)];
        state.pkgPriceInput = pkgPrice ? String(pkgPrice.price) : '';
        state.sheetData = { pi: Number(d.pi || 0) };
      }
      if (type === 'timeSlot') {
        state.sheetTitle = '时间段';
        var ss = getSession();
        var slot = ss ? ss.days[state.activeScheduleDate][Number(d.i)] : null;
        state.sheetData = { i: Number(d.i || 0) };
        state.slotStart = slot ? slot.start : '10:00';
        state.slotEnd = slot ? slot.end : '10:30';
        state.sheetType = 'timeSlot';
      }
      if (type === 'scheduleSession' || type === 'more') state.sheetTitle = type === 'more' ? '场次操作' : '切换场次';
      if (type === 'copySchedule') state.sheetTitle = '复制已有排期';
      if (type === 'copyDay') state.sheetTitle = '复制时间段';
      if (type === 'plan') state.sheetTitle = '套餐方案';
      if (type === 'choosepackage') state.sheetTitle = '选择套餐';
      render();
    },

    closeSheet: function () { state.sheetShow = false; render(); },

    /* ---- 身份 ---- */
    setRoleFromData: function (d) {
      var changed = state.role !== d.role;
      state.role = d.role;
      if (changed) resetProviderView();
      state.page = d.role === 'coser' ? 'coserHome' : 'home';
      state.stack = [];
      render();
    },
    switchRole: function (d) {
      var changed = state.role !== d.role;
      state.role = d.role;
      if (changed) resetProviderView();
      state.page = d.role === 'coser' ? 'coserHome' : 'home';
      state.sheetShow = false;
      state.stack = [];
      render();
    },

    /* ---- 首页 ---- */
    openSessionForm: function () {
      state.sessionEdit = -1;
      state.formName = ''; state.formStart = ''; state.formEnd = ''; state.formPlace = ''; state.formNote = '';
      state.formPlanName = curDoc().activePlan; state.copyScheduleLabel = '';
      handlers.go({ page: 'sessionForm' });
    },
    openSchedulePicker: function () {
      state.sheetShow = true; state.sheetType = 'scheduleSession'; state.sheetTitle = '选择场次';
      render();
    },
    chooseScheduleSession: function (d) {
      state.activeSession = Number(d.i);
      var s = getSession();
      state.activeScheduleDate = s ? Object.keys(s.days)[0] : '';
      state.sheetShow = false;
      handlers.go({ page: 'schedule' });
    },
    openSchedule: function (d) {
      state.activeSession = Number(d.i);
      var s = getSession();
      state.activeScheduleDate = s ? Object.keys(s.days)[0] : '';
      handlers.go({ page: 'schedule' });
    },
    openSessionMore: function (d) {
      state.activeSession = Number(d.i);
      state.sheetShow = true; state.sheetType = 'more'; state.sheetTitle = '场次操作';
      render();
    },
    copyCode: function (d) {
      try { navigator.clipboard.writeText(d.code); } catch (e) { }
      toast('开单码已复制');
    },
    toggleSessionHistory: function () { state.sessionHistoryOpen = !state.sessionHistoryOpen; render(); },
    toggleHistory: function () { state.historyOpen = !state.historyOpen; render(); },

    /* ---- 表单 ---- */
    onInput: function (d) {
      var field = d.field;
      if (!field) return;
      state[field] = d.value;
      if (field === 'cnDraft') state.cnDraft = d.value;
    },
    onDatePick: function (d) {
      var input = document.createElement('input');
      input.type = 'date';
      input.value = state[d.field] || '';
      input.style.position = 'fixed';
      input.style.left = '-9999px';
      document.body.appendChild(input);
      input.addEventListener('change', function () {
        if (input.value) {
          state[d.field] = input.value;
          if (d.field === 'formStart' && !state.formEnd) state.formEnd = input.value;
          render();
        }
        input.remove();
      });
      input.click();
    },
    openPlanSheet: function () {
      state.sheetShow = true; state.sheetType = 'plan'; state.sheetTitle = '套餐方案';
      state.planTarget = state.page === 'sessionForm' ? 'session' : 'packages';
      state.planSelected = state.planTarget === 'session' ? state.formPlanName : curDoc().activePlan;
      render();
    },
    openCopyScheduleSheet: function () {
      state.sheetShow = true; state.sheetType = 'copySchedule'; state.sheetTitle = '复制已有排期';
      render();
    },
    pickCopySchedule: function (d) {
      var s = providerSessions()[Number(d.i)];
      if (!s) return;
      state.copyScheduleLabel = '已选：' + s.name;
      state.copyScheduleIndex = Number(d.i);
      state.sheetShow = false;
      render();
    },
    clearCopySchedule: function () { state.copyScheduleLabel = ''; state.copyScheduleIndex = -1; state.sheetShow = false; render(); },

    saveSession: function () {
      var name = (state.formName || '').trim();
      if (!name) return toast('请填写漫展名称');
      if (!state.formStart) return toast('请选择开始日期');
      var start = state.formStart;
      var end = state.formEnd || start;
      if (end < start) return toast('结束日期不能早于开始日期');
      var days = {};
      var cur = new Date(start + 'T00:00:00');
      var stop = new Date(end + 'T00:00:00');
      while (cur <= stop) {
        var key = cur.getFullYear() + '-' + pad(cur.getMonth() + 1) + '-' + pad(cur.getDate());
        days[key] = [{ start: '10:00', end: '10:30' }];
        cur = new Date(cur.getTime() + 864e5);
      }
      if (state.copyScheduleIndex >= 0) {
        var src = providerSessions()[state.copyScheduleIndex];
        var srcDays = Object.keys(src.days);
        Object.keys(days).forEach(function (k, idx) {
          var from = src.days[srcDays[idx] || srcDays[0]];
          if (from) days[k] = from.map(function (x) { return { start: x.start, end: x.end }; });
        });
      }
      var code = '';
      var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      for (var i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
      state.sessions.push({
        id: nowId('s'), owner: ownerKey(), name: name, startDate: start, endDate: end,
        place: state.formPlace || '待定', plan: state.formPlanName, code: code, note: state.formNote, days: days
      });
      state.activeSession = providerSessions().length - 1;
      state.activeScheduleDate = Object.keys(days)[0];
      state.page = 'schedule';
      render();
      toast('场次已创建，开单码 ' + code);
    },

    /* ---- 排期 ---- */
    setActiveDate: function (d) {
      state.activeScheduleDate = d.date;
      if (state.page === 'photographerPreview' || state.page === 'booking') {
        state.booking.day = d.date;
        state.booking.slotIndex = -1;
      }
      render();
    },
    editTimeSlot: function (d) {
      state.sheetShow = true; state.sheetType = 'timeSlot'; state.sheetTitle = '时间段';
      var s = getSession();
      var slot = s.days[state.activeScheduleDate][Number(d.i)];
      state.sheetData = { i: Number(d.i) };
      state.slotStart = slot.start; state.slotEnd = slot.end;
      render();
    },
    addTimeSlot: function () {
      var s = getSession();
      s.days[state.activeScheduleDate].push({ start: '12:00', end: '12:30' });
      render();
    },
    onSlotCellInput: function (d) {
      var s = getSession();
      if (!s) return;
      var key = s.id + '|' + state.activeScheduleDate + '|' + d.i;
      state.slotDraft = state.slotDraft || {};
      var draft = state.slotDraft[key] || {};
      draft[d.field] = d.value;
      state.slotDraft[key] = draft;
    },
    saveScheduleTable: function () {
      var s = getSession();
      if (!s) return toast('没有可保存的场次');
      var slots = s.days[state.activeScheduleDate] || [];
      var changed = 0;
      slots.forEach(function (slot, idx) {
        var key = s.id + '|' + state.activeScheduleDate + '|' + idx;
        var draft = (state.slotDraft || {})[key];
        if (!draft) return;
        var order = providerOrders().filter(function (o) {
          return o.sessionId === s.id && o.day === state.activeScheduleDate && o.slotIndex === idx && !o.cancelled;
        })[0];
        var deposit = Number(draft.deposit || 0);
        var balance = Number(draft.balance || 0);
        var hasInfo = (draft.cn || '').trim() || (draft.character || '').trim() || (draft.countNote || '').trim() || deposit || balance;
        if (!order && hasInfo) {
          order = {
            id: nowId('o'), sessionId: s.id, day: state.activeScheduleDate, slotIndex: idx,
            code: s.code, cn: draft.cn || '未填写', character: draft.character || '', countText: draft.countNote || '',
            packageName: '', total: deposit + balance, deposit: deposit, paid: deposit > 0,
            balance: balance > 0 && deposit + balance > 0, refund: 0, cancelled: false,
            service: ownerKey() === 'makeup' ? 'makeup' : 'photo', owner: ownerKey(), answers: []
          };
          state.orders.push(order);
          changed += 1;
        } else if (order) {
          order.cn = draft.cn !== undefined ? draft.cn : order.cn;
          order.character = draft.character !== undefined ? draft.character : order.character;
          order.countText = draft.countNote !== undefined ? draft.countNote : order.countText;
          if (draft.deposit !== undefined) { order.deposit = deposit; order.paid = deposit > 0; }
          if (draft.balance !== undefined) { order.balance = balance > 0; }
          order.total = Math.max(order.total, (order.deposit || 0) + balance);
          changed += 1;
        }
      });
      state.slotDraft = {};
      render();
      toast(changed ? '已保存并同步 ' + changed + ' 条订单' : '没有需要保存的修改');
    },
    adjustSessionPlan: function () {
      state.sheetShow = true; state.sheetType = 'plan'; state.sheetTitle = '套餐方案';
      state.planTarget = 'session';
      state.planSelected = getSession().plan;
      render();
    },
    openCopyDaySheet: function () {
      state.sheetShow = true; state.sheetType = 'copyDay'; state.sheetTitle = '复制时间段';
      render();
    },
    pickCopyDay: function (d) {
      var s = getSession();
      var src = s.days[d.date] || [];
      s.days[state.activeScheduleDate] = src.map(function (x) { return { start: x.start, end: x.end }; });
      state.sheetShow = false;
      render();
      toast('已复制时间段');
    },
    exportSchedule: function () { toast('原型暂不导出图片'); },
    saveTimeSlot: function () {
      var s = getSession();
      var idx = state.sheetData.i;
      if (!s.days[state.activeScheduleDate][idx]) return;
      s.days[state.activeScheduleDate][idx].start = state.slotStart;
      s.days[state.activeScheduleDate][idx].end = state.slotEnd;
      state.sheetShow = false;
      render();
    },
    deleteTimeSlot: function () {
      var s = getSession();
      s.days[state.activeScheduleDate].splice(state.sheetData.i, 1);
      state.sheetShow = false;
      render();
    },
    clearSlotInfo: function () {
      var s = getSession();
      state.orders = state.orders.filter(function (o) {
        return !(o.sessionId === s.id && o.day === state.activeScheduleDate && o.slotIndex === state.sheetData.i);
      });
      state.sheetShow = false;
      render();
    },

    /* ---- 套餐 ---- */
    addPackageType: function () {
      state.sheetShow = true; state.sheetType = 'packageType'; state.sheetTitle = '添加套餐类型';
      state.pkgNameInput = ''; state.pkgPriceInput = '';
      render();
    },
    confirmPackageType: function () {
      var name = (state.pkgNameInput || '').trim();
      if (!name) return toast('请填写套餐名称');
      var items = currentPlanItems();
      items.push({ id: nowId('p'), name: name, price: Number(state.pkgPriceInput) || 0, counts: [] });
      state.sheetShow = false;
      render();
    },
    removePackageType: function (d) {
      var items = currentPlanItems();
      items.splice(Number(d.i), 1);
      render();
    },
    editPackageName: function (d) { state.pkgNameEditPi = Number(d.i); state.pkgNameEditValue = currentPlanItems()[Number(d.i)].name; render(); },
    cancelPackageName: function () { state.pkgNameEditPi = -1; render(); },
    confirmPackageName: function () {
      var items = currentPlanItems();
      if (items[state.pkgNameEditPi]) items[state.pkgNameEditPi].name = state.pkgNameEditValue;
      state.pkgNameEditPi = -1;
      render();
    },
    editPackagePrice: function (d) {
      state.sheetShow = true; state.sheetType = 'packagePrice'; state.sheetTitle = '编辑价格';
      state.pkgPriceInput = String(currentPlanItems()[Number(d.pi)].price);
      state.sheetData = { pi: Number(d.pi) };
      render();
    },
    savePackagePrice: function () {
      currentPlanItems()[state.sheetData.pi].price = Number(state.pkgPriceInput) || 0;
      state.sheetShow = false;
      render();
    },
    addCountOption: function (d) {
      state.sheetShow = true; state.sheetType = 'countOption'; state.sheetTitle = '添加张数选项';
      state.sheetData = { pi: Number(d.i) };
      state.optEditCi = -1; state.optCountInput = ''; state.optPriceInput = '';
      render();
    },
    editCountOption: function (d) {
      var pkg = currentPlanItems()[Number(d.pi)];
      var c = pkg.counts[Number(d.ci)];
      state.sheetShow = true; state.sheetType = 'countOption'; state.sheetTitle = '编辑张数选项';
      state.sheetData = { pi: Number(d.pi) };
      state.optEditCi = Number(d.ci);
      state.optCountInput = String(c.count); state.optPriceInput = String(c.price);
      render();
    },
    saveCountOption: function () {
      var pkg = currentPlanItems()[state.sheetData.pi];
      var payload = { count: state.optCountInput, price: Number(state.optPriceInput) || 0 };
      if (state.optEditCi >= 0) {
        pkg.counts[state.optEditCi].count = payload.count;
        pkg.counts[state.optEditCi].price = payload.price;
      } else {
        pkg.counts.push({ id: nowId('c'), count: payload.count, price: payload.price });
      }
      state.sheetShow = false;
      render();
    },
    deleteCountOption: function () {
      var pkg = currentPlanItems()[state.sheetData.pi];
      pkg.counts.splice(state.optEditCi, 1);
      state.sheetShow = false;
      render();
    },
    clearNoticeText: function () { curDoc().noticeText = ''; render(); },
    uploadNoticeImage: function () {
      var input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.addEventListener('change', function () {
        var file = input.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          if (curDoc().noticeImages.length >= 6) return toast('最多 6 张');
          curDoc().noticeImages.push(reader.result);
          render();
        };
        reader.readAsDataURL(file);
      });
      input.click();
    },
    previewNoticeImage: function () { },
    removeNoticeImage: function (d) { curDoc().noticeImages.splice(Number(d.i), 1); render(); },
    moveQuestion: function (d) {
      var i = Number(d.i), dir = Number(d.dir);
      var q = curDoc().questions.splice(i, 1)[0];
      curDoc().questions.splice(i + dir, 0, q);
      render();
    },
    editQuestion: function (d) {
      var q = curDoc().questions[Number(d.i)];
      state.qEditIndex = Number(d.i);
      state.questionInput = q.text; state.newQType = q.type; state.newQOptions = q.options.slice();
      state.newQRequired = q.required; state.questionImage = q.image || '';
      state.sheetShow = true; state.sheetType = 'question'; state.sheetTitle = '编辑问题';
      render();
    },
    removeQuestion: function (d) { curDoc().questions.splice(Number(d.i), 1); render(); },
    setDepositMode: function (d) { curDoc().depositMode = d.mode; render(); },
    setNewQRequired: function (d) { state.newQRequired = d.required === 'true'; render(); },
    setNewQType: function (d) { state.newQType = d.t; render(); },
    removeQOption: function (d) { state.newQOptions.splice(Number(d.i), 1); render(); },
    addQOption: function () {
      var v = (state.newQOptionInput || '').trim();
      if (!v) return;
      if (state.newQOptions.indexOf(v) < 0) state.newQOptions.push(v);
      state.newQOptionInput = '';
      render();
    },
    uploadQuestionImage: function () {
      var input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.addEventListener('change', function () {
        var file = input.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () { state.questionImage = reader.result; render(); };
        reader.readAsDataURL(file);
      });
      input.click();
    },
    confirmQuestion: function () {
      var text = (state.questionInput || '').trim();
      if (!text) return toast('请填写问题内容');
      if (state.newQType === 'choice' && state.newQOptions.length < 2) return toast('选择题至少 2 个选项');
      var q = { id: nowId('q'), text: text, type: state.newQType, options: state.newQOptions.slice(), required: state.newQRequired, image: state.questionImage };
      if (state.qEditIndex >= 0) curDoc().questions[state.qEditIndex] = q;
      else curDoc().questions.push(q);
      state.qEditIndex = -1;
      state.sheetShow = false;
      render();
    },

    /* ---- 订单（服务方） ---- */
    openSessionOrders: function (d) {
      if (isCoserRole()) return toast('Coser 身份不进入服务方页面');
      state.orderSessionIndex = Number(d.i);
      state.currentOrderDay = '';
      handlers.go({ page: 'sessionOrders' });
    },
    setOrderDay: function (d) {
      var s = getOrderSession();
      var keys = Object.keys(s.days);
      state.currentOrderDay = keys[Number(d.i)];
      render();
    },
    openProviderOrderFromCard: function (d) {
      var o = findOrder(d.id);
      if (!o) return toast('订单不存在');
      state.detailOrderId = d.id;
      state.sheetShow = true; state.sheetType = 'order'; state.sheetTitle = '订单详情';
      state.paidToggle = o.paid; state.balanceToggle = o.balance;
      render();
    },
    togglePaid: function () { state.paidToggle = !state.paidToggle; render(); },
    toggleBalance: function () { state.balanceToggle = !state.balanceToggle; render(); },
    saveOrderDetails: function () {
      var o = findOrder(state.detailOrderId);
      if (!o) return toast('订单不存在或不属于当前身份');
      if (o) { o.paid = state.paidToggle; o.balance = state.balanceToggle; }
      state.sheetShow = false;
      render();
      toast('订单状态已保存');
    },
    openCancelOrder: function () {
      state.sheetShow = true; state.sheetType = 'cancelOrder'; state.sheetTitle = '取消订单';
      var o = findOrder(state.detailOrderId);
      state.cancelRefund = true;
      state.cancelAmountInput = o ? String(o.deposit) : '';
      render();
    },
    setCancelRefund: function (d) { state.cancelRefund = d.v === 'yes'; render(); },
    confirmCancelOrder: function () {
      var o = findOrder(state.detailOrderId);
      if (!o) return toast('订单不存在或不属于当前身份');
      o.cancelled = true;
      o.refund = state.cancelRefund ? Number(state.cancelAmountInput || 0) : 0;
      state.sheetShow = false;
      render();
      toast('订单已取消');
    },
    deleteProviderOrder: function (d) {
      if (!findOrder(d.id)) return toast('订单不存在或不属于当前身份');
      state.orders = state.orders.filter(function (o) { return o.id !== d.id; });
      render();
      toast('订单已删除');
    },
    deleteCancelledOrder: function (d) {
      state.orders = state.orders.filter(function (o) { return o.id !== d.id; });
      render();
      toast('订单已删除');
    },
    onProviderSwipeStart: function () { },
    onProviderSwipeMove: function () { },
    onProviderSwipeEnd: function () { },
    onOrderSwipeStart: function () { },
    onOrderSwipeMove: function () { },
    onOrderSwipeEnd: function () { },
    openOrder: function (d) {
      var o = findOrder(d.id);
      if (!o) return toast('订单不存在');
      state.detailOrderId = d.id;
      state.sheetShow = true; state.sheetType = 'order'; state.sheetTitle = '订单详情';
      state.paidToggle = o.paid; state.balanceToggle = o.balance;
      render();
    },
    openOrderFromCard: function (d) { handlers.openOrder(d); },

    /* ---- Coser ---- */
    findCode: function () {
      var code = (state.codeInput || '').trim().toUpperCase();
      var idx = -1;
      state.sessions.forEach(function (s, i) { if (s.code === code) idx = i; });
      if (idx < 0) return toast('没有找到这个开单码');
      state.booking.sessionIndex = idx;
      var s = state.sessions[idx];
      state.booking.day = Object.keys(s.days)[0];
      state.booking.slotIndex = -1;
      state.booking.packageName = '';
      state.booking.countLabel = '';
      state.booking.answers = [];
      state.booking.consent = false;
      handlers.go({ page: 'photographerPreview' });
    },
    openMyCnPage: function () { state.cnDraft = state.myCn; handlers.go({ page: 'myCn' }); },
    saveMyCnNow: function () { state.myCn = state.cnDraft; render(); toast('已保存'); },
    chooseBookingSlot: function (d) {
      var s = state.sessions[state.booking.sessionIndex];
      var idx = s.days[state.booking.day].findIndex(function (x) { return x.start === d.start && x.end === d.end; });
      state.booking.slotIndex = idx;
      state.booking.slotText = d.start + '—' + d.end;
      handlers.go({ page: 'booking' });
    },
    chooseSlotSheet: function (d) {
      state.booking.slotIndex = Number(d.index);
      state.booking.slotText = d.start + '—' + d.end;
      state.sheetShow = false;
      render();
    },
    choosePackage: function (d) {
      state.booking.packageName = d.value;
      state.booking.countLabel = '';
      state.sheetShow = false;
      render();
    },
    chooseCount: function (d) {
      state.booking.countLabel = d.label;
      state.sheetShow = false;
      render();
    },
    confirmCustomCount: function () {
      state.booking.countLabel = (state.customCountInput || '').trim();
      state.sheetShow = false;
      render();
    },
    chooseQOption: function (d) {
      state.booking.answers[Number(d.i)] = d.opt;
      render();
    },
    onQuestionInput: function (d) {
      state.booking.answers[Number(d.i)] = d.value;
    },
    toggleConsent: function () { state.booking.consent = !state.booking.consent; render(); },
    submitBooking: function () {
      var bk = state.booking;
      var s = state.sessions[bk.sessionIndex];
      if (!s) return toast('场次不存在');
      if (bk.slotIndex < 0) return toast('请选择时段');
      if (!bk.packageName) return toast('请先选择套餐类型');
      var sDoc = docOfSession(s);
      var pkg = null;
      (sDoc.plans[s.plan] || []).forEach(function (p) { if (p.name === bk.packageName) pkg = p; });
      if (pkg && pkg.counts.length && !bk.countLabel) return toast('请选择张数');
      for (var i = 0; i < sDoc.questions.length; i++) {
        if (sDoc.questions[i].required && !(bk.answers[i] || '').trim()) return toast('请填写必填问题：' + sDoc.questions[i].text);
      }
      if (!bk.consent) return toast('请先同意预约须知');
      var total = pkg ? pkg.price : 0;
      if (pkg && pkg.counts.length && bk.countLabel) {
        pkg.counts.forEach(function (c) { if (String(c.count) + ' 张' === bk.countLabel) total = c.price; });
      }
      var deposit = sDoc.depositMode === 'fixed'
        ? Math.min(Number(sDoc.depositValue || 0), total)
        : Math.round(total * Number(sDoc.depositValue || 0) / 100);
      var slot = s.days[bk.day][bk.slotIndex];
      state.orders.unshift({
        id: nowId('o'), sessionId: s.id, day: bk.day, slotIndex: bk.slotIndex, code: s.code,
        cn: bk.cn || state.myCn || 'Coser', character: bk.character || '', countText: bk.countLabel,
        packageName: bk.packageName, total: total, deposit: deposit, paid: false, balance: false,
        refund: 0, cancelled: false, owner: ownerOfSession(s), service: ownerOfSession(s) === 'makeup' ? 'makeup' : 'photo',
        coser: true, answers: sDoc.questions.map(function (q, i) { return { q: q.text, a: bk.answers[i] || '' }; }),
        timeText: slot.start + '—' + slot.end
      });
      state.page = 'result';
      render();
    },

    /* ---- 弹层：场次操作 / 方案 ---- */
    editFromSheet: function () {
      var s = getSession();
      state.sessionEdit = state.activeSession;
      state.formName = s.name; state.formStart = s.startDate; state.formEnd = s.endDate;
      state.formPlace = s.place; state.formNote = s.note || ''; state.formPlanName = s.plan;
      state.sheetShow = false;
      handlers.go({ page: 'sessionForm' });
    },
    viewScheduleFromSheet: function () { state.sheetShow = false; handlers.go({ page: 'schedule' }); },
    deleteSessionFromSheet: function () { state.sheetShow = false; toast('原型未实现删除场次'); },
    choosePlan: function (d) {
      if (state.planTarget === 'session') {
        state.formPlanName = d.value;
      } else {
        curDoc().activePlan = d.value;
      }
      state.sheetShow = false;
      render();
      toast('已切换到 ' + d.value);
    },
    addPlan: function () {
      var name = (state.planInput || '').trim();
      if (!name) return toast('请填写方案名称');
      if (curDoc().planNames.indexOf(name) >= 0) return toast('方案已存在');
      curDoc().planNames.push(name);
      curDoc().plans[name] = [];
      if (state.planTarget === 'session') state.formPlanName = name;
      else curDoc().activePlan = name;
      state.planInput = '';
      state.sheetShow = false;
      render();
    },
    startPlanEdit: function (d) { state.planEditing = true; state.planEditValue = d.value; state.planEditName = d.name; render(); },
    cancelPlanEdit: function () { state.planEditing = false; render(); },
    confirmPlanEdit: function () {
      var old = state.planEditValue;
      var name = (state.planEditName || '').trim();
      if (!name) return toast('名称不能为空');
      if (name !== old && curDoc().planNames.indexOf(name) >= 0) return toast('名称已存在');
      curDoc().plans[name] = curDoc().plans[old];
      delete curDoc().plans[old];
      curDoc().planNames[curDoc().planNames.indexOf(old)] = name;
      if (curDoc().activePlan === old) curDoc().activePlan = name;
      if (state.formPlanName === old) state.formPlanName = name;
      state.planEditing = false;
      render();
    },
    removePlan: function (d) {
      if (curDoc().planNames.length <= 1) return toast('至少保留一个方案');
      curDoc().planNames = curDoc().planNames.filter(function (n) { return n !== d.value; });
      delete curDoc().plans[d.value];
      if (curDoc().activePlan === d.value) curDoc().activePlan = curDoc().planNames[0];
      state.planSwipeIndex = -1;
      render();
    },
    onPlanTouchStart: function () { },
    onPlanTouchMove: function () { },
    onPlanTouchEnd: function () { }
  };

  /* ============ 6. 启动 ============ */
  // 让 WXML 里的 go 也能被左侧导航复用
  window.__go = handlers.go;

  var bootPage = location.hash.replace('#', '');
  if (RAIL.some(function (r) { return r.page === bootPage; })) {
    state.page = bootPage;
    if (!state.role) state.role = bootPage === 'coserHome' ? 'coser' : 'photo';
    if (bootPage === 'schedule' && !state.activeScheduleDate) {
      var bs0 = getSession();
      state.activeScheduleDate = bs0 ? Object.keys(bs0.days)[0] : '';
    }
  }

  render();

  // 订单卡片左滑删除（鼠标 / 触摸通用）
  (function () {
    var drag = null;
    appEl.addEventListener('pointerdown', function (e) {
      var card = e.target.closest('.swipe-content');
      if (!card) return;
      drag = { x: e.clientX, id: card.getAttribute('data-id'), page: state.page };
    });
    appEl.addEventListener('pointerup', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      if (dx < -36) {
        if (['sessionOrders'].indexOf(state.page) >= 0) state.providerSwipeId = drag.id;
        else state.swipeOrderId = drag.id;
        render();
      } else if (dx > 36) {
        state.providerSwipeId = '';
        state.swipeOrderId = '';
        render();
      }
      drag = null;
    });
  })();

  // 全局重试启动
  window.addEventListener('hashchange', function () {
    var target = location.hash.replace('#', '');
    if (PROVIDER_PAGES.indexOf(target) >= 0 && isCoserRole()) target = 'coserHome';
    if (RAIL.some(function (r) { return r.page === target; })) {
      if (['schedule', 'orders', 'sessionOrders'].indexOf(target) >= 0 && !state.role) state.role = 'photo';
      if (['sessionForm', 'packages', 'schedule', 'orders', 'sessionOrders'].indexOf(target) >= 0) resetProviderView();
      state.page = target;
      render();
    }
  });
})();
