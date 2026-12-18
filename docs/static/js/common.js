/* 公共脚本：API 封装、Toast、转义、格式化、复制、Modal。挂载到 window.App */
(function () {
  'use strict';

  function ApiError(code, message, status, payload) {
    this.name = 'ApiError';
    this.code = code || 'UNKNOWN_ERROR';
    this.message = message || '请求失败';
    this.status = status || 0;
    this.payload = payload || null;
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  /**
   * 统一 API 封装：解析 {ok,data,error}，失败抛出 ApiError。
   * 用法：App.api('/api/parent/sessions', { method:'POST', body:{...} })
   */
  async function api(path, options) {
    var opts = Object.assign({ credentials: 'same-origin' }, options || {});
    opts.headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    if (opts.body !== undefined && typeof opts.body !== 'string' &&
        !(typeof FormData !== 'undefined' && opts.body instanceof FormData)) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }

    var response;
    try {
      response = await fetch(path, opts);
    } catch (error) {
      throw new ApiError('NETWORK_ERROR', '网络连接失败，请检查后重试', 0, null);
    }

    var text = '';
    try {
      text = await response.text();
    } catch (error) {
      text = '';
    }

    var payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (error) {
        payload = null;
      }
    }

    if (!response.ok || !payload || payload.ok === false) {
      var detail = (payload && payload.error) || {};
      throw new ApiError(
        detail.code || 'HTTP_' + response.status,
        detail.message || ('请求失败（HTTP ' + response.status + '）'),
        response.status,
        payload
      );
    }
    return payload.data;
  }

  function toastRoot() {
    var root = document.getElementById('toast-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'toast-root';
      root.className = 'toast-root';
      root.setAttribute('aria-live', 'polite');
      document.body.appendChild(root);
    }
    return root;
  }

  function toast(message, type, duration) {
    if (!message) return;
    var root = toastRoot();
    var node = document.createElement('div');
    var tone = type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : type === 'warn' ? 'toast-warn' : '';
    node.className = 'toast' + (tone ? ' ' + tone : '');
    node.textContent = String(message);
    root.appendChild(node);
    window.requestAnimationFrame(function () {
      node.classList.add('is-visible');
    });
    var life = typeof duration === 'number' ? duration : 2600;
    window.setTimeout(function () {
      node.classList.remove('is-visible');
      window.setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 220);
    }, life);
  }

  var ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ESCAPE_MAP[ch];
    });
  }

  function formatMoney(value) {
    var num = Number(value);
    if (!isFinite(num)) num = 0;
    return '¥' + num.toFixed(2);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTime(value, withSeconds) {
    if (!value) return '';
    var date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return String(value);
    var text = date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
      ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    if (withSeconds) text += ':' + pad2(date.getSeconds());
    return text;
  }

  async function copyText(text) {
    var content = String(text === undefined || text === null ? '' : text);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(content);
        return true;
      }
    } catch (error) {
      /* 继续走兜底方案 */
    }
    try {
      var area = document.createElement('textarea');
      area.value = content;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      return !!ok;
    } catch (error) {
      return false;
    }
  }

  function openModal(target) {
    var modal = typeof target === 'string' ? document.getElementById(target) : target;
    if (!modal) return null;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    return modal;
  }

  function closeModal(target) {
    var modal = typeof target === 'string' ? document.getElementById(target) : target;
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal.is-open')) document.body.classList.remove('modal-open');
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      /* 忽略登出失败，仍回到登录页 */
    }
    window.location.href = '/login.html';
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest) return;

    var logoutLink = target.closest('[data-logout]');
    if (logoutLink) {
      event.preventDefault();
      logout();
      return;
    }

    var opener = target.closest('[data-modal-open]');
    if (opener) {
      event.preventDefault();
      openModal(opener.getAttribute('data-modal-open'));
      return;
    }

    var closer = target.closest('[data-modal-close]');
    if (closer) {
      event.preventDefault();
      var modal = closer.closest('.modal');
      closeModal(modal || closer.getAttribute('data-modal-close'));
      return;
    }

    var backdrop = target.classList && target.classList.contains('modal') ? target : null;
    if (backdrop) closeModal(backdrop);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      var open = document.querySelector('.modal.is-open');
      if (open) closeModal(open);
    }
  });

  window.App = {
    api: api,
    ApiError: ApiError,
    toast: toast,
    escapeHtml: escapeHtml,
    formatMoney: formatMoney,
    formatTime: formatTime,
    copyText: copyText,
    openModal: openModal,
    closeModal: closeModal,
    logout: logout
  };
})();
