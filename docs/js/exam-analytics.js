/* AI 考试中心 · 学情分析。依赖 window.App 与 Chart.js */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-analytics]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var loading = main.querySelector('[data-analytics-loading]');
  var empty = main.querySelector('[data-analytics-empty]');
  var dashboard = main.querySelector('[data-analytics-dashboard]');

  var GRID = 'rgba(120, 180, 255, 0.12)';
  var TICK = '#9db4d8';

  function show(node, visible) {
    if (!node) return;
    node.classList.toggle('exam-hidden', !visible);
  }

  function round1(value) {
    var num = Number(value);
    if (!isFinite(num)) return 0;
    return Math.round(num * 10) / 10;
  }

  function dateLabel(value) {
    var date = new Date(value || 0);
    if (isNaN(date.getTime())) return '—';
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function shortLabel(value, max) {
    var text = String(value || '未标注');
    return text.length > max ? text.slice(0, max) + '…' : text;
  }

  /* ---------- 聚合 ---------- */
  function aggregateMastery(items) {
    var map = {};
    items.forEach(function (item) {
      var results = Array.isArray(item.results) ? item.results : [];
      results.forEach(function (student) {
        (student.items || []).forEach(function (entry) {
          var knowledge = entry.knowledge || '未标注';
          if (!map[knowledge]) map[knowledge] = { knowledge: knowledge, earned: 0, possible: 0 };
          map[knowledge].earned += Number(entry.score) || 0;
          map[knowledge].possible += Number(entry.max) || 0;
        });
      });
    });

    if (!Object.keys(map).length) {
      // 历史数据缺少 results 时退回 summary.knowledgeMastery。
      items.forEach(function (item) {
        (item.summary && item.summary.knowledgeMastery ? item.summary.knowledgeMastery : []).forEach(function (entry) {
          var knowledge = entry.knowledge || '未标注';
          if (!map[knowledge]) map[knowledge] = { knowledge: knowledge, earned: entry.mastery || 0, possible: 100 };
          else {
            map[knowledge].earned += entry.mastery || 0;
            map[knowledge].possible += 100;
          }
        });
      });
    }

    return Object.keys(map).map(function (key) {
      var entry = map[key];
      return {
        knowledge: entry.knowledge,
        mastery: entry.possible ? round1((entry.earned / entry.possible) * 100) : 0
      };
    }).sort(function (a, b) { return b.mastery - a.mastery; });
  }

  function aggregateDistribution(items) {
    var labels = ['0-59', '60-69', '70-79', '80-89', '90-100'];
    var counts = [0, 0, 0, 0, 0];
    items.forEach(function (item) {
      var dist = item.summary && Array.isArray(item.summary.distribution) ? item.summary.distribution : [];
      if (dist.length) {
        dist.forEach(function (band) {
          var index = labels.indexOf(band.range);
          if (index >= 0) counts[index] += Number(band.count) || 0;
        });
        return;
      }
      (item.results || []).forEach(function (student) {
        var max = Number(student.max) || 0;
        var percent = max > 0 ? ((Number(student.total) || 0) / max) * 100 : 0;
        var index = percent < 60 ? 0 : percent < 70 ? 1 : percent < 80 ? 2 : percent < 90 ? 3 : 4;
        counts[index] += 1;
      });
    });
    return { labels: labels, counts: counts };
  }

  function latestAccuracy(latest) {
    var list = latest && latest.summary && Array.isArray(latest.summary.questionAccuracy)
      ? latest.summary.questionAccuracy
      : [];
    if (list.length) {
      return list.map(function (entry) {
        return { label: entry.qid || '', knowledge: entry.knowledge || '', value: Number(entry.accuracy) || 0 };
      });
    }
    var computed = [];
    ((latest && latest.results) || []).forEach(function (student) {
      (student.items || []).forEach(function (entry, index) {
        if (!computed[index]) computed[index] = { label: entry.qid || 'q' + (index + 1), knowledge: entry.knowledge || '', earned: 0, possible: 0 };
        computed[index].earned += Number(entry.score) || 0;
        computed[index].possible += Number(entry.max) || 0;
      });
    });
    return computed.map(function (entry) {
      return {
        label: entry.label,
        knowledge: entry.knowledge,
        value: entry.possible ? round1((entry.earned / entry.possible) * 100) : 0
      };
    });
  }

  /* ---------- 图表 ---------- */
  function baseOptions(extra) {
    return Object.assign({
      responsive: true,
      maintainAspectRatio: false,
      animation: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 600 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(6, 16, 34, 0.94)',
          borderColor: 'rgba(120, 180, 255, 0.3)',
          borderWidth: 1,
          titleColor: '#eaf4ff',
          bodyColor: '#c4d8f2'
        }
      },
      scales: {
        x: { grid: { color: GRID }, ticks: { color: TICK, maxRotation: 0, autoSkip: true } },
        y: { grid: { color: GRID }, ticks: { color: TICK }, beginAtZero: true }
      }
    }, extra || {});
  }

  function renderCharts(items, mastery, distribution, accuracy) {
    if (!window.Chart) {
      App.toast('图表组件未加载，仅显示文字数据', 'warn');
      return;
    }

    Chart.defaults.color = TICK;
    Chart.defaults.font.family = '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif';

    var trendItems = items.slice().sort(function (a, b) {
      return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    });
    var trendCanvas = doc.getElementById('chart-trend');
    if (trendCanvas) {
      new Chart(trendCanvas, {
        type: 'line',
        data: {
          labels: trendItems.map(function (item) { return dateLabel(item.createdAt); }),
          datasets: [{
            label: '平均分',
            data: trendItems.map(function (item) {
              return round1((item.summary && item.summary.average) || 0);
            }),
            borderColor: '#4ce4ff',
            backgroundColor: 'rgba(76, 228, 255, 0.14)',
            pointBackgroundColor: '#a99bff',
            pointBorderColor: '#07122b',
            pointRadius: 4,
            borderWidth: 2,
            tension: 0.35,
            fill: true
          }]
        },
        options: baseOptions()
      });
    }

    var distCanvas = doc.getElementById('chart-distribution');
    if (distCanvas) {
      new Chart(distCanvas, {
        type: 'bar',
        data: {
          labels: distribution.labels,
          datasets: [{
            label: '人数',
            data: distribution.counts,
            backgroundColor: [
              'rgba(255, 122, 144, 0.8)',
              'rgba(255, 200, 97, 0.8)',
              'rgba(139, 124, 255, 0.8)',
              'rgba(76, 228, 255, 0.8)',
              'rgba(46, 230, 168, 0.85)'
            ],
            borderRadius: 6,
            maxBarThickness: 46
          }]
        },
        options: baseOptions()
      });
    }

    var accuracyCanvas = doc.getElementById('chart-accuracy');
    if (accuracyCanvas) {
      new Chart(accuracyCanvas, {
        type: 'bar',
        data: {
          labels: accuracy.map(function (entry) { return entry.label; }),
          datasets: [{
            label: '得分率',
            data: accuracy.map(function (entry) { return entry.value; }),
            backgroundColor: 'rgba(76, 228, 255, 0.7)',
            hoverBackgroundColor: 'rgba(76, 228, 255, 0.95)',
            borderRadius: 6,
            maxBarThickness: 34
          }]
        },
        options: baseOptions({
          scales: {
            x: { grid: { color: GRID }, ticks: { color: TICK, maxRotation: 0, autoSkip: true } },
            y: { grid: { color: GRID }, ticks: { color: TICK }, beginAtZero: true, max: 100 }
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: 'rgba(6, 16, 34, 0.94)',
              borderColor: 'rgba(120, 180, 255, 0.3)',
              borderWidth: 1,
              titleColor: '#eaf4ff',
              bodyColor: '#c4d8f2',
              callbacks: {
                afterLabel: function (context) {
                  var entry = accuracy[context.dataIndex];
                  return entry && entry.knowledge ? '知识点：' + entry.knowledge : '';
                }
              }
            }
          }
        })
      });
    }

    var masteryCanvas = doc.getElementById('chart-mastery');
    if (masteryCanvas) {
      var top = mastery.slice(0, 8);
      var labels = top.map(function (entry) { return shortLabel(entry.knowledge, 8); });
      var radar = new Chart(masteryCanvas, {
        type: 'radar',
        data: {
          labels: labels.length ? labels : ['暂无数据'],
          datasets: [{
            label: '掌握度',
            data: labels.length ? top.map(function (entry) { return entry.mastery; }) : [0],
            borderColor: '#a99bff',
            backgroundColor: 'rgba(139, 124, 255, 0.22)',
            pointBackgroundColor: '#4ce4ff',
            pointBorderColor: '#07122b',
            borderWidth: 2,
            pointRadius: 3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 600 },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: 'rgba(6, 16, 34, 0.94)',
              borderColor: 'rgba(120, 180, 255, 0.3)',
              borderWidth: 1,
              titleColor: '#eaf4ff',
              bodyColor: '#c4d8f2',
              callbacks: {
                title: function (context) {
                  var index = context[0] ? context[0].dataIndex : 0;
                  return top[index] ? top[index].knowledge : '';
                }
              }
            }
          },
          scales: {
            r: {
              beginAtZero: true,
              max: 100,
              angleLines: { color: GRID },
              grid: { color: GRID },
              pointLabels: { color: TICK, font: { size: 11 } },
              ticks: {
                color: TICK,
                backdropColor: 'transparent',
                stepSize: 25
              }
            }
          }
        }
      });
      return radar;
    }
    return null;
  }

  /* ---------- 渲染 ---------- */
  function render(items) {
    var latest = items[0];
    var gradings = items.length;
    var students = items.reduce(function (sum, item) { return sum + (Number(item.studentCount) || 0); }, 0);
    var average = latest && latest.summary ? Number(latest.summary.average) || 0 : 0;

    var mastery = aggregateMastery(items);
    var distribution = aggregateDistribution(items);
    var accuracy = latestAccuracy(latest);
    var weak = mastery.filter(function (entry) { return entry.mastery < 60; })
      .sort(function (a, b) { return a.mastery - b.mastery; });

    var setKpi = function (key, text) {
      var node = main.querySelector('[data-kpi="' + key + '"]');
      if (node) node.innerHTML = text;
    };
    setKpi('gradings', gradings + '<small> 场</small>');
    setKpi('average', round1(average) + '<small> 分</small>');
    setKpi('students', students + '<small> 人</small>');

    var weakNode = main.querySelector('[data-kpi="weak"]');
    var weakNote = main.querySelector('[data-kpi="weak-note"]');
    if (weakNode) weakNode.textContent = weak.length ? weak[0].knowledge : '暂无明显薄弱点';
    if (weakNote) {
      weakNote.textContent = weak.length
        ? '掌握度 ' + weak[0].mastery + '% · 共 ' + weak.length + ' 个待关注'
        : '所有知识点掌握度均高于 60%';
    }

    var weakList = main.querySelector('[data-weak-list]');
    if (weakList) {
      weakList.innerHTML = weak.length
        ? weak.map(function (entry) {
            return '<li>' + esc(entry.knowledge) + ' · ' + esc(entry.mastery) + '%</li>';
          }).join('')
        : '<li style="border-color:rgba(46,230,168,.36);background:rgba(7,48,35,.4);color:#8bf0c6">暂无低于 60% 的知识点</li>';
    }

    var tbody = main.querySelector('[data-history-body]');
    if (tbody) {
      tbody.innerHTML = items.map(function (item) {
        return '<tr>' +
          '<td>' + esc(item.paperTitle || '未命名试卷') + '</td>' +
          '<td>' + esc(item.studentCount || 0) + '</td>' +
          '<td>' + esc(round1((item.summary && item.summary.average) || 0)) + '</td>' +
          '<td>' + esc(item.model || '—') + '</td>' +
          '<td>' + esc(App.formatTime(item.createdAt)) + '</td>' +
        '</tr>';
      }).join('');
    }

    renderCharts(items, mastery, distribution, accuracy);
  }

  App.api('/api/ai/history?type=grading').then(function (data) {
    var items = (data && data.items) || [];
    show(loading, false);
    if (!items.length) {
      show(empty, true);
      show(dashboard, false);
      return;
    }
    show(empty, false);
    show(dashboard, true);
    render(items);
  }).catch(function (error) {
    show(loading, false);
    show(empty, true);
    if (window.App) App.toast(error.message || '学情数据加载失败', 'error');
  });
})();
