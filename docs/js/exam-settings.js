/* AI 考试中心 · AI 设置（仅管理员）。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-settings]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var form = main.querySelector('[data-settings-form]');
  var baseInput = main.querySelector('#settings-base');
  var modelInput = main.querySelector('#settings-model');
  var keyInput = main.querySelector('#settings-key');
  var asrSelect = main.querySelector('#settings-asr');
  var searchSelect = main.querySelector('#settings-search');
  var searchKeyInput = main.querySelector('#settings-search-key');
  var searchHint = main.querySelector('[data-search-hint]');
  var presets = main.querySelector('[data-provider-presets]');
  var keyHint = main.querySelector('[data-key-hint]');
  var pill = main.querySelector('[data-settings-pill]');
  var pillText = main.querySelector('[data-settings-pill-text]');
  var testResult = main.querySelector('[data-test-result]');
  var saveBtn = main.querySelector('[data-settings-save]');
  var testBtn = main.querySelector('[data-settings-test]');

  var status = null;
  var pending = false;

  function setPill(configured) {
    if (pill) pill.classList.toggle('is-ok', !!configured);
    if (pillText) pillText.textContent = configured ? '已配置' : '未配置';
  }

  function setStatusRow(key, value) {
    var node = main.querySelector('[data-status="' + key + '"]');
    if (node) node.textContent = value == null || value === '' ? '—' : String(value);
  }

  function applyStatus(data) {
    status = data || {};
    setPill(status.configured);
    setStatusRow('configured', status.configured ? '已配置，可调用' : '未配置，暂不可调用');
    setStatusRow('baseUrl', status.baseUrl);
    setStatusRow('model', status.model);
    setStatusRow('maskedKey', status.maskedKey);
    setStatusRow('asrMode', status.asrMode);
    setStatusRow('searchProvider', status.searchProvider
      ? status.searchProvider + (status.searchConfigured ? '' : '（未配置 Key）')
      : '—');
    setStatusRow('calls', status.calls != null ? status.calls + ' 次' : '0 次');

    if (baseInput) baseInput.value = status.baseUrl || '';
    if (modelInput) modelInput.value = status.model || '';
    if (asrSelect) asrSelect.value = status.asrMode || 'auto';
    if (searchSelect) searchSelect.value = status.searchProvider || 'duckduckgo';
    if (searchKeyInput) {
      searchKeyInput.value = '';
      searchKeyInput.placeholder = status.searchMaskedKey
        ? '当前已保存：' + status.searchMaskedKey + '（留空表示不修改）'
        : '检索服务 Key（DuckDuckGo 不需要）';
    }
    if (searchHint) {
      searchHint.textContent = status.searchProvider === 'duckduckgo'
        ? '当前使用免密钥网页检索；也可以切换到博查、Tavily 或 Serper 获得更稳定的中文结果。'
        : (status.searchConfigured
          ? '检索 Key 已保存，出卷时会先检索历年真题线索再交给模型归纳。'
          : '该检索服务需要填写 Key，未填写时出卷会自动跳过检索。');
    }

    if (keyInput) {
      keyInput.value = '';
      keyInput.placeholder = status.maskedKey
        ? '当前已保存：' + status.maskedKey + '（留空表示不修改）'
        : '请输入 API Key';
    }
    if (keyHint) {
      keyHint.textContent = status.maskedKey
        ? '当前密钥：' + status.maskedKey + '。留空表示保留原密钥，填入新值则覆盖。'
        : '出于安全考虑，页面不会显示完整密钥；保存后只回传掩码。';
    }
  }

  function load() {
    App.api('/api/ai/status').then(applyStatus).catch(function (error) {
      App.toast(error.message || '读取 AI 配置失败', 'error');
      setPill(false);
    });
  }

  function setBusy(busy) {
    pending = busy;
    if (saveBtn) {
      saveBtn.disabled = busy;
      saveBtn.textContent = busy ? '保存中…' : '保存配置';
    }
    if (testBtn) {
      testBtn.disabled = busy;
      testBtn.textContent = busy ? '测试中…' : '测试连接';
    }
  }

  if (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (pending) return;

      var baseUrl = String(baseInput.value || '').trim();
      var model = String(modelInput.value || '').trim();
      var apiKey = String(keyInput.value || '').trim();
      var asrMode = asrSelect ? asrSelect.value : 'auto';
      var searchProvider = searchSelect ? searchSelect.value : 'duckduckgo';
      var searchApiKey = searchKeyInput ? String(searchKeyInput.value || '').trim() : '';

      if (baseUrl && !/^https?:\/\/[^\s]+$/i.test(baseUrl)) {
        App.toast('Base URL 需以 http:// 或 https:// 开头', 'warn');
        if (baseInput) baseInput.focus();
        return;
      }
      if (!baseUrl && !(status && status.baseUrl)) {
        App.toast('请填写 Base URL', 'warn');
        if (baseInput) baseInput.focus();
        return;
      }
      if (!model && !(status && status.model)) {
        App.toast('请填写模型名称', 'warn');
        if (modelInput) modelInput.focus();
        return;
      }
      if (!apiKey && !(status && status.maskedKey)) {
        App.toast('首次配置请填写 API Key', 'warn');
        if (keyInput) keyInput.focus();
        return;
      }

      var body = { asrMode: asrMode, searchProvider: searchProvider };
      if (baseUrl) body.baseUrl = baseUrl;
      if (model) body.model = model;
      if (apiKey) body.apiKey = apiKey;
      if (searchApiKey) body.searchApiKey = searchApiKey;

      setBusy(true);
      App.api('/api/ai/settings', { method: 'PUT', body: body })
        .then(function (data) {
          var settings = (data && data.settings) || {};
          applyStatus(Object.assign({ calls: status ? status.calls : 0 }, settings));
          App.toast('AI 配置已保存，立即生效', 'success');
        })
        .catch(function (error) {
          App.toast(error.message || '保存失败', 'error');
        })
        .then(function () {
          setBusy(false);
        });
    });
  }

  if (testBtn) {
    testBtn.addEventListener('click', function () {
      if (pending) return;
      setBusy(true);
      if (testResult) {
        testResult.classList.remove('exam-hidden');
        testResult.innerHTML = '<p>正在发送测试请求…</p>';
      }
      App.api('/api/ai/test', { method: 'POST' })
        .then(function (data) {
          if (!testResult) return;
          testResult.classList.remove('exam-hidden');
          testResult.innerHTML =
            '<p class="text-success" style="color:#8bf0c6">连接成功</p>' +
            '<p>模型：<span class="exam-mono">' + esc(data.model || '—') + '</span></p>' +
            '<p>耗时：<span class="exam-mono">' + esc(data.latency != null ? data.latency + ' 毫秒' : '—') + '</span></p>' +
            '<p>回复：<span class="exam-mono">' + esc(data.reply || 'OK') + '</span></p>' +
            (data.maskedKey ? '<p>密钥：<span class="exam-mono">' + esc(data.maskedKey) + '</span></p>' : '');
          App.toast('AI 连接测试成功', 'success');
        })
        .catch(function (error) {
          if (testResult) {
            testResult.classList.remove('exam-hidden');
            var action = error.code === 'AI_NOT_CONFIGURED'
              ? '<p>请先在上方表单补齐 Base URL、模型与 API Key 并保存。</p>'
              : '';
            testResult.innerHTML = '<p style="color:#ffc3cd">连接失败：' + esc(error.message || '请检查配置') + '</p>' + action;
          }
          App.toast(error.message || '连接测试失败', 'error');
        })
        .then(function () {
          setBusy(false);
        });
    });
  }

  if (presets) {
    presets.addEventListener('change', function (event) {
      var input = event.target && event.target.closest ? event.target.closest('input[data-base]') : null;
      if (!input) return;
      if (baseInput) baseInput.value = input.getAttribute('data-base') || '';
      if (modelInput) modelInput.value = input.getAttribute('data-model') || '';
      if (keyInput) keyInput.focus();
    });
  }

  load();
})();
