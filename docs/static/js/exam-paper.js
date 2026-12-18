/* AI 考试中心 · 智能命题。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-paper]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canConfigure = main.getAttribute('data-can-configure') === '1';

  var form = main.querySelector('[data-paper-form]');
  var submitBtn = main.querySelector('[data-paper-submit]');
  var resultBox = main.querySelector('[data-paper-result]');
  var generating = main.querySelector('[data-paper-generating]');
  var stepsBox = main.querySelector('[data-paper-steps]');
  var progressBar = main.querySelector('[data-paper-progress]');
  var stateTag = main.querySelector('[data-paper-state]');
  var hint = main.querySelector('[data-paper-hint]');
  var countInput = main.querySelector('#paper-count');
  var countOutput = main.querySelector('[data-count-output]');

  var TYPE_LABELS = { single: '单选题', fill: '填空题', short: '简答题' };
  var STEP_PROGRESS = [12, 38, 66, 88];
  var stepTimer = null;
  var stepIndex = 0;
  var pending = false;

  function setState(text, tone) {
    if (!stateTag) return;
    stateTag.textContent = text;
    stateTag.className = 'exam-tag' + (tone ? ' ' + tone : '');
  }

  function setProgress(value) {
    if (!progressBar) return;
    progressBar.style.width = Math.max(4, Math.min(100, value)) + '%';
    var track = progressBar.parentNode;
    if (track) track.setAttribute('aria-valuenow', String(Math.round(value)));
  }

  function paintSteps(active) {
    if (!stepsBox) return;
    Array.prototype.forEach.call(stepsBox.children, function (node, index) {
      node.classList.toggle('is-done', index < active);
      node.classList.toggle('is-active', index === active);
    });
  }

  function startSteps() {
    if (!generating) return;
    generating.classList.remove('exam-hidden');
    generating.classList.add('exam-reveal');
    if (resultBox) resultBox.classList.add('exam-hidden');
    stepIndex = 0;
    paintSteps(0);
    setProgress(STEP_PROGRESS[0]);
    if (stepTimer) window.clearInterval(stepTimer);
    stepTimer = window.setInterval(function () {
      if (stepIndex < 3) {
        stepIndex += 1;
        paintSteps(stepIndex);
        setProgress(STEP_PROGRESS[stepIndex]);
      } else {
        // 停留在“校验结构”，等待服务端返回。
        setProgress(92);
      }
    }, reduceMotion ? 1400 : 1050);
  }

  function stopSteps() {
    if (stepTimer) {
      window.clearInterval(stepTimer);
      stepTimer = null;
    }
    paintSteps(4);
    setProgress(100);
    if (generating) {
      window.setTimeout(function () {
        generating.classList.add('exam-hidden');
        if (resultBox) resultBox.classList.remove('exam-hidden');
      }, 320);
    } else if (resultBox) {
      resultBox.classList.remove('exam-hidden');
    }
  }

  function collectPayload() {
    var topics = String(form.elements.topics.value || '').trim();
    if (!topics) {
      App.toast('请填写至少一个知识点', 'warn');
      form.elements.topics.focus();
      return null;
    }
    var count = Number(form.elements.count.value);
    if (!Number.isInteger(count) || count < 1 || count > 30) {
      App.toast('题量需为 1 — 30 的整数', 'warn');
      form.elements.count.focus();
      return null;
    }
    var types = Array.prototype.slice
      .call(form.querySelectorAll('input[name="types"]:checked'))
      .map(function (input) { return input.value; });
    if (!types.length) {
      App.toast('请至少选择一种题型', 'warn');
      return null;
    }
    var difficulty = form.querySelector('input[name="difficulty"]:checked');
    var searchInput = form.querySelector('input[name="useSearch"]');

    return {
      grade: form.elements.grade.value,
      subject: form.elements.subject.value,
      topics: topics,
      count: count,
      difficulty: difficulty ? difficulty.value : '中等',
      types: types,
      requirements: String(form.elements.requirements.value || '').trim(),
      useSearch: !!(searchInput && searchInput.checked)
    };
  }

  /* ---------- 一句话命题 ---------- */
  var quick = main.querySelector('[data-quick]');
  var quickInput = quick ? quick.querySelector('[data-quick-input]') : null;
  var quickParseTip = quick ? quick.querySelector('[data-quick-parse]') : null;

  function cnToNumber(raw) {
    var map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (/^\d+$/.test(raw)) return Number(raw);
    if (raw === '十') return 10;
    var matched = String(raw).match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
    if (matched) return (matched[1] ? map[matched[1]] : 1) * 10 + (matched[2] ? map[matched[2]] : 0);
    return map[raw] || 0;
  }

  function parseQuick(raw) {
    var text = String(raw || '').trim();
    var parsed = {
      grade: '',
      subject: '',
      topics: [],
      count: 10,
      difficulty: '中等',
      types: []
    };

    var gradeMatch = text.match(/小学([一二三四五六])年级/);
    if (gradeMatch) {
      parsed.grade = '小学' + gradeMatch[1] + '年级';
    } else if (/初[一1]/.test(text)) {
      parsed.grade = '初一';
    } else if (/初[二2]/.test(text)) {
      parsed.grade = '初二';
    } else if (/初[三3]/.test(text)) {
      parsed.grade = '初三';
    } else if (/高[一1]/.test(text)) {
      parsed.grade = '高一';
    } else if (/高[二2]/.test(text)) {
      parsed.grade = '高二';
    } else if (/高[三3]/.test(text)) {
      parsed.grade = '高三';
    } else if (/小学/.test(text)) {
      parsed.grade = '小学六年级';
    } else if (/初中/.test(text)) {
      parsed.grade = '初二';
    } else if (/高中/.test(text)) {
      parsed.grade = '高一';
    }

    var subjectRules = [
      ['道德与法治', /道德与法治|道法|政治/],
      ['数学', /数学/],
      ['语文', /语文/],
      ['英语', /英语/],
      ['物理', /物理/],
      ['化学', /化学/],
      ['生物', /生物/],
      ['历史', /历史/],
      ['地理', /地理/]
    ];
    subjectRules.some(function (rule) {
      if (rule[1].test(text)) {
        parsed.subject = rule[0];
        return true;
      }
      return false;
    });

    var countMatch = text.match(/(\d{1,2})\s*[道题]/);
    if (countMatch) {
      parsed.count = Math.max(1, Math.min(30, Number(countMatch[1])));
    } else {
      var cnMatch = text.match(/([一二两三四五六七八九十]{1,3})\s*[道题]/);
      if (cnMatch) {
        var value = cnToNumber(cnMatch[1]);
        if (value) parsed.count = Math.max(1, Math.min(30, value));
      }
    }

    if (/简单|基础|容易/.test(text)) parsed.difficulty = '简单';
    else if (/困难|较难|拔高|压轴/.test(text)) parsed.difficulty = '困难';
    else if (/中等|适中|常规/.test(text)) parsed.difficulty = '中等';

    if (/选择|单选|客观/.test(text)) parsed.types.push('single');
    if (/填空/.test(text)) parsed.types.push('fill');
    if (/简答|解答|计算|大题|写作|作文|论述/.test(text)) parsed.types.push('short');
    if (!parsed.types.length) parsed.types = ['single', 'fill', 'short'];

    var topicMatch = text.match(/(?:考|考查|考察|考点|知识点|围绕|关于|专项)[：:\s]*([^，。；;]+)/);
    var topicText = topicMatch ? topicMatch[1] : '';
    topicText = topicText
      .replace(/的?(试卷|考卷|试题|题目|内容)$/, '')
      .replace(/^(是|为)/, '')
      .trim();
    if (topicText) {
      parsed.topics = topicText
        .split(/[、，,]|和|与|及/)
        .map(function (item) { return item.trim().slice(0, 30); })
        .filter(function (item) { return item.length >= 2; })
        .slice(0, 10);
    }

    return parsed;
  }

  function typeLabels(types) {
    return types.map(function (type) { return TYPE_LABELS[type] || type; }).join('/');
  }

  function applyQuick(parsed) {
    if (!form) return null;
    if (parsed.grade && form.elements.grade) form.elements.grade.value = parsed.grade;
    if (parsed.subject && form.elements.subject) form.elements.subject.value = parsed.subject;
    if (parsed.topics.length && form.elements.topics) form.elements.topics.value = parsed.topics.join('、');
    if (form.elements.count) form.elements.count.value = parsed.count;
    syncCount();

    var difficultyInput = form.querySelector('input[name="difficulty"][value="' + parsed.difficulty + '"]');
    if (difficultyInput) difficultyInput.checked = true;

    Array.prototype.forEach.call(form.querySelectorAll('input[name="types"]'), function (input) {
      input.checked = parsed.types.indexOf(input.value) !== -1;
    });

    if (form.elements.requirements) {
      form.elements.requirements.value = String(quickInput ? quickInput.value : '').trim().slice(0, 500);
    }

    var topicsValue = form.elements.topics ? String(form.elements.topics.value || '').trim() : '';
    if (!topicsValue) {
      App.toast('没有识别到知识点，请在下方表单补充', 'warn');
      if (form.elements.topics) form.elements.topics.focus();
      return null;
    }

    if (quickParseTip) {
      quickParseTip.textContent = '已识别：' + (parsed.grade || '默认学段') + ' · ' +
        (parsed.subject || '默认学科') + ' · ' + parsed.count + ' 题 · ' + parsed.difficulty +
        ' · ' + typeLabels(parsed.types) + ' ｜ 知识点：' + form.elements.topics.value;
      quickParseTip.classList.add('is-ok');
    }
    return parsed;
  }

  function runQuick(text) {
    if (pending) return;
    var parsed = parseQuick(text);
    if (!applyQuick(parsed)) return;
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true }));
  }

  if (quick) {
    quick.addEventListener('click', function (event) {
      var example = event.target.closest('[data-quick-example]');
      if (example) {
        var sample = example.getAttribute('data-quick-example') || '';
        if (quickInput) quickInput.value = sample;
        runQuick(sample);
        return;
      }
      if (event.target.closest('[data-quick-submit]')) {
        var text = quickInput ? quickInput.value.trim() : '';
        if (!text) {
          App.toast('请先用一句话描述你的命题要求', 'warn');
          if (quickInput) quickInput.focus();
          return;
        }
        runQuick(text);
      }
    });

    if (quickInput) {
      quickInput.addEventListener('input', function () {
        var text = quickInput.value.trim();
        if (!quickParseTip) return;
        if (text.length < 4) {
          quickParseTip.textContent = '未填写时，也可以使用下方参数表单精细调整。';
          quickParseTip.classList.remove('is-ok');
          return;
        }
        var parsed = parseQuick(text);
        var topicText = parsed.topics.length ? parsed.topics.join('、') : '待补充知识点';
        quickParseTip.textContent = '识别到：' + (parsed.grade || '默认学段') + ' · ' +
          (parsed.subject || '默认学科') + ' · ' + parsed.count + ' 题 · ' + parsed.difficulty +
          ' · ' + typeLabels(parsed.types) + ' ｜ ' + topicText;
        quickParseTip.classList.add('is-ok');
      });
    }
  }

  function configNotice(message) {
    var action = canConfigure
      ? '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-settings.html">去配置 AI 服务</a>'
      : '<span class="exam-tag">请联系管理员完成配置</span>';
    return '<div class="exam-notice is-error">' +
      '<p>' + esc(message || 'AI 服务尚未配置，无法生成试卷。') + '</p>' + action + '</div>';
  }

  function renderPaper(data) {
    var paper = data.paper || {};
    var meta = data.meta || {};
    var questions = Array.isArray(paper.questions) ? paper.questions : [];
    var usage = meta.usage || {};

    var tags = [
      '<li class="exam-tag is-cyan">' + esc(paper.subject || '') + '</li>',
      '<li class="exam-tag">' + esc(paper.grade || '') + '</li>',
      '<li class="exam-tag is-violet">难度 · ' + esc(paper.difficulty || '中等') + '</li>',
      '<li class="exam-tag">' + questions.length + ' 题</li>'
    ];
    if (meta.fallback) tags.push('<li class="exam-tag is-amber">本地演示题库</li>');
    if (meta.search) {
      tags.push(meta.search.resultCount
        ? '<li class="exam-tag is-cyan">真题参考 ' + esc(meta.search.resultCount) + ' 条</li>'
        : '<li class="exam-tag is-amber">未检索到真题</li>');
    }
    tags = tags.join('');

    var chips = [
      '模型 <b>' + esc(meta.model || '—') + '</b>',
      '耗时 <b>' + esc(formatLatency(meta.latency)) + '</b>',
      'Token <b>' + esc(usage.total != null ? usage.total : '—') + '</b>'
    ];
    if (meta.search) {
      chips.push('检索 <b>' + esc(meta.search.provider || '—') + ' · ' + esc(meta.search.resultCount || 0) + ' 条</b>');
    }
    chips = chips.map(function (text) {
      return '<li>' + text + '</li>';
    }).join('');

    var questionsHtml = questions.map(function (question, index) {
      var options = Array.isArray(question.options) ? question.options : [];
      var optionsHtml = options.length
        ? '<ul class="exam-q-options">' + options.map(function (option) {
            return '<li>' + esc(option) + '</li>';
          }).join('') + '</ul>'
        : '';
      var analysis = question.analysis
        ? '<p><span class="exam-answer-label">解析</span>' + esc(question.analysis) + '</p>'
        : '';
      return '<li class="exam-question">' +
        '<div class="exam-q-head">' +
          '<span class="exam-q-no">' + String(index + 1).padStart(2, '0') + '</span>' +
          '<div class="exam-q-body">' +
            '<div class="exam-q-stem">' + esc(question.stem || '') + '</div>' +
            optionsHtml +
            '<details class="exam-answer">' +
              '<summary>查看答案与解析</summary>' +
              '<div class="exam-answer-body">' +
                '<p><span class="exam-answer-label">参考答案</span><span class="exam-answer-strong">' + esc(question.answer || '—') + '</span></p>' +
                analysis +
                '<p><span class="exam-answer-label">知识点</span>' + esc(question.knowledge || '未标注') + '</p>' +
              '</div>' +
            '</details>' +
          '</div>' +
          '<div class="exam-q-side">' +
            '<span class="exam-q-score">' + esc(question.score) + ' 分</span>' +
            '<span class="exam-q-knowledge">' + esc(TYPE_LABELS[question.type] || question.type) + '</span>' +
          '</div>' +
        '</div>' +
      '</li>';
    }).join('');

    resultBox.innerHTML =
      '<article class="exam-reveal">' +
        '<header class="exam-sheet-head">' +
          '<div>' +
            '<h3 class="exam-sheet-title">' + esc(paper.title || '智能生成试卷') + '</h3>' +
            '<ul class="exam-tags">' + tags + '</ul>' +
          '</div>' +
          '<div class="exam-score-block">' +
            '<span class="exam-num exam-total">' + esc(paper.totalScore) + '</span>' +
            '<small>总分</small>' +
          '</div>' +
        '</header>' +
        (meta.fallback
          ? '<div class="exam-notice" style="margin:18px 0 0"><p>本次使用本地演示题库生成标准样卷。在“AI 设置”中填写 API Key 后，将自动切换为大模型命题。</p><a class="exam-btn exam-btn-ghost exam-btn-sm" href="/exam.html-settings.html">填写 API Key</a></div>'
          : '') +
        '<ul class="exam-meta-chips">' + chips +
          '<li>试卷编号 <b>' + esc(data.paperId || '—') + '</b></li>' +
        '</ul>' +
        '<ol class="exam-question-list">' + questionsHtml + '</ol>' +
        '<div class="exam-btn-row exam-toolbar" style="margin-top:20px">' +
          '<button type="button" class="exam-btn exam-btn-primary" data-print>打印 / 导出 PDF</button>' +
          '<a class="exam-btn exam-btn-primary" href="/studio.html?paperId=' + encodeURIComponent(data.paperId || '') + '">生成讲解视频</a>' +
          '<button type="button" class="exam-btn exam-btn-ghost" data-regenerate>重新生成</button>' +
          '<a class="exam-btn exam-btn-ghost" href="/exam.html-grade.html">去批改这套试卷</a>' +
        '</div>' +
        '<p class="exam-form-hint" style="margin-top:12px">试卷已自动保存到历史任务（编号 ' +
          esc(data.paperId || '—') + '），可在智能批改中选择，无需再次复制。</p>' +
      '</article>';

    setState('已生成 ' + questions.length + ' 题', 'is-mint');
    if (hint) {
      hint.textContent = meta.fallback
        ? '已保存到历史任务 · 本地演示题库（未调用大模型）· 每题均可直接判分'
        : '已保存到历史任务 · 模型 ' + (meta.model || '—') + ' · 耗时 ' + formatLatency(meta.latency);
    }
  }

  function formatLatency(value) {
    var ms = Number(value) || 0;
    if (ms <= 0) return '—';
    return ms >= 1000 ? (ms / 1000).toFixed(1) + ' 秒' : ms + ' 毫秒';
  }

  if (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (pending) return;
      var payload = collectPayload();
      if (!payload) return;

      pending = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '生成中…';
      }
      setState('生成中…');
      startSteps();

      App.api('/api/ai/paper', { method: 'POST', body: payload })
        .then(function (data) {
          stopSteps();
          renderPaper(data || {});
          App.toast(data && data.meta && data.meta.fallback ? '试卷生成完成（本地演示题库）' : '试卷生成完成，已保存到历史任务', 'success');
          if (resultBox && window.matchMedia('(max-width: 900px)').matches) {
            window.setTimeout(function () {
              resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 120);
          }
        })
        .catch(function (error) {
          stopSteps();
          if (resultBox) {
            resultBox.classList.remove('exam-hidden');
            if (error.code === 'AI_NOT_CONFIGURED') {
              resultBox.innerHTML = configNotice(error.message);
              setState('未配置', 'is-violet');
            } else {
              resultBox.innerHTML = '<div class="exam-notice is-error"><p>' + esc(error.message || '生成失败') + '</p></div>';
              setState('生成失败');
            }
          }
          App.toast(error.message || '生成失败', 'error');
        })
        .then(function () {
          pending = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = '生成试卷';
          }
        });
    });

    form.addEventListener('reset', function () {
      window.setTimeout(function () {
        syncCount();
        setState('等待生成');
      }, 0);
    });
  }

  function syncCount() {
    if (!countInput || !countOutput) return;
    var value = Number(countInput.value) || 0;
    countOutput.textContent = value + ' 题';
  }

  if (countInput) countInput.addEventListener('input', syncCount);

  main.addEventListener('click', function (event) {
    if (event.target.closest('[data-print]')) {
      event.preventDefault();
      window.print();
      return;
    }
    if (event.target.closest('[data-regenerate]')) {
      event.preventDefault();
      if (form && !pending) {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    }
  });

  syncCount();
})();
