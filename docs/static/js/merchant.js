/* 商户终端：动态场景密语、核销、最近交易 */
(function () {
  'use strict';

  var ERROR_MESSAGES = {
    SCENE_INVALID: '场景密语失效，请刷新终端后重试',
    SESSION_EXPIRED: '授权已过期或尚未生效',
    CODE_MISMATCH: '个人密语错误',
    MERCHANT_OUTSIDE: '该商户不在本次授权围栏内',
    LIMIT_EXCEEDED: '超出单笔限额或总额度',
    SESSION_EXHAUSTED: '授权额度或可用笔数已用尽',
    RATE_LIMITED: '密语错误次数过多，已临时锁定 10 分钟',
    DUPLICATE_REQUEST: '重复请求，已返回首次处理结果',
    SESSION_REVOKED: '授权已被家长撤销',
    INVALID_REQUEST: '请求参数不合法'
  };

  var state = {
    merchantId: '',
    sceneCode: '',
    expiryAt: 0,
    secondsLeft: 0,
    loadingScene: false,
    lastSceneFetch: 0,
    tickTimer: null,
    refreshTimer: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function renderDigits(code) {
    var container = $('scene-digits');
    if (!container) return;
    var digits = String(code || '');
    var children = container.querySelectorAll('.scene-digit');
    for (var i = 0; i < children.length; i += 1) {
      children[i].textContent = digits.length === 3 ? digits.charAt(i) : '–';
    }
  }

  function showSceneError(message) {
    var el = $('scene-error');
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
    var status = $('terminal-status');
    if (status) {
      status.textContent = message ? '场景码异常' : '终端在线';
      status.className = 'status-badge ' + (message ? 'is-failed' : 'is-active');
    }
  }

  async function loadScene(options) {
    var opts = options || {};
    if (state.loadingScene) return;
    state.loadingScene = true;
    state.lastSceneFetch = Date.now();
    try {
      var data = await App.api('/api/merchant/scene-code');
      state.sceneCode = String(data.sceneCode || '').padStart(3, '0');
      state.secondsLeft = Number(data.secondsLeft);
      if (!Number.isFinite(state.secondsLeft) || state.secondsLeft <= 0) state.secondsLeft = 60;
      state.expiryAt = Date.now() + state.secondsLeft * 1000;
      state.merchantId = data.merchantId || state.merchantId;
      if (data.merchantName) setText('merchant-name', data.merchantName);
      if (state.merchantId) setText('merchant-id', state.merchantId);
      renderDigits(state.sceneCode);
      showSceneError('');
      updateCountdown();
    } catch (error) {
      state.sceneCode = '';
      state.expiryAt = 0;
      renderDigits('');
      showSceneError(error.message || '场景密语获取失败，请刷新终端后重试');
      if (!opts.silent) App.toast(error.message || '场景密语获取失败', 'error');
      setText('scene-countdown', '--');
      var fill = $('scene-progress');
      if (fill) fill.style.width = '0%';
    } finally {
      state.loadingScene = false;
    }
  }

  function updateCountdown() {
    var countdownEl = $('scene-countdown');
    var fill = $('scene-progress');
    if (!state.sceneCode) {
      if (countdownEl) countdownEl.textContent = '--';
      if (fill) fill.style.width = '0%';
      return;
    }
    var remaining = Math.max(0, Math.ceil((state.expiryAt - Date.now()) / 1000));
    if (countdownEl) countdownEl.textContent = String(remaining);
    if (fill) {
      var percent = Math.max(0, Math.min(100, (remaining / 60) * 100));
      fill.style.width = percent + '%';
      fill.classList.toggle('is-low', remaining <= 10);
    }
    if (remaining <= 0 && !state.loadingScene && Date.now() - state.lastSceneFetch > 2500) {
      loadScene({ silent: true });
    }
  }

  function readForm() {
    var codeEl = $('m-code');
    var amountEl = $('m-amount');
    var sessionEl = $('m-session-id');
    return {
      personalCode: String(codeEl ? codeEl.value : '').trim(),
      amount: Number(amountEl ? amountEl.value : 0),
      sessionId: String(sessionEl ? sessionEl.value : '').trim()
    };
  }

  function showFormError(message) {
    var el = $('redeem-error');
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
  }

  function setResultLoading() {
    var panel = $('redeem-result');
    if (!panel) return;
    panel.className = 'result-panel';
    panel.innerHTML = '<p class="result-title">核销处理中…</p><p class="result-note">正在执行场景码、会话、密语、围栏与限额校验。</p>';
  }

  function renderSuccess(data) {
    var panel = $('redeem-result');
    if (!panel) return;
    var tx = data.transaction || {};
    var session = data.session || null;
    var duplicate = !!data.duplicate;
    panel.className = 'result-panel is-success';
    panel.innerHTML = '' +
      '<div class="result-head">' +
        '<h3 class="result-title">核销成功</h3>' +
        '<span class="status-badge is-success">SUCCESS</span>' +
      '</div>' +
      '<p class="result-amount">' + App.formatMoney(tx.amount) + '</p>' +
      '<div class="result-meta">' +
        '<div class="meta-item"><span class="meta-label">剩余额度</span><span class="meta-value">' + (session ? App.formatMoney(session.remainingAmount) : '—') + '</span></div>' +
        '<div class="meta-item"><span class="meta-label">剩余笔数</span><span class="meta-value">' + (session ? Number(session.remainingCount || 0) + ' 笔' : '—') + '</span></div>' +
        '<div class="meta-item"><span class="meta-label">核销时间</span><span class="meta-value">' + App.escapeHtml(App.formatTime(tx.createdAt, true) || App.formatTime(new Date().toISOString(), true)) + '</span></div>' +
      '</div>' +
      '<p class="result-note">' + (duplicate ? '该请求此前已处理，已返回首次结果，不会重复扣款。' : '交易已写入交易记录与审计日志。') + '</p>';
  }

  function renderFailure(code, message) {
    var panel = $('redeem-result');
    if (!panel) return;
    var text = ERROR_MESSAGES[code] || message || '核销失败，请稍后重试';
    panel.className = 'result-panel is-error';
    panel.innerHTML = '' +
      '<div class="result-head">' +
        '<h3 class="result-title">核销失败</h3>' +
        '<span class="status-badge is-failed">' + App.escapeHtml(code || 'ERROR') + '</span>' +
      '</div>' +
      '<p class="result-note">' + App.escapeHtml(text) + '</p>' +
      '<p class="result-note"><span class="result-code">' + App.escapeHtml(code || 'UNKNOWN') + '</span> 本次核销未扣减额度。</p>';
  }

  function newRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'req-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
  }

  async function submitRedeem(event) {
    event.preventDefault();
    showFormError('');
    var values = readForm();

    if (!/^\d{4}$/.test(values.personalCode)) {
      showFormError('个人密语需为 4 位数字');
      var codeEl = $('m-code');
      if (codeEl) codeEl.focus();
      return;
    }
    if (!Number.isFinite(values.amount) || values.amount <= 0) {
      showFormError('请输入大于 0 的消费金额');
      var amountEl = $('m-amount');
      if (amountEl) amountEl.focus();
      return;
    }
    if (!state.sceneCode) {
      await loadScene({ silent: false });
      if (!state.sceneCode) {
        showFormError('场景密语尚未获取成功，请点击“立即刷新”后重试');
        return;
      }
    }

    var submitBtn = $('redeem-submit');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '核销中…';
    }
    setResultLoading();

    var body = {
      requestId: newRequestId(),
      personalCode: values.personalCode,
      sceneCode: state.sceneCode,
      amount: values.amount
    };
    if (values.sessionId) body.sessionId = values.sessionId;

    try {
      var data = await App.api('/api/merchant/redeem', { method: 'POST', body: body });
      renderSuccess(data);
      App.toast('核销成功', 'success');
      var codeInput = $('m-code');
      var amountInput = $('m-amount');
      if (codeInput) codeInput.value = '';
      if (amountInput) amountInput.value = '';
      loadTransactions();
    } catch (error) {
      var code = error.code || 'ERROR';
      renderFailure(code, error.message);
      showFormError(ERROR_MESSAGES[code] || error.message || '核销失败');
      App.toast(ERROR_MESSAGES[code] || error.message || '核销失败', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '确认核销';
      }
    }
  }

  async function loadTransactions() {
    var body = $('merchant-tx-body');
    if (body) body.innerHTML = '<tr><td colspan="4" class="table-empty">正在加载最近交易…</td></tr>';
    try {
      var data = await App.api('/api/merchant/transactions');
      renderTransactions(Array.isArray(data.transactions) ? data.transactions : []);
    } catch (error) {
      if (body) {
        body.innerHTML = '<tr><td colspan="4" class="table-empty">最近交易加载失败：' + App.escapeHtml(error.message || '请稍后重试') + '</td></tr>';
      }
      App.toast(error.message || '最近交易加载失败', 'error');
    }
  }

  function renderTransactions(transactions) {
    var body = $('merchant-tx-body');
    if (!body) return;
    if (!transactions.length) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">暂无核销记录</td></tr>';
      return;
    }
    body.innerHTML = transactions.map(function (tx) {
      var success = tx.status === 'success';
      return '<tr>' +
        '<td class="nowrap">' + App.escapeHtml(App.formatTime(tx.createdAt, true)) + '</td>' +
        '<td>' + App.escapeHtml(tx.studentAlias || '—') + '</td>' +
        '<td class="nowrap">' + App.formatMoney(tx.amount) + '</td>' +
        '<td class="nowrap"><span class="status-badge ' + (success ? 'is-success' : 'is-failed') + '">' + (success ? '成功' : '失败') + '</span></td>' +
        '</tr>';
    }).join('');
  }

  function bindEvents() {
    var form = $('redeem-form');
    if (form) form.addEventListener('submit', submitRedeem);

    var refreshScene = $('scene-refresh');
    if (refreshScene) {
      refreshScene.addEventListener('click', function () {
        renderDigits('');
        loadScene({ silent: false });
      });
    }

    var refreshTx = $('refresh-merchant-tx');
    if (refreshTx) refreshTx.addEventListener('click', loadTransactions);

    var toggle = document.querySelector('[data-toggle-code]');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var input = $(toggle.getAttribute('data-toggle-code'));
        if (!input) return;
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggle.textContent = show ? '隐藏' : '显示';
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) loadScene({ silent: true });
    });
  }

  function init() {
    bindEvents();
    loadScene({ silent: false });
    loadTransactions();
    state.tickTimer = window.setInterval(updateCountdown, 1000);
    state.refreshTimer = window.setInterval(function () {
      if (!document.hidden) loadScene({ silent: true });
    }, 10000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
