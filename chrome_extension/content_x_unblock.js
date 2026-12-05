(function () {
  'use strict';

  if (window.__xContentUnblockInstalled) return;
  window.__xContentUnblockInstalled = true;

  var REVEAL_BUTTON_LABELS = new Set([
    'show',
    'view',
    'show media',
    'view media',
    'view content',
    'yes, view profile',
    '显示',
    '查看',
    '显示媒体',
    '查看内容',
    '继续查看',
    '是，查看个人资料',
    '表示',
    '表示する',
    'はい、プロフィールを表示します',
  ]);

  var WARNING_CONTEXT_RE =
    /content warning|potentially sensitive|sensitive content|sensitive material|age-restricted|adult content|graphic violence|caution:\s*this profile|内容警告|敏感内容|可能包含.*敏感|该媒体可能包含|年龄限制|成人内容|作者将此内容标记|センシティブ/i;

  var IGNORED_TESTIDS = new Set([
    'tweet-text-show-more-link',
    'reply',
    'retweet',
    'like',
    'bookmark',
    'share',
    'caret',
    'User-Name',
    'tweetText',
  ]);

  function normalizeText(str) {
    return String(str || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function isExcludedButton(btn) {
    if (!btn || btn.dataset.xWarnClicked === '1') return true;
    var testId = btn.getAttribute('data-testid') || '';
    if (IGNORED_TESTIDS.has(testId)) return true;
    if (btn.closest('a[href]')) return true;
    if (btn.closest('[data-testid="tweetText"]')) return true;
    if (btn.closest('[data-testid="User-Name"]')) return true;
    return false;
  }

  function extractNonTweetText(el) {
    if (!el) return '';
    // Avoid reading regular tweet body text or usernames when checking for warning prompts
    var clone = el.cloneNode(true);
    var skipNodes = clone.querySelectorAll('[data-testid="tweetText"], [data-testid="User-Name"]');
    for (var i = 0; i < skipNodes.length; i++) {
      skipNodes[i].remove();
    }
    return clone.textContent || '';
  }

  function hasWarningAncestor(btn) {
    if (btn.closest('[data-testid="emptyState"]')) {
      var emptyBox = btn.closest('[data-testid="emptyState"]');
      if (WARNING_CONTEXT_RE.test(emptyBox.textContent || '')) return true;
    }

    var cur = btn.parentElement;
    for (var depth = 0; cur && depth < 6; depth++) {
      var tid = cur.getAttribute('data-testid') || '';
      if (tid === 'primaryColumn' || tid === 'cellInnerDiv') break;
      var safeText = extractNonTweetText(cur);
      if (WARNING_CONTEXT_RE.test(safeText)) {
        return true;
      }
      if (cur.tagName === 'ARTICLE') break;
      cur = cur.parentElement;
    }
    return false;
  }

  function clearMediaBlur(rootNode) {
    var scope = rootNode && rootNode.querySelectorAll ? rootNode : document;
    var mediaBoxes = scope.querySelectorAll(
      '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="media-container"]'
    );
    for (var i = 0; i < mediaBoxes.length; i++) {
      var box = mediaBoxes[i];
      var nodes = box.querySelectorAll('[style*="blur"]');
      for (var j = 0; j < nodes.length; j++) {
        nodes[j].style.filter = 'none';
      }
      if (box.style && String(box.style.filter || '').indexOf('blur') !== -1) {
        box.style.filter = 'none';
      }
    }
  }

  function sweepWarnings(rootNode) {
    var scope = rootNode && rootNode.querySelectorAll ? rootNode : document;
    var candidates = scope.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < candidates.length; i++) {
      var btn = candidates[i];
      if (isExcludedButton(btn)) continue;
      var label = normalizeText(btn.textContent);
      if (!REVEAL_BUTTON_LABELS.has(label)) continue;
      if (!hasWarningAncestor(btn)) continue;

      btn.dataset.xWarnClicked = '1';
      try {
        btn.click();
      } catch (e) {}
    }
    clearMediaBlur(scope);
  }

  var scheduled = false;
  function scheduleSweep() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      sweepWarnings(document);
    });
  }

  function startObserver() {
    sweepWarnings(document);
    var target = document.body || document.documentElement;
    if (!target) return;
    var observer = new MutationObserver(function () {
      scheduleSweep();
    });
    observer.observe(target, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();
