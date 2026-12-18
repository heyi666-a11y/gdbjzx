/* 智考云枢 · 静态站 AI 桥接层
 * 纯静态托管没有后端，这里在浏览器内实现原来的 /api/ai/* 能力：
 * 直连大模型完成命题、批改、口语评分，并用 localStorage 维护演示历史，
 * 使“出卷 → 批改 → 口语 → 学情”整条链路在没有服务器时依然可用。
 */
(function () {
  'use strict';
  if (window.__ZKS_AI_BRIDGE__) return;
  window.__ZKS_AI_BRIDGE__ = true;

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!nativeFetch) return;

  var SETTINGS_KEY = 'zks.ai.settings.v1';
  var HISTORY_KEY = 'zks.ai.history.v1';
  var CALLS_KEY = 'zks.ai.calls.v1';
  var MAX_HISTORY = 24;

  var DEFAULTS = {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    apiKey: 'sk-8e81bf620e034d4299a18a1c86fdb960',
    asrMode: 'auto',
    searchProvider: 'duckduckgo'
  };

  var TYPE_ALIASES = {
    single: 'single', choice: 'single', mcq: 'single', 单选: 'single', 单选题: 'single',
    fill: 'fill', blank: 'fill', 填空: 'fill', 填空题: 'fill',
    short: 'short', essay: 'short', 简答: 'short', 简答题: 'short'
  };
  var TYPE_LABELS = { single: '单选题', fill: '填空题', short: '简答题' };
  var SPEAKING_DIMENSIONS = [
    { key: 'content', label: '内容完整度' },
    { key: 'accuracy', label: '语言准确性' },
    { key: 'fluency', label: '流利度' },
    { key: 'pronunciation', label: '发音可懂度' }
  ];

  /* ---------------- 基础工具 ---------------- */
  function readJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 隐私模式下写入失败不影响当前会话 */
    }
  }

  function settings() {
    var stored = readJson(SETTINGS_KEY, {});
    return Object.assign({}, DEFAULTS, stored && typeof stored === 'object' ? stored : {});
  }

  function saveSettings(patch) {
    var merged = Object.assign({}, settings(), patch || {});
    writeJson(SETTINGS_KEY, merged);
    return merged;
  }

  function maskKey(key) {
    var value = String(key || '');
    if (!value) return '';
    if (value.length <= 10) return value.slice(0, 3) + '****';
    return value.slice(0, 7) + '****' + value.slice(-4);
  }

  function bumpCalls() {
    var count = Number(readJson(CALLS_KEY, 0)) || 0;
    writeJson(CALLS_KEY, count + 1);
    return count + 1;
  }

  function scoreRound(value) {
    return Math.round(Number(value || 0) * 100) / 100;
  }

  function fail(code, message, status) {
    var error = new Error(message);
    error.code = code;
    error.status = status || 400;
    return error;
  }

  function respond(payload, status) {
    return new Response(JSON.stringify(payload), {
      status: status || 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  }

  function ok(data) {
    return respond({ ok: true, data: data });
  }

  function bad(code, message, status) {
    return respond({ ok: false, error: { code: code, message: message } }, status || 400);
  }

  function stripFence(text) {
    return String(text || '')
      .replace(/^\s*```(?:json)?/i, '')
      .replace(/```\s*$/, '')
      .trim();
  }

  function text(value, max) {
    return String(value == null ? '' : value).trim().slice(0, max || 500);
  }

  function list(value) {
    if (Array.isArray(value)) return value.map(function (item) { return text(item, 40); }).filter(Boolean);
    return String(value || '')
      .split(/[，,、;；\s]+/)
      .map(function (item) { return item.trim(); })
      .filter(Boolean);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function newId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  /* ---------------- 历史记录 ---------------- */
  function historyAll() {
    var store = readJson(HISTORY_KEY, null);
    if (!store || typeof store !== 'object') store = {};
    ['paper', 'grading', 'speaking'].forEach(function (key) {
      if (!Array.isArray(store[key])) store[key] = [];
    });
    return store;
  }

  function historyGet(type) {
    return historyAll()[type] || [];
  }

  function historyPush(type, item) {
    var store = historyAll();
    if (!Array.isArray(store[type])) store[type] = [];
    store[type].unshift(item);
    if (store[type].length > MAX_HISTORY) store[type].length = MAX_HISTORY;
    writeJson(HISTORY_KEY, store);
  }

  /* ---------------- 大模型调用 ---------------- */
  function chatJson(options) {
    var config = settings();
    if (!config.apiKey) {
      return Promise.reject(fail('AI_NOT_CONFIGURED', '尚未配置 API Key，请前往“AI 设置”填写', 400));
    }
    var startedAt = Date.now();
    var body = {
      model: config.model || DEFAULTS.model,
      messages: options.messages,
      temperature: typeof options.temperature === 'number' ? options.temperature : 0.4,
      response_format: { type: 'json_object' }
    };

    return nativeFetch(String(config.baseUrl || DEFAULTS.baseUrl).replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + config.apiKey
      },
      body: JSON.stringify(body)
    }).then(function (response) {
      return response.text().then(function (raw) {
        var payload = null;
        try {
          payload = JSON.parse(raw);
        } catch (error) {
          throw fail('AI_BAD_RESPONSE', '模型返回内容无法解析：' + String(raw).slice(0, 120), 502);
        }
        if (!response.ok) {
          var message = payload && payload.error && payload.error.message;
          throw fail('AI_UPSTREAM_ERROR', message || ('模型请求失败（HTTP ' + response.status + '）'), response.status);
        }
        var content =
          payload && payload.choices && payload.choices[0] &&
          payload.choices[0].message && payload.choices[0].message.content;
        if (!content) throw fail('AI_BAD_RESPONSE', '模型返回为空', 502);
        var data;
        try {
          data = JSON.parse(stripFence(content));
        } catch (error) {
          throw fail('AI_BAD_OUTPUT', '模型输出的 JSON 结构无法解析', 502);
        }
        bumpCalls();
        return {
          data: data,
          model: (payload && payload.model) || body.model,
          latency: Date.now() - startedAt,
          usage: (payload && payload.usage) || { prompt: 0, completion: 0, total: 0 }
        };
      });
    }).catch(function (error) {
      if (error && error.code) throw error;
      throw fail('NETWORK_ERROR', '无法连接模型服务，请检查网络或 Base URL', 0);
    });
  }

  /* ---------------- 智能命题 ---------------- */
  function normalizePaperParams(body) {
    var subject = text(body.subject, 20) || '数学';
    var grade = text(body.grade, 20) || '初二';
    var topics = list(body.topics);
    if (!topics.length) throw fail('INVALID_REQUEST', '请填写至少一个知识点', 400);
    var count = Math.round(Number(body.count) || 6);
    if (!Number.isFinite(count) || count < 1 || count > 30) {
      throw fail('INVALID_REQUEST', '题量需为 1 — 30 的整数', 400);
    }
    var types = (Array.isArray(body.types) ? body.types : list(body.types))
      .map(function (item) { return TYPE_ALIASES[String(item || '').toLowerCase()] || TYPE_ALIASES[item]; })
      .filter(Boolean);
    if (!types.length) types = ['single'];
    return {
      subject: subject,
      grade: grade,
      topics: topics,
      count: count,
      difficulty: text(body.difficulty, 10) || '中等',
      types: types.filter(function (item, index) { return types.indexOf(item) === index; }),
      requirements: text(body.requirements, 300)
    };
  }

  function buildPaperMessages(input) {
    var typeList = input.types.map(function (type) { return type + '（' + TYPE_LABELS[type] + '）'; }).join('、');
    var system = [
      '你是一名经验丰富的中文命题教师，负责按照要求生成结构化试卷。',
      '你必须只输出一个合法 JSON 对象，不要输出 Markdown 代码块、注释或任何解释性文字。'
    ].join('\n');
    var user = [
      '请生成一套试卷。',
      '学科：' + input.subject,
      '年级/学段：' + input.grade,
      '知识点：' + input.topics.join('、'),
      '题量：共 ' + input.count + ' 道',
      '难度：' + input.difficulty,
      '题型范围：' + typeList,
      '补充要求：' + (input.requirements || '无'),
      '',
      '只输出如下结构的 JSON：',
      '{"title":"试卷标题","totalScore":100,"questions":[{"id":"q1","type":"single","stem":"题干","options":["A. 选项一","B. 选项二","C. 选项三","D. 选项四"],"answer":"A","analysis":"解析","knowledge":"对应知识点","score":5}]}',
      '',
      '要求：',
      '1. type 只能是 "single"（单选）、"fill"（填空）、"short"（简答）之一，且必须落在给定题型范围内。',
      '2. 单选题必须给出不少于 2 个 options，answer 为正确选项字母；填空题与简答题的 options 为空数组。',
      '3. answer 必须明确、可直接判分；填空题答案尽量简短，多个可接受答案用 / 分隔。',
      '4. 每题都必须包含 analysis（解析）、knowledge（知识点）和 score（正整数分值）。',
      '5. 题目数量必须正好是 ' + input.count + ' 道，id 依次为 q1、q2……。',
      '6. 所有题目 score 之和必须等于 totalScore，totalScore 为 100。'
    ].join('\n');
    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
  }

  function normalizeOptions(value) {
    if (Array.isArray(value)) {
      return value.map(function (item) { return text(item, 300); }).filter(Boolean).slice(0, 8);
    }
    if (value && typeof value === 'object') {
      return Object.keys(value).map(function (key) {
        return key + '. ' + text(value[key], 300);
      }).filter(function (item) { return item.length > 2; }).slice(0, 8);
    }
    return [];
  }

  function normalizeQuestion(raw, index, input) {
    if (!raw || typeof raw !== 'object') throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 题结构不合法', 502);
    var type = TYPE_ALIASES[String(raw.type == null ? '' : raw.type).trim().toLowerCase()] || TYPE_ALIASES[raw.type];
    if (!type || input.types.indexOf(type) < 0) throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 题题型不合法', 502);
    var stem = text(raw.stem, 2000);
    if (!stem) throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 题缺少题干', 502);
    var options = type === 'single' ? normalizeOptions(raw.options) : [];
    if (type === 'single' && options.length < 2) throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 道单选题选项不足', 502);
    var answer = text(raw.answer, 500);
    if (!answer) throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 题缺少答案', 502);
    var score = Number(raw.score);
    if (!Number.isFinite(score) || score <= 0 || score > 100) throw fail('AI_BAD_OUTPUT', '第 ' + (index + 1) + ' 题分值不合法', 502);
    return {
      id: text(raw.id, 20) || 'q' + (index + 1),
      type: type,
      stem: stem,
      options: options,
      answer: answer,
      analysis: text(raw.analysis, 2000),
      knowledge: text(raw.knowledge, 50) || input.topics[0],
      score: scoreRound(score)
    };
  }

  function normalizePaper(data, input) {
    if (!data || typeof data !== 'object') throw fail('AI_BAD_OUTPUT', '模型未返回试卷对象', 502);
    var questionsRaw = data.questions;
    if (!Array.isArray(questionsRaw) || questionsRaw.length !== input.count) {
      var actual = Array.isArray(questionsRaw) ? questionsRaw.length : 0;
      throw fail('AI_BAD_OUTPUT', '模型返回题目数量不符（期望 ' + input.count + ' 道，实际 ' + actual + ' 道）', 502);
    }
    var questions = questionsRaw.map(function (raw, index) { return normalizeQuestion(raw, index, input); });
    var totalScore = scoreRound(questions.reduce(function (sum, question) { return sum + question.score; }, 0));
    if (totalScore <= 0) throw fail('AI_BAD_OUTPUT', '试卷总分为 0', 502);
    return {
      title: text(data.title, 80) || (input.grade + input.subject + '智能试卷'),
      totalScore: totalScore,
      subject: input.subject,
      grade: input.grade,
      difficulty: input.difficulty,
      topics: input.topics,
      questions: questions,
      createdAt: nowIso()
    };
  }

  /* 模型不可用时的本地样卷：保证演示流程不中断 */
  function localPaper(input) {
    var base = Math.floor(100 / input.count);
    var rest = 100 - base * input.count;
    var options = ['A. 与知识点直接相关的正确表述', 'B. 混淆概念的干扰项', 'C. 常见计算或条件错误', 'D. 与题目无关的表述'];
    var questions = [];
    for (var i = 0; i < input.count; i += 1) {
      var type = input.types[i % input.types.length];
      var topic = input.topics[i % input.topics.length];
      var score = base + (i < rest ? 1 : 0);
      questions.push({
        id: 'q' + (i + 1),
        type: type,
        stem: type === 'single'
          ? '关于「' + topic + '」，下列说法正确的是（　）'
          : type === 'fill'
            ? '请补全「' + topic + '」中的关键结论：________。'
            : '结合所学内容，简述「' + topic + '」的适用条件，并说明理由。',
        options: type === 'single' ? options.slice() : [],
        answer: type === 'single' ? 'A' : type === 'fill' ? '关键结论' : '说明适用条件并结合实例作答',
        analysis: '本题考查' + topic + '的核心概念，属于' + input.difficulty + '难度。',
        knowledge: topic,
        score: score
      });
    }
    return {
      title: input.grade + input.subject + '·' + input.difficulty + '样卷（本地演示）',
      totalScore: questions.reduce(function (sum, question) { return sum + question.score; }, 0),
      subject: input.subject,
      grade: input.grade,
      difficulty: input.difficulty,
      topics: input.topics,
      questions: questions,
      createdAt: nowIso()
    };
  }

  function generatePaper(body) {
    var input = normalizePaperParams(body);
    var messages = buildPaperMessages(input);
    var attempt = 0;
    var lastError = null;

    function run() {
      attempt += 1;
      var payload = attempt === 1 ? messages : messages.concat([{
        role: 'user',
        content: '上一次输出未通过 JSON 结构校验。请严格按结构重新输出，只输出一个 JSON 对象，不要 Markdown 代码块。'
      }]);
      return chatJson({ messages: payload, temperature: 0.6 }).then(function (result) {
        var paper = normalizePaper(result.data, input);
        var meta = { model: result.model, latency: result.latency, usage: result.usage };
        var id = newId('paper');
        historyPush('paper', {
          id: id,
          type: 'paper',
          title: paper.title,
          subject: paper.subject,
          grade: paper.grade,
          questionCount: paper.questions.length,
          totalScore: paper.totalScore,
          ownerName: '演示教师',
          createdAt: nowIso(),
          model: meta.model,
          latency: meta.latency,
          usage: meta.usage,
          paper: paper
        });
        return { paper: paper, paperId: id, meta: meta };
      }).catch(function (error) {
        lastError = error;
        if (attempt < 2 && error.code !== 'AI_NOT_CONFIGURED') return run();
        var paper = localPaper(input);
        var fallbackMeta = {
          model: '本地演示题库',
          latency: 0,
          usage: { prompt: 0, completion: 0, total: 0 },
          fallback: true,
          fallbackReason: (lastError && lastError.message) || '模型暂不可用'
        };
        var fallbackId = newId('paper');
        historyPush('paper', {
          id: fallbackId,
          type: 'paper',
          title: paper.title,
          subject: paper.subject,
          grade: paper.grade,
          questionCount: paper.questions.length,
          totalScore: paper.totalScore,
          ownerName: '演示教师',
          createdAt: nowIso(),
          model: fallbackMeta.model,
          latency: 0,
          usage: fallbackMeta.usage,
          paper: paper
        });
        return { paper: paper, paperId: fallbackId, meta: fallbackMeta };
      });
    }

    return run();
  }

  /* ---------------- 智能批改 ---------------- */
  function resolvePaper(body) {
    if (body && body.paper && Array.isArray(body.paper.questions) && body.paper.questions.length) {
      return body.paper;
    }
    var id = body && (body.paperId || body.id);
    if (!id) return null;
    var found = historyGet('paper').filter(function (item) { return item.id === id; })[0];
    if (!found) return null;
    return Object.assign({}, found.paper, { id: found.id });
  }

  function letterOf(value) {
    var match = String(value == null ? '' : value).toUpperCase().match(/[A-H]/);
    return match ? match[0] : '';
  }

  function normalizeAnswer(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[\s，。、；;：:,.!?！？“”"'（）()【】\[\]]/g, '');
  }

  function isObjectiveCorrect(question, answer) {
    var given = String(answer == null ? '' : answer).trim();
    if (!given) return false;
    if (question.type === 'single') {
      var pick = letterOf(given);
      var expected = letterOf(question.answer);
      if (pick && expected) return pick === expected;
      return normalizeAnswer(given) === normalizeAnswer(question.answer);
    }
    var accepted = String(question.answer || '').split('/').map(normalizeAnswer).filter(Boolean);
    var mine = normalizeAnswer(given);
    if (!mine) return false;
    return accepted.some(function (item) { return item === mine || (item.length > 1 && mine.indexOf(item) >= 0); });
  }

  function scoreShortLocally(question, answer) {
    var mine = normalizeAnswer(answer);
    if (!mine) return { score: 0, reason: '未作答', comment: '标准答案：' + question.answer };
    var reference = normalizeAnswer(question.answer);
    var hits = 0;
    for (var i = 0; i < reference.length; i += 1) {
      if (mine.indexOf(reference[i]) >= 0) hits += 1;
    }
    var ratio = reference.length ? Math.min(1, (hits / reference.length) * 0.7 + (mine.length >= reference.length * 0.6 ? 0.3 : 0.15)) : 0.5;
    var score = scoreRound(Math.max(0, Math.min(question.score, question.score * ratio)));
    return {
      score: score,
      reason: '本地要点预评分（覆盖约 ' + Math.round(ratio * 100) + '%）',
      comment: '未接入大模型，建议教师复核表述与步骤'
    };
  }

  function gradeShortWithModel(student, shorts) {
    if (!shorts.length) return Promise.resolve({ items: new Map(), meta: null });
    var config = settings();
    if (!config.apiKey) {
      return Promise.resolve({
        items: new Map(shorts.map(function (question) {
          return [question.id, scoreShortLocally(question, student.answers[question.id] || '')];
        })),
        meta: null,
        fallback: true,
        error: fail('AI_NOT_CONFIGURED', '未配置模型，主观题使用本地预评分', 400)
      });
    }

    var payload = shorts.map(function (question) {
      return {
        qid: question.id,
        stem: question.stem,
        reference: question.answer,
        answer: String(student.answers[question.id] || '').slice(0, 1500),
        max: question.score
      };
    });
    var messages = [
      {
        role: 'system',
        content: '你是严谨的中文阅卷教师。按评分要点给分，只输出一个 JSON 对象，不要 Markdown 或解释。'
      },
      {
        role: 'user',
        content: '请批改以下简答题，逐题给分（0 到满分之间，可为小数）。\n' + JSON.stringify(payload) +
          '\n\n只输出：{"items":[{"qid":"q1","score":8,"reason":"给分依据","comment":"改进建议"}]}'
      }
    ];

    return chatJson({ messages: messages, temperature: 0.2 }).then(function (result) {
      var items = Array.isArray(result.data && result.data.items) ? result.data.items : [];
      var map = new Map();
      shorts.forEach(function (question) {
        var hit = items.filter(function (item) { return String(item.qid) === String(question.id); })[0];
        var score = hit ? Number(hit.score) : NaN;
        if (!Number.isFinite(score)) {
          score = scoreShortLocally(question, student.answers[question.id] || '').score;
        }
        map.set(question.id, {
          score: scoreRound(Math.max(0, Math.min(question.score, score))),
          reason: text(hit && hit.reason, 400) || '模型未给出给分依据',
          comment: text(hit && hit.comment, 400)
        });
      });
      return { items: map, meta: { model: result.model, latency: result.latency, usage: result.usage } };
    }).catch(function (error) {
      return {
        items: new Map(shorts.map(function (question) {
          return [question.id, scoreShortLocally(question, student.answers[question.id] || '')];
        })),
        meta: null,
        fallback: true,
        error: error
      };
    });
  }

  function buildSummary(results, questions) {
    var average = results.length
      ? scoreRound(results.reduce(function (sum, item) { return sum + item.total; }, 0) / results.length)
      : 0;
    var bands = ['0-59', '60-69', '70-79', '80-89', '90-100'];
    var distribution = bands.map(function (range) { return { range: range, count: 0 }; });
    results.forEach(function (item) {
      var percent = item.max > 0 ? (item.total / item.max) * 100 : 0;
      var index = percent < 60 ? 0 : percent < 70 ? 1 : percent < 80 ? 2 : percent < 90 ? 3 : 4;
      distribution[index].count += 1;
    });

    var questionAccuracy = questions.map(function (question) {
      var entries = results.map(function (item) {
        return item.items.filter(function (entry) { return entry.qid === question.id; })[0];
      }).filter(Boolean);
      var earned = entries.reduce(function (sum, entry) { return sum + entry.score; }, 0);
      var possible = entries.reduce(function (sum, entry) { return sum + entry.max; }, 0);
      var full = entries.filter(function (entry) { return entry.max > 0 && entry.score >= entry.max; }).length;
      return {
        qid: question.id,
        type: question.type,
        knowledge: question.knowledge,
        accuracy: possible ? scoreRound((earned / possible) * 100) : 0,
        correctRate: question.type === 'short' || !entries.length ? null : scoreRound((full / entries.length) * 100)
      };
    });

    var groups = {};
    questions.forEach(function (question) {
      var knowledge = question.knowledge || '未标注';
      if (!groups[knowledge]) groups[knowledge] = { knowledge: knowledge, earned: 0, possible: 0, questionCount: 0 };
      groups[knowledge].questionCount += 1;
      results.forEach(function (item) {
        var entry = item.items.filter(function (candidate) { return candidate.qid === question.id; })[0];
        if (!entry) return;
        groups[knowledge].earned += entry.score;
        groups[knowledge].possible += entry.max;
      });
    });

    return {
      average: average,
      distribution: distribution,
      questionAccuracy: questionAccuracy,
      knowledgeMastery: Object.keys(groups).map(function (key) {
        var group = groups[key];
        return {
          knowledge: group.knowledge,
          mastery: group.possible ? scoreRound((group.earned / group.possible) * 100) : 0,
          questionCount: group.questionCount
        };
      })
    };
  }

  function gradeAnswers(body) {
    var paper = resolvePaper(body);
    if (!paper) return Promise.reject(fail('INVALID_REQUEST', '没有找到对应试卷，请先在智能命题中生成一套试卷', 400));
    var questions = Array.isArray(paper.questions) ? paper.questions : [];
    if (!questions.length) return Promise.reject(fail('INVALID_REQUEST', '试卷没有题目，无法批改', 400));
    var students = Array.isArray(body.students) ? body.students : [];
    if (!students.length) return Promise.reject(fail('INVALID_REQUEST', '请至少提供一份学生答案', 400));
    if (students.length > 50) return Promise.reject(fail('INVALID_REQUEST', '单次批改最多支持 50 名学生', 400));

    var normalized = students.map(function (raw, index) {
      var answers = raw && raw.answers && typeof raw.answers === 'object' ? raw.answers : {};
      return { name: text(raw && raw.name, 24) || '学生' + (index + 1), answers: answers };
    });
    var shorts = questions.filter(function (question) { return question.type === 'short'; });
    var startedAt = Date.now();

    return Promise.all(normalized.map(function (student) {
      return gradeShortWithModel(student, shorts).then(function (graded) {
        return { student: student, graded: graded };
      });
    })).then(function (gradedList) {
      var warnings = [];
      var model = '';
      var usage = { prompt: 0, completion: 0, total: 0 };
      var fallback = false;

      var maxTotal = scoreRound(questions.reduce(function (sum, question) { return sum + question.score; }, 0));
      var results = gradedList.map(function (entry) {
        var subjective = entry.graded.items;
        if (entry.graded.meta) {
          model = entry.graded.meta.model || model;
          usage.prompt += entry.graded.meta.usage && entry.graded.meta.usage.prompt || 0;
          usage.completion += entry.graded.meta.usage && entry.graded.meta.usage.completion || 0;
          usage.total += entry.graded.meta.usage && entry.graded.meta.usage.total || 0;
        }
        if (entry.graded.fallback) fallback = true;
        if (entry.graded.error) warnings.push(entry.graded.error.message);

        var items = questions.map(function (question) {
          if (question.type === 'short') {
            var hit = subjective.get(question.id) || { score: 0, reason: '未完成批改', comment: '请教师复核' };
            return {
              qid: question.id,
              type: question.type,
              knowledge: question.knowledge,
              score: hit.score,
              max: question.score,
              reason: hit.reason,
              comment: hit.comment
            };
          }
          var answer = entry.student.answers[question.id] || '';
          var correct = isObjectiveCorrect(question, answer);
          return {
            qid: question.id,
            type: question.type,
            knowledge: question.knowledge,
            score: correct ? question.score : 0,
            max: question.score,
            reason: correct ? '答案正确' : answer ? '答案与标准答案不一致' : '未作答',
            comment: correct ? '' : '标准答案：' + question.answer
          };
        });

        var total = scoreRound(items.reduce(function (sum, item) { return sum + item.score; }, 0));
        var weakPoints = [];
        items.forEach(function (item) {
          if (item.max > 0 && item.score / item.max < 0.6 && item.knowledge && weakPoints.indexOf(item.knowledge) < 0) {
            weakPoints.push(item.knowledge);
          }
        });
        return { name: entry.student.name, total: total, max: maxTotal, items: items, weakPoints: weakPoints };
      });

      var summary = buildSummary(results, questions);
      var meta = {
        model: model || (fallback ? '本地预评分' : '未调用模型'),
        latency: Date.now() - startedAt,
        usage: usage
      };
      if (warnings.length) {
        meta.warning = warnings[0] + (shorts.length
          ? (fallback ? '；主观题已用本地要点预评分，客观题按标准答案判分' : '；主观题按模型给分，客观题按标准答案判分')
          : '');
      }

      var gradingId = newId('grading');
      historyPush('grading', {
        id: gradingId,
        type: 'grading',
        paperId: paper.id || body.paperId || null,
        paperTitle: paper.title || '',
        studentCount: results.length,
        average: summary.average,
        ownerName: '演示教师',
        createdAt: nowIso(),
        model: meta.model,
        latency: meta.latency,
        warning: meta.warning || null,
        results: results,
        summary: summary
      });

      return {
        results: results,
        summary: summary,
        meta: meta,
        gradingId: gradingId,
        paperId: paper.id || body.paperId || null,
        paperTitle: paper.title || ''
      };
    });
  }

  /* ---------------- 口语测评 ---------------- */
  function normalizeSpeakingResult(data) {
    var scores = data && data.scores && typeof data.scores === 'object' ? data.scores : data;
    var comments = data && data.comments && typeof data.comments === 'object' ? data.comments : {};
    var raw = SPEAKING_DIMENSIONS.map(function (dimension) { return Number(scores && scores[dimension.key]); });
    if (!raw.every(function (value) { return Number.isFinite(value); })) {
      throw fail('AI_BAD_OUTPUT', '模型未返回完整的四维评分', 502);
    }
    var hundred = raw.some(function (value) { return value > 25; }) &&
      raw.every(function (value) { return value <= 100; });
    var normalized = raw.map(function (value) {
      var scaled = hundred ? value / 4 : value;
      return Math.max(0, Math.min(25, Math.round(scaled * 10) / 10));
    });
    var dimensions = SPEAKING_DIMENSIONS.map(function (dimension, index) {
      return {
        key: dimension.key,
        label: dimension.label,
        score: normalized[index],
        max: 25,
        comment: text(comments && comments[dimension.key], 300)
      };
    });
    return {
      total: scoreRound(normalized.reduce(function (sum, value) { return sum + value; }, 0)),
      max: 100,
      dimensions: dimensions,
      comment: text((data && data.comment) || (data && data.overall), 500) || '整体表现已达到本次测评要求，请结合逐维点评继续练习。',
      reference: text((data && data.reference) || (data && data.referenceSentence), 300)
    };
  }

  function scoreSpeakingLocally(transcript) {
    var words = String(transcript || '').match(/[a-zA-Z']+/g) || [];
    var unique = {};
    words.forEach(function (word) { unique[word.toLowerCase()] = true; });
    var diversity = words.length ? Object.keys(unique).length / words.length : 0;
    var clamp = function (value) { return Math.max(12, Math.min(25, Math.round(value))); };
    var base = clamp(13 + Math.min(9, words.length / 4));
    var dims = [
      clamp(base + (words.length > 18 ? 2 : 0)),
      clamp(base + diversity * 4 - 1),
      clamp(base + (words.length > 25 ? 1 : -1)),
      clamp(base)
    ];
    return {
      total: scoreRound(dims.reduce(function (sum, value) { return sum + value; }, 0)),
      max: 100,
      dimensions: SPEAKING_DIMENSIONS.map(function (dimension, index) {
        return {
          key: dimension.key,
          label: dimension.label,
          score: dims[index],
          max: 25,
          comment: '本地演示评分：共 ' + words.length + ' 个词，词汇多样度 ' + Math.round(diversity * 100) + '%'
        };
      }),
      comment: '未接入大模型，本次为本地规则演示评分，建议教师复核。',
      reference: '可以尝试补充连接词，并用完整句子表达观点。'
    };
  }

  function scoreSpeaking(body) {
    var prompt = text(body && body.prompt, 300);
    if (!prompt) return Promise.reject(fail('INVALID_REQUEST', '缺少口语题目', 400));
    var transcript = text(body && body.transcript, 3000) || text(window.__zksTranscript, 3000);
    if (!transcript) {
      return Promise.reject(fail(
        'AI_ASR_UNAVAILABLE',
        '本次录音未取得可评分的文本。请允许浏览器实时转写后重录，或把刚才朗读的内容填到下方文本框再提交',
        400
      ));
    }

    var messages = [
      { role: 'system', content: '你是专业的英语口语测评考官。请只输出一个 JSON 对象，不要输出 Markdown 或额外说明。' },
      {
        role: 'user',
        content: '请根据题目对学生的英语口语转写进行四维评分，每维 0-25 分（内容完整度、语言准确性、流利度、发音可懂度）。\n' +
          '题目：' + prompt + '\n学生作答转写：' + transcript + '\n\n' +
          '只输出 JSON：{"scores":{"content":0,"accuracy":0,"fluency":0,"pronunciation":0},' +
          '"comments":{"content":"点评","accuracy":"点评","fluency":"点评","pronunciation":"点评"},' +
          '"reference":"参考改进句"}'
      }
    ];

    var startedAt = Date.now();
    return chatJson({ messages: messages, temperature: 0.3 }).then(function (result) {
      return {
        result: normalizeSpeakingResult(result.data),
        model: result.model,
        latency: result.latency,
        usage: result.usage,
        fallback: false,
        warning: null,
        source: 'text'
      };
    }).catch(function (error) {
      return {
        result: scoreSpeakingLocally(transcript),
        model: '本地演示评分',
        latency: Date.now() - startedAt,
        usage: { prompt: 0, completion: 0, total: 0 },
        fallback: true,
        warning: '未接入大模型（' + (error.message || '服务不可用') + '），已使用本地演示评分，建议教师复核。',
        source: 'local'
      };
    }).then(function (graded) {
      var id = newId('speaking');
      historyPush('speaking', {
        id: id,
        type: 'speaking',
        prompt: prompt,
        transcript: transcript,
        transcriptSource: 'text',
        total: graded.result.total,
        ownerName: '演示教师',
        createdAt: nowIso(),
        model: graded.model,
        latency: graded.latency,
        result: graded.result
      });
      return {
        result: graded.result,
        transcript: transcript,
        transcriptSource: graded.source === 'local' ? 'text' : 'text',
        speakingId: id,
        meta: {
          model: graded.model,
          latency: graded.latency,
          usage: graded.usage,
          asr: null,
          fallback: graded.fallback,
          warning: graded.warning
        }
      };
    });
  }

  /* ---------------- 路由 ---------------- */
  function readBody(init) {
    var body = init && init.body;
    if (body == null) return Promise.resolve({});
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var form = {};
      body.forEach(function (value, key) {
        if (typeof value === 'string') form[key] = value;
        else if (value && typeof value === 'object') form[key] = { name: value.name || '', size: value.size || 0 };
      });
      return Promise.resolve(form);
    }
    if (typeof body === 'string') {
      try {
        return Promise.resolve(JSON.parse(body));
      } catch (error) {
        return Promise.resolve({});
      }
    }
    if (body instanceof URLSearchParams) {
      var params = {};
      body.forEach(function (value, key) { params[key] = value; });
      return Promise.resolve(params);
    }
    return Promise.resolve({});
  }

  function handle(path, method, init) {
    var url = path.split('?')[0];
    var query = {};
    path.split('?')[1] && path.split('?')[1].split('&').forEach(function (pair) {
      var parts = pair.split('=');
      query[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1] || '');
    });

    if (url === '/api/ai/status') {
      var config = settings();
      return Promise.resolve(ok({
        configured: !!config.apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
        maskedKey: maskKey(config.apiKey),
        asrMode: config.asrMode,
        searchProvider: config.searchProvider,
        searchConfigured: false,
        searchMaskedKey: '',
        calls: Number(readJson(CALLS_KEY, 0)) || 0,
        browserBridge: true
      }));
    }

    if (url === '/api/ai/settings' && (method === 'PUT' || method === 'POST')) {
      return readBody(init).then(function (body) {
        var patch = {};
        ['baseUrl', 'model', 'asrMode', 'searchProvider', 'searchApiKey'].forEach(function (key) {
          if (body[key]) patch[key] = body[key];
        });
        if (body.apiKey) patch.apiKey = String(body.apiKey).trim();
        var next = saveSettings(patch);
        return ok({
          settings: {
            configured: !!next.apiKey,
            baseUrl: next.baseUrl,
            model: next.model,
            maskedKey: maskKey(next.apiKey),
            asrMode: next.asrMode,
            searchProvider: next.searchProvider,
            searchConfigured: false
          }
        });
      });
    }

    if (url === '/api/ai/test') {
      var startedAt = Date.now();
      return chatJson({
        messages: [
          { role: 'system', content: '只输出 JSON。' },
          { role: 'user', content: '回复 {"reply":"ok"} 表示连通。' }
        ],
        temperature: 0
      }).then(function (result) {
        return ok({
          ok: true,
          latency: result.latency || Date.now() - startedAt,
          model: result.model,
          reply: (result.data && result.data.reply) || 'ok'
        });
      }).catch(function (error) {
        return bad(error.code || 'AI_ERROR', error.message || '连接失败', error.status || 500);
      });
    }

    if (url === '/api/ai/paper') {
      return readBody(init).then(generatePaper).then(ok).catch(function (error) {
        return bad(error.code || 'AI_ERROR', error.message || '生成失败', error.status || 500);
      });
    }

    if (url === '/api/ai/grade') {
      return readBody(init).then(gradeAnswers).then(ok).catch(function (error) {
        return bad(error.code || 'AI_ERROR', error.message || '批改失败', error.status || 500);
      });
    }

    if (url === '/api/ai/speaking') {
      return readBody(init).then(scoreSpeaking).then(ok).catch(function (error) {
        return bad(error.code || 'AI_ERROR', error.message || '评分失败', error.status || 500);
      });
    }

    if (url === '/api/ai/history') {
      var type = query.type || 'paper';
      var items = historyGet(type);
      if (type === 'grading') {
        items = items.map(function (item) {
          return Object.assign({}, item, { type: 'grading' });
        });
      }
      return Promise.resolve(ok({ items: items }));
    }

    if (url === '/api/ai/tts/voices') {
      return Promise.resolve(ok({ voices: [], defaultVoice: '', available: false }));
    }

    if (url === '/api/ai/tts') {
      return Promise.reject(fail('TTS_UNAVAILABLE', '静态演示站不提供在线语音合成，视频旁白在本地播放时由浏览器朗读', 503));
    }

    if (url === '/api/ai/video') {
      return Promise.reject(fail('AI_NOT_CONFIGURED', '教学视频请前往「AI 微课工坊」生成，链接见页面右下角入口', 400));
    }

    /* 其余业务接口（家长/商户/管理端）保持静态演示兜底，避免整页报错 */
    return Promise.resolve(ok({
      items: [],
      list: [],
      rows: [],
      sessions: [],
      transactions: [],
      merchants: [],
      alerts: [],
      users: [],
      stats: {},
      summary: {},
      staticDemo: true
    }));
  }

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var path = url.indexOf('http') === 0 ? url.replace(window.location.origin, '') : url;
    if (path.indexOf('/api/') !== 0) return nativeFetch(input, init);
    return handle(path, method, init).catch(function (error) {
      return bad(error.code || 'INTERNAL_ERROR', error.message || '请求失败', error.status || 500);
    });
  };

  /* ---------------- 口语录音实时转写增强 ---------------- */
  function setupSpeechRecognition() {
    var page = document.querySelector('[data-exam-speaking]');
    if (!page) return;
    var toggle = page.querySelector('[data-rec-toggle]');
    var transcriptInput = page.querySelector('[data-transcript]');
    var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!toggle || !transcriptInput || !Recognition) return;

    var recognizer = null;
    var baseText = '';

    function stop() {
      if (!recognizer) return;
      try { recognizer.onend = null; recognizer.stop(); } catch (error) { /* 忽略 */ }
      recognizer = null;
    }

    toggle.addEventListener('click', function () {
      if (recognizer) {
        stop();
        return;
      }
      baseText = String(transcriptInput.value || '').trim();
      var instance = new Recognition();
      instance.lang = 'en-US';
      instance.continuous = true;
      instance.interimResults = true;
      instance.onresult = function (event) {
        var chunk = '';
        for (var i = event.resultIndex; i < event.results.length; i += 1) {
          chunk += event.results[i][0].transcript;
        }
        var merged = (baseText ? baseText + ' ' : '') + chunk;
        transcriptInput.value = merged.slice(0, 3000);
        window.__zksTranscript = transcriptInput.value;
      };
      instance.onerror = function () { /* 静默失败，仍可手动输入 */ };
      instance.onend = function () {
        if (recognizer === instance) {
          try { instance.start(); } catch (error) { recognizer = null; }
        }
      };
      try {
        instance.start();
        recognizer = instance;
      } catch (error) {
        recognizer = null;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupSpeechRecognition);
  } else {
    setupSpeechRecognition();
  }

  window.ZksAi = {
    settings: settings,
    saveSettings: saveSettings,
    history: historyGet,
    model: DEFAULTS.model
  };
})();
