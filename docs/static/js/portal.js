/* 门户交互：轮播、抽屉菜单、统计加载、手机版二维码、显示偏好。依赖 window.App */
(function () {
  'use strict';

  var doc = document;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function $(selector, root) {
    return (root || doc).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || doc).querySelectorAll(selector));
  }

  function store(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (error) {
      /* 隐私模式下忽略 */
    }
  }

  function readStore(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  /* ---------------- 抽屉菜单 ---------------- */
  (function initDrawer() {
    var toggle = $('[data-nav-toggle]');
    var nav = $('#primary-nav');
    var backdrop = $('[data-nav-backdrop]');
    if (!toggle || !nav || !backdrop) return;

    function setOpen(open) {
      nav.classList.toggle('is-open', open);
      backdrop.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      backdrop.setAttribute('aria-hidden', open ? 'false' : 'true');
      doc.body.classList.toggle('nav-open', open);
    }

    toggle.addEventListener('click', function () {
      setOpen(!nav.classList.contains('is-open'));
    });

    $$('[data-nav-close]').forEach(function (button) {
      button.addEventListener('click', function () { setOpen(false); });
    });

    backdrop.addEventListener('click', function () { setOpen(false); });

    $$('a', nav).forEach(function (link) {
      link.addEventListener('click', function () { setOpen(false); });
    });

    doc.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) setOpen(false);
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 900) setOpen(false);
    });
  })();

  /* ---------------- 首页轮播 ---------------- */
  $$('[data-carousel]').forEach(function (root) {
    var track = $('[data-carousel-track]', root);
    var slides = $$('[data-slide]', root);
    var dotsBox = $('[data-carousel-dots]', root);
    var prev = $('[data-carousel-prev]', root);
    var next = $('[data-carousel-next]', root);
    if (!track || slides.length < 2) return;

    var index = 0;
    var timer = null;
    var hovering = false;

    if (dotsBox) {
      slides.forEach(function (slide, i) {
        var dot = doc.createElement('button');
        var heading = slide.querySelector('h1, h2');
        dot.type = 'button';
        dot.className = 'hero-dot' + (i === 0 ? ' is-active' : '');
        dot.setAttribute('role', 'tab');
        dot.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
        dot.setAttribute('aria-label', '第 ' + (i + 1) + ' 屏' + (heading ? '：' + heading.textContent.trim() : ''));
        dot.addEventListener('click', function () { go(i); });
        dotsBox.appendChild(dot);
      });
    }

    function go(target) {
      index = (target + slides.length) % slides.length;
      track.style.transform = 'translate3d(-' + index * 100 + '%, 0, 0)';
      slides.forEach(function (slide, i) {
        var active = i === index;
        slide.setAttribute('aria-hidden', active ? 'false' : 'true');
        slide.classList.toggle('is-current', active);
      });
      $$('.hero-dot', root).forEach(function (dot, i) {
        dot.classList.toggle('is-active', i === index);
        dot.setAttribute('aria-selected', i === index ? 'true' : 'false');
      });
    }

    function restart() {
      if (timer) window.clearInterval(timer);
      timer = null;
      if (reduceMotion) return;
      timer = window.setInterval(function () {
        if (hovering || doc.hidden) return;
        go(index + 1);
      }, 6500);
    }

    if (prev) prev.addEventListener('click', function () { go(index - 1); restart(); });
    if (next) next.addEventListener('click', function () { go(index + 1); restart(); });

    root.addEventListener('mouseenter', function () { hovering = true; });
    root.addEventListener('mouseleave', function () { hovering = false; });
    root.addEventListener('focusin', function () { hovering = true; });
    root.addEventListener('focusout', function () { hovering = false; });

    root.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowLeft') { go(index - 1); restart(); }
      if (event.key === 'ArrowRight') { go(index + 1); restart(); }
    });

    var touchStartX = 0;
    var touchStartY = 0;
    var swiped = false;
    root.addEventListener('touchstart', function (event) {
      if (event.touches.length !== 1) return;
      touchStartX = event.touches[0].clientX;
      touchStartY = event.touches[0].clientY;
      swiped = false;
    }, { passive: true });
    root.addEventListener('touchend', function (event) {
      if (!event.changedTouches.length) return;
      var dx = event.changedTouches[0].clientX - touchStartX;
      var dy = event.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
        swiped = true;
        go(dx > 0 ? index - 1 : index + 1);
        restart();
      }
    });
    root.addEventListener('click', function (event) {
      if (swiped && event.target.closest('a')) {
        event.preventDefault();
        swiped = false;
      }
    });

    doc.addEventListener('visibilitychange', function () {
      if (!doc.hidden) restart();
    });

    go(0);
    restart();
  });

  /* ---------------- 公共统计 ---------------- */
  var statsWarned = false;

  function animateNumber(node, value) {
    var target = Number(value);
    if (!isFinite(target)) target = 0;
    if (reduceMotion) {
      node.textContent = target.toLocaleString('zh-CN');
      return;
    }
    var start = null;
    var duration = 700;
    function step(now) {
      if (start === null) start = now;
      var progress = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      node.textContent = Math.round(target * eased).toLocaleString('zh-CN');
      if (progress < 1) window.requestAnimationFrame(step);
    }
    window.requestAnimationFrame(step);
  }

  $$('[data-portal-stats]').forEach(function (block) {
    var note = $('[data-stats-note]', block);
    if (!window.App || !App.api) return;

    App.api('/api/public/stats').then(function (data) {
      ['sessions', 'transactions', 'blocked', 'schools'].forEach(function (key) {
        var node = $('[data-stat="' + key + '"]', block);
        if (node && data && data[key] !== undefined) animateNumber(node, data[key]);
      });
      if (note) {
        var time = App.formatTime(new Date());
        note.textContent = '实时演示数据 · 更新于 ' + time + ' · 数据均为虚构';
        note.classList.remove('is-error');
      }
    }).catch(function () {
      if (note) {
        note.textContent = '演示占位数据 · 实时统计暂不可用（页面不空白，数值为虚构占位）';
        note.classList.add('is-error');
      }
      if (!statsWarned && window.App) {
        statsWarned = true;
        App.toast('实时统计加载失败，已显示演示占位数据', 'warn');
      }
    });
  });

  /* ---------------- 手机版二维码 ---------------- */
  (function initMobileQr() {
    var modal = doc.getElementById('mobile-qr-modal');
    if (!modal) return;

    var image = $('[data-qr-image]', modal);
    var loading = $('[data-qr-loading]', modal);
    var urlInput = $('[data-mobile-url]', modal);
    var hint = $('[data-qr-hint]', modal);
    var copyBtn = $('[data-copy-mobile-url]', modal);
    var request = null;
    var currentUrl = '';

    function setHint(text, tone) {
      if (!hint) return;
      hint.textContent = text;
      hint.classList.remove('is-ok', 'is-warn');
      if (tone) hint.classList.add(tone);
    }

    function loadRuntime() {
      if (request) return request;
      if (!window.App || !App.api) {
        setHint('无法加载访问地址，请直接在浏览器地址栏查看本机局域网 IP。', 'is-warn');
        return Promise.resolve();
      }
      request = App.api('/api/runtime').then(function (data) {
        var urls = (data && data.urls) || {};
        var lan = Array.isArray(urls.lan) ? urls.lan : [];
        var base = lan.length ? lan[0] : urls.local;
        if (!base) throw new Error('NO_BASE');

        currentUrl = base.replace(/\/+$/, '') + '/mobile.html';
        if (urlInput) urlInput.value = currentUrl;

        if (image) {
          image.addEventListener('load', function () {
            image.hidden = false;
            if (loading) loading.hidden = true;
          }, { once: true });
          image.addEventListener('error', function () {
            if (loading) loading.textContent = '二维码生成失败，可复制链接手动打开。';
            setHint('二维码图片加载失败，请使用“复制链接”。', 'is-warn');
          }, { once: true });
          image.src = '/api/qr?url=' + encodeURIComponent(currentUrl);
        }

        if (lan.length) {
          setHint('手机与电脑连接同一 Wi-Fi 后，扫码即可访问移动端。', 'is-ok');
        } else {
          setHint('手机需与电脑同一 Wi-Fi，并使用局域网地址（当前仅检测到 localhost，无法直接扫码）。', 'is-warn');
        }
      }).catch(function () {
        request = null;
        setHint('无法获取局域网地址，请确认服务已启动，并在浏览器地址栏查看本机 IP。', 'is-warn');
        if (window.App) App.toast('获取局域网地址失败', 'error');
      });
      return request;
    }

    $$('[data-mobile-qr]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        if (window.App) App.openModal(modal);
        loadRuntime();
      });
    });

    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (!currentUrl) {
          if (window.App) App.toast('地址尚未加载完成，请稍候', 'warn');
          return;
        }
        if (!window.App) return;
        App.copyText(currentUrl).then(function (ok) {
          App.toast(ok ? '手机版链接已复制' : '复制失败，请手动选择地址复制', ok ? 'success' : 'error');
        });
      });
    }
  })();

  /* ---------------- 无障碍 / 长者版 ---------------- */
  (function initDisplayPrefs() {
    var root = doc.documentElement;
    var senior = $('[data-senior-toggle]');
    var contrast = $('[data-contrast-toggle]');

    function applySenior(on) {
      root.classList.toggle('is-senior', on);
      if (senior) senior.setAttribute('aria-pressed', on ? 'true' : 'false');
      store('portal.senior', on ? '1' : null);
    }

    function applyContrast(on) {
      root.classList.toggle('is-contrast', on);
      if (contrast) contrast.setAttribute('aria-pressed', on ? 'true' : 'false');
      store('portal.contrast', on ? '1' : null);
    }

    applySenior(readStore('portal.senior') === '1');
    applyContrast(readStore('portal.contrast') === '1');

    if (senior) {
      senior.addEventListener('click', function () {
        applySenior(!root.classList.contains('is-senior'));
        if (window.App) App.toast(root.classList.contains('is-senior') ? '已开启长者版大字号' : '已恢复标准字号', 'success');
      });
    }
    if (contrast) {
      contrast.addEventListener('click', function () {
        applyContrast(!root.classList.contains('is-contrast'));
        if (window.App) App.toast(root.classList.contains('is-contrast') ? '已开启高对比度显示' : '已恢复标准显示', 'success');
      });
    }
  })();
})();
