/* 手机版脚本：移动端页面交互、今日密语本地缓存、PWA 注册。依赖 common.js 的 window.App */
(function () {
  'use strict';

  var App = window.App || {};
  var api = App.api;

  /* ---------- 基础工具 ---------- */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function esc(value) {
    if (App.escapeHtml) return App.escapeHtml(value);
    return String(value === undefined || value === null ? '' : value);
  }

  function money(value) {
    if (App.formatMoney) return App.formatMoney(value);
    return '¥' + Number(value || 0).toFixed(2);
  }

  function round2(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function timeText(value, withSeconds) {
    if (App.formatTime) return App.formatTime(value, withSeconds);
    return value ? String(value) : '';
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toast(message, type) {
    if (App.toast) App.toast(message, type);
  }

  function requestId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (error) {
      /* 忽略，使用兜底 */
    }
    return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function remainText(iso) {
    if (!iso) return '';
    var ms = new Date(iso).getTime() - Date.now();
    if (!isFinite(ms)) return '';
    if (ms <= 0) return '已到期';
    var total = Math.floor(ms / 1000);
    var days = Math.floor(total / 86400);
    total -= days * 86400;
    var hours = Math.floor(total / 3600);
    total -= hours * 3600;
    var minutes = Math.floor(total / 60);
    var seconds = total - minutes * 60;
    if (days > 0) return days + ' 天 ' + hours + ' 小时';
    return '剩 ' + pad2(hours) + ':' + pad2(minutes) + ':' + pad2(seconds);
  }

  /* ---------- 今日密语本地缓存（仅本机 sessionStorage） ---------- */

  var CODE_PREFIX = 'npc.code.';

  function storeCode(sessionId, code) {
    if (!sessionId || !code) return;
    try {
      window.sessionStorage.setItem(CODE_PREFIX + sessionId, String(code));
    } catch (error) {
      /* 隐私模式下忽略 */
    }
  }

  function readCode(sessionId) {
    try {
      return window.sessionStorage.getItem(CODE_PREFIX + sessionId);
    } catch (error) {
      return null;
    }
  }

  function clearCodes() {
    try {
      Object.keys(window.sessionStorage)
        .filter(function (key) { return key.indexOf(CODE_PREFIX) === 0; })
        .forEach(function (key) { window.sessionStorage.removeItem(key); });
    } catch (error) {
      /* 忽略 */
    }
  }

  /* ---------- 文案映射 ---------- */

  var STATUS_MAP = {
    active: { text: '生效中', badge: 'badge-success' },
    scheduled: { text: '未生效', badge: 'badge-info' },
    expired: { text: '已过期', badge: 'badge-warning' },
    exhausted: { text: '额度用尽', badge: 'badge-warning' },
    revoked: { text: '已撤销', badge: 'badge-danger' }
  };

  var REASON_TEXT = {
    SCENE_INVALID: '场景密语错误或已过期',
    SESSION_EXPIRED: '授权已过期或尚未生效',
    SESSION_REVOKED: '授权已被家长撤销',
    CODE_MISMATCH: '个人密语错误',
    MERCHANT_OUTSIDE: '商户不在授权围栏内',
    LIMIT_EXCEEDED: '超出单笔限额或总额度',
    SESSION_EXHAUSTED: '额度或可用笔数已用尽',
    RATE_LIMITED: '密语错误过多，已临时锁定',
    DUPLICATE_REQUEST: '重复请求',
    INVALID_REQUEST: '请求参数不合法',
    NETWORK_ERROR: '网络连接失败'
  };

  function reasonText(code, fallback) {
    return REASON_TEXT[code] || fallback || code || '未知原因';
  }

  var ALERT_MAP = {
    rate_limited: { text: '限流锁定', badge: 'badge-warning' },
    merchant_outside: { text: '围栏外', badge: 'badge-danger' },
    session_revoked: { text: '家长撤销', badge: 'badge-info' }
  };

  /* ---------- 首页：实时数据条 ---------- */

  function initHome() {
    var root = document.getElementById('home-stats');
    if (!root) return;
    api('/api/public/stats').then(function (data) {
      ['sessions', 'transactions', 'blocked', 'schools'].forEach(function (key) {
        var node = root.querySelector('[data-stat="' + key + '"]');
        if (node && data && data[key] !== undefined) node.textContent = String(data[key]);
      });
    }).catch(function () {
      $all('[data-stat]', root).forEach(function (node) {
        if (node.textContent === '—') node.textContent = '暂不可用';
      });
    });
  }

  /* ---------- 家长端 ---------- */

  // 学校中心（lat 24.810, lng 113.597）周边 5 点演示围栏，GeoJSON 顺序为 [lng, lat] 且首尾闭合。
  var DEMO_POLYGON = {
    type: 'Polygon',
    coordinates: [[
      [113.5925, 24.8135],
      [113.6015, 24.8130],
      [113.6025, 24.8075],
      [113.5950, 24.8055],
      [113.5905, 24.8095],
      [113.5925, 24.8135]
    ]]
  };

  var parentState = { sessions: [], busy: false };

  function initParent() {
    var list = document.getElementById('parent-sessions');
    if (!list) return;

    var refreshBtn = document.getElementById('parent-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        refreshBtn.disabled = true;
        loadParentSessions().then(loadParentTransactions).then(function () {
          toast('已刷新', 'success');
        }).finally(function () {
          refreshBtn.disabled = false;
        });
      });
    }

    list.addEventListener('click', function (event) {
      var button = event.target.closest('[data-session-action]');
      if (!button) return;
      var action = button.getAttribute('data-session-action');
      var id = button.getAttribute('data-session-id');
      if (!id) return;
      if (action === 'revoke') revokeSession(id);
      if (action === 'reset') resetSessionCode(id);
    });

    bindParentCreateForm();
    loadParentSessions().then(function () { return loadParentTransactions(); });
    window.setInterval(tickParentTimers, 1000);
  }

  function loadParentSessions() {
    var root = document.getElementById('parent-sessions');
    return api('/api/parent/sessions').then(function (data) {
      parentState.sessions = (data && data.sessions) || [];
      renderParentSessions();
    }).catch(function (error) {
      if (root) root.innerHTML = '<p class="m-empty">加载失败：' + esc(error.message) + '</p>';
    });
  }

  function renderParentSessions() {
    var root = document.getElementById('parent-sessions');
    if (!root) return;
    if (!parentState.sessions.length) {
      root.innerHTML = '<p class="m-empty">还没有授权会话，请使用下方「新建授权」创建。</p>';
      return;
    }
    root.innerHTML = parentState.sessions.map(sessionCard).join('');
  }

  function sessionCard(session) {
    var status = STATUS_MAP[session.status] || STATUS_MAP.expired;
    var code = readCode(session.id);
    var isActive = session.status === 'active';
    var total = Number(session.totalLimit) || 0;
    var remaining = Number(session.remainingAmount) || 0;
    var percent = total > 0 ? Math.max(0, Math.min(100, (remaining / total) * 100)) : 0;

    return [
      '<article class="m-session" data-session-id="' + esc(session.id) + '">',
      '  <header class="m-session-head">',
      '    <div class="m-session-alias"><span>' + esc(session.studentAlias) + '</span>',
      '      <span class="badge ' + status.badge + '">' + status.text + '</span></div>',
      '    <span class="m-countdown" data-until="' + esc(session.validTo) + '">' + (isActive ? esc(remainText(session.validTo)) : status.text) + '</span>',
      '  </header>',
      '  <div class="m-code-block">',
      '    <span class="m-code-label">今日个人密语</span>',
      code
        ? '    <span class="m-code-value">' + esc(code) + '</span>'
        : '    <span class="m-code-empty">已隐藏，可重置</span>',
      '  </div>',
      '  <div class="m-usage">',
      '    <div class="m-usage-item"><span class="m-usage-label">剩余额度</span><span class="m-usage-value">' + money(remaining) + ' / ' + money(total) + '</span></div>',
      '    <div class="m-usage-item"><span class="m-usage-label">剩余笔数</span><span class="m-usage-value">' + Number(session.remainingCount || 0) + ' / ' + Number(session.maxTx || 0) + ' 笔</span></div>',
      '    <div class="m-usage-item"><span class="m-usage-label">单笔限额</span><span class="m-usage-value">' + money(session.perTxLimit) + '</span></div>',
      '    <div class="m-usage-item"><span class="m-usage-label">有效期至</span><span class="m-usage-value">' + esc(timeText(session.validTo)) + '</span></div>',
      '  </div>',
      '  <div class="m-bar' + (percent <= 30 ? ' is-warn' : '') + '" aria-hidden="true"><span style="width:' + percent + '%"></span></div>',
      '  <div class="m-session-actions">',
      '    <button class="m-btn m-btn-ghost" type="button" data-session-action="reset" data-session-id="' + esc(session.id) + '"' + (session.status === 'revoked' ? ' disabled' : '') + '>重置密语</button>',
      '    <button class="m-btn m-btn-danger" type="button" data-session-action="revoke" data-session-id="' + esc(session.id) + '"' + (session.status === 'revoked' ? ' disabled' : '') + '>' + (session.status === 'revoked' ? '已撤销' : '撤销授权') + '</button>',
      '  </div>',
      '</article>'
    ].join('\n');
  }

  function tickParentTimers() {
    $all('.m-countdown[data-until]').forEach(function (node) {
      var text = remainText(node.getAttribute('data-until'));
      if (text && node.textContent !== text) node.textContent = text;
    });
  }

  function revokeSession(id) {
    if (parentState.busy) return;
    if (!window.confirm('确认撤销该授权？撤销后学生将无法继续使用。')) return;
    parentState.busy = true;
    api('/api/parent/sessions/' + encodeURIComponent(id) + '/revoke', { method: 'POST' })
      .then(function () {
        toast('授权已撤销', 'success');
        return loadParentSessions();
      })
      .catch(function (error) {
        toast(error.message || '撤销失败', 'error');
      })
      .finally(function () {
        parentState.busy = false;
      });
  }

  function resetSessionCode(id) {
    if (parentState.busy) return;
    parentState.busy = true;
    api('/api/parent/sessions/' + encodeURIComponent(id) + '/reset-code', { method: 'POST' })
      .then(function (data) {
        var code = data && data.personalCode;
        if (code) storeCode(id, code);
        toast('新密语已生成：' + (code || ''), 'success');
        return loadParentSessions();
      })
      .catch(function (error) {
        toast(error.message || '重置失败', 'error');
      })
      .finally(function () {
        parentState.busy = false;
      });
  }

  function bindParentCreateForm() {
    var form = document.getElementById('parent-create-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (parentState.busy) return;

      var aliasInput = form.elements.studentAlias;
      var codeInput = form.elements.personalCode;
      var amountInput = form.elements.amount;
      var hoursSelect = form.elements.hours;

      var alias = String(aliasInput.value || '').trim();
      var code = String(codeInput.value || '').trim();
      var amount = Number(amountInput.value);
      var hours = Number(hoursSelect.value);

      if (!alias) { toast('请填写学生别名', 'warn'); aliasInput.focus(); return; }
      if (!/^\d{4}$/.test(code)) { toast('个人密语需为 4 位数字', 'warn'); codeInput.focus(); return; }
      if (!isFinite(amount) || amount <= 0) { toast('请填写有效的单笔金额', 'warn'); amountInput.focus(); return; }
      if (!isFinite(hours) || hours <= 0) { toast('请选择有效时长', 'warn'); return; }

      var now = new Date();
      var validTo = new Date(now.getTime() + hours * 3600 * 1000);
      var button = form.querySelector('[type="submit"]');

      parentState.busy = true;
      button.disabled = true;
      button.textContent = '创建中…';

      api('/api/parent/sessions', {
        method: 'POST',
        body: {
          studentAlias: alias,
          personalCode: code,
          validFrom: now.toISOString(),
          validTo: validTo.toISOString(),
          perTxLimit: round2(amount),
          totalLimit: round2(amount * 5),
          maxTx: 5,
          polygon: DEMO_POLYGON
        }
      }).then(function (data) {
        if (data && data.session && data.personalCode) storeCode(data.session.id, data.personalCode);
        toast('授权已创建，今日密语已保存在本机', 'success');
        form.reset();
        return loadParentSessions();
      }).then(function () {
        var list = document.getElementById('parent-sessions');
        if (list && list.scrollIntoView) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).catch(function (error) {
        toast(error.message || '创建失败', 'error');
      }).finally(function () {
        parentState.busy = false;
        button.disabled = false;
        button.textContent = '创建授权';
      });
    });
  }

  function loadParentTransactions() {
    var root = document.getElementById('parent-transactions');
    return api('/api/parent/transactions').then(function (data) {
      var items = (data && data.transactions) || [];
      if (!root) return;
      if (!items.length) {
        root.innerHTML = '<li class="m-empty">还没有交易记录。</li>';
        return;
      }
      root.innerHTML = items.slice(0, 30).map(transactionItem).join('');
    }).catch(function (error) {
      if (root) root.innerHTML = '<li class="m-empty">加载失败：' + esc(error.message) + '</li>';
    });
  }

  function transactionItem(tx) {
    var ok = tx.status === 'success';
    var reason = ok ? '' : reasonText(tx.reason, '核销失败');
    return [
      '<li class="m-item' + (ok ? '' : ' is-failed') + '">',
      '  <div class="m-item-main">',
      '    <span class="m-item-title">' + esc(tx.merchantName || tx.merchantId || '未知商户') + '</span>',
      '    <span class="m-item-sub">' + esc(tx.studentAlias || '—') + ' · ' + esc(timeText(tx.createdAt)) + '</span>',
      ok ? '' : '    <span class="m-item-sub text-danger">' + esc(reason) + '</span>',
      '  </div>',
      '  <div class="m-item-side">',
      '    <span class="m-amount">' + money(tx.amount) + '</span>',
      '    <span class="badge ' + (ok ? 'badge-success' : 'badge-danger') + '">' + (ok ? '成功' : '失败') + '</span>',
      '  </div>',
      '</li>'
    ].join('\n');
  }

  /* ---------- 商户端 ---------- */

  var merchantState = {
    sceneCode: '',
    expiresAt: 0,
    refreshing: false,
    lastTry: 0,
    busy: false,
    timer: null
  };

  function initMerchant() {
    if (!document.getElementById('scene-code')) return;

    var form = document.getElementById('merchant-redeem-form');
    if (form) form.addEventListener('submit', onRedeem);

    refreshScene();
    loadMerchantTransactions();
    merchantState.timer = window.setInterval(tickScene, 1000);
  }

  function refreshScene() {
    if (merchantState.refreshing) return Promise.resolve();
    if (Date.now() - merchantState.lastTry < 1500) return Promise.resolve();
    merchantState.refreshing = true;
    merchantState.lastTry = Date.now();
    return api('/api/merchant/scene-code').then(function (data) {
      renderScene(data);
    }).catch(function (error) {
      var codeEl = document.getElementById('scene-code');
      var timerEl = document.getElementById('scene-timer-text');
      if (codeEl && !merchantState.sceneCode) codeEl.textContent = '—';
      if (timerEl) timerEl.textContent = error.message || '场景码获取失败';
    }).finally(function () {
      merchantState.refreshing = false;
    });
  }

  function renderScene(data) {
    if (!data) return;
    var digits = String(data.sceneCode || '').padStart(3, '0');
    merchantState.sceneCode = digits;
    merchantState.expiresAt = new Date(data.expiresAt).getTime() || (Date.now() + 60000);

    var codeEl = document.getElementById('scene-code');
    var merchantEl = document.getElementById('scene-merchant');
    if (codeEl) codeEl.textContent = digits;
    if (merchantEl && data.merchantName) merchantEl.textContent = data.merchantName;
    tickScene();
  }

  function tickScene() {
    if (!merchantState.expiresAt) {
      // 首次获取失败时每 5 秒重试一次
      if (Date.now() - merchantState.lastTry > 5000) refreshScene();
      return;
    }
    var left = Math.max(0, Math.ceil((merchantState.expiresAt - Date.now()) / 1000));
    var timerEl = document.getElementById('scene-timer-text');
    var bar = document.getElementById('scene-bar');

    if (timerEl) timerEl.textContent = left > 0 ? left + ' 秒后刷新' : '正在刷新…';
    if (bar) bar.style.width = Math.max(0, Math.min(100, (left / 60) * 100)) + '%';

    if (left <= 0) refreshScene();
  }

  function onRedeem(event) {
    event.preventDefault();
    if (merchantState.busy) return;

    var form = event.currentTarget;
    var codeInput = form.elements.personalCode;
    var amountInput = form.elements.amount;
    var personalCode = String(codeInput.value || '').trim();
    var amount = Number(amountInput.value);

    if (!/^\d{4}$/.test(personalCode)) {
      toast('请输入学生口述的 4 位个人密语', 'warn');
      codeInput.focus();
      return;
    }
    if (!isFinite(amount) || amount <= 0) {
      toast('请输入本次消费金额', 'warn');
      amountInput.focus();
      return;
    }

    var button = form.querySelector('[type="submit"]');
    merchantState.busy = true;
    button.disabled = true;
    button.textContent = '核销中…';

    api('/api/merchant/scene-code')
      .then(function (scene) {
        renderScene(scene);
        return api('/api/merchant/redeem', {
          method: 'POST',
          body: {
            requestId: requestId(),
            personalCode: personalCode,
            sceneCode: (scene && scene.sceneCode) || merchantState.sceneCode,
            amount: amount
          }
        });
      })
      .then(function (data) {
        renderRedeemResult({ ok: true, data: data });
        toast('核销成功', 'success');
        form.elements.personalCode.value = '';
        form.elements.amount.value = '';
        loadMerchantTransactions();
      })
      .catch(function (error) {
        renderRedeemResult({ ok: false, error: error });
        toast(error.message || '核销失败', 'error');
        if (error.code === 'SCENE_INVALID') refreshScene();
      })
      .finally(function () {
        merchantState.busy = false;
        button.disabled = false;
        button.textContent = '确认核销';
      });
  }

  function renderRedeemResult(result) {
    var box = document.getElementById('merchant-result');
    if (!box) return;
    box.hidden = false;

    if (result.ok) {
      var payload = result.data || {};
      var tx = payload.transaction || {};
      var session = payload.session || {};
      box.className = 'm-result is-success';
      box.innerHTML = [
        '<div class="m-result-head">核销成功</div>',
        '<dl class="m-result-grid">',
        rowHtml('学生', esc(session.studentAlias || '—')),
        rowHtml('扣减金额', money(tx.amount)),
        rowHtml('剩余额度', money(session.remainingAmount)),
        rowHtml('剩余笔数', Number(session.remainingCount || 0) + ' 笔'),
        rowHtml('交易时间', esc(timeText(tx.createdAt))),
        rowHtml('授权编号', esc(tx.sessionId || session.id || '—')),
        '</dl>',
        payload.duplicate ? '<p class="m-result-note">重复请求：已返回首次核销结果，未重复扣减。</p>' : ''
      ].join('');
    } else {
      var error = result.error || {};
      box.className = 'm-result is-error';
      box.innerHTML = [
        '<div class="m-result-head">核销失败</div>',
        '<p class="m-result-msg">' + esc(error.message || '核销失败，请重试') + '</p>',
        '<p class="m-result-note">错误码 <code>' + esc(error.code || 'UNKNOWN') + '</code> · ' + esc(reasonText(error.code)) + '。可刷新场景码、请家长确认授权状态后重试。</p>'
      ].join('');
    }

    if (box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function rowHtml(label, valueHtml) {
    return '<div><dt>' + esc(label) + '</dt><dd>' + valueHtml + '</dd></div>';
  }

  function loadMerchantTransactions() {
    var root = document.getElementById('merchant-transactions');
    return api('/api/merchant/transactions').then(function (data) {
      var items = (data && data.transactions) || [];
      if (!root) return;
      if (!items.length) {
        root.innerHTML = '<li class="m-empty">本商户还没有交易记录。</li>';
        return;
      }
      root.innerHTML = items.slice(0, 15).map(merchantTxItem).join('');
    }).catch(function (error) {
      if (root) root.innerHTML = '<li class="m-empty">加载失败：' + esc(error.message) + '</li>';
    });
  }

  function merchantTxItem(tx) {
    var ok = tx.status === 'success';
    return [
      '<li class="m-item' + (ok ? '' : ' is-failed') + '">',
      '  <div class="m-item-main">',
      '    <span class="m-item-title">' + esc(tx.studentAlias || (tx.drill ? '演练临时' : '匿名学生')) + '</span>',
      '    <span class="m-item-sub">' + esc(timeText(tx.createdAt)) + '</span>',
      ok ? '' : '    <span class="m-item-sub text-danger">' + esc(reasonText(tx.reason)) + '</span>',
      '  </div>',
      '  <div class="m-item-side">',
      '    <span class="m-amount">' + money(tx.amount) + '</span>',
      '    <span class="badge ' + (ok ? 'badge-success' : 'badge-danger') + '">' + (ok ? '成功' : '失败') + '</span>',
      '  </div>',
      '</li>'
    ].join('\n');
  }

  /* ---------- 管理端（只读） ---------- */

  function initAdmin() {
    var board = document.getElementById('admin-board');
    if (!board) return;
    var refreshBtn = document.getElementById('admin-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        refreshBtn.disabled = true;
        loadAdminAll().finally(function () {
          refreshBtn.disabled = false;
        });
      });
    }
    loadAdminAll();
  }

  function loadAdminAll() {
    return Promise.all([loadAdminStats(), loadAdminTransactions(), loadAdminAlerts()]);
  }

  function loadAdminStats() {
    return api('/api/admin/stats').then(function (data) {
      setMetric('activeSessions', Number(data.activeSessions || 0));
      setMetric('todayCount', Number(data.todayCount || 0));
      setMetric('todayAmount', money(data.todayAmount));
      setMetric('successRate', (Number(data.successRate || 0)).toFixed(1) + '%');
      setMetric('blockedCount', Number(data.blockedCount || 0));
      var updated = document.getElementById('admin-updated');
      if (updated) updated.textContent = '更新于 ' + timeText(new Date(), true);
    }).catch(function (error) {
      var updated = document.getElementById('admin-updated');
      if (updated) updated.textContent = '看板加载失败：' + error.message;
    });
  }

  function setMetric(name, value) {
    var node = document.querySelector('[data-metric="' + name + '"]');
    if (node) node.textContent = String(value);
  }

  function loadAdminTransactions() {
    var root = document.getElementById('admin-transactions');
    return api('/api/admin/transactions').then(function (data) {
      var items = (data && data.transactions) || [];
      if (!root) return;
      if (!items.length) {
        root.innerHTML = '<li class="m-empty">暂无交易记录。</li>';
        return;
      }
      root.innerHTML = items.slice(0, 10).map(function (tx) {
        var ok = tx.status === 'success';
        return [
          '<li class="m-item' + (ok ? '' : ' is-failed') + '">',
          '  <div class="m-item-main">',
          '    <span class="m-item-title">' + esc(tx.merchantName || tx.merchantId) + (tx.drill ? ' <span class="badge badge-info">演练</span>' : '') + '</span>',
          '    <span class="m-item-sub">' + esc(tx.studentAlias || '—') + ' · ' + esc(timeText(tx.createdAt)) + '</span>',
          ok ? '' : '    <span class="m-item-sub text-danger">' + esc(reasonText(tx.reason)) + '</span>',
          '  </div>',
          '  <div class="m-item-side">',
          '    <span class="m-amount">' + money(tx.amount) + '</span>',
          '    <span class="badge ' + (ok ? 'badge-success' : 'badge-danger') + '">' + (ok ? '成功' : '失败') + '</span>',
          '  </div>',
          '</li>'
        ].join('\n');
      }).join('');
    }).catch(function (error) {
      if (root) root.innerHTML = '<li class="m-empty">加载失败：' + esc(error.message) + '</li>';
    });
  }

  function loadAdminAlerts() {
    var root = document.getElementById('admin-alerts');
    return api('/api/admin/alerts').then(function (data) {
      var items = (data && data.alerts) || [];
      if (!root) return;
      if (!items.length) {
        root.innerHTML = '<li class="m-empty">暂无告警。</li>';
        return;
      }
      root.innerHTML = items.slice(0, 12).map(function (alert) {
        var type = ALERT_MAP[alert.type] || { text: '风控事件', badge: 'badge-info' };
        return [
          '<li class="m-item">',
          '  <div class="m-item-main">',
          '    <span class="m-item-title">' + esc(alert.message) + '</span>',
          '    <span class="m-item-sub">' + esc(timeText(alert.createdAt)) + '</span>',
          '  </div>',
          '  <div class="m-item-side">',
          '    <span class="badge ' + type.badge + '">' + esc(type.text) + '</span>',
          '    <span class="m-item-sub">' + (alert.resolved ? '已处理' : '待处理') + '</span>',
          '  </div>',
          '</li>'
        ].join('\n');
      }).join('');
    }).catch(function (error) {
      if (root) root.innerHTML = '<li class="m-empty">加载失败：' + esc(error.message) + '</li>';
    });
  }

  /* ---------- PWA ---------- */

  function mountManifest() {
    try {
      if (!document.querySelector('link[rel="manifest"]')) {
        var manifest = document.createElement('link');
        manifest.rel = 'manifest';
        manifest.href = '/static/manifest.webmanifest';
        document.head.appendChild(manifest);
      }
      if (!document.querySelector('link[rel="icon"][type="image/svg+xml"]')) {
        var icon = document.createElement('link');
        icon.rel = 'icon';
        icon.type = 'image/svg+xml';
        icon.href = '/static/img/mobile-icon.svg';
        document.head.appendChild(icon);
      }
    } catch (error) {
      /* 忽略 */
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
    try {
      navigator.serviceWorker.register('/sw.js').catch(function () {
        /* PWA 不可用时静默失败，不影响页面功能 */
      });
    } catch (error) {
      /* 忽略 */
    }
  }

  /* ---------- 启动 ---------- */

  function boot() {
    mountManifest();
    initHome();
    initParent();
    initMerchant();
    initAdmin();

    // 退出登录时清除本机缓存的今日密语
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (target && target.closest && target.closest('[data-logout]')) clearCodes();
    });

    window.addEventListener('load', registerServiceWorker);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
