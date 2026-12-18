/* AI 考试中心 · 智能批改。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-grade]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var canConfigure = main.getAttribute('data-can-configure') === '1';

  var paperSelect = main.querySelector('[data-paper-select]');
  var paperHint = main.querySelector('[data-paper-hint]');
  var answerPanel = main.querySelector('[data-answer-panel]');
  var addBtn = main.querySelector('[data-add-student]');
  var submitBtn = main.querySelector('[data-grade-submit]');
  var note = main.querySelector('[data-grade-note]');
  var modeTag = main.querySelector('[data-grade-mode-tag]');
  var stateTag = main.querySelector('[data-grade-state]');
  var resultBox = main.querySelector('[data-grade-result]');

  var TYPE_LABELS = { single: '单选题', fill: '填空题', short: '简答题' };
  var MAX_STUDENTS = 10;
  var papers = [];
  var paper = null;
  var mode = 'single';
  var students = [{ name: '学生1', answers: {} }];
  var pending = false;

  function setState(text, tone) {
    if (!stateTag) return;
    stateTag.textContent = text;
    stateTag.className = 'exam-tag' + (tone ? ' ' + tone : '');
  }

  function optionLetter(text) {
    var match = String(text || '').match(/^\s*([A-Za-z])[.、:：)）]/);
    return match ? match[1].toUpperCase() : '';
  }

  function blankStudent(index) {
    return { name: '学生' + (index + 1), answers: {} };
  }

  /* ---------- 加载历史试卷 ---------- */
  function loadPapers() {
    return App.api('/api/ai/history?type=paper').then(function (data) {
      papers = ((data && data.items) || []).filter(function (item) {
        return item.paper && Array.isArray(item.paper.questions) && item.paper.questions.length;
      });

      if (!papers.length) {
        paperSelect.innerHTML = '<option value="">暂无历史试卷</option>';
        paperSelect.disabled = true;
        if (paperHint) {
          paperHint.innerHTML = '还没有可用试卷，请先到 <a href="/exam.html-paper.html">智能命题</a> 生成一套试卷。';
        }
        setState('缺少试卷');
        return;
      }

      paperSelect.disabled = false;
      paperSelect.innerHTML = '<option value="">请选择试卷</option>' + papers.map(function (item) {
        var p = item.paper;
        var label = (p.title || '未命名试卷') + '（' + [p.subject, p.grade].filter(Boolean).join(' ') +
          ' · ' + (p.questions ? p.questions.length : 0) + ' 题 · 总分 ' + (p.totalScore || 0) + '）';
        return '<option value="' + esc(item.id) + '">' + esc(label) + '</option>';
      }).join('');

      paperSelect.value = papers[0].id;
      selectPaper(papers[0].id);
    }).catch(function (error) {
      paperSelect.innerHTML = '<option value="">试卷加载失败</option>';
      App.toast(error.message || '试卷加载失败', 'error');
    });
  }

  function selectPaper(id) {
    var found = null;
    for (var i = 0; i < papers.length; i += 1) {
      if (papers[i].id === id) { found = papers[i]; break; }
    }
    paper = found ? found.paper : null;
    paper = paper ? Object.assign({ id: id }, paper) : null;
    students = [{ name: '学生1', answers: {} }];
    render();
  }

  /* ---------- 渲染答案录入 ---------- */
  function questionsOf() {
    return paper && Array.isArray(paper.questions) ? paper.questions : [];
  }

  function render() {
    var questions = questionsOf();
    if (!questions.length) {
      answerPanel.innerHTML =
        '<div class="exam-empty">' +
          '<span class="exam-empty-icon" aria-hidden="true">!</span>' +
          '<h3>先选择一套试卷</h3>' +
          '<p>选择后会自动列出题目与作答输入框；班级模式可一次录入多名学生。</p>' +
        '</div>';
      if (submitBtn) submitBtn.disabled = true;
      if (addBtn) addBtn.classList.add('exam-hidden');
      return;
    }

    if (modeTag) modeTag.textContent = mode === 'single' ? '单人批改' : '班级批改 · ' + students.length + ' 人';
    if (addBtn) {
      addBtn.classList.toggle('exam-hidden', mode !== 'class');
      addBtn.disabled = students.length >= MAX_STUDENTS;
    }

    var html = '<div class="exam-student-list">';
    students.forEach(function (student, studentIndex) {
      html += '<div class="exam-student-card" data-student-card>' +
        '<div class="exam-student-head">' +
          '<span class="exam-student-index">' + (studentIndex + 1) + '</span>' +
          '<input type="text" data-student-name maxlength="20" value="' + esc(student.name || '') + '" placeholder="学生姓名" aria-label="第 ' + (studentIndex + 1) + ' 名学生姓名">' +
          (students.length > 1
            ? '<button type="button" class="exam-btn exam-btn-ghost exam-btn-sm exam-student-remove" data-remove-student>移除</button>'
            : '') +
        '</div>' +
        '<div class="exam-answer-grid">' + questions.map(function (question, index) {
          var value = student.answers[question.id] != null ? student.answers[question.id] : '';
          var control = '';
          if (question.type === 'single') {
            var options = Array.isArray(question.options) ? question.options : [];
            control = '<select data-qid="' + esc(question.id) + '">' +
              '<option value="">未作答</option>' +
              options.map(function (option) {
                var letter = optionLetter(option);
                var label = letter ? option : option;
                return '<option value="' + esc(letter || option) + '"' +
                  (String(value) === (letter || option) ? ' selected' : '') + '>' + esc(label) + '</option>';
              }).join('') +
            '</select>';
          } else if (question.type === 'short') {
            control = '<textarea data-qid="' + esc(question.id) + '" rows="2" maxlength="2000" placeholder="填写作答要点">' + esc(value) + '</textarea>';
          } else {
            control = '<input type="text" data-qid="' + esc(question.id) + '" maxlength="500" value="' + esc(value) + '" placeholder="填写答案">';
          }
          return '<div class="exam-answer-item">' +
            '<span class="exam-answer-item-label">' +
              '<b>第 ' + (index + 1) + ' 题</b>' +
              '<em>' + esc(TYPE_LABELS[question.type] || question.type) + ' · ' + esc(question.score) + ' 分</em>' +
              '<span>' + esc(question.stem || '') + '</span>' +
            '</span>' +
            control +
          '</div>';
        }).join('') + '</div>' +
      '</div>';
    });
    html += '</div>';
    answerPanel.innerHTML = html;
    if (submitBtn) submitBtn.disabled = false;
  }

  function readStudents() {
    var cards = answerPanel.querySelectorAll('[data-student-card]');
    if (!cards.length) return students;
    return Array.prototype.map.call(cards, function (card, index) {
      var nameInput = card.querySelector('[data-student-name]');
      var answers = {};
      Array.prototype.forEach.call(card.querySelectorAll('[data-qid]'), function (control) {
        answers[control.getAttribute('data-qid')] = control.value;
      });
      return {
        name: (nameInput && nameInput.value.trim()) || '学生' + (index + 1),
        answers: answers
      };
    });
  }

  if (addBtn) {
    addBtn.addEventListener('click', function () {
      students = readStudents();
      if (students.length >= MAX_STUDENTS) {
        App.toast('单次班级批改最多 10 名学生', 'warn');
        return;
      }
      students.push(blankStudent(students.length));
      render();
    });
  }

  if (answerPanel) {
    answerPanel.addEventListener('click', function (event) {
      if (!event.target.closest('[data-remove-student]')) return;
      students = readStudents();
      if (students.length <= 1) return;
      var cards = Array.prototype.slice.call(answerPanel.querySelectorAll('[data-student-card]'));
      var card = event.target.closest('[data-student-card]');
      var index = cards.indexOf(card);
      students.splice(index, 1);
      students = students.map(function (student, i) {
        return { name: student.name || '学生' + (i + 1), answers: student.answers };
      });
      render();
    });
  }

  if (paperSelect) {
    paperSelect.addEventListener('change', function () {
      if (!paperSelect.value) {
        paper = null;
        students = [{ name: '学生1', answers: {} }];
        render();
        return;
      }
      selectPaper(paperSelect.value);
    });
  }

  Array.prototype.forEach.call(main.querySelectorAll('input[name="grade-mode"]'), function (input) {
    input.addEventListener('change', function () {
      if (!input.checked) return;
      students = readStudents();
      if (!students.length) students = [{ name: '学生1', answers: {} }];
      mode = input.value;
      if (mode === 'single') students = [students[0]];
      render();
    });
  });

  /* ---------- 提交批改 ---------- */
  function formatLatency(value) {
    var ms = Number(value) || 0;
    if (ms <= 0) return '—';
    return ms >= 1000 ? (ms / 1000).toFixed(1) + ' 秒' : ms + ' 毫秒';
  }

  function submitGrading() {
    if (pending) return;
    if (!paper || !paper.id) {
      App.toast('请先选择一套试卷', 'warn');
      return;
    }
    students = readStudents();
    var hasAnswer = students.some(function (student) {
      return Object.keys(student.answers).some(function (key) {
        return String(student.answers[key] || '').trim();
      });
    });
    if (!hasAnswer) {
      App.toast('请至少填写一份学生作答', 'warn');
      return;
    }

    pending = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '批改中…';
    if (note) note.textContent = '正在批改：客观题即时判分，简答题调用大模型评分，请稍候…';
    setState('批改中…');

    App.api('/api/ai/grade', {
      method: 'POST',
      body: { paperId: paper.id, students: students }
    }).then(function (data) {
      renderResult(data || {});
      App.toast('批改完成', 'success');
    }).catch(function (error) {
      if (error.code === 'AI_NOT_CONFIGURED') {
        var action = canConfigure
          ? '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-settings.html">去配置 AI 服务</a>'
          : '<span class="exam-tag">请联系管理员完成配置</span>';
        resultBox.innerHTML = '<div class="exam-notice is-error"><p>' + esc(error.message) + '</p>' + action + '</div>';
      } else {
        resultBox.innerHTML = '<div class="exam-notice is-error"><p>' + esc(error.message || '批改失败') + '</p></div>';
      }
      setState('批改失败');
      App.toast(error.message || '批改失败', 'error');
    }).then(function () {
      pending = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '开始批改';
      if (note) note.textContent = '批改会调用大模型处理简答题，通常需要 10 — 40 秒。';
    });
  }

  function renderResult(data) {
    var results = Array.isArray(data.results) ? data.results : [];
    var summary = data.summary || {};
    var meta = data.meta || {};
    var dist = Array.isArray(summary.distribution) ? summary.distribution : [];
    var maxCount = dist.reduce(function (max, item) { return Math.max(max, item.count || 0); }, 0) || 1;

    var bars = dist.map(function (item) {
      var width = Math.round(((item.count || 0) / maxCount) * 100);
      return '<div class="exam-band-row">' +
        '<span>' + esc(item.range) + '</span>' +
        '<span class="exam-band-track"><span style="width:' + width + '%"></span></span>' +
        '<strong>' + esc(item.count || 0) + '</strong>' +
      '</div>';
    }).join('');

    var warning = meta.warning
      ? '<div class="exam-notice is-error" style="margin-top:14px"><p>' + esc(meta.warning) + '</p></div>'
      : '';

    var studentHtml = results.map(function (student, index) {
      var weak = Array.isArray(student.weakPoints) ? student.weakPoints : [];
      var items = Array.isArray(student.items) ? student.items : [];
      return '<details class="exam-result-student" ' + (index === 0 ? 'open' : '') + '>' +
        '<summary>' +
          '<span class="exam-result-name">' +
            esc(student.name || '学生' + (index + 1)) +
            '<span class="exam-total-sm">' + esc(student.total) + '</span>' +
            '<small>/ ' + esc(student.max) + ' 分</small>' +
          '</span>' +
          (weak.length ? '<span class="exam-tag is-violet">薄弱：' + esc(weak.join('、')) + '</span>' : '<span class="exam-tag is-mint">无明显薄弱点</span>') +
        '</summary>' +
        '<div class="exam-result-body">' +
          (items.map(function (item) {
            return '<div class="exam-item-row">' +
              '<span class="qid">' + esc(item.qid) + '</span>' +
              '<span class="score">' + esc(item.score) + ' / ' + esc(item.max) + '</span>' +
              '<span class="reason">' + esc(item.reason || '') +
                (item.comment ? '<small>' + esc(item.comment) + '</small>' : '') +
              '</span>' +
            '</div>';
          }).join('')) +
        '</div>' +
      '</details>';
    }).join('');

    resultBox.innerHTML =
      '<div class="exam-reveal">' +
        '<div class="exam-summary-grid">' +
          '<div class="exam-stat"><span class="exam-stat-label">平均分</span><span class="exam-stat-value">' + esc(summary.average != null ? summary.average : 0) + '<small> 分</small></span></div>' +
          '<div class="exam-stat"><span class="exam-stat-label">批改人数</span><span class="exam-stat-value">' + results.length + '<small> 人</small></span></div>' +
          '<div class="exam-stat"><span class="exam-stat-label">耗时</span><span class="exam-stat-value" style="font-size:1.35rem">' + esc(formatLatency(meta.latency)) + '</span></div>' +
          '<div class="exam-stat"><span class="exam-stat-label">模型</span><span class="exam-stat-value" style="font-size:1.1rem">' + esc(meta.model || '未调用模型') + '</span></div>' +
        '</div>' +
        '<div class="exam-card" style="margin-top:16px;background:rgba(6,15,32,.5)">' +
          '<div class="exam-card-head"><div><h3 style="margin:0;font-size:1rem">分数段分布</h3><p class="exam-muted">按百分制折算</p></div></div>' +
          '<div class="exam-band-bars">' + bars + '</div>' +
        '</div>' +
        warning +
        '<div style="margin-top:18px">' + studentHtml + '</div>' +
        '<div class="exam-btn-row" style="margin-top:18px">' +
          '<a class="exam-btn exam-btn-primary" href="/exam.html-analytics.html">查看学情分析</a>' +
          '<button type="button" class="exam-btn exam-btn-ghost" data-grade-again>继续批改</button>' +
        '</div>' +
        '<p class="exam-form-hint" style="margin-top:12px">结果已写入历史记录（编号 ' + esc(data.gradingId || '—') + '），可在学情分析中查看趋势。</p>' +
      '</div>';

    setState('已批改 ' + results.length + ' 人', 'is-mint');
  }

  if (submitBtn) submitBtn.addEventListener('click', submitGrading);

  main.addEventListener('click', function (event) {
    if (event.target.closest('[data-grade-again]')) {
      event.preventDefault();
      resultBox.innerHTML =
        '<div class="exam-empty"><h3>继续批改</h3><p>修改上方答案后再次点击“开始批改”，新的结果会覆盖此区域并追加历史记录。</p></div>';
      setState('等待批改');
      submitBtn.disabled = false;
    }
  });

  render();
  loadPapers();
})();
