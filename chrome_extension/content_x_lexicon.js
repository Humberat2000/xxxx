(function () {
  'use strict';

  if (window.__xLexiconHoverInstalled) return;
  window.__xLexiconHoverInstalled = true;

  var HOST_ID = 'x-console-lexicon-hover-host';
  var SHOW_DELAY_MS = 90;
  var HIDE_DELAY_MS = 230;
  var TOAST_DURATION_MS = 3600;

  var termToZh = Object.create(null);
  var currentAnchor = null;
  var currentTag = '';
  var anchorHoverX = 0;
  var anchorHoverY = 0;
  var buttonHovering = false;
  var anchorHovering = false;
  var submittingTags = Object.create(null);
  var showTimer = null;
  var hideTimer = null;
  var toastTimer = null;
  var toastHovering = false;

  var shadowRootRef = null;
  var floatBtn = null;
  var highlightBox = null;
  var toastEl = null;

  function detectDarkTheme() {
    try {
      var bg = window.getComputedStyle(document.body || document.documentElement).backgroundColor;
      var m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (m) {
        var r = Number(m[1]);
        var g = Number(m[2]);
        var b = Number(m[3]);
        var luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        return luminance < 0.5;
      }
    } catch (e) {}
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function applyThemeVars(host) {
    if (!host) return;
    var dark = detectDarkTheme();
    host.setAttribute('data-theme', dark ? 'dark' : 'light');
  }

  function ensureShadowOverlay() {
    if (shadowRootRef && document.documentElement.contains(shadowRootRef.host)) {
      applyThemeVars(shadowRootRef.host);
      return shadowRootRef;
    }

    var existing = document.getElementById(HOST_ID);
    if (existing && existing.shadowRoot) {
      shadowRootRef = existing.shadowRoot;
      floatBtn = shadowRootRef.getElementById('xcl-float-btn');
      highlightBox = shadowRootRef.getElementById('xcl-highlight');
      toastEl = shadowRootRef.getElementById('xcl-toast');
      applyThemeVars(existing);
      return shadowRootRef;
    }

    var host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText =
      'position:fixed;inset:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647;';
    applyThemeVars(host);

    var root = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent =
      ':host{--bg:#ffffff;--bg-subtle:#f8fafc;--border:#e2e8f0;--text:#0f172a;--muted:#64748b;--accent:#16a34a;--accent-hover:#15803d;--warn:#d97706;--error:#dc2626;--shadow:0 8px 24px rgba(15,23,42,.14),0 2px 6px rgba(15,23,42,.08);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;}' +
      ':host([data-theme="dark"]){--bg:#0f172a;--bg-subtle:#1e293b;--border:#334155;--text:#f8fafc;--muted:#94a3b8;--accent:#22c55e;--accent-hover:#16a34a;--warn:#f59e0b;--error:#f87171;--shadow:0 10px 28px rgba(0,0,0,.48),0 2px 8px rgba(0,0,0,.32);}' +
      '.xcl-highlight{position:fixed;top:0;left:0;display:none;border-radius:4px;background:color-mix(in srgb,var(--accent) 12%,transparent);outline:1px solid color-mix(in srgb,var(--accent) 55%,transparent);pointer-events:none;box-sizing:border-box;}' +
      '.xcl-highlight.visible{display:block;}' +
      '.xcl-btn{position:fixed;top:0;left:0;display:none;align-items:center;justify-content:center;gap:4px;height:24px;min-width:24px;padding:0 8px;border-radius:999px;border:1px solid var(--border);background:var(--bg);color:var(--text);box-shadow:var(--shadow);font-size:11px;font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;pointer-events:auto;user-select:none;transition:background-color .14s ease,border-color .14s ease,color .14s ease,opacity .14s ease;opacity:0;}' +
      '.xcl-btn.visible{display:inline-flex;opacity:1;}' +
      '.xcl-btn.pos-above::after{content:"";position:absolute;left:-4px;right:-4px;top:100%;height:8px;}' +
      '.xcl-btn.pos-below::after{content:"";position:absolute;left:-4px;right:-4px;bottom:100%;height:8px;}' +
      '.xcl-btn:hover{border-color:var(--accent);color:var(--accent);}' +
      '.xcl-btn.in-lexicon{border-color:color-mix(in srgb,var(--accent) 45%,var(--border));color:var(--accent);background:var(--bg);}' +
      '.xcl-btn.loading{cursor:wait;opacity:.9;color:var(--muted);}' +
      '.xcl-btn svg{width:12px;height:12px;flex-shrink:0;}' +
      '.xcl-spin{animation:xclSpin .8s linear infinite;}' +
      '@keyframes xclSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
      '.xcl-toast{position:fixed;right:20px;bottom:20px;width:min(340px,calc(100vw - 32px));display:none;flex-direction:column;gap:6px;padding:12px 14px;border-radius:12px;border:1px solid var(--border);background:var(--bg);color:var(--text);box-shadow:var(--shadow);pointer-events:auto;opacity:0;transform:translateY(8px);transition:opacity .18s ease,transform .18s ease;}' +
      '.xcl-toast.visible{display:flex;opacity:1;transform:translateY(0);}' +
      '.xcl-toast-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}' +
      '.xcl-toast-title{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;line-height:1.4;}' +
      '.xcl-toast-title.success{color:var(--accent);}' +
      '.xcl-toast-title.duplicate{color:var(--warn);}' +
      '.xcl-toast-title.error{color:var(--error);}' +
      '.xcl-toast-close{border:none;background:transparent;color:var(--muted);cursor:pointer;padding:2px;line-height:1;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;}' +
      '.xcl-toast-close:hover{background:var(--bg-subtle);color:var(--text);}' +
      '.xcl-toast-langs{font-size:11px;line-height:1.5;color:var(--muted);word-break:break-word;}' +
      '.xcl-toast-langs strong{color:var(--text);font-weight:600;}' +
      '.xcl-toast-warn{font-size:11px;line-height:1.4;color:var(--warn);}';

    var highlight = document.createElement('div');
    highlight.id = 'xcl-highlight';
    highlight.className = 'xcl-highlight';

    var btn = document.createElement('button');
    btn.id = 'xcl-float-btn';
    btn.type = 'button';
    btn.className = 'xcl-btn';

    var stopOnly = function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }
    };
    btn.addEventListener('pointerdown', stopOnly, true);
    btn.addEventListener('mousedown', stopOnly, true);
    btn.addEventListener('mouseup', stopOnly, true);
    btn.addEventListener('click', function (e) {
      stopOnly(e);
      if (!currentTag) return;
      var key = currentTag.toLowerCase();
      if (submittingTags[key]) return;
      submitHashtagToLexicon(currentTag);
    });
    btn.addEventListener('mouseenter', function () {
      buttonHovering = true;
      clearHideTimer();
    });
    btn.addEventListener('mouseleave', function (e) {
      buttonHovering = false;
      var related = e.relatedTarget;
      if (currentAnchor && related && (related === currentAnchor || (currentAnchor.contains && currentAnchor.contains(related)))) {
        anchorHovering = true;
        clearHideTimer();
        return;
      }
      scheduleHide();
    });

    var toast = document.createElement('div');
    toast.id = 'xcl-toast';
    toast.className = 'xcl-toast';
    toast.addEventListener('mouseenter', function () {
      toastHovering = true;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
    });
    toast.addEventListener('mouseleave', function () {
      toastHovering = false;
      scheduleToastDismiss();
    });

    root.appendChild(style);
    root.appendChild(highlight);
    root.appendChild(btn);
    root.appendChild(toast);
    (document.documentElement || document.body).appendChild(host);

    shadowRootRef = root;
    highlightBox = highlight;
    floatBtn = btn;
    toastEl = toast;
    return root;
  }

  function svgPlus() {
    return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
  }

  function svgCheck() {
    return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>';
  }

  function svgSpinner() {
    return '<svg class="xcl-spin" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="8" r="5.5" stroke-opacity=".25"/><path d="M13.5 8a5.5 5.5 0 0 0-5.5-5.5" stroke-linecap="round"/></svg>';
  }

  function svgClose() {
    return '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function scheduleToastDismiss() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastHovering) return;
    toastTimer = setTimeout(function () {
      toastTimer = null;
      if (toastEl) toastEl.classList.remove('visible');
    }, TOAST_DURATION_MS);
  }

  function showToast(kind, title, langsLine, warnLine) {
    ensureShadowOverlay();
    if (!toastEl) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    var icon = kind === 'error' ? '' : svgCheck();
    var html =
      '<div class="xcl-toast-head">' +
      '<div class="xcl-toast-title ' + escapeHtml(kind) + '">' +
      icon +
      '<span>' + escapeHtml(title) + '</span>' +
      '</div>' +
      '<button type="button" class="xcl-toast-close" aria-label="关闭">' + svgClose() + '</button>' +
      '</div>';

    if (langsLine) {
      html += '<div class="xcl-toast-langs">' + langsLine + '</div>';
    }
    if (warnLine) {
      html += '<div class="xcl-toast-warn">' + escapeHtml(warnLine) + '</div>';
    }

    toastEl.innerHTML = html;
    var closeBtn = toastEl.querySelector('.xcl-toast-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (toastTimer) clearTimeout(toastTimer);
        toastEl.classList.remove('visible');
      });
    }

    toastEl.classList.add('visible');
    scheduleToastDismiss();
  }

  function resolveAnchorLineRect(anchor) {
    if (!anchor) return null;
    var rects = anchor.getClientRects ? anchor.getClientRects() : null;
    if (rects && rects.length > 1) {
      var best = null;
      var bestDist = Infinity;
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        if (!r || r.width <= 0 || r.height <= 0) continue;
        if (
          anchorHoverX >= r.left - 2 &&
          anchorHoverX <= r.right + 2 &&
          anchorHoverY >= r.top - 2 &&
          anchorHoverY <= r.bottom + 2
        ) {
          return r;
        }
        var dx = anchorHoverX < r.left ? r.left - anchorHoverX : anchorHoverX > r.right ? anchorHoverX - r.right : 0;
        var dy = anchorHoverY < r.top ? r.top - anchorHoverY : anchorHoverY > r.bottom ? anchorHoverY - r.bottom : 0;
        var dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = r;
        }
      }
      if (best) return best;
    }
    return anchor.getBoundingClientRect();
  }

  function renderFloatingButton() {
    ensureShadowOverlay();
    if (!floatBtn || !currentAnchor || !currentTag || !document.contains(currentAnchor)) {
      hideFloatingButton();
      return;
    }

    var rect = resolveAnchorLineRect(currentAnchor);
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      hideFloatingButton();
      return;
    }

    var key = currentTag.toLowerCase();
    var knownZh = termToZh[key] || '';
    var tagSubmitting = !!submittingTags[key];

    if (tagSubmitting) {
      floatBtn.innerHTML = svgSpinner() + '<span>收录</span>';
      floatBtn.title = '正在检测四语重复并收录 #' + currentTag + '...';
    } else if (knownZh) {
      floatBtn.innerHTML = svgCheck() + '<span>词库</span>';
      floatBtn.title = '已在词库中（展示为 #' + knownZh + '），点击可再次确认';
    } else {
      floatBtn.innerHTML = svgPlus() + '<span>词库</span>';
      floatBtn.title = '点击将 #' + currentTag + ' 加入控制台四语词库';
    }

    floatBtn.className = 'xcl-btn visible' + (knownZh ? ' in-lexicon' : '') + (tagSubmitting ? ' loading' : '');

    var btnWidth = floatBtn.offsetWidth || 56;
    var btnHeight = floatBtn.offsetHeight || 24;
    var gap = 4;

    var placement = 'above';
    var top = rect.top - btnHeight - gap;
    if (top < 8) {
      placement = 'below';
      top = Math.min(window.innerHeight - btnHeight - 8, rect.bottom + gap);
    }

    floatBtn.className =
      'xcl-btn visible pos-' +
      placement +
      (knownZh ? ' in-lexicon' : '') +
      (tagSubmitting ? ' loading' : '');

    var left;
    if (rect.width > btnWidth + 10 && anchorHoverX >= rect.left && anchorHoverX <= rect.right) {
      left = Math.max(rect.left, Math.min(anchorHoverX - btnWidth / 2, rect.right - btnWidth));
    } else {
      left = rect.left + (rect.width - btnWidth) / 2;
    }
    left = Math.max(8, Math.min(left, window.innerWidth - btnWidth - 8));

    floatBtn.style.left = Math.round(left) + 'px';
    floatBtn.style.top = Math.round(top) + 'px';

    if (highlightBox) {
      highlightBox.className = 'xcl-highlight visible';
      highlightBox.style.left = Math.round(rect.left - 2) + 'px';
      highlightBox.style.top = Math.round(rect.top - 1) + 'px';
      highlightBox.style.width = Math.round(rect.width + 4) + 'px';
      highlightBox.style.height = Math.round(rect.height + 2) + 'px';
    }
  }

  function clearShowTimer() {
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function hideFloatingButton() {
    clearShowTimer();
    clearHideTimer();
    currentAnchor = null;
    currentTag = '';
    anchorHovering = false;
    buttonHovering = false;
    if (floatBtn) {
      floatBtn.classList.remove('visible');
    }
    if (highlightBox) {
      highlightBox.classList.remove('visible');
    }
  }

  function scheduleHide() {
    clearHideTimer();
    hideTimer = setTimeout(function () {
      hideTimer = null;
      if (!anchorHovering && !buttonHovering) {
        hideFloatingButton();
      }
    }, HIDE_DELAY_MS);
  }

  function extractHashtagFromAnchor(anchor) {
    if (!anchor || anchor.tagName !== 'A') return null;
    if (anchor.closest('[role="tab"]')) return null;

    var href = anchor.getAttribute('href') || '';
    var isHashtagHref = /\/hashtag\//i.test(href) || /[?&]q=(?:%23|#)/i.test(href);
    var rawText = String(anchor.textContent || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!rawText) return null;
    if (rawText.charAt(0) === '$' || rawText.charAt(0) === '@') return null;
    if (!isHashtagHref && rawText.charAt(0) !== '#') return null;
    if (rawText.charAt(0) !== '#' && !/\/hashtag\//i.test(href)) return null;

    var clean = rawText.replace(/^#+/, '').trim();
    if (!clean && isHashtagHref) {
      var m = href.match(/\/hashtag\/([^/?#]+)/i);
      if (m && m[1]) {
        try {
          clean = decodeURIComponent(m[1]).replace(/^#+/, '').trim();
        } catch (e) {}
      }
    }
    if (!clean || clean.length > 80) return null;
    return clean;
  }

  function updateLocalCacheFromEntry(entry, displayZh) {
    if (!entry) return;
    var zh = displayZh || (Array.isArray(entry.zh) && entry.zh[0]) || '';
    if (!zh) return;
    ['zh', 'en', 'ja', 'ko'].forEach(function (lc) {
      var arr = entry[lc];
      if (!Array.isArray(arr)) return;
      arr.forEach(function (item) {
        var k = String(item || '').trim().replace(/^#+/, '').toLowerCase();
        if (k) termToZh[k] = zh;
      });
    });
  }

  function formatLangSummaryHtml(entry) {
    if (!entry) return '';
    var parts = [];
    if (Array.isArray(entry.zh) && entry.zh.length) {
      parts.push('<strong>中文</strong> ' + escapeHtml(entry.zh[0]));
    }
    if (Array.isArray(entry.en) && entry.en.length) {
      parts.push('<strong>EN</strong> ' + escapeHtml(entry.en[0]));
    }
    if (Array.isArray(entry.ja) && entry.ja.length) {
      parts.push('<strong>JA</strong> ' + escapeHtml(entry.ja[0]));
    }
    if (Array.isArray(entry.ko) && entry.ko.length) {
      parts.push('<strong>KO</strong> ' + escapeHtml(entry.ko[0]));
    }
    return parts.join(' · ');
  }

  function submitHashtagToLexicon(tag) {
    var key = String(tag || '').toLowerCase();
    if (!key || submittingTags[key]) return;
    submittingTags[key] = true;
    if (currentAnchor && currentTag.toLowerCase() === key) {
      renderFloatingButton();
    }

    try {
      chrome.runtime.sendMessage({ type: 'ADD_LEXICON_TAG', word: tag }, function (resp) {
        delete submittingTags[key];
        var stillHoveringSameTag =
          !!currentAnchor &&
          currentTag.toLowerCase() === key &&
          (anchorHovering || buttonHovering) &&
          document.contains(currentAnchor);

        if (chrome.runtime.lastError || !resp || !resp.ok) {
          var errMsg =
            (resp && resp.error) ||
            (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
            '请确认本地控制台服务已启动并刷新扩展';
          if (stillHoveringSameTag) {
            renderFloatingButton();
          } else if (currentTag.toLowerCase() === key) {
            hideFloatingButton();
          }
          showToast('error', '未能收录 #' + tag, escapeHtml(errMsg), '');
          return;
        }

        var displayZh = resp.displayZh || (resp.entry && resp.entry.zh && resp.entry.zh[0]) || resp.word || tag;
        termToZh[key] = displayZh;
        updateLocalCacheFromEntry(resp.entry, displayZh);
        if (stillHoveringSameTag) {
          renderFloatingButton();
        } else if (currentTag.toLowerCase() === key) {
          hideFloatingButton();
        }

        var summaryHtml = formatLangSummaryHtml(resp.entry);
        var warnText =
          Array.isArray(resp.warnings) && resp.warnings.length > 0 ? '提示：' + resp.warnings.join('；') : '';

        if (resp.existed) {
          showToast(
            'duplicate',
            '词库已存在（四语重复跳过）· 展示为 #' + displayZh,
            summaryHtml,
            warnText
          );
        } else {
          showToast(
            'success',
            '已补齐四语并收录 · 展示为 #' + displayZh,
            summaryHtml,
            warnText
          );
        }
      });
    } catch (err) {
      delete submittingTags[key];
      if (currentTag.toLowerCase() === key && (anchorHovering || buttonHovering)) {
        renderFloatingButton();
      } else if (currentTag.toLowerCase() === key) {
        hideFloatingButton();
      }
      showToast('error', '扩展通信异常', '请刷新当前 X 页面后重试', '');
    }
  }

  function syncLexiconCacheFromBg() {
    try {
      chrome.runtime.sendMessage({ type: 'GET_LEXICON_CACHE' }, function (resp) {
        if (chrome.runtime.lastError || !resp || !resp.ok) return;
        if (resp.termToZh && typeof resp.termToZh === 'object') {
          termToZh = Object.assign(Object.create(null), resp.termToZh);
          if (currentAnchor && currentTag) {
            renderFloatingButton();
          }
        }
      });
    } catch (e) {}
  }

  document.addEventListener(
    'mouseover',
    function (e) {
      if (buttonHovering) return;
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (shadowRootRef && shadowRootRef.host && (target === shadowRootRef.host || shadowRootRef.host.contains(target))) {
        return;
      }

      var anchor = target.closest('a');
      var tag = extractHashtagFromAnchor(anchor);
      if (!tag) return;

      anchorHovering = true;
      clearHideTimer();

      if (currentAnchor === anchor && currentTag === tag && floatBtn && floatBtn.classList.contains('visible')) {
        return;
      }

      var nextX = typeof e.clientX === 'number' ? e.clientX : 0;
      var nextY = typeof e.clientY === 'number' ? e.clientY : 0;
      clearShowTimer();
      var delay = floatBtn && floatBtn.classList.contains('visible') ? 105 : SHOW_DELAY_MS;
      showTimer = setTimeout(function () {
        showTimer = null;
        if (!anchorHovering || buttonHovering || !document.contains(anchor)) return;
        currentAnchor = anchor;
        currentTag = tag;
        anchorHoverX = nextX;
        anchorHoverY = nextY;
        renderFloatingButton();
      }, delay);
    },
    true
  );

  document.addEventListener(
    'mouseout',
    function (e) {
      if (!currentAnchor) return;
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var leftAnchor = target.closest('a');
      if (leftAnchor !== currentAnchor) return;
      var related = e.relatedTarget;
      if (related && currentAnchor.contains(related)) return;
      anchorHovering = false;
      clearShowTimer();
      scheduleHide();
    },
    true
  );

  window.addEventListener(
    'scroll',
    function () {
      hideFloatingButton();
    },
    true
  );

  window.addEventListener('resize', function () {
    hideFloatingButton();
  });

  document.addEventListener(
    'pointerdown',
    function (e) {
      if (!currentAnchor) return;
      var target = e.target;
      var path = typeof e.composedPath === 'function' ? e.composedPath() : null;
      if (
        shadowRootRef &&
        shadowRootRef.host &&
        ((path && path.indexOf(shadowRootRef.host) !== -1) ||
          (target && (target === shadowRootRef.host || shadowRootRef.host.contains(target))))
      ) {
        return;
      }
      hideFloatingButton();
    },
    true
  );

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      hideFloatingButton();
    }
  });

  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'LEXICON_CACHE_SYNC' && msg.termToZh && typeof msg.termToZh === 'object') {
        termToZh = Object.assign(Object.create(null), msg.termToZh);
        if (currentAnchor && currentTag) {
          renderFloatingButton();
        }
      }
    });
  } catch (e) {}

  syncLexiconCacheFromBg();
})();
