/* AI 考试中心 · 教学演示视频：分镜生成、Canvas 播放、MP4 导出。依赖 window.App */
(function () {
  'use strict';

  var main = document.querySelector('[data-exam-video]');
  if (!main) return;

  var App = window.App || {};
  var esc = App.escapeHtml ? App.escapeHtml : function (value) { return String(value == null ? '' : value); };
  var api = App.api || function (url, options) {
    return fetch(url, Object.assign({ headers: { 'content-type': 'application/json' } }, options || {})).then(function (res) {
      return res.json().then(function (body) {
        if (!body || body.ok !== true) throw new Error((body && body.error && body.error.message) || '请求失败');
        return body.data;
      });
    });
  };

  var W = 1280;
  var H = 720;
  var FPS = 30;

  var canvas = main.querySelector('[data-video-canvas]');
  var ctx = canvas.getContext('2d');
  var emptyBox = main.querySelector('[data-video-empty]');
  var stateTag = main.querySelector('[data-video-state]');
  var metaTag = main.querySelector('[data-video-meta]');
  var hintNode = main.querySelector('[data-video-hint]');
  var promptInput = main.querySelector('[data-video-prompt]');
  var submitBtn = main.querySelector('[data-video-submit]');
  var playBtn = main.querySelector('[data-video-play]');
  var playIcon = main.querySelector('[data-video-play-icon]');
  var prevBtn = main.querySelector('[data-video-prev]');
  var nextBtn = main.querySelector('[data-video-next]');
  var seekInput = main.querySelector('[data-video-seek]');
  var timeLabel = main.querySelector('[data-video-time]');
  var subtitleInput = main.querySelector('[data-video-subtitle]');
  var speechInput = main.querySelector('[data-video-speech]');
  var speedSelect = main.querySelector('[data-video-speed]');
  var voiceSelect = main.querySelector('[data-video-voice]');
  var exportBtn = main.querySelector('[data-video-export]');
  var exportHint = main.querySelector('[data-video-export-hint]');
  var scenesBox = main.querySelector('[data-video-scenes]');
  var historyBox = main.querySelector('[data-video-history]');
  var historyCount = main.querySelector('[data-video-history-count]');

  var script = null;
  var time = 0;
  var playing = false;
  var rafId = 0;
  var lastTick = 0;
  var exporting = false;
  var spokenScene = -1;
  var pending = false;
  var paperId = '';
  var currentVideoId = '';
  var playbackRate = 1.25;

  var SUBJECT_COLORS = {
    数学: '#3ddcff', 物理: '#8b7cff', 化学: '#5df0bd', 英语: '#ffc46b',
    语文: '#ff8fa3', 生物: '#9de36b', 历史: '#ffb36b', 地理: '#6bd5e3'
  };

  function fmt(seconds) {
    var value = Math.max(0, Math.round(Number(seconds) || 0));
    var m = Math.floor(value / 60);
    var s = value % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function totalDuration() {
    if (!script || !Array.isArray(script.scenes)) return 0;
    return script.scenes.reduce(function (sum, scene) { return sum + (Number(scene.duration) || 0); }, 0);
  }

  function sceneStart(index) {
    var start = 0;
    for (var i = 0; i < index; i += 1) start += Number(script.scenes[i].duration) || 0;
    return start;
  }

  function locate(value) {
    if (!script || !script.scenes.length) return { index: 0, local: 0 };
    var rest = Math.max(0, Math.min(value, totalDuration() - 0.001));
    for (var i = 0; i < script.scenes.length; i += 1) {
      var duration = Number(script.scenes[i].duration) || 0;
      if (rest < duration || i === script.scenes.length - 1) {
        return { index: i, local: Math.min(rest, duration) };
      }
      rest -= duration;
    }
    return { index: script.scenes.length - 1, local: 0 };
  }

  /* ------------------------------------------------------------------ */
  /* 绘图工具                                                             */
  /* ------------------------------------------------------------------ */
  function roundRect(x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function font(size, weight) {
    return (weight || 400) + ' ' + size + 'px "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
  }

  function wrapText(text, maxWidth, size, weight) {
    ctx.font = font(size, weight);
    var chars = String(text || '').split('');
    var lines = [];
    var line = '';
    for (var i = 0; i < chars.length; i += 1) {
      var next = line + chars[i];
      if (ctx.measureText(next).width > maxWidth && line) {
        lines.push(line);
        line = chars[i];
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawLines(lines, x, y, size, lineHeight, color, weight, align) {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    lines.forEach(function (line, index) {
      ctx.fillText(line, x, y + index * lineHeight);
    });
  }

  function ellipsisLines(text, maxWidth, size, weight, maxLines) {
    var lines = wrapText(text, maxWidth, size, weight);
    if (lines.length <= maxLines) return lines;
    var clipped = lines.slice(0, maxLines);
    var last = clipped[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
    clipped[maxLines - 1] = last + '…';
    return clipped;
  }

  function easeOut(value) {
    var t = Math.max(0, Math.min(1, value));
    return 1 - Math.pow(1 - t, 3);
  }

  function accentOf() {
    return SUBJECT_COLORS[script && script.subject] || '#3ddcff';
  }

  var noiseCache = null;

  /* 细颗粒纹理：消除大面积渐变的色带，让画面更有质感 */
  function noisePattern() {
    if (noiseCache) return noiseCache;
    var tile = document.createElement('canvas');
    tile.width = 160;
    tile.height = 160;
    var tctx = tile.getContext('2d');
    var data = tctx.createImageData(160, 160);
    for (var i = 0; i < data.data.length; i += 4) {
      var value = Math.random() * 255;
      data.data[i] = value;
      data.data[i + 1] = value;
      data.data[i + 2] = value;
      data.data[i + 3] = 10;
    }
    tctx.putImageData(data, 0, 0);
    noiseCache = ctx.createPattern(tile, 'repeat');
    return noiseCache;
  }

  function drawBackground(clock) {
    var t = Number(clock) || 0;
    var bg = ctx.createLinearGradient(0, 0, W * 0.65, H);
    bg.addColorStop(0, '#050a14');
    bg.addColorStop(0.5, '#081226');
    bg.addColorStop(1, '#0b1630');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    var drift = Math.sin(t * 0.32) * 42;
    var glow = ctx.createRadialGradient(220 + drift, 60, 10, 220 + drift, 60, 700);
    glow.addColorStop(0, 'rgba(61, 220, 255, 0.20)');
    glow.addColorStop(0.45, 'rgba(61, 220, 255, 0.06)');
    glow.addColorStop(1, 'rgba(61, 220, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    var glow2 = ctx.createRadialGradient(W - 160 - drift, H - 40, 10, W - 160 - drift, H - 40, 640);
    glow2.addColorStop(0, 'rgba(139, 124, 255, 0.20)');
    glow2.addColorStop(0.5, 'rgba(139, 124, 255, 0.05)');
    glow2.addColorStop(1, 'rgba(139, 124, 255, 0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(122, 180, 255, 0.045)';
    ctx.lineWidth = 1;
    for (var x = 0; x <= W; x += 80) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (var y = 0; y <= H; y += 80) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    /* 斜向流光，随时间缓慢摆动 */
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var beam = ctx.createLinearGradient(0, H, W, 0);
    beam.addColorStop(0, 'rgba(61, 220, 255, 0)');
    beam.addColorStop(0.5, 'rgba(61, 220, 255, 0.055)');
    beam.addColorStop(1, 'rgba(139, 124, 255, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(-90, H + 40);
    ctx.lineTo(W * 0.46 + drift * 1.6, -40);
    ctx.lineTo(W * 0.74 + drift * 1.6, -40);
    ctx.lineTo(W * 0.22, H + 40);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    var vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.30, W / 2, H / 2, H * 1.0);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(2, 6, 14, 0.62)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    var noise = noisePattern();
    if (noise) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = noise;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function drawChrome(info) {
    ctx.save();
    var accent = accentOf();

    /* 品牌标记：外环 + 内点 */
    ctx.beginPath();
    ctx.arc(84, 64, 15, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(127, 228, 255, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(84, 64, 6, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.font = font(18, 700);
    ctx.fillStyle = '#eaf6ff';
    ctx.fillText('智考云枢', 110, 62);
    ctx.font = font(14, 500);
    ctx.fillStyle = 'rgba(150, 186, 226, 0.78)';
    ctx.fillText('智课视频', 110, 83);

    /* 顶部渐隐分割线 */
    var line = ctx.createLinearGradient(64, 0, W - 64, 0);
    line.addColorStop(0, 'rgba(127, 228, 255, 0.34)');
    line.addColorStop(0.35, 'rgba(127, 228, 255, 0.10)');
    line.addColorStop(1, 'rgba(127, 228, 255, 0)');
    ctx.fillStyle = line;
    ctx.fillRect(64, 108, W - 128, 1);

    ctx.textAlign = 'right';
    ctx.font = font(17, 500);
    ctx.fillStyle = 'rgba(168, 198, 232, 0.88)';
    var tag = [script.grade, script.subject].filter(Boolean).join(' · ') || '中学 · 综合';
    ctx.fillText(tag, W - 64, 64);

    var label = ('0' + (info.index + 1)).slice(-2) + ' / ' + ('0' + script.scenes.length).slice(-2);
    ctx.font = font(14, 700);
    var labelW = ctx.measureText(label).width + 28;
    ctx.fillStyle = 'rgba(10, 26, 46, 0.72)';
    roundRect(W - 64 - labelW, 78, labelW, 26, 13);
    ctx.fill();
    ctx.strokeStyle = 'rgba(122, 190, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(127, 228, 255, 0.92)';
    ctx.fillText(label, W - 64 - labelW / 2, 96);
    ctx.restore();
  }

  function drawNarration(text) {
    if (!text) return;
    ctx.save();
    var x = 64;
    var y = 550;
    var w = W - 128;
    var h = 96;

    ctx.shadowColor = 'rgba(2, 10, 22, 0.6)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    var glass = ctx.createLinearGradient(x, y, x, y + h);
    glass.addColorStop(0, 'rgba(15, 34, 58, 0.88)');
    glass.addColorStop(1, 'rgba(6, 16, 32, 0.93)');
    ctx.fillStyle = glass;
    roundRect(x, y, w, h, 18);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.strokeStyle = 'rgba(127, 228, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accentOf();
    roundRect(x + 18, y + 24, 4, h - 48, 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.font = font(14, 700);
    ctx.fillStyle = 'rgba(127, 228, 255, 0.72)';
    ctx.fillText('讲 解', x + 38, y + 30);

    var lines = ellipsisLines(text, w - 92, 23, 500, 2);
    drawLines(lines, x + 38, y + 62, 23, 33, '#eef6ff', 500);
    ctx.restore();
  }

  function drawProgress(globalTime, info) {
    var total = totalDuration() || 1;
    var ratio = Math.max(0, Math.min(1, globalTime / total));
    var x = 64;
    var w = W - 128;
    ctx.save();
    ctx.fillStyle = 'rgba(122, 190, 255, 0.14)';
    roundRect(x, 684, w, 4, 2);
    ctx.fill();

    var fill = ctx.createLinearGradient(x, 0, x + w, 0);
    fill.addColorStop(0, '#3ddcff');
    fill.addColorStop(0.6, '#6ee7ff');
    fill.addColorStop(1, '#8b7cff');
    ctx.fillStyle = fill;
    roundRect(x, 684, Math.max(8, w * ratio), 4, 2);
    ctx.fill();

    var head = x + w * ratio;
    ctx.shadowColor = 'rgba(127, 228, 255, 0.9)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(head, 686, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#e8fbff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;

    var start = 0;
    ctx.fillStyle = 'rgba(180, 214, 255, 0.42)';
    script.scenes.forEach(function (scene, index) {
      start += Number(scene.duration) || 0;
      if (index < script.scenes.length - 1) {
        var mark = x + w * (start / total);
        ctx.fillRect(mark - 0.5, 682, 1, 8);
      }
    });

    ctx.font = font(13, 500);
    ctx.fillStyle = 'rgba(150, 182, 216, 0.72)';
    ctx.textAlign = 'right';
    ctx.fillText(fmt(globalTime) + ' / ' + fmt(total), W - 64, 674);
    ctx.restore();
  }

  function drawTitleScene(scene, local, appearance) {
    var alpha = appearance;
    ctx.save();
    ctx.globalAlpha = alpha;
    var rise = (1 - easeOut(local / 0.7)) * 22;
    var scale = 0.985 + easeOut(local / 0.8) * 0.015;

    ctx.save();
    ctx.translate(W / 2, 348 + rise);
    ctx.scale(scale, scale);

    var ring = ctx.createRadialGradient(0, 0, 120, 0, 0, 330);
    ring.addColorStop(0, 'rgba(61, 220, 255, 0.10)');
    ring.addColorStop(1, 'rgba(61, 220, 255, 0)');
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(0, 0, 330, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(127, 228, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 238, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(139, 124, 255, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 238, -Math.PI * 0.36, -Math.PI * 0.08);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = font(14, 700);
    ctx.fillStyle = 'rgba(127, 228, 255, 0.78)';
    ctx.fillText('M I C R O   L E S S O N', 0, -158);

    var heading = ellipsisLines(scene.heading || script.title, W - 320, 56, 800, 2);
    var top = heading.length > 1 ? -104 : -70;
    drawLines(heading, 0, top, 56, 74, '#f6fbff', 800, 'center');

    var lineY = top + heading.length * 74 - 24;
    var grad = ctx.createLinearGradient(-110, 0, 110, 0);
    grad.addColorStop(0, 'rgba(61, 220, 255, 0)');
    grad.addColorStop(0.5, 'rgba(61, 220, 255, 0.95)');
    grad.addColorStop(1, 'rgba(139, 124, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(-110, lineY, 220, 2);

    var chips = [script.grade, script.subject].filter(Boolean);
    if (chips.length) {
      ctx.font = font(17, 500);
      var widths = chips.map(function (item) { return ctx.measureText(item).width + 36; });
      var totalWidth = widths.reduce(function (sum, w) { return sum + w; }, 0) + (chips.length - 1) * 12;
      var cx = -totalWidth / 2;
      chips.forEach(function (item, index) {
        ctx.fillStyle = 'rgba(16, 36, 64, 0.78)';
        roundRect(cx, lineY + 28, widths[index], 40, 20);
        ctx.fill();
        ctx.strokeStyle = 'rgba(127, 228, 255, 0.26)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#cbe6ff';
        ctx.textAlign = 'center';
        ctx.fillText(item, cx + widths[index] / 2, lineY + 54);
        cx += widths[index] + 12;
      });
    }
    ctx.restore();
    ctx.restore();
  }

  function drawBulletsScene(scene, local, appearance) {
    ctx.save();
    ctx.globalAlpha = appearance;
    drawHeading(scene.heading, local);

    var bullets = (scene.bullets || []).slice(0, 4);
    var startY = 252;
    var rowHeight = bullets.length >= 4 ? 88 : 98;
    bullets.forEach(function (text, index) {
      var appear = easeOut((local - 0.2 - index * 0.14) / 0.55);
      if (appear <= 0) return;
      var y = startY + index * rowHeight;
      var h = rowHeight - 16;
      ctx.save();
      ctx.globalAlpha = appearance * appear;
      ctx.translate((1 - appear) * -18, 0);

      var grad = ctx.createLinearGradient(64, y, W - 64, y + h);
      grad.addColorStop(0, 'rgba(16, 36, 62, 0.9)');
      grad.addColorStop(1, 'rgba(9, 20, 38, 0.82)');
      ctx.fillStyle = grad;
      roundRect(64, y, W - 128, h, 16);
      ctx.fill();
      ctx.strokeStyle = index === 0 ? 'rgba(61, 220, 255, 0.42)' : 'rgba(122, 190, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = index === 0 ? accentOf() : 'rgba(61, 220, 255, 0.26)';
      roundRect(64, y + 14, 4, h - 28, 2);
      ctx.fill();

      var cy = y + h / 2;
      ctx.beginPath();
      ctx.arc(112, cy, 17, 0, Math.PI * 2);
      ctx.fillStyle = index === 0 ? accentOf() : 'rgba(61, 220, 255, 0.12)';
      ctx.fill();
      if (index !== 0) {
        ctx.strokeStyle = 'rgba(127, 228, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.font = font(15, 700);
      ctx.fillStyle = index === 0 ? '#04101f' : '#8fe6ff';
      ctx.textAlign = 'center';
      ctx.fillText(String(index + 1), 112, cy + 5);

      var lines = ellipsisLines(text, W - 290, 26, 500, 2);
      drawLines(lines, 146, y + (lines.length > 1 ? 34 : 46), 26, 36, '#f2f8ff', 500);
      ctx.restore();
    });
    ctx.restore();
  }

  function drawStepsScene(scene, local, appearance) {
    ctx.save();
    ctx.globalAlpha = appearance;
    drawHeading(scene.heading, local);

    var steps = (scene.bullets || []).slice(0, 4);
    var cols = 2;
    var cardW = (W - 128 - 20) / 2;
    var cardH = 124;
    var startY = 236;
    steps.forEach(function (text, index) {
      var appear = easeOut((local - 0.2 - index * 0.14) / 0.55);
      if (appear <= 0) return;
      var col = index % cols;
      var row = Math.floor(index / cols);
      var x = 64 + col * (cardW + 20);
      var y = startY + row * (cardH + 20);
      ctx.save();
      ctx.globalAlpha = appearance * appear;
      ctx.translate(0, (1 - appear) * 18);

      var grad = ctx.createLinearGradient(x, y, x + cardW, y + cardH);
      grad.addColorStop(0, 'rgba(16, 36, 62, 0.94)');
      grad.addColorStop(1, 'rgba(9, 20, 38, 0.88)');
      ctx.fillStyle = grad;
      roundRect(x, y, cardW, cardH, 18);
      ctx.fill();
      ctx.strokeStyle = index === 0 ? 'rgba(61, 220, 255, 0.45)' : 'rgba(122, 190, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      /* 顶部高光细线 + 右下角点阵装饰 */
      ctx.fillStyle = index === 0 ? accentOf() : 'rgba(61, 220, 255, 0.3)';
      roundRect(x + 20, y, cardW - 40, 2, 1);
      ctx.fill();
      ctx.fillStyle = 'rgba(127, 228, 255, 0.16)';
      for (var d = 0; d < 3; d += 1) {
        for (var e = 0; e < 3; e += 1) {
          ctx.beginPath();
          ctx.arc(x + cardW - 34 + d * 9, y + cardH - 34 + e * 9, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      var no = ctx.createLinearGradient(x + 24, y + 24, x + 24, y + 58);
      no.addColorStop(0, index === 0 ? '#b8f4ff' : 'rgba(127, 228, 255, 0.62)');
      no.addColorStop(1, index === 0 ? accentOf() : 'rgba(127, 228, 255, 0.28)');
      ctx.font = font(30, 800);
      ctx.fillStyle = no;
      ctx.textAlign = 'left';
      ctx.fillText(('0' + (index + 1)).slice(-2), x + 24, y + 52);

      var lines = ellipsisLines(text, cardW - 48, 23, 500, 2);
      drawLines(lines, x + 24, y + 88, 23, 31, '#eef6ff', 500);
      ctx.restore();
    });
    ctx.restore();
  }

  function drawFormulaScene(scene, local, appearance) {
    ctx.save();
    ctx.globalAlpha = appearance;
    drawHeading(scene.heading, local);

    var formula = scene.formula || (scene.bullets || [])[0] || '';
    var boxY = 240;
    var boxH = 156;

    ctx.save();
    ctx.shadowColor = 'rgba(61, 220, 255, 0.22)';
    ctx.shadowBlur = 34;
    var grad = ctx.createLinearGradient(64, boxY, W - 64, boxY + boxH);
    grad.addColorStop(0, 'rgba(26, 56, 88, 0.94)');
    grad.addColorStop(0.55, 'rgba(18, 36, 66, 0.92)');
    grad.addColorStop(1, 'rgba(26, 30, 68, 0.92)');
    ctx.fillStyle = grad;
    roundRect(64, boxY, W - 128, boxH, 20);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(61, 220, 255, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    /* 顶部流光 */
    var sheen = ctx.createLinearGradient(64, 0, W - 64, 0);
    sheen.addColorStop(0, 'rgba(127, 228, 255, 0)');
    sheen.addColorStop(0.5, 'rgba(127, 228, 255, 0.55)');
    sheen.addColorStop(1, 'rgba(127, 228, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(96, boxY, W - 192, 1.4);

    ctx.strokeStyle = 'rgba(61, 220, 255, 0.9)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, boxY + 26);
    ctx.lineTo(64, boxY + boxH - 26);
    ctx.stroke();

    var lines = ellipsisLines(formula, W - 220, 36, 700, 2);
    drawLines(lines, W / 2, boxY + (lines.length > 1 ? 64 : 94), 36, 52, '#ffffff', 700, 'center');

    var notes = (scene.bullets || []).filter(function (item) { return item !== formula; }).slice(0, 2);
    var noteY = boxY + boxH + 56;
    notes.forEach(function (text, index) {
      ctx.beginPath();
      ctx.arc(80, noteY + index * 44 - 7, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = accentOf();
      ctx.fill();
      drawLines(ellipsisLines(text, W - 180, 21, 400, 1), 98, noteY + index * 44, 21, 30, '#bdd6f0', 400);
    });
    ctx.restore();
  }

  function drawHeading(text, local) {
    var appear = easeOut(local / 0.45);
    if (appear <= 0) return;
    ctx.save();
    ctx.globalAlpha *= appear;
    ctx.translate(0, (1 - appear) * 12);

    var bar = ctx.createLinearGradient(64, 148, 64, 194);
    bar.addColorStop(0, '#b8f4ff');
    bar.addColorStop(1, accentOf());
    ctx.fillStyle = bar;
    roundRect(64, 148, 5, 46, 2.5);
    ctx.fill();

    var lines = ellipsisLines(text || '', W - 260, 38, 800, 2);
    drawLines(lines, 90, 186, 38, 50, '#ffffff', 800);
    ctx.restore();
  }

  function drawAt(globalTime, options) {
    if (!script || !script.scenes.length) return;
    var info = locate(globalTime);
    var scene = script.scenes[info.index];
    var duration = Number(scene.duration) || 0;
    var remain = duration - info.local;
    /* 入场淡入 + 收尾淡出，避免硬切 */
    var fadeIn = easeOut(Math.min(1, info.local / 0.35));
    var fadeOut = easeOut(Math.min(1, Math.max(0, remain) / 0.35));
    var appearance = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));

    drawBackground(globalTime);
    drawChrome(info);
    if (scene.type === 'title') {
      drawTitleScene(scene, info.local, appearance);
    } else if (scene.type === 'steps') {
      drawStepsScene(scene, info.local, appearance);
    } else if (scene.type === 'formula') {
      drawFormulaScene(scene, info.local, appearance);
    } else {
      drawBulletsScene(scene, info.local, appearance);
    }

    var withSubtitle = options && typeof options.subtitle === 'boolean' ? options.subtitle : subtitleInput.checked;
    if (withSubtitle) drawNarration(scene.narration);
    drawProgress(globalTime, info);
  }

  /* ------------------------------------------------------------------ */
  /* 播放器                                                               */
  /* ------------------------------------------------------------------ */
  function updatePlayIcon() {
    if (!playIcon) return;
    playIcon.innerHTML = playing
      ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"></path>'
      : '<path d="M8 5l11 7-11 7z"></path>';
    playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  }

  function updateTimeUI() {
    var total = totalDuration();
    if (timeLabel) timeLabel.textContent = fmt(time) + ' / ' + fmt(total);
    if (seekInput && total > 0 && document.activeElement !== seekInput) {
      seekInput.value = String(Math.round((time / total) * 1000));
    }
    var info = locate(time);
    var nodes = scenesBox ? scenesBox.querySelectorAll('[data-scene-index]') : [];
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].classList.toggle('is-active', Number(nodes[i].getAttribute('data-scene-index')) === info.index);
    }
  }

  /* 语音：优先使用服务端自然语音（Edge 晓晓等神经网络音色），不可用时回退本机声音。 */
  var EDGE_DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';
  var edgeVoices = [];
  var edgeUsable = true;
  var ttsCache = {};
  var ttsToken = 0;
  var ttsAudio = new Audio();
  var voicesBound = false;
  var VOICE_HINTS = [
    /xiaoxiao/i, /晓晓/, /yunxi/i, /云希/, /yunyang/i, /云扬/, /xiaoyi/i, /晓伊/,
    /huihui/i, /慧慧/, /yaoyao/i, /瑶瑶/, /kangkang/i, /康康/,
    /natural/i, /google.*(普通话|中文|chinese)/i,
  ];

  function speechEnabled() {
    return !!(speechInput && speechInput.checked);
  }

  function chineseVoices() {
    if (!('speechSynthesis' in window)) return [];
    return (window.speechSynthesis.getVoices() || []).filter(function (voice) {
      return /^zh([-_]|$)/i.test(voice.lang || '') || /Chinese|中文|普通话/i.test(voice.name || '');
    });
  }

  function voiceScore(voice) {
    var name = voice.name || '';
    var score = 0;
    for (var i = 0; i < VOICE_HINTS.length; i += 1) {
      if (VOICE_HINTS[i].test(name)) {
        score = VOICE_HINTS.length - i;
        break;
      }
    }
    if (/zh[-_]CN/i.test(voice.lang || '')) score += 2;
    if (/natural/i.test(name)) score += 3;
    return score;
  }

  function voiceLabel(voice) {
    return String(voice.name || '')
      .replace(/^Microsoft\s+/i, '')
      .replace(/\s*-\s*Chinese.*$/i, '')
      .replace(/\s*Online.*$/i, '')
      .trim() || '中文声音';
  }

  function pickChineseVoice() {
    var best = null;
    var bestScore = -1;
    chineseVoices().forEach(function (voice) {
      var score = voiceScore(voice);
      if (score > bestScore) {
        bestScore = score;
        best = voice;
      }
    });
    return best;
  }

  function renderVoiceOptions() {
    if (!voiceSelect) return;
    var current = voiceSelect.value;
    voiceSelect.length = 1;
    voiceSelect.options[0].textContent = edgeUsable ? '自动优选（晓晓·自然）' : '自动优选（本机声音）';
    if (edgeUsable) {
      edgeVoices.forEach(function (voice) {
        var option = document.createElement('option');
        option.value = 'edge:' + voice.id;
        option.textContent = voice.name;
        voiceSelect.appendChild(option);
      });
    }
    chineseVoices()
      .slice()
      .sort(function (a, b) { return voiceScore(b) - voiceScore(a); })
      .forEach(function (voice) {
        var option = document.createElement('option');
        option.value = 'local:' + (voice.name || '');
        option.textContent = voiceLabel(voice) + '（本机）';
        voiceSelect.appendChild(option);
      });
    if (current) voiceSelect.value = current;
  }

  function loadEdgeVoices() {
    fetch('/api/ai/tts/voices', { headers: { accept: 'application/json' } })
      .then(function (res) { return res.json(); })
      .then(function (body) {
        if (!body || body.ok !== true || !body.data) return;
        edgeUsable = body.data.available !== false;
        if (Array.isArray(body.data.voices)) edgeVoices = body.data.voices;
        if (body.data.defaultVoice) EDGE_DEFAULT_VOICE = body.data.defaultVoice;
        renderVoiceOptions();
      })
      .catch(function () {
        edgeUsable = false;
        renderVoiceOptions();
      });
  }

  function ensureVoices() {
    ensureLocalVoices();
    loadEdgeVoices();
  }

  function ensureLocalVoices() {
    if (!('speechSynthesis' in window) || voicesBound) {
      renderVoiceOptions();
      return;
    }
    voicesBound = true;
    renderVoiceOptions();
    window.speechSynthesis.addEventListener('voiceschanged', renderVoiceOptions);
  }

  function resetTtsCache() {
    Object.keys(ttsCache).forEach(function (key) {
      URL.revokeObjectURL(ttsCache[key]);
    });
    ttsCache = {};
  }

  function stopTtsAudio() {
    try { ttsAudio.pause(); } catch { /* 忽略 */ }
    ttsAudio.removeAttribute('src');
    try { ttsAudio.load(); } catch { /* 忽略 */ }
  }

  function stopSpeech() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    stopTtsAudio();
  }

  function edgeVoiceOf(choice) {
    return choice.indexOf('edge:') === 0 ? choice.slice(5) : EDGE_DEFAULT_VOICE;
  }

  function audioUrlFor(index, text, voice) {
    var key = voice + '|' + index;
    if (ttsCache[key]) return Promise.resolve(ttsCache[key]);
    return fetch('/api/ai/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: text, voice: voice, rate: 4, pitch: -5 }),
    }).then(function (res) {
      if (!res.ok) throw new Error('语音合成不可用（' + res.status + '）');
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      ttsCache[key] = url;
      return url;
    });
  }

  function speakLocal(text, voiceName) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    var utterance = new SpeechSynthesisUtterance(text);
    var voice = voiceName
      ? chineseVoices().find(function (item) { return item.name === voiceName; })
      : null;
    if (!voice) voice = pickChineseVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = 'zh-CN';
    utterance.rate = 1.04;
    utterance.pitch = 0.96;
    window.speechSynthesis.speak(utterance);
  }

  function speakEdge(index, text, voice) {
    var token = ttsToken;
    audioUrlFor(index, text, voice)
      .then(function (url) {
        if (token !== ttsToken || !speechEnabled()) return;
        stopTtsAudio();
        ttsAudio.src = url;
        var played = ttsAudio.play();
        if (played && typeof played.catch === 'function') played.catch(function () {});
      })
      .catch(function () {
        edgeUsable = false;
        renderVoiceOptions();
        if (token === ttsToken && speechEnabled()) speakLocal(text, '');
      });
  }

  function speak(index) {
    if (!speechEnabled() || !script) return;
    if (spokenScene === index) return;
    spokenScene = index;
    var scene = script.scenes[index];
    var text = scene && scene.narration;
    if (!text) return;
    stopSpeech();
    var choice = voiceSelect ? voiceSelect.value : '';
    if (choice.indexOf('local:') === 0) {
      speakLocal(text, choice.slice(6));
      return;
    }
    if (!edgeUsable) {
      speakLocal(text, '');
      return;
    }
    speakEdge(index, text, edgeVoiceOf(choice));
  }

  /* 预取整段语音，播放时无需等待合成 */
  function prefetchSpeech() {
    if (!script || !speechEnabled() || !edgeUsable) return;
    var token = ttsToken;
    var voice = edgeVoiceOf(voiceSelect ? voiceSelect.value : '');
    var scenes = script.scenes.slice();
    var index = 0;
    function next() {
      if (token !== ttsToken || !script) return;
      while (index < scenes.length) {
        var i = index;
        index += 1;
        var text = scenes[i] && scenes[i].narration;
        if (!text || ttsCache[voice + '|' + i]) continue;
        audioUrlFor(i, text, voice)
          .then(next)
          .catch(function () {
            edgeUsable = false;
            renderVoiceOptions();
          });
        return;
      }
    }
    next();
  }

  function tick(now) {
    if (!playing) return;
    var delta = lastTick ? Math.min(0.08, (now - lastTick) / 1000) : 0;
    lastTick = now;
    time += delta * playbackRate;
    var total = totalDuration();
    if (time >= total) {
      time = total;
      playing = false;
      updatePlayIcon();
      stopSpeech();
      drawAt(time);
      updateTimeUI();
      return;
    }
    drawAt(time);
    updateTimeUI();
    speak(locate(time).index);
    rafId = window.requestAnimationFrame(tick);
  }

  function play() {
    if (!script || exporting) return;
    if (time >= totalDuration() - 0.05) time = 0;
    playing = true;
    lastTick = 0;
    updatePlayIcon();
    rafId = window.requestAnimationFrame(tick);
  }

  function pause() {
    playing = false;
    lastTick = 0;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
    updatePlayIcon();
    stopSpeech();
    spokenScene = -1;
  }

  function togglePlay() {
    if (playing) pause();
    else play();
  }

  function jumpTo(index) {
    if (!script) return;
    var safe = Math.max(0, Math.min(script.scenes.length - 1, index));
    time = sceneStart(safe);
    spokenScene = -1;
    stopSpeech();
    drawAt(time);
    updateTimeUI();
    if (playing) speak(safe);
  }

  function setScript(next, meta) {
    script = next;
    time = 0;
    spokenScene = -1;
    pause();
    ttsToken += 1;
    resetTtsCache();
    if (emptyBox) emptyBox.classList.add('exam-hidden');
    if (exportBtn) exportBtn.disabled = false;
    renderScenes(next);
    drawAt(0);
    updateTimeUI();
    var total = totalDuration();
    if (stateTag) {
      stateTag.textContent = '已生成 ' + next.scenes.length + ' 幕';
      stateTag.className = 'exam-tag is-mint';
    }
    if (metaTag) {
      metaTag.textContent = next.scenes.length + ' 幕 · 约 ' + Math.max(1, Math.round(total / 60)) + ' 分钟';
    }
    if (exportHint) {
      exportHint.textContent = meta && meta.fallback
        ? '本次使用本地分镜模板（' + (meta.fallbackReason || '未接入大模型') + '），仍可正常播放与导出。'
        : '导出使用浏览器 WebCodecs 逐帧编码；不支持时自动改用 MediaRecorder 录制画布。';
    }
    window.setTimeout(play, 260);
    if (speechEnabled()) window.setTimeout(prefetchSpeech, 600);
  }

  function renderScenes(data) {
    if (!scenesBox) return;
    var typeLabels = { title: '标题', bullets: '要点', steps: '步骤', formula: '公式' };
    var html = '<ol class="exam-video-scenes">';
    data.scenes.forEach(function (scene, index) {
      html +=
        '<li><button type="button" class="exam-video-scene" data-scene-index="' + index + '">' +
          '<span class="exam-video-scene-no">' + ('0' + (index + 1)).slice(-2) + '</span>' +
          '<span class="exam-video-scene-body">' +
            '<span class="exam-video-scene-title">' +
              '<span class="exam-video-scene-name">' + esc(scene.heading) + '</span>' +
              '<span class="exam-video-scene-type">' + (typeLabels[scene.type] || '讲解') + '</span>' +
            '</span>' +
            '<span class="exam-video-scene-narration">' + esc(scene.narration) + '</span>' +
          '</span>' +
          '<span class="exam-video-scene-time">' + scene.duration + ' 秒</span>' +
        '</button></li>';
    });
    html += '</ol>';
    scenesBox.innerHTML = html;
  }

  /* ------------------------------------------------------------------ */
  /* 生成                                                                 */
  /* ------------------------------------------------------------------ */
  function payload() {
    var prompt = (promptInput && promptInput.value ? promptInput.value : '').trim();
    if (!prompt && !paperId) {
      if (App.toast) App.toast('请先输入一句想讲解的内容', 'error');
      if (promptInput) promptInput.focus();
      return null;
    }
    var body = { prompt: prompt };
    if (paperId) body.paperId = paperId;
    return body;
  }

  function submit() {
    if (pending) return;
    var body = payload();
    if (!body) return;
    pending = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '生成中…';
    }
    if (stateTag) {
      stateTag.textContent = '正在写分镜…';
      stateTag.className = 'exam-tag is-cyan';
    }
    api('/api/ai/video', { method: 'POST', body: body })
      .then(function (data) {
        currentVideoId = data.videoId || '';
        setScript(data.script, data.meta || {});
        if (App.toast) {
          App.toast(data.meta && data.meta.fallback ? '分镜已生成（本地模板）' : '分镜生成完成，开始播放', 'success');
        }
        loadHistory();
      })
      .catch(function (error) {
        if (stateTag) {
          stateTag.textContent = '生成失败';
          stateTag.className = 'exam-tag';
        }
        if (App.toast) App.toast(error.message || '生成失败', 'error');
        if (hintNode) hintNode.textContent = error.message || '生成失败，请稍后重试。';
      })
      .finally(function () {
        pending = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '生成视频';
        }
      });
  }

  /* ------------------------------------------------------------------ */
  /* 导出                                                                 */
  /* ------------------------------------------------------------------ */
  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function fileName(ext) {
    var safe = (script && script.title ? script.title : '智考云枢微课').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40);
    return safe + '.' + ext;
  }

  function setExportBusy(busy, text) {
    exporting = busy;
    if (exportBtn) {
      exportBtn.disabled = busy || !script;
      exportBtn.textContent = busy ? '导出中…' : '导出 MP4';
    }
    if (exportHint && text) exportHint.textContent = text;
  }

  function exportProgress(ratio) {
    if (exportHint) exportHint.textContent = '正在编码 ' + Math.round(ratio * 100) + '% … 请勿关闭页面';
  }

  async function exportWithWebCodecs() {
    var mod = await import('/vendor/mp4-muxer/mp4-muxer.mjs');
    if (!('VideoEncoder' in window) || !('VideoFrame' in window)) {
      throw new Error('NO_WEBCODECS');
    }
    var target = new mod.ArrayBufferTarget();
    var muxer = new mod.Muxer({
      target: target,
      video: { codec: 'avc', width: W, height: H },
      fastStart: 'in-memory',
    });
    var encoderError = null;
    var encoder = new VideoEncoder({
      output: function (chunk, meta) { muxer.addVideoChunk(chunk, meta); },
      error: function (error) { encoderError = error; },
    });

    var codecs = ['avc1.42001E', 'avc1.4D001E', 'avc1.64001E'];
    var configured = false;
    for (var c = 0; c < codecs.length; c += 1) {
      try {
        encoder.configure({ codec: codecs[c], width: W, height: H, bitrate: 5000000, framerate: FPS });
        configured = true;
        break;
      } catch (error) {
        configured = false;
      }
    }
    if (!configured) throw new Error('ENCODER_UNSUPPORTED');

    var total = totalDuration();
    var frames = Math.max(1, Math.round(total * FPS));
    for (var i = 0; i <= frames; i += 1) {
      if (encoderError) throw encoderError;
      drawAt(Math.min(total, i / FPS), { subtitle: true });
      var frame = new VideoFrame(canvas, {
        timestamp: Math.round((i / FPS) * 1000000),
        duration: Math.round(1000000 / FPS),
      });
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      if (i % 12 === 0) {
        exportProgress(i / frames);
        await new Promise(function (resolve) { window.setTimeout(resolve, 0); });
      }
      while (encoder.encodeQueueSize > 12) {
        await new Promise(function (resolve) { window.setTimeout(resolve, 12); });
      }
    }
    await encoder.flush();
    encoder.close();
    if (encoderError) throw encoderError;
    muxer.finalize();
    var blob = new Blob([target.buffer], { type: 'video/mp4' });
    download(blob, fileName('mp4'));
  }

  function recordFallback() {
    return new Promise(function (resolve, reject) {
      if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
        reject(new Error('当前浏览器不支持视频导出，请使用最新版 Chrome 或 Edge'));
        return;
      }
      var mimes = ['video/mp4;codecs=avc1.42001E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
      var mime = '';
      for (var i = 0; i < mimes.length; i += 1) {
        if (MediaRecorder.isTypeSupported(mimes[i])) { mime = mimes[i]; break; }
      }
      if (!mime) {
        reject(new Error('当前浏览器不支持视频导出，请使用最新版 Chrome 或 Edge'));
        return;
      }
      var stream = canvas.captureStream(FPS);
      var recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
      var chunks = [];
      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      recorder.onstop = function () {
        stream.getTracks().forEach(function (track) { track.stop(); });
        var ext = mime.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
        download(new Blob(chunks, { type: mime.split(';')[0] }), fileName(ext));
        resolve();
      };
      recorder.onerror = function (event) { reject(event.error || new Error('录制失败')); };
      recorder.start(200);

      var total = totalDuration();
      var started = performance.now();
      function frame(now) {
        var elapsed = Math.min(total, (now - started) / 1000);
        drawAt(elapsed, { subtitle: true });
        exportProgress(total ? elapsed / total : 1);
        if (elapsed < total) {
          window.requestAnimationFrame(frame);
        } else {
          window.setTimeout(function () { recorder.stop(); }, 240);
        }
      }
      window.requestAnimationFrame(frame);
    });
  }

  async function exportVideo() {
    if (!script || exporting) return;
    pause();
    setExportBusy(true, '准备编码…');
    try {
      await exportWithWebCodecs();
      if (exportHint) exportHint.textContent = '已导出 MP4（1280×720，30fps，含字幕，无音轨）。';
      if (App.toast) App.toast('视频已导出', 'success');
    } catch (error) {
      try {
        if (exportHint) exportHint.textContent = 'WebCodecs 不可用或编码失败，正在用 MediaRecorder 录制…';
        await recordFallback();
        if (App.toast) App.toast('视频已导出（录制模式）', 'success');
        if (exportHint) exportHint.textContent = '已导出视频（MediaRecorder 录制，含字幕，无音轨）。';
      } catch (fallbackError) {
        if (App.toast) App.toast(fallbackError.message || '导出失败', 'error');
        if (exportHint) exportHint.textContent = fallbackError.message || '导出失败，请更换浏览器重试。';
      }
    } finally {
      setExportBusy(false);
      drawAt(time);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 历史                                                                 */
  /* ------------------------------------------------------------------ */
  function loadHistory() {
    if (!historyBox) return;
    api('/api/ai/history?type=video')
      .then(function (data) {
        var items = (data && data.items) || [];
        if (historyCount) historyCount.textContent = items.length + ' 条';
        if (!items.length) {
          historyBox.innerHTML = '<p class="exam-muted" style="margin:0">还没有视频记录。生成第一条微课后会自动保存在这里。</p>';
          return;
        }
        var html = '<ul class="exam-video-history">';
        items.slice(0, 8).forEach(function (item, index) {
          html +=
            '<li><button type="button" data-video-item="' + index + '">' +
              '<strong>' + esc(item.title || '教学演示视频') + '</strong>' +
              '<span>' + esc([item.subject, item.grade, item.sceneCount + ' 幕', App.formatTime ? App.formatTime(item.createdAt) : ''].filter(Boolean).join(' · ')) + '</span>' +
            '</button></li>';
        });
        html += '</ul>';
        historyBox.innerHTML = html;
        historyBox.querySelectorAll('[data-video-item]').forEach(function (button) {
          button.addEventListener('click', function () {
            var item = items[Number(button.getAttribute('data-video-item'))];
            if (!item || !item.script) return;
            currentVideoId = item.id;
            setScript(item.script, { fallback: item.fallback, model: item.model });
            main.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        });
      })
      .catch(function () {
        historyBox.innerHTML = '<p class="exam-muted" style="margin:0">历史记录加载失败，请刷新页面重试。</p>';
      });
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定                                                             */
  /* ------------------------------------------------------------------ */
  if (submitBtn) submitBtn.addEventListener('click', submit);
  if (promptInput) {
    promptInput.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submit();
    });
  }
  main.querySelectorAll('[data-video-example]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (promptInput) {
        promptInput.value = button.getAttribute('data-video-example');
        promptInput.focus();
      }
    });
  });
  if (playBtn) playBtn.addEventListener('click', togglePlay);
  if (prevBtn) prevBtn.addEventListener('click', function () {
    var info = locate(time);
    jumpTo(info.local > 0.8 ? info.index : info.index - 1);
  });
  if (nextBtn) nextBtn.addEventListener('click', function () { jumpTo(locate(time).index + 1); });
  if (seekInput) {
    seekInput.addEventListener('input', function () {
      if (!script) return;
      pause();
      var total = totalDuration();
      time = (Number(seekInput.value) / 1000) * total;
      drawAt(time);
      updateTimeUI();
    });
  }
  if (subtitleInput) subtitleInput.addEventListener('change', function () { drawAt(time); });
  if (speedSelect) {
    playbackRate = Number(speedSelect.value) || 1.25;
    speedSelect.addEventListener('change', function () {
      playbackRate = Number(speedSelect.value) || 1;
    });
  }
  if (voiceSelect) {
    ensureVoices();
    voiceSelect.addEventListener('change', function () {
      stopSpeech();
      ttsToken += 1;
      resetTtsCache();
      spokenScene = -1;
      if (speechEnabled()) {
        prefetchSpeech();
        if (playing) speak(locate(time).index);
      }
    });
  }
  if (speechInput) {
    speechInput.addEventListener('change', function () {
      stopSpeech();
      ttsToken += 1;
      spokenScene = -1;
      if (speechEnabled()) {
        prefetchSpeech();
        if (playing) speak(locate(time).index);
      }
    });
  }
  if (exportBtn) exportBtn.addEventListener('click', exportVideo);
  if (scenesBox) {
    scenesBox.addEventListener('click', function (event) {
      var button = event.target.closest('[data-scene-index]');
      if (button) jumpTo(Number(button.getAttribute('data-scene-index')));
    });
  }

  /* 首屏：支持从试卷页带 paperId 直接生成 */
  var query = new URLSearchParams(window.location.search);
  paperId = query.get('paperId') || '';
  var topic = query.get('topic') || '';
  if (topic && promptInput && !promptInput.value) promptInput.value = topic;
  if (paperId && promptInput) {
    promptInput.placeholder = '已选择试卷，可留空直接生成；也可补充讲评重点';
    if (hintNode) hintNode.textContent = '将从所选试卷提取题目、答案与解析，生成讲评微课。';
  }

  drawBackground();
  if (emptyBox) emptyBox.classList.remove('exam-hidden');
  updateTimeUI();
  loadHistory();
  if (paperId) window.setTimeout(submit, 300);
})();
