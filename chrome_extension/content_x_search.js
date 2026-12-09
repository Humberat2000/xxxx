(function () {
  'use strict';

  if (window.__xInpageSearchInstalled) return;
  window.__xInpageSearchInstalled = true;

  var activeRunId = 0;

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      var style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      var rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    } catch (e) {
      return false;
    }
  }

  function normalizeQuery(q) {
    return String(q || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeSearchTab(rawTab) {
    var t = String(rawTab || '').trim().toLowerCase();
    if (t === 'live' || t === 'latest') return 'live';
    if (t === 'media' || t === 'image' || t === 'images') return 'media';
    if (t === 'list' || t === 'lists') return 'list';
    return 'top';
  }

  function getCurrentSearchState() {
    try {
      var u = new URL(window.location.href);
      var path = u.pathname.replace(/\/+$/, '') || '/';
      return {
        isSearchPage: path === '/search',
        query: normalizeQuery(u.searchParams.get('q') || ''),
        searchTab: normalizeSearchTab(u.searchParams.get('f') || 'top'),
      };
    } catch (e) {
      return { isSearchPage: false, query: '', searchTab: 'top' };
    }
  }

  function hasAppShell() {
    return Boolean(
      document.querySelector(
        'a[data-testid="AppTabBar_Home_Link"], a[data-testid="AppTabBar_Explore_Link"], input[data-testid="SearchBox_Search_Input"], [data-testid="primaryColumn"], header[role="banner"], nav[role="navigation"], #react-root a[href="/home"]'
      )
    );
  }

  function isBlockedOrLoginPage() {
    var path = '';
    try {
      path = (window.location.pathname || '').toLowerCase();
    } catch (e) {}

    if (
      /^\/(i\/flow\/login|i\/flow\/signup|i\/flow\/consent|account\/access|login)(\/|$)/.test(path) ||
      /\/challenge/i.test(window.location.href || '')
    ) {
      return true;
    }

    var bodyText = '';
    try {
      bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 800);
    } catch (e) {}
    if (
      /rate limit|something went wrong|try again|verify you are human|确认你是真人|账户已被锁定|超出限制|请稍后再试/i.test(
        bodyText
      )
    ) {
      return true;
    }

    if (!hasAppShell() && /log in to x|sign in to x/i.test(bodyText)) {
      return true;
    }

    return false;
  }

  function findSearchInput() {
    var selectors = [
      'input[data-testid="SearchBox_Search_Input"]',
      'form[role="search"] input[type="search"]',
      'form[role="search"] input[type="text"]',
      'form[role="search"] input:not([type="hidden"])',
      'input[aria-label*="Search" i]',
      'input[aria-label*="搜索"]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        if (isElementVisible(list[j])) {
          return list[j];
        }
      }
    }
    return null;
  }

  function findExploreNavLink() {
    var selectors = [
      'a[data-testid="AppTabBar_Explore_Link"]',
      'nav a[href="/explore"]',
      'nav a[href^="/explore?"]',
      'a[href="/explore"]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        if (isElementVisible(list[j])) {
          return list[j];
        }
      }
    }
    return null;
  }

  async function ensureSearchInput(runId, timeoutMs) {
    var existing = findSearchInput();
    if (existing) return existing;

    var exploreLink = findExploreNavLink();
    if (exploreLink) {
      try {
        exploreLink.click();
      } catch (e) {}
    }

    var deadline = Date.now() + (timeoutMs || 1800);
    while (Date.now() < deadline) {
      if (runId !== activeRunId) return null;
      await sleep(75);
      var found = findSearchInput();
      if (found) return found;
      if (isBlockedOrLoginPage()) return null;
    }
    return findSearchInput();
  }

  function setReactInputValue(input, nextValue) {
    try {
      input.focus({ preventScroll: true });
    } catch (e) {
      try {
        input.focus();
      } catch (e2) {}
    }

    var desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(input, nextValue);
    } else {
      input.value = nextValue;
    }

    try {
      input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    } catch (e) {}
  }

  function dispatchEnterEvents(input) {
    var init = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    try {
      input.dispatchEvent(new KeyboardEvent('keydown', init));
    } catch (e) {}
    try {
      input.dispatchEvent(new KeyboardEvent('keypress', init));
    } catch (e) {}
    try {
      input.dispatchEvent(new KeyboardEvent('keyup', init));
    } catch (e) {}
  }

  function dismissTypeaheadPopup(input) {
    try {
      var esc = {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true,
      };
      if (input) input.dispatchEvent(new KeyboardEvent('keydown', esc));
      document.dispatchEvent(new KeyboardEvent('keydown', esc));
      if (input && typeof input.blur === 'function') {
        input.blur();
      }
    } catch (e) {}
  }

  async function submitSearchQuery(runId, input, query) {
    var targetNorm = normalizeQuery(query);
    setReactInputValue(input, targetNorm);
    await sleep(60);
    if (runId !== activeRunId) return false;

    if (normalizeQuery(input.value) !== targetNorm) {
      setReactInputValue(input, targetNorm);
      await sleep(40);
      if (runId !== activeRunId) return false;
    }

    dispatchEnterEvents(input);
    await sleep(170);
    if (runId !== activeRunId) return false;

    var stateAfterEnter = getCurrentSearchState();
    if (!(stateAfterEnter.isSearchPage && stateAfterEnter.query === targetNorm)) {
      var form = input.closest ? input.closest('form') : null;
      if (form) {
        try {
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        } catch (e) {}
      }
    }

    var deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      if (runId !== activeRunId) return false;
      var st = getCurrentSearchState();
      if (st.isSearchPage && st.query === targetNorm) {
        dismissTypeaheadPopup(input);
        return true;
      }
      await sleep(75);
    }

    var finalState = getCurrentSearchState();
    if (finalState.isSearchPage && finalState.query === targetNorm) {
      dismissTypeaheadPopup(input);
      return true;
    }
    return false;
  }

  function parseTabTypeFromElement(tabEl) {
    if (!tabEl) return '';
    var anchor = tabEl.tagName === 'A' ? tabEl : tabEl.closest ? tabEl.closest('a') : null;
    var href = anchor ? anchor.getAttribute('href') || '' : tabEl.getAttribute('href') || '';
    if (href) {
      try {
        var u = new URL(href, window.location.origin);
        if (u.pathname.replace(/\/+$/, '') === '/search') {
          var f = (u.searchParams.get('f') || '').toLowerCase();
          if (f === 'live') return 'live';
          if (f === 'media' || f === 'image') return 'media';
          if (f === 'list') return 'list';
          if (f === 'user') return 'user';
          if (!f || f === 'top') return 'top';
        }
      } catch (e) {}
    }

    var label = String(tabEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^(latest|live|最新|실시간)$/i.test(label)) return 'live';
    if (/^(media|媒体|メディア|미디어)$/i.test(label)) return 'media';
    if (/^(lists?|列表|リスト|리스트)$/i.test(label)) return 'list';
    if (/^(top|热门|話題|인기)$/i.test(label)) return 'top';
    return '';
  }

  function findSearchTabElement(desiredTab) {
    var scopes = [
      document.querySelector('[data-testid="primaryColumn"] [role="tablist"]'),
      document.querySelector('[role="tablist"]'),
    ];
    for (var s = 0; s < scopes.length; s++) {
      var scope = scopes[s];
      if (!scope) continue;
      var tabs = scope.querySelectorAll('[role="tab"]');
      for (var i = 0; i < tabs.length; i++) {
        var tab = tabs[i];
        if (!isElementVisible(tab)) continue;
        if (parseTabTypeFromElement(tab) === desiredTab) {
          return tab;
        }
      }
    }
    return null;
  }

  async function ensureDesiredSearchTab(runId, desiredTab) {
    var normalizedTab = normalizeSearchTab(desiredTab);
    var cur = getCurrentSearchState();
    if (cur.isSearchPage && cur.searchTab === normalizedTab) {
      return true;
    }

    var deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      if (runId !== activeRunId) return false;
      var tabEl = findSearchTabElement(normalizedTab);
      if (tabEl) {
        if (tabEl.getAttribute('aria-selected') === 'true') {
          return true;
        }
        try {
          tabEl.click();
        } catch (e) {
          return false;
        }
        await sleep(140);
        var updated = getCurrentSearchState();
        if (updated.searchTab === normalizedTab || tabEl.getAttribute('aria-selected') === 'true') {
          return true;
        }
      }
      await sleep(75);
    }

    return false;
  }

  async function handleInpageSearch(msg) {
    var runId = ++activeRunId;
    var query = normalizeQuery(msg && msg.query ? msg.query : '');
    var desiredTab = normalizeSearchTab(msg && msg.searchTab ? msg.searchTab : 'top');

    if (!query) {
      return { ok: false, fallbackNeeded: true, reason: 'empty_query' };
    }

    if (isBlockedOrLoginPage()) {
      return { ok: false, fallbackNeeded: false, blocked: true, reason: 'blocked_or_login' };
    }

    var current = getCurrentSearchState();
    if (current.isSearchPage && current.query === query) {
      if (current.searchTab === desiredTab) {
        return { ok: true, method: 'inpage_search', alreadyMatched: true };
      }
      var tabOnlyOk = await ensureDesiredSearchTab(runId, desiredTab);
      if (runId !== activeRunId) {
        return { ok: true, method: 'inpage_search', superseded: true };
      }
      if (tabOnlyOk) {
        return { ok: true, method: 'inpage_search', tabSwitched: true };
      }
    }

    var input = await ensureSearchInput(runId, 1800);
    if (runId !== activeRunId) {
      return { ok: true, method: 'inpage_search', superseded: true };
    }
    if (!input) {
      var blocked = isBlockedOrLoginPage();
      return {
        ok: false,
        fallbackNeeded: !blocked,
        blocked: blocked,
        reason: blocked ? 'blocked_or_login' : 'input_not_found',
      };
    }

    var submitted = await submitSearchQuery(runId, input, query);
    if (runId !== activeRunId) {
      return { ok: true, method: 'inpage_search', superseded: true };
    }
    if (!submitted) {
      var blockedAfter = isBlockedOrLoginPage();
      return {
        ok: false,
        fallbackNeeded: !blockedAfter,
        blocked: blockedAfter,
        reason: blockedAfter ? 'blocked_or_login' : 'submit_failed',
      };
    }

    var tabOk = await ensureDesiredSearchTab(runId, desiredTab);
    if (runId !== activeRunId) {
      return { ok: true, method: 'inpage_search', superseded: true };
    }

    return {
      ok: true,
      method: 'inpage_search',
      tabSwitched: Boolean(tabOk),
    };
  }

  async function handleInpageNavigate(msg) {
    var runId = ++activeRunId;
    var rawUrl = String((msg && msg.url) || '').trim();
    if (!rawUrl) {
      return { ok: false, fallbackNeeded: true, reason: 'empty_url' };
    }

    if (isBlockedOrLoginPage()) {
      return { ok: false, fallbackNeeded: false, blocked: true, reason: 'blocked_or_login' };
    }

    if (!hasAppShell() && !document.getElementById('react-root')) {
      return { ok: false, fallbackNeeded: true, reason: 'no_app_shell' };
    }

    var parsed;
    try {
      parsed = new URL(rawUrl, window.location.origin);
    } catch (e) {
      return { ok: false, fallbackNeeded: true, reason: 'invalid_url' };
    }

    var host = (parsed.hostname || '').toLowerCase();
    var isXHost = host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com');
    if (!isXHost) {
      return { ok: false, fallbackNeeded: true, reason: 'non_x_url' };
    }

    var nextRelative = (parsed.pathname || '/') + (parsed.search || '') + (parsed.hash || '');
    var curRelative = (window.location.pathname || '/') + (window.location.search || '') + (window.location.hash || '');
    if (nextRelative === curRelative) {
      return { ok: true, method: 'inpage_navigate', alreadyMatched: true };
    }

    try {
      dismissTypeaheadPopup(findSearchInput());
      var matchedAnchor = null;
      var anchors = document.querySelectorAll('#react-root a[href]');
      for (var i = 0; i < anchors.length; i++) {
        var hrefVal = anchors[i].getAttribute('href') || '';
        if (!hrefVal) continue;
        try {
          var aParsed = new URL(hrefVal, window.location.origin);
          if ((aParsed.pathname || '/') + (aParsed.search || '') === (parsed.pathname || '/') + (parsed.search || '')) {
            matchedAnchor = anchors[i];
            break;
          }
        } catch (err) {}
      }
      if (matchedAnchor && isElementVisible(matchedAnchor)) {
        matchedAnchor.click();
      } else {
        window.history.pushState(window.history.state || {}, '', nextRelative);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      }
    } catch (e) {
      return {
        ok: false,
        fallbackNeeded: true,
        reason: e && e.message ? e.message : 'pushstate_failed',
      };
    }

    await sleep(140);
    if (runId !== activeRunId) {
      return { ok: true, method: 'inpage_navigate', superseded: true };
    }

    if (isBlockedOrLoginPage()) {
      return { ok: false, fallbackNeeded: false, blocked: true, reason: 'blocked_or_login' };
    }

    return { ok: true, method: 'inpage_navigate' };
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg) return false;
    if (msg.type !== 'X_INPAGE_SEARCH' && msg.type !== 'X_INPAGE_NAVIGATE') return false;
    var handler = msg.type === 'X_INPAGE_NAVIGATE' ? handleInpageNavigate : handleInpageSearch;
    handler(msg)
      .then(function (res) {
        sendResponse(res);
      })
      .catch(function (err) {
        sendResponse({
          ok: false,
          fallbackNeeded: true,
          reason: err && err.message ? err.message : 'unexpected_error',
        });
      });
    return true;
  });
})();
