/* 学校管理端：看板、图表、列表、安全演练、数据重置 */
(function () {
  'use strict';

  var STATUS_LABELS = {
    active: '生效中',
    exhausted: '额度用尽',
    expired: '已过期',
    revoked: '已撤销',
    scheduled: '未生效'
  };
  var STATUS_CLASSES = {
    active: 'is-active',
    exhausted: 'is-exhausted',
    expired: 'is-warning',
    revoked: 'is-revoked',
    scheduled: 'is-scheduled'
  };
  var REASON_LABELS = {
    SCENE_INVALID: '场景密语失效',
    SESSION_EXPIRED: '授权过期',
    CODE_MISMATCH: '个人密语错误',
    MERCHANT_OUTSIDE: '商户在围栏外',
    LIMIT_EXCEEDED: '超出限额',
    SESSION_EXHAUSTED: '额度用尽',
    RATE_LIMITED: '限流锁定',
    DUPLICATE_REQUEST: '重复请求',
    SESSION_REVOKED: '授权已撤销',
    INVALID_REQUEST: '参数不合法'
  };
  var ALERT_LABELS = {
    rate_limited: '限流锁定',
    merchant_outside: '围栏外核销',
    limit_exceeded: '超限额核销',
    session_revoked: '授权撤销'
  };
  var DRILL_NAMES = [
    '重放攻击（重复 requestId）',
    '围栏外商户核销',
    '超出单笔限额',
    '过期授权核销',
    '个人密语错配',
    '并发抢占最后一笔',
    '连续错码限流'
  ];

  var state = {
    stats: null,
    sessions: [],
    transactions: [],
    merchants: [],
    alerts: [],
    charts: { trend: null, reason: null },
    drillRunning: false,
    currentView: 'overview'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function $all(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  }

  function setText(id, value) {
    var el = $(id);
    if (el) el.textContent = String(value);
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || '未知';
  }

  function statusClass(status) {
    return STATUS_CLASSES[status] || '';
  }

  function reasonLabel(reason) {
    if (!reason) return '—';
    return REASON_LABELS[reason] || reason;
  }

  function alertLabel(type) {
    return ALERT_LABELS[type] || type || '其他告警';
  }

  function shortDate(dateKey) {
    var text = String(dateKey || '');
    return text.length >= 10 ? text.slice(5) : text;
  }

  function setView(name) {
    state.currentView = name;
    $all('[data-admin-view]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-admin-view') === name);
    });
    $all('[data-admin-panel]').forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-admin-panel') !== name;
    });
    if (name === 'overview') {
      window.setTimeout(resizeCharts, 60);
    }
  }

  function resizeCharts() {
    Object.keys(state.charts).forEach(function (key) {
      var chart = state.charts[key];
      if (chart && typeof chart.resize === 'function') chart.resize();
    });
  }

  /* ---------- 看板 ---------- */
  async function loadStats() {
    try {
      var data = await App.api('/api/admin/stats');
      state.stats = data || {};
      renderStats(state.stats);
      renderCharts(state.stats);
      return true;
    } catch (error) {
      App.toast(error.message || '看板数据加载失败', 'error');
      return false;
    }
  }

  function renderStats(stats) {
    setText('stat-active', Number(stats.activeSessions || 0));
    setText('stat-today-count', Number(stats.todayCount || 0));
    setText('stat-today-amount', App.formatMoney(stats.todayAmount));
    setText('stat-success-rate', (Number(stats.successRate || 0)).toFixed(1) + '%');
    setText('stat-blocked', Number(stats.blockedCount || 0));
  }

  function renderCharts(stats) {
    var trend = Array.isArray(stats.trend) ? stats.trend : [];
    var reasons = Array.isArray(stats.blockReasons) ? stats.blockReasons : [];
    if (window.Chart) {
      try {
        renderTrendChart(trend);
      } catch (error) {
        showTrendFallback(trend);
      }
      try {
        renderReasonChart(reasons);
      } catch (error) {
        showReasonFallback(reasons);
      }
    } else {
      showTrendFallback(trend);
      showReasonFallback(reasons);
    }
  }

  function hideFallback(kind) {
    var canvas = $(kind + '-chart');
    var fallback = $(kind + '-fallback');
    if (canvas) canvas.hidden = false;
    if (fallback) fallback.classList.add('is-hidden');
  }

  function showFallback(kind, html) {
    var canvas = $(kind + '-chart');
    var fallback = $(kind + '-fallback');
    if (canvas) canvas.hidden = true;
    if (fallback) {
      fallback.classList.remove('is-hidden');
      fallback.innerHTML = html;
    }
  }

  function renderTrendChart(trend) {
    var canvas = $('trend-chart');
    if (!canvas) return;
    if (!trend.length) {
      showTrendFallback(trend);
      return;
    }
    hideFallback('trend');
    if (state.charts.trend) {
      state.charts.trend.destroy();
      state.charts.trend = null;
    }
    var labels = trend.map(function (item) { return shortDate(item.date); });
    var counts = trend.map(function (item) { return Number(item.count || 0); });
    var amounts = trend.map(function (item) { return Number(item.amount || 0); });
    state.charts.trend = new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          {
            label: '交易笔数',
            data: counts,
            backgroundColor: 'rgba(11, 79, 158, 0.68)',
            borderRadius: 4,
            maxBarThickness: 30
          },
          {
            type: 'line',
            label: '成功金额（元）',
            data: amounts,
            borderColor: '#c8102e',
            backgroundColor: '#c8102e',
            yAxisID: 'y1',
            tension: 0.32,
            pointRadius: 3,
            pointHoverRadius: 5,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true } }
        },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef1f5' } },
          y1: {
            beginAtZero: true,
            position: 'right',
            grid: { drawOnChartArea: false },
            ticks: { callback: function (value) { return '¥' + value; } }
          }
        }
      }
    });
  }

  function showTrendFallback(trend) {
    if (state.charts.trend) {
      state.charts.trend.destroy();
      state.charts.trend = null;
    }
    var rows = trend.map(function (item) {
      var count = Number(item.count || 0);
      var amount = Number(item.amount || 0);
      var max = Math.max.apply(null, trend.map(function (row) { return Number(row.count || 0); }).concat([1]));
      var width = Math.max(2, Math.round((count / max) * 100));
      return '<div class="fallback-row">' +
        '<span>' + App.escapeHtml(shortDate(item.date)) + '</span>' +
        '<span class="fallback-track"><span class="fallback-fill" style="width:' + width + '%"></span></span>' +
        '<span class="fallback-value">' + count + ' 笔 / ' + App.formatMoney(amount) + '</span>' +
        '</div>';
    }).join('');
    showFallback('trend', rows || '<p class="empty-state">暂无趋势数据</p>');
  }

  function renderReasonChart(reasons) {
    var canvas = $('reason-chart');
    if (!canvas) return;
    if (!reasons.length) {
      showReasonFallback(reasons);
      return;
    }
    hideFallback('reason');
    if (state.charts.reason) {
      state.charts.reason.destroy();
      state.charts.reason = null;
    }
    state.charts.reason = new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: reasons.map(function (item) { return reasonLabel(item.reason); }),
        datasets: [{
          label: '拦截次数',
          data: reasons.map(function (item) { return Number(item.count || 0); }),
          backgroundColor: 'rgba(200, 16, 46, 0.7)',
          borderRadius: 4,
          maxBarThickness: 24
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef1f5' } },
          y: { grid: { display: false } }
        }
      }
    });
  }

  function showReasonFallback(reasons) {
    if (state.charts.reason) {
      state.charts.reason.destroy();
      state.charts.reason = null;
    }
    if (!reasons.length) {
      showFallback('reason', '<p class="empty-state">暂无拦截记录，四重校验尚未触发拦截。</p>');
      return;
    }
    var max = Math.max.apply(null, reasons.map(function (item) { return Number(item.count || 0); }).concat([1]));
    var rows = reasons.map(function (item) {
      var count = Number(item.count || 0);
      var width = Math.max(2, Math.round((count / max) * 100));
      return '<div class="fallback-row">' +
        '<span>' + App.escapeHtml(reasonLabel(item.reason)) + '</span>' +
        '<span class="fallback-track"><span class="fallback-fill is-red" style="width:' + width + '%"></span></span>' +
        '<span class="fallback-value">' + count + ' 次</span>' +
        '</div>';
    }).join('');
    showFallback('reason', rows);
  }

  /* ---------- 列表 ---------- */
  async function loadSessions() {
    var body = $('admin-sessions-body');
    try {
      var data = await App.api('/api/admin/sessions');
      state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      renderSessions();
      return true;
    } catch (error) {
      if (body) body.innerHTML = '<tr><td colspan="7" class="table-empty">会话加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      return false;
    }
  }

  function renderSessions() {
    var body = $('admin-sessions-body');
    if (!body) return;
    if (!state.sessions.length) {
      body.innerHTML = '<tr><td colspan="7" class="table-empty">暂无授权会话</td></tr>';
      return;
    }
    body.innerHTML = state.sessions.map(function (session) {
      return '<tr>' +
        '<td><strong>' + App.escapeHtml(session.studentAlias || '未命名') + '</strong><div class="mono">' + App.escapeHtml(session.id) + '</div></td>' +
        '<td>' + App.escapeHtml(session.parentName || session.parentId || '—') + '</td>' +
        '<td class="nowrap"><span class="status-badge ' + statusClass(session.status) + '">' + statusLabel(session.status) + '</span></td>' +
        '<td class="nowrap">' + App.formatMoney(session.remainingAmount) + '</td>' +
        '<td class="nowrap">' + Number(session.remainingCount || 0) + ' / ' + Number(session.maxTx || 0) + ' 笔</td>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(session.validFrom)) + ' 至 ' + App.escapeHtml(App.formatTime(session.validTo)) + '</td>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(session.createdAt)) + '</td>' +
        '</tr>';
    }).join('');
  }

  async function loadTransactions() {
    var body = $('admin-transactions-body');
    try {
      var data = await App.api('/api/admin/transactions');
      state.transactions = Array.isArray(data.transactions) ? data.transactions : [];
      renderTransactions();
      return true;
    } catch (error) {
      if (body) body.innerHTML = '<tr><td colspan="6" class="table-empty">交易加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      return false;
    }
  }

  function renderTransactions() {
    var body = $('admin-transactions-body');
    if (!body) return;
    if (!state.transactions.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">暂无交易记录</td></tr>';
      return;
    }
    body.innerHTML = state.transactions.map(function (tx) {
      var success = tx.status === 'success';
      var drill = tx.drill ? ' <span class="status-badge is-warning">演练</span>' : '';
      var reason = success ? '—' : '<span class="reason-text">' + App.escapeHtml(reasonLabel(tx.reason)) + '</span>';
      return '<tr>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(tx.createdAt, true)) + '</td>' +
        '<td>' + App.escapeHtml(tx.studentAlias || '—') + '</td>' +
        '<td>' + App.escapeHtml(tx.merchantName || tx.merchantId || '—') + '</td>' +
        '<td class="nowrap">' + App.formatMoney(tx.amount) + '</td>' +
        '<td class="nowrap"><span class="status-badge ' + (success ? 'is-success' : 'is-failed') + '">' + (success ? '成功' : '失败') + '</span>' + drill + '</td>' +
        '<td>' + reason + '</td>' +
        '</tr>';
    }).join('');
  }

  async function loadMerchants() {
    var body = $('admin-merchants-body');
    try {
      var data = await App.api('/api/admin/merchants');
      state.merchants = Array.isArray(data.merchants) ? data.merchants : [];
      renderMerchants();
      return true;
    } catch (error) {
      if (body) body.innerHTML = '<tr><td colspan="5" class="table-empty">商户加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      return false;
    }
  }

  function renderMerchants() {
    var body = $('admin-merchants-body');
    if (!body) return;
    if (!state.merchants.length) {
      body.innerHTML = '<tr><td colspan="5" class="table-empty">暂无商户</td></tr>';
      return;
    }
    body.innerHTML = state.merchants.map(function (merchant) {
      var lat = Number(merchant.lat);
      var lng = Number(merchant.lng);
      var coord = (Number.isFinite(lat) ? lat.toFixed(4) : '—') + ', ' + (Number.isFinite(lng) ? lng.toFixed(4) : '—');
      var active = merchant.active !== false;
      return '<tr>' +
        '<td><strong>' + App.escapeHtml(merchant.name || '未命名商户') + '</strong><div class="mono">' + App.escapeHtml(merchant.id || '') + '</div></td>' +
        '<td>' + App.escapeHtml(merchant.category || '—') + '</td>' +
        '<td class="nowrap">' + App.escapeHtml(coord) + '</td>' +
        '<td>' + App.escapeHtml(merchant.schoolName || merchant.schoolId || '—') + '</td>' +
        '<td class="nowrap"><span class="status-badge ' + (active ? 'is-active' : 'is-revoked') + '">' + (active ? '营业中' : '已停用') + '</span></td>' +
        '</tr>';
    }).join('');
  }

  async function loadAlerts() {
    var body = $('admin-alerts-body');
    try {
      var data = await App.api('/api/admin/alerts');
      state.alerts = Array.isArray(data.alerts) ? data.alerts : [];
      renderAlerts();
      return true;
    } catch (error) {
      if (body) body.innerHTML = '<tr><td colspan="4" class="table-empty">告警加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      return false;
    }
  }

  function renderAlerts() {
    var body = $('admin-alerts-body');
    if (!body) return;
    if (!state.alerts.length) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">暂无告警</td></tr>';
      return;
    }
    body.innerHTML = state.alerts.map(function (alert) {
      return '<tr>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(alert.createdAt, true)) + '</td>' +
        '<td class="nowrap">' + App.escapeHtml(alertLabel(alert.type)) + '</td>' +
        '<td>' + App.escapeHtml(alert.message || '—') + '</td>' +
        '<td class="nowrap"><span class="status-badge ' + (alert.resolved ? 'is-success' : 'is-failed') + '">' + (alert.resolved ? '已处理' : '待处理') + '</span></td>' +
        '</tr>';
    }).join('');
  }

  async function refreshAll() {
    var results = await Promise.all([loadStats(), loadSessions(), loadTransactions(), loadMerchants(), loadAlerts()]);
    if (results.some(function (ok) { return ok === false; })) {
      App.toast('部分数据加载失败，请稍后重试', 'warn');
    }
    return results;
  }

  /* ---------- 安全演练 ---------- */
  function setDrillBusy(busy) {
    $all('[data-drill], [data-drill-all]').forEach(function (btn) {
      btn.disabled = busy;
    });
    state.drillRunning = busy;
  }

  function escapeForHtml(value) {
    return App.escapeHtml(value === undefined || value === null ? '' : value);
  }

  function renderDrillResults(results, focusIndex) {
    var container = $('drill-results');
    if (!container) return;
    var passCount = results.filter(function (item) { return item.pass; }).length;
    var allPass = passCount === results.length;
    var summary = '<p class="drill-summary' + (allPass ? '' : ' is-warn') + '">演练结果：' +
      passCount + ' / ' + results.length + ' 通过' +
      (allPass ? '，四重校验、幂等、并发与限流全部生效。' : '，请检查未通过项。') + '</p>';
    var cards = results.map(function (item, index) {
      var pass = !!item.pass;
      return '<article class="drill-result' + (pass ? '' : ' is-fail') + (index === focusIndex ? ' is-focus' : '') + '" data-drill-result="' + index + '">' +
        '<div class="drill-result-head">' +
          '<h3 class="drill-name">' + escapeForHtml(item.name) + '</h3>' +
          '<span class="drill-verdict">' + (pass ? 'PASS' : 'FAIL') + '</span>' +
        '</div>' +
        '<dl class="drill-meta">' +
          '<dt>预期</dt><dd>' + escapeForHtml(item.expected) + '</dd>' +
          '<dt>实际</dt><dd>' + escapeForHtml(item.actual) + '</dd>' +
          '<dt>原因</dt><dd>' + escapeForHtml(item.reason) + '</dd>' +
        '</dl>' +
      '</article>';
    }).join('');
    container.innerHTML = summary + cards;

    if (typeof focusIndex === 'number' && focusIndex >= 0) {
      var target = container.querySelector('[data-drill-result="' + focusIndex + '"]');
      if (target && target.scrollIntoView) {
        target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }

  async function runDrill(focusIndex) {
    if (state.drillRunning) return;
    setDrillBusy(true);
    var status = $('drill-status');
    var container = $('drill-results');
    if (status) status.textContent = '正在执行 7 类安全演练，请稍候…';
    if (container) container.innerHTML = '<p class="loading-line">演练执行中：创建临时会话并逐项攻击…</p>';

    try {
      var data = await App.api('/api/admin/drill', { method: 'POST', body: {} });
      var results = Array.isArray(data.results) ? data.results : [];
      if (!results.length) {
        if (container) container.innerHTML = '<p class="empty-state">演练未返回结果</p>';
        if (status) status.textContent = '演练未返回结果，请重试。';
        return;
      }
      renderDrillResults(results, typeof focusIndex === 'number' ? focusIndex : -1);
      var passCount = results.filter(function (item) { return item.pass; }).length;
      if (status) status.textContent = '演练完成：' + passCount + ' / ' + results.length + ' 通过。';
      App.toast('演练完成：' + passCount + ' / ' + results.length + ' 通过', passCount === results.length ? 'success' : 'warn');
    } catch (error) {
      if (container) container.innerHTML = '<p class="empty-state">演练执行失败：' + App.escapeHtml(error.message || '请稍后重试') + '</p>';
      if (status) status.textContent = '演练执行失败，请检查登录状态后重试。';
      App.toast(error.message || '演练执行失败', 'error');
    } finally {
      setDrillBusy(false);
    }
  }

  /* ---------- 数据重置 ---------- */
  async function resetDemoData() {
    if (!window.confirm('确定重置演示数据？所有本次演示新增的授权会话、交易、告警将被清除，并恢复到种子状态。')) return;
    var btn = $('admin-reset');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '重置中…';
    }
    try {
      await App.api('/api/admin/reset', { method: 'POST', body: {} });
      App.toast('演示数据已恢复种子状态', 'success');
      var status = $('drill-status');
      var results = $('drill-results');
      if (status) status.textContent = '数据已重置，可重新运行安全演练。';
      if (results) results.innerHTML = '';
      await refreshAll();
      setView('overview');
    } catch (error) {
      App.toast(error.message || '重置演示数据失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '重置演示数据';
      }
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    $all('[data-admin-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(btn.getAttribute('data-admin-view'));
      });
    });

    var refresh = $('refresh-admin');
    if (refresh) {
      refresh.addEventListener('click', async function () {
        refresh.disabled = true;
        refresh.textContent = '刷新中…';
        try {
          await refreshAll();
          App.toast('看板与列表数据已刷新', 'success');
        } finally {
          refresh.disabled = false;
          refresh.textContent = '刷新数据';
        }
      });
    }

    $all('[data-admin-refresh]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var name = btn.getAttribute('data-admin-refresh');
        var map = {
          sessions: loadSessions,
          transactions: loadTransactions,
          merchants: loadMerchants,
          alerts: loadAlerts
        };
        var loader = map[name];
        if (!loader) return;
        btn.disabled = true;
        var original = btn.textContent;
        btn.textContent = '刷新中…';
        try {
          var ok = await loader();
          App.toast(ok ? '数据已刷新' : '数据刷新失败', ok ? 'success' : 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = original;
        }
      });
    });

    $all('[data-drill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        runDrill(Number(btn.getAttribute('data-drill')));
      });
    });
    var drillAll = document.querySelector('[data-drill-all]');
    if (drillAll) {
      drillAll.addEventListener('click', function () {
        runDrill(-1);
      });
    }

    var reset = $('admin-reset');
    if (reset) reset.addEventListener('click', resetDemoData);

    window.addEventListener('resize', function () {
      if (state.currentView === 'overview') resizeCharts();
    });
  }

  function init() {
    bindEvents();
    renderCharts({ trend: [], blockReasons: [] });
    refreshAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
