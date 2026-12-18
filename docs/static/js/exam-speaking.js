/* AI 考试中心 · 口语测评。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var main = doc.querySelector('[data-exam-speaking]');
  if (!main) return;

  var esc = window.App && App.escapeHtml ? App.escapeHtml : function (v) { return String(v == null ? '' : v); };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canConfigure = main.getAttribute('data-can-configure') === '1';

  var PROMPTS = [
    {
      id: 'read-city',
      kind: '朗读短文',
      title: 'A Cleaner City',
      text: 'Every morning, I ride my bike to school. The streets are quiet, and the air is fresh. I believe that if more people choose to walk or cycle, our city will become cleaner and healthier.',
      tip: '注意 bike、streets、healthier 的发音与连读。'
    },
    {
      id: 'read-library',
      kind: '朗读短文',
      title: 'Our School Library',
      text: 'Our school library is my favorite place. It is bright and quiet. I can borrow storybooks, magazines and science books there. Reading in the library helps me relax and learn new things.',
      tip: '注意 library、favorite、magazines 的重音位置。'
    },
    {
      id: 'talk-season',
      kind: '话题表达',
      title: 'My Favorite Season',
      text: 'Describe your favorite season. Say what the weather is like, what you usually do, and why you like it. You have 30 seconds to prepare and up to 60 seconds to speak.',
      tip: '建议结构：季节 → 天气 → 活动 → 原因。'
    },
    {
      id: 'talk-environment',
      kind: '话题表达',
      title: 'Protecting the Environment',
      text: 'Talk about one way you protect the environment in daily life. Explain what you do, how often you do it, and why it matters to your school or community.',
      tip: '用 first / besides / because 组织观点，避免长时间停顿。'
    }
  ];

  var promptList = main.querySelector('[data-prompt-list]');
  var promptDisplay = main.querySelector('[data-prompt-display]');
  var recToggle = main.querySelector('[data-rec-toggle]');
  var recReset = main.querySelector('[data-rec-reset]');
  var timerNode = main.querySelector('[data-rec-timer]');
  var statusNode = main.querySelector('[data-rec-status]');
  var recTag = main.querySelector('[data-rec-tag]');
  var audio = main.querySelector('[data-rec-audio]');
  var canvas = main.querySelector('[data-wave]');
  var submitBtn = main.querySelector('[data-speaking-submit]');
  var clearBtn = main.querySelector('[data-speaking-clear]');
  var stateTag = main.querySelector('[data-speaking-state]');
  var resultBox = main.querySelector('[data-speaking-result]');
  var fallback = main.querySelector('[data-asr-fallback]');
  var transcriptInput = main.querySelector('[data-transcript]');
  var transcriptSubmit = main.querySelector('[data-transcript-submit]');

  var selected = PROMPTS[0];
  var ctx = canvas ? canvas.getContext('2d') : null;
  var stream = null;
  var recorder = null;
  var chunks = [];
  var blob = null;
  var blobUrl = '';
  var seconds = 0;
  var timerId = null;
  var rafId = null;
  var audioCtx = null;
  var analyser = null;
  var freqData = null;
  var pending = false;
  var MAX_SECONDS = 60;
  var MAX_BYTES = 8 * 1024 * 1024;
  var isRecording = false;

  function setState(text, tone) {
    if (!stateTag) return;
    stateTag.textContent = text;
    stateTag.className = 'exam-tag' + (tone ? ' ' + tone : '');
  }

  function setTag(text) {
    if (recTag) recTag.textContent = text;
  }

  function setStatus(text) {
    if (statusNode) statusNode.textContent = text;
  }

  function formatClock(total) {
    var m = Math.floor(total / 60);
    var s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  /* ---------- 题目选择 ---------- */
  function renderPrompts() {
    if (!promptList) return;
    promptList.innerHTML = PROMPTS.map(function (prompt) {
      return '<button type="button" class="exam-prompt-card' + (prompt.id === selected.id ? ' is-selected' : '') +
        '" data-prompt-id="' + esc(prompt.id) + '" aria-pressed="' + (prompt.id === selected.id ? 'true' : 'false') + '">' +
        '<span class="exam-prompt-kind">' + esc(prompt.kind) + '</span>' +
        '<strong>' + esc(prompt.title) + '</strong>' +
        '<small>' + esc(prompt.tip) + '</small>' +
      '</button>';
    }).join('');
    renderPromptDisplay();
  }

  function renderPromptDisplay() {
    if (!promptDisplay) return;
    promptDisplay.innerHTML =
      '<h3>' + esc(selected.title) + ' <span class="exam-tag is-cyan" style="margin-left:6px">' + esc(selected.kind) + '</span></h3>' +
      '<p class="exam-prompt-text">' + esc(selected.text) + '</p>';
  }

  if (promptList) {
    promptList.addEventListener('click', function (event) {
      var card = event.target.closest('[data-prompt-id]');
      if (!card || isRecording || pending) return;
      var id = card.getAttribute('data-prompt-id');
      selected = PROMPTS.filter(function (prompt) { return prompt.id === id; })[0] || selected;
      renderPrompts();
    });
  }

  function promptPayload() {
    var text = selected.title + '：' + selected.text;
    return text.length > 300 ? text.slice(0, 300) : text;
  }

  /* ---------- 波形 ---------- */
  function sizeCanvas() {
    if (!canvas || !ctx) return;
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawIdle();
  }

  function drawIdle() {
    if (!ctx || !canvas) return;
    var width = canvas.getBoundingClientRect().width;
    var height = canvas.getBoundingClientRect().height;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(115, 175, 240, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var x = 0; x <= width; x += 4) {
      var y = height / 2 + Math.sin((x / width) * Math.PI * 4) * 6;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function drawWave() {
    if (!ctx || !canvas || !analyser || !freqData) return;
    rafId = window.requestAnimationFrame(drawWave);
    analyser.getByteFrequencyData(freqData);
    var width = canvas.getBoundingClientRect().width;
    var height = canvas.getBoundingClientRect().height;
    ctx.clearRect(0, 0, width, height);

    var gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, '#4ce4ff');
    gradient.addColorStop(0.6, '#7f8bff');
    gradient.addColorStop(1, '#b18cff');
    ctx.fillStyle = gradient;

    var bars = Math.max(24, Math.floor(width / 7));
    var step = width / bars;
    var barWidth = Math.max(2, step * 0.5);
    for (var i = 0; i < bars; i += 1) {
      var value = freqData[Math.floor((i / bars) * freqData.length)] || 0;
      var barHeight = Math.max(3, (value / 255) * (height * 0.82));
      var x = i * step + (step - barWidth) / 2;
      var y = (height - barHeight) / 2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, barWidth, barHeight, barWidth / 2) : ctx.rect(x, y, barWidth, barHeight);
      ctx.fill();
    }
  }

  /* ---------- 录音 ---------- */
  function cleanupStream() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (stream) {
      stream.getTracks().forEach(function (track) { track.stop(); });
      stream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(function () {});
      audioCtx = null;
    }
    analyser = null;
    freqData = null;
  }

  function pickMime() {
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < candidates.length; i += 1) {
      if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function showFallback(message) {
    if (fallback) fallback.classList.remove('exam-hidden');
    if (message) setStatus(message);
  }

  function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      showFallback('当前浏览器不支持录音，请在下方输入朗读内容后提交文本评分。');
      App.toast('当前浏览器不支持麦克风录音，可改用文本评分', 'warn');
      return;
    }
    if (isRecording) return;

    setStatus('正在请求麦克风权限…');
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (mediaStream) {
      stream = mediaStream;
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        audioCtx.createMediaStreamSource(stream).connect(analyser);
        freqData = new Uint8Array(analyser.frequencyBinCount);
      }

      var mime = pickMime();
      try {
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      } catch (error) {
        cleanupStream();
        showFallback('录音初始化失败，请在下方输入朗读内容后提交文本评分。');
        return;
      }

      chunks = [];
      recorder.addEventListener('dataavailable', function (event) {
        if (event.data && event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('stop', finishRecording);
      recorder.start();

      isRecording = true;
      seconds = 0;
      timerNode.textContent = '00:00';
      timerNode.classList.remove('is-warn');
      recToggle.classList.add('is-recording');
      recToggle.setAttribute('aria-label', '停止录音');
      setTag('录音中');
      setStatus('正在录音，最长 60 秒；再次点击按钮结束。');
      if (audio) audio.classList.add('exam-hidden');

      timerId = window.setInterval(function () {
        seconds += 1;
        timerNode.textContent = formatClock(seconds);
        if (seconds >= MAX_SECONDS - 10) timerNode.classList.add('is-warn');
        if (seconds >= MAX_SECONDS) stopRecording();
      }, 1000);

      if (!reduceMotion && analyser) drawWave();
    }).catch(function (error) {
      cleanupStream();
      var message = error && error.name === 'NotAllowedError'
        ? '麦克风权限被拒绝，请在浏览器地址栏允许麦克风，或在下方输入朗读内容后提交文本评分。'
        : '无法访问麦克风，请在下方输入朗读内容后提交文本评分。';
      showFallback(message);
      App.toast('无法使用麦克风，可改用文本评分', 'warn');
    });
  }

  function stopRecording() {
    if (!isRecording) return;
    isRecording = false;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    cleanupStream();
    recToggle.classList.remove('is-recording');
    recToggle.setAttribute('aria-label', '开始录音');
    setTag('已录制');
    setStatus('录音结束，正在整理音频…');
  }

  function finishRecording() {
    if (!chunks.length) {
      setStatus('没有录到有效音频，请重新录音或在下方输入文本。');
      setTag('未开始');
      return;
    }
    var type = chunks[0].type || 'audio/webm';
    blob = new Blob(chunks, { type: type });
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(blob);

    if (audio) {
      audio.src = blobUrl;
      audio.classList.remove('exam-hidden');
    }
    submitBtn.disabled = false;
    setStatus('录音完成（' + formatClock(seconds) + '，' + Math.round(blob.size / 1024) + ' KB），可回放试听或直接提交评分。');
    setTag('已录制');
    if (blob.size > MAX_BYTES) {
      setStatus('音频超过 8MB，请缩短录音后重试。');
      submitBtn.disabled = true;
      App.toast('音频超过 8MB 上限', 'error');
    }
    if (reduceMotion) drawIdle();
  }

  function clearRecording() {
    if (isRecording) {
      isRecording = false;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      cleanupStream();
      recToggle.classList.remove('is-recording');
    }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = '';
    }
    blob = null;
    chunks = [];
    seconds = 0;
    if (timerNode) {
      timerNode.textContent = '00:00';
      timerNode.classList.remove('is-warn');
    }
    if (audio) {
      audio.removeAttribute('src');
      audio.load();
      audio.classList.add('exam-hidden');
    }
    if (submitBtn) submitBtn.disabled = true;
    setTag('未开始');
    setStatus('准备就绪，点击麦克风开始录音。');
    drawIdle();
  }

  /* ---------- 提交评分 ---------- */
  function collectFormData(withAudio) {
    var form = new FormData();
    form.append('prompt', promptPayload());
    var text = transcriptInput ? transcriptInput.value.trim() : '';
    if (text) form.append('transcript', text);
    if (withAudio && blob) {
      form.append('audio', blob, 'speaking.' + (blob.type.indexOf('mp4') >= 0 ? 'm4a' : 'webm'));
    }
    return form;
  }

  function submitSpeaking(withAudio) {
    if (pending) return;
    var text = transcriptInput ? transcriptInput.value.trim() : '';
    if (withAudio && !blob) {
      App.toast('请先录制音频或改输入文本', 'warn');
      return;
    }
    if (!withAudio && !text) {
      App.toast('请输入朗读内容后再提交', 'warn');
      return;
    }
    if (withAudio && blob && blob.size > MAX_BYTES) {
      App.toast('音频超过 8MB 上限', 'error');
      return;
    }

    pending = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '评分中…';
    }
    if (transcriptSubmit) transcriptSubmit.disabled = true;
    setState('评分中…');
    setStatus('正在上传并调用大模型评分，请稍候…');

    window.App.api('/api/ai/speaking', { method: 'POST', body: collectFormData(withAudio) })
      .then(function (data) {
        renderResult(data || {});
        setStatus('评分完成，可回放录音或点击“重新测评”。');
        if (fallback) fallback.classList.add('exam-hidden');
        App.toast('口语评分完成', 'success');
      })
      .catch(function (error) {
        if (error.code === 'AI_ASR_UNAVAILABLE') {
          showFallback(error.message + '（可输入刚才朗读的文本后重新评分）');
          setState('待补充文本', 'is-violet');
        } else if (error.code === 'AI_NOT_CONFIGURED') {
          var action = canConfigure
            ? '<a class="exam-btn exam-btn-primary exam-btn-sm" href="/exam.html-settings.html">去配置 AI 服务</a>'
            : '<span class="exam-tag">请联系管理员完成配置</span>';
          resultBox.innerHTML = '<div class="exam-notice is-error"><p>' + esc(error.message) + '</p>' + action + '</div>';
          setState('未配置');
        } else {
          setState('评分失败');
          setStatus(error.message || '评分失败，请重试。');
        }
        App.toast(error.message || '评分失败', 'error');
      })
      .then(function () {
        pending = false;
        if (submitBtn) {
          submitBtn.disabled = !blob;
          submitBtn.textContent = '提交评分';
        }
        if (transcriptSubmit) transcriptSubmit.disabled = false;
      });
  }

  /* ---------- 结果 ---------- */
  function renderResult(data) {
    var result = data.result || {};
    var dimensions = Array.isArray(result.dimensions) ? result.dimensions : [];
    var meta = data.meta || {};
    var usage = meta.usage || {};
    var sourceLabel = data.transcriptSource === 'cloud' ? '云端语音识别'
      : data.transcriptSource === 'text' ? '文本评分' : '转写文本';

    var rings = dimensions.map(function (dimension) {
      var max = Number(dimension.max) || 25;
      var score = Number(dimension.score) || 0;
      var percent = Math.max(0, Math.min(100, Math.round((score / max) * 100)));
      return '<div class="exam-ring-item">' +
        '<div class="exam-ring" style="--p:' + percent + '">' +
          '<span class="exam-ring-inner">' +
            '<span class="exam-ring-score">' + esc(score) + '</span>' +
            '<span class="exam-ring-max">/ ' + esc(max) + '</span>' +
          '</span>' +
        '</div>' +
        '<span class="exam-ring-label">' + esc(dimension.label) + '</span>' +
        (dimension.comment ? '<span class="exam-ring-comment">' + esc(dimension.comment) + '</span>' : '') +
      '</div>';
    }).join('');

    var chips = [
      '模型 <b>' + esc(meta.model || '—') + '</b>',
      '耗时 <b>' + esc(meta.latency ? (meta.latency >= 1000 ? (meta.latency / 1000).toFixed(1) + ' 秒' : meta.latency + ' 毫秒') : '—') + '</b>',
      'Token <b>' + esc(usage.total != null ? usage.total : '—') + '</b>'
    ];
    if (meta.asr && meta.asr.model) chips.push('ASR <b>' + esc(meta.asr.model) + '</b>');

    resultBox.innerHTML =
      '<div class="exam-reveal">' +
        '<div class="exam-rings">' + rings + '</div>' +
        '<div class="exam-total-score">' +
          '<strong>' + esc(result.total != null ? result.total : 0) + '</strong>' +
          '<span>总分 / ' + esc(result.max || 100) + '</span>' +
        '</div>' +
        '<p class="exam-comment">' + esc(result.comment || '') + '</p>' +
        (result.reference ? '<p class="exam-reference"><span class="exam-answer-label">参考表达</span>' + esc(result.reference) + '</p>' : '') +
        '<div class="exam-transcript"><span class="exam-answer-label">转写文本 · ' + esc(sourceLabel) + '</span>' + esc(data.transcript || '—') + '</div>' +
        '<ul class="exam-meta-chips">' + chips.map(function (text) { return '<li>' + text + '</li>'; }).join('') + '</ul>' +
        '<div class="exam-btn-row" style="margin-top:16px">' +
          '<button type="button" class="exam-btn exam-btn-primary" data-speak-again>再测一次</button>' +
          '<a class="exam-btn exam-btn-ghost" href="/exam.html">返回考试中心</a>' +
        '</div>' +
      '</div>';

    setState('已评分 ' + (result.total != null ? result.total : 0) + ' 分', 'is-mint');
  }

  /* ---------- 事件绑定 ---------- */
  if (recToggle) {
    recToggle.addEventListener('click', function () {
      if (pending) return;
      if (isRecording) stopRecording();
      else startRecording();
    });
  }

  if (recReset) recReset.addEventListener('click', function () {
    if (pending) return;
    clearRecording();
  });

  if (submitBtn) {
    submitBtn.addEventListener('click', function () {
      submitSpeaking(true);
    });
  }

  if (transcriptSubmit) {
    transcriptSubmit.addEventListener('click', function () {
      submitSpeaking(false);
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      if (pending) return;
      clearRecording();
      setState('等待评分');
      resultBox.innerHTML =
        '<div class="exam-empty"><h3>等待新的测评</h3><p>选择题目并重新录音，或输入朗读文本后提交。</p></div>';
      if (fallback) fallback.classList.add('exam-hidden');
      if (transcriptInput) transcriptInput.value = '';
    });
  }

  main.addEventListener('click', function (event) {
    if (event.target.closest('[data-speak-again]')) {
      event.preventDefault();
      if (pending) return;
      clearRecording();
      setState('等待评分');
      resultBox.innerHTML =
        '<div class="exam-empty"><h3>再测一次</h3><p>重新录音后提交，新的结果会覆盖此区域并写入历史记录。</p></div>';
    }
  });

  window.addEventListener('resize', function () {
    if (!isRecording) sizeCanvas();
  });

  renderPrompts();
  sizeCanvas();
  if (!window.MediaRecorder) {
    showFallback('当前浏览器不支持 MediaRecorder，请直接输入朗读内容后提交文本评分。');
  }
})();
