/* AI 考试中心 · 总览：AI 状态、历史计数、最近任务。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-overview]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var canConfigure = main.getAttribute('data-can-configure') === '1';

  var statusCard = main.querySelector('[data-ai-status-card]');
  var recentBox = main.querySelector('[data-recent-tasks]');
  var countNodes = main.querySelectorAll('[data-overview-count]');

  var TYPE_META = {
    paper: { label: '智能命题', className: '', href: '/exam.html-paper.html' },
    grading: { label: '智能批改', className: 'is-grade', href: '/exam.html-analytics.html' },
    speaking: { label: '口语测评', className: 'is-speaking', href: '/exam.html-speaking.html' },
    video: { label: '讲解视频', className: 'is-video', href: '/studio.html' }
  };

  function configAction() {
    if (canConfigure) {
      return '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-settings.html">去配置</a>';
    }
    return '<span class="exam-tag">请联系管理员配置</span>';
  }

  function renderStatus(data) {
    if (!statusCard) return;
    var configured = !!(data && data.configured);
    var rows = '';
    if (configured) {
      rows =
        '<dl class="exam-status-rows">' +
          '<div class="exam-status-row"><dt>模型</dt><dd>' + esc(data.model || '—') + '</dd></div>' +
          '<div class="exam-status-row"><dt>Base URL</dt><dd>' + esc(data.baseUrl || '—') + '</dd></div>' +
          '<div class="exam-status-row"><dt>密钥</dt><dd>' + esc(data.maskedKey || '****') + '</dd></div>' +
          '<div class="exam-status-row"><dt>语音识别</dt><dd>' + esc(data.asrMode || 'auto') + '</dd></div>' +
          '<div class="exam-status-row"><dt>累计调用</dt><dd>' + esc(data.calls != null ? data.calls : 0) + ' 次</dd></div>' +
        '</dl>' +
        '<p class="exam-status-note exam-muted">AI 服务已就绪，可直接开始命题、批改与口语测评。</p>' +
        '<div class="exam-btn-row">' +
          (canConfigure ? '<a class="exam-btn exam-btn-ghost exam-btn-sm" href="/exam.html-settings.html">调整配置</a>' : '') +
          '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-paper.html">开始命题</a>' +
        '</div>';
    } else {
      rows =
        '<p class="exam-status-note">尚未完成 AI 服务配置（Base URL / 模型 / API Key）。配置后才能调用大模型生成试卷与评分。</p>' +
        '<div class="exam-btn-row">' + configAction() + '</div>';
    }

    statusCard.innerHTML =
      '<div class="exam-status-title">' +
        '<span>AI 服务状态</span>' +
        '<span class="exam-status-pill' + (configured ? ' is-ok' : '') + '">' +
          '<span class="dot" aria-hidden="true"></span>' +
          '<span>' + (configured ? '已配置' : '未配置') + '</span>' +
        '</span>' +
      '</div>' + rows;
  }

  if (statusCard) {
    App.api('/api/ai/status').then(renderStatus).catch(function (error) {
      statusCard.innerHTML =
        '<div class="exam-status-title"><span>AI 服务状态</span><span class="exam-mono">不可用</span></div>' +
        '<p class="exam-status-note">读取配置失败：' + esc(error.message || '请稍后重试') + '</p>';
    });
  }

  function itemTitle(item) {
    if (item.type === 'paper') return item.title || '未命名试卷';
    if (item.type === 'grading') return item.paperTitle || '班级批改';
    if (item.type === 'video') return item.title || '教学演示视频';
    return item.prompt || '口语测评';
  }

  function itemMeta(item) {
    var parts = [];
    if (item.type === 'paper') {
      parts.push(item.subject || '');
      parts.push((item.questionCount || 0) + ' 题');
      parts.push('总分 ' + (item.totalScore || 0));
    } else if (item.type === 'grading') {
      parts.push((item.studentCount || 0) + ' 人');
      parts.push('平均分 ' + (item.average || 0));
    } else if (item.type === 'video') {
      parts.push(item.subject || '');
      parts.push((item.sceneCount || 0) + ' 幕');
      parts.push('约 ' + Math.max(1, Math.round((item.duration || 0) / 60)) + ' 分钟');
    } else {
      parts.push('总分 ' + (item.total || 0));
      if (item.transcriptSource === 'cloud') parts.push('云端转写');
      if (item.transcriptSource === 'text') parts.push('文本评分');
    }
    if (item.ownerName) parts.push(item.ownerName);
    return parts.filter(Boolean).join(' · ');
  }

  function renderRecent(groups) {
    if (!recentBox) return;
    var items = [];
    groups.forEach(function (group) {
      (group.items || []).forEach(function (item) {
        items.push(item);
      });
    });

    items.sort(function (a, b) {
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

    if (!items.length) {
      recentBox.innerHTML =
        '<div class="exam-empty" style="border:0;background:transparent;padding:26px 12px">' +
          '<h3>暂无历史任务</h3>' +
          '<p>从智能命题开始，生成的试卷与批改记录会自动出现在这里。</p>' +
          '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-paper.html">生成第一套试卷</a>' +
        '</div>';
      return;
    }

    var html = '<ul class="exam-task-list">';
    items.slice(0, 8).forEach(function (item) {
      var meta = TYPE_META[item.type] || TYPE_META.paper;
      html +=
        '<li class="exam-task">' +
          '<span class="exam-task-type ' + meta.className + '">' + meta.label + '</span>' +
          '<span class="exam-task-body">' +
            '<a class="exam-task-title" href="' + meta.href + '">' + esc(itemTitle(item)) + '</a>' +
            '<span class="exam-task-meta">' + esc(itemMeta(item)) + '</span>' +
          '</span>' +
          '<span class="exam-task-side">' + esc(App.formatTime(item.createdAt)) + '</span>' +
        '</li>';
    });
    html += '</ul>';
    recentBox.innerHTML = html;
  }

  if (recentBox) {
    var types = ['paper', 'grading', 'speaking', 'video'];
    Promise.all(types.map(function (type) {
      return App.api('/api/ai/history?type=' + type)
        .then(function (data) {
          return { type: type, items: (data && data.items) || [] };
        })
        .catch(function () {
          return { type: type, items: [] };
        });
    })).then(function (groups) {
      groups.forEach(function (group) {
        var node = main.querySelector('[data-overview-count="' + group.type + '"]');
        if (node) node.textContent = String(group.items.length);
      });
      renderRecent(groups);
    }).catch(function () {
      recentBox.innerHTML = '<p class="exam-muted" style="margin:0">最近任务加载失败，请刷新页面重试。</p>';
    });
  }
})();
