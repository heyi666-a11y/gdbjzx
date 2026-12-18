/* 家长工作台：授权会话、密语、围栏地图、交易记录 */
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
    SESSION_EXPIRED: '授权已过期或未生效',
    CODE_MISMATCH: '个人密语错误',
    MERCHANT_OUTSIDE: '商户不在围栏内',
    LIMIT_EXCEEDED: '超出限额',
    SESSION_EXHAUSTED: '额度或笔数用尽',
    RATE_LIMITED: '错码过多已锁定',
    DUPLICATE_REQUEST: '重复请求',
    SESSION_REVOKED: '授权已撤销',
    INVALID_REQUEST: '请求参数不合法'
  };
  var DEMO_POLYGON = [
    [24.8135, 113.5925],
    [24.8130, 113.6015],
    [24.8075, 113.6025],
    [24.8055, 113.5950],
    [24.8095, 113.5905]
  ];
  var STORAGE_PREFIX = 'npc.code.';

  var state = {
    sessions: [],
    polygon: null,
    map: null,
    drawnItems: null,
    currentView: 'overview',
    transactionsLoaded: false,
    transactionsStale: true,
    currentCode: '',
    currentCodeSession: '',
    timer: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function storeCode(sessionId, code) {
    try {
      window.sessionStorage.setItem(STORAGE_PREFIX + sessionId, String(code));
    } catch (error) {
      /* 隐私模式下忽略 */
    }
  }

  function readCode(sessionId) {
    try {
      var value = window.sessionStorage.getItem(STORAGE_PREFIX + sessionId);
      return /^\d{4}$/.test(String(value || '')) ? String(value) : '';
    } catch (error) {
      return '';
    }
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || '状态未知';
  }

  function statusClass(status) {
    return STATUS_CLASSES[status] || '';
  }

  function reasonLabel(reason) {
    if (!reason) return '—';
    return REASON_LABELS[reason] || reason;
  }

  function countdownText(session) {
    if (session.status === 'revoked') return '已撤销';
    if (session.status === 'expired') return '已过期';
    if (session.status === 'exhausted') return '已用尽';
    var from = new Date(session.validFrom).getTime();
    var to = new Date(session.validTo).getTime();
    var now = Date.now();
    if (Number.isFinite(from) && now < from) return '尚未生效';
    if (!Number.isFinite(to)) return '有效期未知';
    var diff = to - now;
    if (diff <= 0) return '已过期';
    var sec = Math.ceil(diff / 1000);
    var days = Math.floor(sec / 86400);
    var hours = Math.floor((sec % 86400) / 3600);
    var minutes = Math.floor((sec % 3600) / 60);
    var seconds = sec % 60;
    if (days > 0) return '剩余 ' + days + ' 天 ' + hours + ' 小时';
    if (hours > 0) return '剩余 ' + hours + ' 小时 ' + minutes + ' 分';
    return '剩余 ' + minutes + ' 分 ' + seconds + ' 秒';
  }

  function setPanel(name) {
    state.currentView = name;
    $all('.side-nav-btn[data-nav]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-nav') === name);
    });
    $all('[data-panel]').forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-panel') !== name;
    });
    if (name === 'create') initMap();
    if (name === 'transactions' && (state.transactionsStale || !state.transactionsLoaded)) {
      loadTransactions();
    }
  }

  async function loadSessions(options) {
    var silent = options && options.silent;
    try {
      var data = await App.api('/api/parent/sessions');
      state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      renderSessions();
    } catch (error) {
      var list = $('session-list');
      if (list) {
        list.innerHTML = '<p class="empty-state">授权会话加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</p>';
      }
      if (!silent) App.toast(error.message || '授权会话加载失败', 'error');
    }
  }

  function renderSessions() {
    var list = $('session-list');
    if (!list) return;
    var active = state.sessions.filter(function (s) { return s.status === 'active'; });
    var remaining = active.reduce(function (sum, s) { return sum + Number(s.remainingAmount || 0); }, 0);
    var summaryActive = $('summary-active');
    var summaryRemaining = $('summary-remaining');
    if (summaryActive) summaryActive.textContent = String(active.length);
    if (summaryRemaining) summaryRemaining.textContent = App.formatMoney(remaining);

    if (!state.sessions.length) {
      list.innerHTML = '<p class="empty-state">还没有授权会话。点击右上角“新建授权”，为孩子创建第一笔校园消费授权。</p>';
      return;
    }

    list.innerHTML = state.sessions.map(function (session) {
      return renderSessionCard(session);
    }).join('');
    tickCountdowns();
  }

  function renderSessionCard(session) {
    var code = readCode(session.id);
    var status = session.status;
    var usedAmount = Number(session.usedAmount || 0);
    var totalLimit = Number(session.totalLimit || 0);
    var percent = totalLimit > 0 ? Math.min(100, Math.round((usedAmount / totalLimit) * 100)) : 0;
    var fillClass = percent >= 100 ? ' is-danger' : percent >= 80 ? ' is-warn' : '';
    var id = App.escapeHtml(session.id);
    var alias = App.escapeHtml(session.studentAlias || '未命名学生');
    var disabled = status === 'revoked' ? ' disabled' : '';
    var copyButton = code
      ? '<button type="button" class="btn btn-ghost btn-sm" data-action="copy" data-id="' + id + '">复制密语</button>'
      : '';
    var codeHtml = code
      ? '<span class="code-value">' + App.escapeHtml(code) + '</span>'
      : '<span class="code-hidden">已隐藏，可重置</span>';

    return '' +
      '<article class="session-card' + (status === 'active' ? '' : ' is-inactive') + '" data-session="' + id + '">' +
        '<div class="session-top">' +
          '<div>' +
            '<h3 class="session-alias">' + alias + '</h3>' +
            '<p class="session-sub">会话 ' + id + '</p>' +
          '</div>' +
          '<span class="status-badge ' + statusClass(status) + '">' + statusLabel(status) + '</span>' +
        '</div>' +
        '<div class="code-panel">' +
          '<div><span class="code-label">今日密语</span>' + codeHtml + '</div>' +
          '<div class="code-actions">' + copyButton +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="reset" data-id="' + id + '">重置密语</button>' +
          '</div>' +
        '</div>' +
        '<div class="metric-grid">' +
          '<div class="metric"><span class="metric-label">剩余额度</span><span class="metric-value">' + App.formatMoney(session.remainingAmount) + '</span></div>' +
          '<div class="metric"><span class="metric-label">剩余笔数</span><span class="metric-value">' + Number(session.remainingCount || 0) + ' <small>/ ' + Number(session.maxTx || 0) + ' 笔</small></span></div>' +
          '<div class="metric"><span class="metric-label">单笔限额</span><span class="metric-value">' + App.formatMoney(session.perTxLimit) + '</span></div>' +
          '<div class="metric"><span class="metric-label">总额度</span><span class="metric-value">' + App.formatMoney(session.totalLimit) + '</span></div>' +
          '<div class="metric"><span class="metric-label">已用额度</span><span class="metric-value">' + App.formatMoney(usedAmount) + '</span></div>' +
          '<div class="metric"><span class="metric-label">已用笔数</span><span class="metric-value">' + Number(session.usedCount || 0) + ' 笔</span></div>' +
        '</div>' +
        '<div class="usage-bar">' +
          '<div class="usage-track"><span class="usage-fill' + fillClass + '" style="width:' + percent + '%"></span></div>' +
          '<div class="usage-meta"><span>额度使用 ' + percent + '%</span><span>剩余 ' + App.formatMoney(session.remainingAmount) + '</span></div>' +
        '</div>' +
        '<div class="session-meta">' +
          '<div class="session-meta-row"><span class="muted">有效期</span><span>' + App.escapeHtml(App.formatTime(session.validFrom)) + ' 至 ' + App.escapeHtml(App.formatTime(session.validTo)) + '</span></div>' +
          '<div class="session-meta-row"><span class="muted">倒计时</span><span class="countdown" data-countdown data-valid-from="' + App.escapeHtml(session.validFrom) + '" data-valid-to="' + App.escapeHtml(session.validTo) + '" data-status="' + App.escapeHtml(status) + '">' + countdownText(session) + '</span></div>' +
          '<div class="session-meta-row"><span class="muted">创建时间</span><span>' + App.escapeHtml(App.formatTime(session.createdAt)) + '</span></div>' +
        '</div>' +
        '<div class="session-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="reset" data-id="' + id + '">重置密语</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-action="revoke" data-id="' + id + '"' + disabled + '>撤销授权</button>' +
        '</div>' +
      '</article>';
  }

  function tickCountdowns() {
    $all('[data-countdown]').forEach(function (el) {
      var status = el.getAttribute('data-status');
      var validFrom = el.getAttribute('data-valid-from');
      var validTo = el.getAttribute('data-valid-to');
      var fake = { status: status, validFrom: validFrom, validTo: validTo };
      var text = countdownText(fake);
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('is-expired', text === '已过期');
    });
  }

  async function loadTransactions() {
    var body = $('transaction-body');
    if (body) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">正在加载交易记录…</td></tr>';
    }
    try {
      var data = await App.api('/api/parent/transactions');
      renderTransactions(Array.isArray(data.transactions) ? data.transactions : []);
      state.transactionsLoaded = true;
      state.transactionsStale = false;
    } catch (error) {
      if (body) {
        body.innerHTML = '<tr><td colspan="6" class="table-empty">交易记录加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      }
      App.toast(error.message || '交易记录加载失败', 'error');
    }
  }

  function renderTransactions(transactions) {
    var body = $('transaction-body');
    if (!body) return;
    if (!transactions.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">暂无交易记录</td></tr>';
      return;
    }
    body.innerHTML = transactions.map(function (tx) {
      var success = tx.status === 'success';
      var statusHtml = '<span class="status-badge ' + (success ? 'is-success' : 'is-failed') + '">' + (success ? '成功' : '失败') + '</span>';
      var reason = success ? '—' : '<span class="reason-text">' + App.escapeHtml(reasonLabel(tx.reason)) + '</span>';
      return '<tr>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(tx.createdAt, true)) + '</td>' +
        '<td>' + App.escapeHtml(tx.studentAlias || '—') + '</td>' +
        '<td>' + App.escapeHtml(tx.merchantName || tx.merchantId || '—') + '</td>' +
        '<td class="nowrap">' + App.formatMoney(tx.amount) + '</td>' +
        '<td class="nowrap">' + statusHtml + '</td>' +
        '<td>' + reason + '</td>' +
        '</tr>';
    }).join('');
  }

  function showCodeModal(sessionId, code, alias) {
    state.currentCode = String(code || '');
    state.currentCodeSession = sessionId || '';
    var value = $('code-modal-value');
    var title = $('code-modal-title');
    var desc = $('code-modal-alias');
    if (value) value.textContent = state.currentCode || '----';
    if (title) title.textContent = alias ? ('今日密语 · ' + alias) : '今日密语';
    if (desc) desc.textContent = alias ? ('学生：' + alias + '。请让孩子记住这 4 位密语，仅本次显示。') : '请让孩子记住这 4 位密语，仅本次显示。';
    App.openModal('code-modal');
  }

  async function resetCode(sessionId) {
    var session = state.sessions.filter(function (s) { return s.id === sessionId; })[0];
    var alias = session ? session.studentAlias : '该会话';
    if (!window.confirm('确定重置“' + alias + '”的今日密语？旧密语将立即失效。')) return;
    try {
      var data = await App.api('/api/parent/sessions/' + encodeURIComponent(sessionId) + '/reset-code', { method: 'POST' });
      storeCode(sessionId, data.personalCode);
      showCodeModal(sessionId, data.personalCode, alias);
      App.toast('密语已重置，请及时告知孩子', 'success');
      state.transactionsStale = true;
      loadSessions({ silent: true });
    } catch (error) {
      App.toast(error.message || '重置密语失败', 'error');
    }
  }

  async function revokeSession(sessionId) {
    var session = state.sessions.filter(function (s) { return s.id === sessionId; })[0];
    var alias = session ? session.studentAlias : '该会话';
    if (!window.confirm('确定撤销“' + alias + '”的授权？撤销后无法恢复，商户核销会立即被拒绝。')) return;
    try {
      await App.api('/api/parent/sessions/' + encodeURIComponent(sessionId) + '/revoke', { method: 'POST' });
      App.toast('授权已撤销', 'success');
      state.transactionsStale = true;
      loadSessions({ silent: true });
    } catch (error) {
      App.toast(error.message || '撤销授权失败', 'error');
    }
  }

  async function copyCurrentCode() {
    if (!state.currentCode) return;
    var ok = await App.copyText(state.currentCode);
    App.toast(ok ? '密语已复制' : '复制失败，请手动记录密语', ok ? 'success' : 'error');
  }

  /* ---------- 地图与围栏 ---------- */
  function setMapTip(text) {
    var tip = $('map-tip');
    if (tip) tip.textContent = text;
  }

  function initMap() {
    if (state.map) {
      window.setTimeout(function () { state.map.invalidateSize(); }, 80);
      return;
    }
    if (typeof window.L === 'undefined') {
      setMapTip('地图组件加载失败，可使用“北江中学演示围栏”按钮直接填入演示围栏。');
      return;
    }
    var container = $('fence-map');
    if (!container) return;

    state.map = window.L.map(container, {
      center: [24.810, 113.597],
      zoom: 15,
      zoomControl: true
    });

    // 离线示意底图：用本地绘制的网格代替在线瓦片，保证断网时围栏编辑可用。
    var OfflineGrid = window.L.GridLayer.extend({
      createTile: function () {
        var size = this.getTileSize();
        var tile = document.createElement('canvas');
        tile.width = size.x;
        tile.height = size.y;
        var ctx = tile.getContext('2d');
        ctx.fillStyle = '#eef4fb';
        ctx.fillRect(0, 0, size.x, size.y);
        ctx.strokeStyle = '#d7e4f4';
        ctx.lineWidth = 1;
        for (var x = 0; x <= size.x; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, size.y);
          ctx.stroke();
        }
        for (var y = 0; y <= size.y; y += 64) {
          ctx.beginPath();
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(size.x, y + 0.5);
          ctx.stroke();
        }
        return tile;
      }
    });
    new OfflineGrid({ maxZoom: 19, attribution: '示意底图 · 离线网格' }).addTo(state.map);

    state.drawnItems = window.L.featureGroup().addTo(state.map);

    if (window.L.Control && window.L.Control.Draw) {
      var drawControl = new window.L.Control.Draw({
        position: 'topleft',
        draw: {
          polygon: {
            allowIntersection: false,
            showArea: true,
            shapeOptions: { color: '#0b4f9e', weight: 2, fillOpacity: 0.15 }
          },
          polyline: false,
          rectangle: false,
          circle: false,
          marker: false,
          circlemarker: false
        },
        edit: { featureGroup: state.drawnItems, edit: false, remove: false }
      });
      state.map.addControl(drawControl);

      state.map.on(window.L.Draw.Event.CREATED, function (event) {
        var latlngs = event.layer.getLatLngs()[0] || [];
        if (latlngs.length < 4) {
          App.toast('围栏至少需要 4 个顶点，请重新绘制', 'warn');
          return;
        }
        state.drawnItems.clearLayers();
        state.drawnItems.addLayer(event.layer);
        applyPolygon(latlngs);
      });
      var tip = $('map-tip');
      if (tip) tip.hidden = true;
    } else {
      setMapTip('绘制工具加载失败，可使用“北江中学演示围栏”按钮填入演示围栏。');
    }

    window.setTimeout(function () { state.map.invalidateSize(); }, 120);
  }

  function applyPolygon(latlngs) {
    var points = latlngs.map(function (latlng) {
      return [Number(latlng.lat), Number(latlng.lng)];
    }).filter(function (pair) {
      return Number.isFinite(pair[0]) && Number.isFinite(pair[1]);
    });
    if (points.length < 4) {
      state.polygon = null;
      updatePolygonInfo();
      return;
    }
    var ring = points.map(function (pair) { return [pair[1], pair[0]]; });
    var first = ring[0];
    var last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
    state.polygon = { type: 'Polygon', coordinates: [ring] };
    updatePolygonInfo(points);
  }

  function updatePolygonInfo(points) {
    var countEl = $('polygon-count');
    var coordEl = $('polygon-coords');
    var count = points ? points.length : 0;
    if (countEl) countEl.textContent = String(count);
    if (!coordEl) return;
    if (!points || !points.length) {
      coordEl.innerHTML = '';
      return;
    }
    coordEl.innerHTML = points.map(function (pair) {
      return '<li>[' + pair[0].toFixed(5) + ', ' + pair[1].toFixed(5) + ']</li>';
    }).join('');
  }

  function clearPolygon() {
    if (state.drawnItems) state.drawnItems.clearLayers();
    state.polygon = null;
    updatePolygonInfo();
  }

  function loadDemoPolygon() {
    initMap();
    if (state.drawnItems) state.drawnItems.clearLayers();
    if (state.map) {
      var layer = window.L.polygon(DEMO_POLYGON, { color: '#0b4f9e', weight: 2, fillOpacity: 0.15 }).addTo(state.drawnItems);
      state.map.fitBounds(layer.getBounds(), { padding: [24, 24] });
    }
    applyPolygon(DEMO_POLYGON.map(function (pair) {
      return { lat: pair[0], lng: pair[1] };
    }));
    App.toast('已填入北江中学演示围栏（5 个顶点）', 'success');
  }

  /* ---------- 新建授权表单 ---------- */
  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function toLocalInput(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
      'T' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function setValidity(mode, focusCustom) {
    var fromEl = $('f-valid-from');
    var toEl = $('f-valid-to');
    $all('[data-validity]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-validity') === mode);
    });
    if (mode === 'custom') {
      if (focusCustom && fromEl) fromEl.focus();
      return;
    }
    if (!fromEl || !toEl) return;
    var now = new Date();
    var to;
    if (mode === 'hour') {
      to = new Date(now.getTime() + 60 * 60 * 1000);
    } else {
      to = new Date(now);
      to.setHours(23, 59, 0, 0);
      if (to.getTime() <= now.getTime()) to = new Date(now.getTime() + 60 * 60 * 1000);
    }
    fromEl.value = toLocalInput(now);
    toEl.value = toLocalInput(to);
  }

  function applyFormDefaults() {
    var codeEl = $('f-code');
    var confirmEl = $('f-code-confirm');
    if (codeEl) codeEl.type = 'password';
    if (confirmEl) confirmEl.type = 'password';
    $all('[data-toggle-code]').forEach(function (btn) {
      btn.textContent = '显示';
    });
    var perTx = $('f-per-tx');
    var total = $('f-total');
    var maxTx = $('f-max-tx');
    if (perTx) perTx.value = '20';
    if (total) total.value = '50';
    if (maxTx) maxTx.value = '5';
    setValidity('today');
    clearPolygon();
    hideFormError();
  }

  function resetFormFields() {
    var form = $('new-session-form');
    if (!form) return;
    form.reset();
    applyFormDefaults();
  }

  function showFormError(message) {
    var errorEl = $('new-session-error');
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function hideFormError() {
    var errorEl = $('new-session-error');
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  }

  async function submitSession(event) {
    event.preventDefault();
    hideFormError();

    var aliasEl = $('f-alias');
    var codeEl = $('f-code');
    var confirmEl = $('f-code-confirm');
    var fromEl = $('f-valid-from');
    var toEl = $('f-valid-to');
    var perTxEl = $('f-per-tx');
    var totalEl = $('f-total');
    var maxTxEl = $('f-max-tx');

    var alias = String(aliasEl ? aliasEl.value : '').trim();
    var code = String(codeEl ? codeEl.value : '').trim();
    var confirm = String(confirmEl ? confirmEl.value : '').trim();
    var from = fromEl ? new Date(fromEl.value) : new Date(NaN);
    var to = toEl ? new Date(toEl.value) : new Date(NaN);
    var perTx = Number(perTxEl ? perTxEl.value : 0);
    var total = Number(totalEl ? totalEl.value : 0);
    var maxTx = Number(maxTxEl ? maxTxEl.value : 0);

    if (!alias) return showFormError('请填写学生别名');
    if (alias.length > 20) return showFormError('学生别名不能超过 20 个字符');
    if (!/^\d{4}$/.test(code)) return showFormError('个人密语需为 4 位数字');
    if (code !== confirm) return showFormError('两次输入的个人密语不一致');
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return showFormError('请填写有效的开始与结束时间');
    if (to.getTime() <= from.getTime()) return showFormError('结束时间必须晚于开始时间');
    if (!Number.isFinite(perTx) || perTx <= 0) return showFormError('单笔限额需大于 0');
    if (!Number.isFinite(total) || total <= 0) return showFormError('总额度需大于 0');
    if (!Number.isInteger(maxTx) || maxTx < 1 || maxTx > 100) return showFormError('最大笔数需为 1-100 的整数');
    if (!state.polygon) return showFormError('请在地图上绘制授权围栏，或使用“北江中学演示围栏”');

    var submitBtn = $('submit-session');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '提交中…';
    }

    try {
      var data = await App.api('/api/parent/sessions', {
        method: 'POST',
        body: {
          studentAlias: alias,
          personalCode: code,
          validFrom: from.toISOString(),
          validTo: to.toISOString(),
          perTxLimit: perTx,
          totalLimit: total,
          maxTx: maxTx,
          polygon: state.polygon
        }
      });
      var session = data.session || {};
      storeCode(session.id, data.personalCode);
      state.transactionsStale = true;
      await loadSessions({ silent: true });
      showCodeModal(session.id, data.personalCode, session.studentAlias || alias);
      App.toast('授权创建成功', 'success');
      setPanel('overview');
      resetFormFields();
    } catch (error) {
      showFormError(error.message || '创建授权失败，请稍后重试');
      App.toast(error.message || '创建授权失败', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '创建授权';
      }
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    var sessionList = $('session-list');
    if (sessionList) {
      sessionList.addEventListener('click', function (event) {
        var btn = event.target.closest('[data-action]');
        if (!btn) return;
        var id = btn.getAttribute('data-id');
        var action = btn.getAttribute('data-action');
        if (action === 'copy') {
          var code = readCode(id);
          App.copyText(code).then(function (ok) {
            App.toast(ok ? '密语已复制' : '复制失败，请手动记录密语', ok ? 'success' : 'error');
          });
        } else if (action === 'reset') {
          resetCode(id);
        } else if (action === 'revoke') {
          revokeSession(id);
        }
      });
    }

    $all('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setPanel(btn.getAttribute('data-nav'));
      });
    });

    $all('[data-nav-target]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setPanel(btn.getAttribute('data-nav-target'));
      });
    });

    var refreshSessions = $('refresh-sessions');
    if (refreshSessions) refreshSessions.addEventListener('click', function () { loadSessions(); });

    var refreshTx = $('refresh-transactions');
    if (refreshTx) refreshTx.addEventListener('click', loadTransactions);

    var copyBtn = $('code-modal-copy');
    if (copyBtn) copyBtn.addEventListener('click', copyCurrentCode);

    $all('[data-toggle-code]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = $(btn.getAttribute('data-toggle-code'));
        if (!input) return;
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? '隐藏' : '显示';
      });
    });

    $all('[data-validity]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setValidity(btn.getAttribute('data-validity'), true);
      });
    });

    ['f-valid-from', 'f-valid-to'].forEach(function (id) {
      var el = $(id);
      if (el) {
        el.addEventListener('input', function () {
          $all('[data-validity]').forEach(function (btn) {
            btn.classList.toggle('is-active', btn.getAttribute('data-validity') === 'custom');
          });
        });
      }
    });

    var demoBtn = document.querySelector('[data-map-demo]');
    if (demoBtn) demoBtn.addEventListener('click', loadDemoPolygon);
    var clearBtn = document.querySelector('[data-map-clear]');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        clearPolygon();
        App.toast('已清除围栏', 'info');
      });
    }

    var form = $('new-session-form');
    if (form) {
      form.addEventListener('submit', submitSession);
      form.addEventListener('reset', function () {
        window.setTimeout(applyFormDefaults, 0);
      });
    }

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') hideFormError();
    });
  }

  function init() {
    bindEvents();
    setValidity('today');
    loadSessions();
    state.timer = window.setInterval(tickCountdowns, 1000);
    window.setTimeout(function () {
      if (state.currentView === 'create') initMap();
    }, 200);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
