'use strict';

var lastPushedToken = '';
var lastPushedTokenFp = '';
var lastPushedByOrigin = {};
var lastSyncAt = '';
var activeConsoleOrigin = '';
var cookieRecheckTimer = null;
var cachedLexicon = {
  zhWords: [],
  termToZh: {},
  updatedAt: 0,
};

function isXUrl(url) {
  if (!url) return false;
  return /^https?:\/\/([^/]+\.)?(x|twitter)\.com(\/|$)/i.test(url);
}

function isConsoleUrl(url) {
  if (!url) return false;
  try {
    var u = new URL(String(url));
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || /\.run\.app$/i.test(u.hostname);
  } catch (e) {
    return false;
  }
}

function setActiveConsoleOrigin(origin) {
  if (!origin) return;
  activeConsoleOrigin = origin;
  try {
    if (chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ xConsoleOrigin: origin });
    }
  } catch (e) {}
}

function buildTermToZhMap(entries) {
  var map = {};
  if (!Array.isArray(entries)) return map;
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    if (!entry || typeof entry !== 'object') continue;
    var zhArr = Array.isArray(entry.zh) ? entry.zh : [];
    var displayZh = zhArr.length > 0 ? String(zhArr[0] || '').trim().replace(/^#+/, '').trim() : '';
    if (!displayZh) continue;
    ['zh', 'en', 'ja', 'ko'].forEach(function (lc) {
      var list = Array.isArray(entry[lc]) ? entry[lc] : [];
      for (var j = 0; j < list.length; j++) {
        var k = String(list[j] || '').trim().replace(/^#+/, '').toLowerCase();
        if (k && !map[k]) {
          map[k] = displayZh;
        }
      }
    });
  }
  return map;
}

function updateLexiconCache(entries, zhWords) {
  var termToZh = buildTermToZhMap(entries);
  var wordsList = Array.isArray(zhWords) ? zhWords : [];
  cachedLexicon = {
    zhWords: wordsList,
    termToZh: termToZh,
    updatedAt: Date.now(),
  };
  try {
    if (chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        xLexiconCache: {
          zhWords: wordsList,
          termToZh: termToZh,
          updatedAt: cachedLexicon.updatedAt,
        },
      });
    }
  } catch (e) {}
  return cachedLexicon;
}

async function ensureLexiconCacheLoadedFromStorage() {
  if (cachedLexicon.updatedAt > 0) return;
  try {
    if (chrome.storage && chrome.storage.local) {
      var stored = await chrome.storage.local.get(['xLexiconCache']);
      if (stored && stored.xLexiconCache && typeof stored.xLexiconCache.termToZh === 'object') {
        cachedLexicon = {
          zhWords: Array.isArray(stored.xLexiconCache.zhWords) ? stored.xLexiconCache.zhWords : [],
          termToZh: stored.xLexiconCache.termToZh || {},
          updatedAt: Number(stored.xLexiconCache.updatedAt || Date.now()),
        };
      }
    }
  } catch (e) {}
}

async function resolveConsoleOriginCandidates(preferredOrigin) {
  var localCandidates = [];
  var remoteCandidates = [];
  var seen = {};
  var pushUnique = function (org, intoFront) {
    if (!org || seen[org]) return;
    seen[org] = true;
    if (intoFront) {
      localCandidates.unshift(org);
      return;
    }
    if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(org)) {
      localCandidates.push(org);
    } else {
      remoteCandidates.push(org);
    }
  };

  if (preferredOrigin) pushUnique(preferredOrigin, true);
  if (activeConsoleOrigin) pushUnique(activeConsoleOrigin, false);

  try {
    var allTabs = await chrome.tabs.query({});
    for (var i = 0; i < allTabs.length; i++) {
      var tab = allTabs[i];
      if (!tab || !tab.url || !isConsoleUrl(tab.url)) continue;
      try {
        pushUnique(new URL(tab.url).origin, false);
      } catch (e) {}
    }
  } catch (e) {}

  try {
    if (chrome.storage && chrome.storage.local) {
      var stored = await chrome.storage.local.get(['xConsoleOrigin']);
      if (stored && stored.xConsoleOrigin) pushUnique(String(stored.xConsoleOrigin), false);
    }
  } catch (e) {}

  pushUnique('http://127.0.0.1:8765', false);
  pushUnique('http://localhost:8765', false);
  pushUnique('http://127.0.0.1:3000', false);
  pushUnique('http://localhost:3000', false);

  // Preferred/active console origin first, then local origins, then remote origins.
  return localCandidates.concat(remoteCandidates);
}

async function fetchJsonWithOriginFallback(path, fetchOptions, preferredOrigin) {
  var origins = await resolveConsoleOriginCandidates(preferredOrigin);
  var lastNonNetErr = null;
  var failedOrigins = [];
  for (var i = 0; i < origins.length; i++) {
    var origin = origins[i];
    try {
      var reqOpts = Object.assign({ cache: 'no-store' }, fetchOptions || {});
      if (/\.run\.app$/i.test(origin)) {
        reqOpts.credentials = 'include';
      }
      var resp = await fetch(origin + path, reqOpts);
      var ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('application/json')) {
        var snippet = '';
        try {
          snippet = (await resp.text()).replace(/\s+/g, ' ').trim().slice(0, 120);
        } catch (e) {}
        failedOrigins.push(origin + ' (非JSON响应 HTTP ' + resp.status + (snippet ? ': ' + snippet.slice(0, 40) : '') + ')');
        continue;
      }
      if (!resp.ok) {
        var errBody = null;
        try {
          errBody = await resp.json();
        } catch (e) {}
        var errMsg = (errBody && errBody.detail) || 'HTTP ' + resp.status;
        if (resp.status === 404 && origins.length > 1) {
          failedOrigins.push(origin + ' (404)');
          continue;
        }
        lastNonNetErr = new Error(errMsg);
        throw lastNonNetErr;
      }
      var data = await resp.json();
      setActiveConsoleOrigin(origin);
      return { origin: origin, data: data };
    } catch (err) {
      if (lastNonNetErr && err === lastNonNetErr) {
        throw err;
      }
      var msg = err && err.message ? err.message : String(err);
      failedOrigins.push(origin + ' (' + msg + ')');
    }
  }
  throw new Error(
    '无法连接本地控制台服务（请确认已双击「启动.bat」或运行 npm run dev，且在 chrome://extensions 重新加载了最新扩展）。已尝试：' +
      failedOrigins.slice(0, 3).join('；')
  );
}

async function refreshLexiconCacheFromBackend() {
  try {
    var res = await fetchJsonWithOriginFallback('/api/lexicon/builtin', { method: 'GET' });
    if (res && res.data && Array.isArray(res.data.entries)) {
      updateLexiconCache(res.data.entries, res.data.zhWords || []);
    }
  } catch (e) {}
}

async function broadcastLexiconUpdate(payload) {
  try {
    var allTabs = await chrome.tabs.query({});
    for (var i = 0; i < allTabs.length; i++) {
      var tab = allTabs[i];
      if (!tab || typeof tab.id !== 'number' || !tab.url) continue;
      if (isConsoleUrl(tab.url)) {
        try {
          chrome.tabs.sendMessage(
            tab.id,
            {
              type: 'LEXICON_UPDATED',
              entries: payload.entries || [],
              zhWords: payload.zhWords || [],
              word: payload.word || '',
              displayZh: payload.displayZh || '',
              existed: Boolean(payload.existed),
            },
            function () {
              void chrome.runtime.lastError;
            }
          );
        } catch (e) {}
      } else if (isXUrl(tab.url)) {
        try {
          chrome.tabs.sendMessage(
            tab.id,
            {
              type: 'LEXICON_CACHE_SYNC',
              termToZh: cachedLexicon.termToZh,
              zhWords: cachedLexicon.zhWords,
            },
            function () {
              void chrome.runtime.lastError;
            }
          );
        } catch (e) {}
      }
    }
  } catch (e) {}
}

function isAllowedTargetUrl(url) {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

function getSplitNoneId() {
  return typeof chrome.tabs.SPLIT_VIEW_ID_NONE === 'number' ? chrome.tabs.SPLIT_VIEW_ID_NONE : -1;
}

function isInSplitView(tab) {
  if (!tab || typeof tab.splitViewId !== 'number') return false;
  return tab.splitViewId !== getSplitNoneId();
}

function formatNowTime() {
  var d = new Date();
  var pad = function (n) {
    return n < 10 ? '0' + n : String(n);
  };
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

var AUTO_NAV_COOLDOWN_MS = 2000;
var xNavState = {
  tabId: null,
  lastUrl: '',
  lastQueryKey: '',
  lastNavAt: 0,
  pendingUrl: '',
  pendingQuery: '',
  pendingSearchTab: '',
  pendingSameWindow: true,
  pendingInSplitView: false,
  pendingTimer: null,
};

async function findTargetXTab(senderTab) {
  var activeSender = senderTab;
  if (senderTab && typeof senderTab.id === 'number') {
    try {
      activeSender = await chrome.tabs.get(senderTab.id);
    } catch (e) {}
  }
  var senderWinId = activeSender && typeof activeSender.windowId === 'number' ? activeSender.windowId : undefined;
  var senderId = activeSender && typeof activeSender.id === 'number' ? activeSender.id : -1;
  var senderIndex = activeSender && typeof activeSender.index === 'number' ? activeSender.index : -1;
  var senderSplitId = isInSplitView(activeSender) ? activeSender.splitViewId : getSplitNoneId();

  if (typeof senderWinId === 'number') {
    var winTabs = await chrome.tabs.query({ windowId: senderWinId });

    // Priority 1: Paired tab in the same Chrome Split View (even if it is currently on chrome://newtab or another page)
    if (senderSplitId !== getSplitNoneId()) {
      var splitPartner = winTabs.find(function (t) {
        return t.id !== senderId && t.splitViewId === senderSplitId;
      });
      if (splitPartner) {
        return { tab: splitPartner, sameWindow: true, inSplitView: true };
      }
    }

    // Priority 2: Previously paired/tracked X tab in the same window
    if (typeof xNavState.tabId === 'number') {
      var trackedSameWin = winTabs.find(function (t) {
        return t.id === xNavState.tabId && t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
      });
      if (trackedSameWin) {
        return { tab: trackedSameWin, sameWindow: true, inSplitView: false };
      }
    }

    // Priority 3: X tab in the same window (prefer tab to the right of console)
    var sameWinX = winTabs.filter(function (t) {
      return t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
    });
    if (sameWinX.length > 0) {
      var rightPane = sameWinX.find(function (t) {
        return typeof t.index === 'number' && t.index > senderIndex;
      });
      return { tab: rightPane || sameWinX[0], sameWindow: true, inSplitView: false };
    }
  }

  // Priority 4: Tracked X tab or any X tab in another window
  var allTabs = await chrome.tabs.query({});
  if (typeof xNavState.tabId === 'number') {
    var trackedAny = allTabs.find(function (t) {
      return t.id === xNavState.tabId && t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
    });
    if (trackedAny) {
      return { tab: trackedAny, sameWindow: false, inSplitView: false };
    }
  }

  var anyX = allTabs.find(function (t) {
    return t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
  });
  if (anyX) {
    return { tab: anyX, sameWindow: false, inSplitView: false };
  }
  return { tab: null, sameWindow: false, inSplitView: false };
}

async function tryPairSplitView(leftTab, rightTab) {
  try {
    if (!leftTab || !rightTab || leftTab.id === rightTab.id) return false;
    var noneId = getSplitNoneId();
    if (
      typeof leftTab.splitViewId === 'number' &&
      leftTab.splitViewId !== noneId &&
      rightTab.splitViewId === leftTab.splitViewId
    ) {
      return true;
    }
    if (typeof chrome.tabs.createSplit !== 'function') {
      return false;
    }
    if (rightTab.windowId !== leftTab.windowId) {
      await chrome.tabs.move(rightTab.id, { windowId: leftTab.windowId, index: leftTab.index + 1 });
    } else if (rightTab.index !== leftTab.index + 1) {
      await chrome.tabs.move(rightTab.id, { index: leftTab.index + 1 });
    }
    await chrome.tabs.createSplit([leftTab.id, rightTab.id]);
    return true;
  } catch (e) {
    return false;
  }
}

async function createRightSplitOrTab(senderTab, targetUrl, makeActiveIfRegularTab) {
  var winId = senderTab && typeof senderTab.windowId === 'number' ? senderTab.windowId : undefined;
  var targetIndex = senderTab && typeof senderTab.index === 'number' ? senderTab.index + 1 : undefined;

  // Try Chrome native splitWithTabId option if supported
  if (senderTab && typeof senderTab.id === 'number') {
    try {
      var splitCreateProps = {
        url: targetUrl,
        splitWithTabId: senderTab.id,
        active: false,
      };
      var splitCreated = await chrome.tabs.create(splitCreateProps);
      if (splitCreated && typeof splitCreated.id === 'number') {
        var pairedDirect = isInSplitView(splitCreated);
        if (!pairedDirect) {
          pairedDirect = await tryPairSplitView(senderTab, splitCreated);
        }
        return { tab: splitCreated, inSplitView: pairedDirect };
      }
    } catch (e) {
      // Browser schema does not support splitWithTabId; fall back cleanly below
    }
  }

  var createProps = { url: targetUrl, active: Boolean(makeActiveIfRegularTab) };
  if (typeof winId === 'number') createProps.windowId = winId;
  if (typeof targetIndex === 'number') createProps.index = targetIndex;
  var createdTab = await chrome.tabs.create(createProps);
  var paired = false;
  if (senderTab && createdTab && typeof createdTab.id === 'number') {
    paired = await tryPairSplitView(senderTab, createdTab);
  }
  return { tab: createdTab, inSplitView: paired };
}

async function computeTokenFingerprint(token) {
  var clean = String(token || '').trim();
  if (!clean) return '';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean));
      var bytes = new Uint8Array(buf);
      var hex = '';
      for (var i = 0; i < bytes.length && i < 8; i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
      }
      return hex;
    }
  } catch (e) {}
  return 'len_' + clean.length + '_' + clean.slice(-4);
}

async function readXAuthToken(preferredStoreId, preferredDomain) {
  try {
    var allCookies = await chrome.cookies.getAll({ name: 'auth_token' });
    var xCookies = (allCookies || []).filter(function (c) {
      if (!c || !c.value || !c.value.trim()) return false;
      var dom = String(c.domain || '').toLowerCase();
      return dom === 'x.com' || dom.endsWith('.x.com') || dom === 'twitter.com' || dom.endsWith('.twitter.com');
    });
    if (xCookies.length > 0) {
      var prefDom = String(preferredDomain || '').toLowerCase();
      xCookies.sort(function (a, b) {
        var scoreA = 0;
        var scoreB = 0;
        if (preferredStoreId) {
          if (a.storeId === preferredStoreId) scoreA += 20;
          if (b.storeId === preferredStoreId) scoreB += 20;
        }
        var domA = String(a.domain || '').toLowerCase();
        var domB = String(b.domain || '').toLowerCase();
        if (prefDom) {
          if (domA.indexOf(prefDom) !== -1) scoreA += 10;
          if (domB.indexOf(prefDom) !== -1) scoreB += 10;
        }
        if (domA.indexOf('x.com') !== -1) scoreA += 5;
        if (domB.indexOf('x.com') !== -1) scoreB += 5;
        return scoreB - scoreA;
      });
      return xCookies[0].value.trim();
    }
  } catch (e) {}

  var urls = ['https://x.com', 'https://twitter.com'];
  for (var i = 0; i < urls.length; i++) {
    try {
      var getOpts = { url: urls[i], name: 'auth_token' };
      if (preferredStoreId) getOpts.storeId = preferredStoreId;
      var cookie = await chrome.cookies.get(getOpts);
      if (cookie && cookie.value && cookie.value.trim()) {
        return cookie.value.trim();
      }
    } catch (e) {}
  }
  return '';
}

async function broadcastTokenSyncedToConsoleTabs(payload) {
  try {
    var allTabs = await chrome.tabs.query({});
    for (var i = 0; i < allTabs.length; i++) {
      var tab = allTabs[i];
      if (!tab || typeof tab.id !== 'number' || !tab.url || !isConsoleUrl(tab.url)) continue;
      try {
        chrome.tabs.sendMessage(
          tab.id,
          Object.assign({ type: 'TOKEN_SYNCED' }, payload || {}),
          function () {
            void chrome.runtime.lastError;
          }
        );
      } catch (e) {}
    }
  } catch (e) {}
}

async function syncTokenToBackend(optsOrOriginUrl, legacyForce) {
  var opts =
    optsOrOriginUrl && typeof optsOrOriginUrl === 'object'
      ? optsOrOriginUrl
      : { preferredOrigin: typeof optsOrOriginUrl === 'string' ? optsOrOriginUrl : '', force: Boolean(legacyForce) };

  var preferredOrigin = String(opts.preferredOrigin || activeConsoleOrigin || '').trim();
  var force = Boolean(opts.force);
  var explicitToken = String(opts.explicitToken || '').trim();
  var token = explicitToken || (await readXAuthToken(opts.storeId, opts.preferredDomain));
  if (!token) {
    return {
      ok: true,
      synced: false,
      changed: false,
      auth_token: '',
      token_fingerprint: '',
      detail: '尚未在 Chrome 中检测到 X 登录状态（auth_token）',
    };
  }

  var fp = await computeTokenFingerprint(token);
  var originKey = preferredOrigin || '__default__';
  var backendMismatch =
    typeof opts.backendTokenFingerprint === 'string' && opts.backendTokenFingerprint !== fp;
  var tokenChangedFromMemory = Boolean(lastPushedToken && lastPushedToken !== token);

  var storedPrevFp = lastPushedTokenFp;
  if (!storedPrevFp) {
    try {
      if (chrome.storage && chrome.storage.local) {
        var st = await chrome.storage.local.get(['lastXAuthTokenFp']);
        if (st && st.lastXAuthTokenFp) storedPrevFp = String(st.lastXAuthTokenFp);
      }
    } catch (e) {}
  }
  var tokenChangedFromStorage = Boolean(storedPrevFp && storedPrevFp !== fp);
  var alreadySyncedThisOrigin = Boolean(lastPushedByOrigin[originKey] === token && lastSyncAt);

  if (
    !force &&
    (alreadySyncedThisOrigin || (storedPrevFp && storedPrevFp === fp && typeof opts.backendTokenFingerprint !== 'string')) &&
    !tokenChangedFromMemory &&
    !tokenChangedFromStorage &&
    !backendMismatch
  ) {
    lastPushedToken = token;
    lastPushedTokenFp = fp;
    if (preferredOrigin) lastPushedByOrigin[preferredOrigin] = token;
    if (!lastSyncAt) lastSyncAt = formatNowTime();
    return {
      ok: true,
      synced: true,
      changed: false,
      auth_token: token,
      token_fingerprint: fp,
      detail: 'auth_token 已是最新',
      lastSyncAt: lastSyncAt,
    };
  }

  var pushChanged = tokenChangedFromMemory || tokenChangedFromStorage || backendMismatch;
  var pushedOk = false;
  var resolvedOrigin = preferredOrigin;

  try {
    var res = await fetchJsonWithOriginFallback(
      '/api/x-browser/extension-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_token: token }),
      },
      preferredOrigin
    );
    if (!res || !res.data || res.data.ok === false) {
      throw new Error('同步失败');
    }
    pushedOk = true;
    if (res.origin) resolvedOrigin = res.origin;
    if (res.data.changed) pushChanged = true;
  } catch (err) {
    // If direct fetch from background failed (e.g. IAP-protected .run.app), broadcast to open console tabs only when token actually changed.
    if (opts.broadcastToTabs && pushChanged) {
      await broadcastTokenSyncedToConsoleTabs({
        ok: true,
        synced: false,
        changed: true,
        auth_token: token,
        token_fingerprint: fp,
        lastSyncAt: formatNowTime(),
        detail: '检测到 X 账号切换，正在同步最新 auth_token',
      });
    }
    return {
      ok: false,
      synced: false,
      changed: pushChanged,
      auth_token: token,
      token_fingerprint: fp,
      detail: '回传本地服务失败: ' + (err && err.message ? err.message : String(err)),
    };
  }

  if (pushedOk) {
    lastPushedToken = token;
    lastPushedTokenFp = fp;
    if (resolvedOrigin) lastPushedByOrigin[resolvedOrigin] = token;
    if (preferredOrigin) lastPushedByOrigin[preferredOrigin] = token;
    lastSyncAt = formatNowTime();
    try {
      if (chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ lastXAuthTokenFp: fp });
      }
    } catch (e) {}

    var detailMsg = pushChanged
      ? '检测到 X 账号切换，已自动同步最新 auth_token'
      : '当前 auth_token 已是 X 页面最新账号凭证';

    if (pushChanged) {
      await broadcastTokenSyncedToConsoleTabs({
        ok: true,
        synced: true,
        changed: true,
        auth_token: token,
        token_fingerprint: fp,
        lastSyncAt: lastSyncAt,
        detail: detailMsg,
      });
    }
    return {
      ok: true,
      synced: true,
      changed: pushChanged,
      auth_token: token,
      token_fingerprint: fp,
      detail: detailMsg,
      lastSyncAt: lastSyncAt,
    };
  }
}

function scheduleCookieTokenRecheck(delayMs, storeId, preferredDomain) {
  if (cookieRecheckTimer) {
    clearTimeout(cookieRecheckTimer);
    cookieRecheckTimer = null;
  }
  cookieRecheckTimer = setTimeout(function () {
    cookieRecheckTimer = null;
    syncTokenToBackend({
      preferredOrigin: activeConsoleOrigin,
      storeId: storeId,
      preferredDomain: preferredDomain,
      force: false,
      broadcastToTabs: true,
    });
  }, delayMs);
}

chrome.cookies.onChanged.addListener(function (changeInfo) {
  if (!changeInfo || !changeInfo.cookie) return;
  var cookie = changeInfo.cookie;
  var domain = String(cookie.domain || '').toLowerCase();
  if (domain.indexOf('x.com') === -1 && domain.indexOf('twitter.com') === -1) return;

  if (cookie.name === 'auth_token') {
    if (changeInfo.removed) {
      lastPushedToken = '';
      lastPushedTokenFp = '';
      lastPushedByOrigin = {};
      scheduleCookieTokenRecheck(500, cookie.storeId, domain);
      return;
    }
    var newVal = String(cookie.value || '').trim();
    if (!newVal) return;
    if (cookieRecheckTimer) {
      clearTimeout(cookieRecheckTimer);
      cookieRecheckTimer = null;
    }
    syncTokenToBackend({
      preferredOrigin: activeConsoleOrigin,
      explicitToken: newVal,
      storeId: cookie.storeId,
      preferredDomain: domain,
      force: false,
      broadcastToTabs: true,
    });
    return;
  }

  // X account switches also update twid (user ID cookie); re-read auth_token shortly after to catch every switch.
  if (cookie.name === 'twid' && !changeInfo.removed) {
    scheduleCookieTokenRecheck(350, cookie.storeId, domain);
  }
});

function normalizeCompareUrl(rawUrl) {
  try {
    var u = new URL(String(rawUrl || '').trim());
    var host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^twitter\.com$/, 'x.com');
    var pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.protocol + '//' + host + pathname + u.search;
  } catch (e) {
    return String(rawUrl || '').trim();
  }
}

function normalizeQueryText(q) {
  return String(q || '').replace(/\s+/g, ' ').trim();
}

function normalizeSearchTabName(rawTab) {
  var t = String(rawTab || '').trim().toLowerCase();
  if (t === 'live' || t === 'latest') return 'live';
  if (t === 'media' || t === 'image' || t === 'images') return 'media';
  if (t === 'list' || t === 'lists') return 'list';
  return 'top';
}

function extractSearchFromUrl(rawUrl) {
  try {
    var u = new URL(String(rawUrl || '').trim());
    var path = u.pathname.replace(/\/+$/, '') || '/';
    if (path === '/search') {
      return {
        query: normalizeQueryText(u.searchParams.get('q') || ''),
        searchTab: normalizeSearchTabName(u.searchParams.get('f') || 'top'),
      };
    }
  } catch (e) {}
  return { query: '', searchTab: 'top' };
}

function buildQueryCompareKey(query, searchTab) {
  var q = normalizeQueryText(query);
  if (!q) return '';
  return q + '::' + normalizeSearchTabName(searchTab);
}

function sendMessageToTab(tabId, payload) {
  return new Promise(function (resolve) {
    try {
      chrome.tabs.sendMessage(tabId, payload, function (resp) {
        if (chrome.runtime.lastError) {
          resolve({ __runtimeError: chrome.runtime.lastError.message || 'sendMessage failed' });
          return;
        }
        resolve(resp || { ok: false, fallbackNeeded: true });
      });
    } catch (err) {
      resolve({ __runtimeError: err && err.message ? err.message : String(err) });
    }
  });
}

async function tryInPageXSearch(tabId, query, searchTab, targetUrl, autoTriggered) {
  var cleanQuery = normalizeQueryText(query);
  if (!cleanQuery) {
    return { ok: false, fallbackNeeded: true, reason: 'empty_query' };
  }
  var payload = {
    type: 'X_INPAGE_SEARCH',
    query: cleanQuery,
    searchTab: normalizeSearchTabName(searchTab),
    targetUrl: targetUrl,
    autoTriggered: Boolean(autoTriggered),
  };

  var res = await sendMessageToTab(tabId, payload);
  if (res && res.__runtimeError) {
    var msgLower = String(res.__runtimeError).toLowerCase();
    if (
      (msgLower.indexOf('receiving end') !== -1 || msgLower.indexOf('could not establish') !== -1) &&
      chrome.scripting &&
      typeof chrome.scripting.executeScript === 'function'
    ) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tabId },
          files: ['content_x_search.js'],
        });
        await new Promise(function (r) {
          setTimeout(r, 80);
        });
        res = await sendMessageToTab(tabId, payload);
      } catch (injectErr) {
        return { ok: false, fallbackNeeded: true, reason: 'inject_failed' };
      }
    }
  }

  if (!res || res.__runtimeError) {
    return {
      ok: false,
      fallbackNeeded: true,
      reason: (res && res.__runtimeError) || 'no_response',
    };
  }
  return res;
}

async function tryInPageXNavigate(tabId, targetUrl, autoTriggered) {
  if (!isAllowedTargetUrl(targetUrl)) {
    return { ok: false, fallbackNeeded: true, reason: 'invalid_url' };
  }
  var payload = {
    type: 'X_INPAGE_NAVIGATE',
    url: targetUrl,
    autoTriggered: Boolean(autoTriggered),
  };

  var res = await sendMessageToTab(tabId, payload);
  if (res && res.__runtimeError) {
    var msgLower = String(res.__runtimeError).toLowerCase();
    if (
      (msgLower.indexOf('receiving end') !== -1 || msgLower.indexOf('could not establish') !== -1) &&
      chrome.scripting &&
      typeof chrome.scripting.executeScript === 'function'
    ) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tabId },
          files: ['content_x_search.js'],
        });
        await new Promise(function (r) {
          setTimeout(r, 80);
        });
        res = await sendMessageToTab(tabId, payload);
      } catch (injectErr) {
        return { ok: false, fallbackNeeded: true, reason: 'inject_failed' };
      }
    }
  }

  if (!res || res.__runtimeError) {
    return {
      ok: false,
      fallbackNeeded: true,
      reason: (res && res.__runtimeError) || 'no_response',
    };
  }
  return res;
}

async function performQueuedXUpdate(tabId, targetUrl, query, searchTab, sameWindow, inSplitView, autoTriggered) {
  var updateProps =
    inSplitView || (sameWindow && autoTriggered) ? { url: targetUrl } : { url: targetUrl, active: true };
  xNavState.tabId = tabId;
  xNavState.lastUrl = normalizeCompareUrl(targetUrl);
  xNavState.lastQueryKey = buildQueryCompareKey(query, searchTab);
  xNavState.lastNavAt = Date.now();
  await chrome.tabs.update(tabId, updateProps);
}

async function executeXSyncOnExistingTab(tab, targetUrl, query, searchTab, sameWindow, inSplitView, autoTriggered) {
  var currentRawUrl = tab.pendingUrl || tab.url || '';
  var cleanQuery = normalizeQueryText(query);

  if (isXUrl(currentRawUrl) && cleanQuery) {
    var inPageRes = await tryInPageXSearch(tab.id, cleanQuery, searchTab, targetUrl, autoTriggered);
    if (inPageRes && inPageRes.ok) {
      xNavState.tabId = tab.id;
      xNavState.lastUrl = normalizeCompareUrl(targetUrl);
      xNavState.lastQueryKey = buildQueryCompareKey(cleanQuery, searchTab);
      xNavState.lastNavAt = Date.now();
      return {
        ok: true,
        url: targetUrl,
        method: 'inpage_search',
        reused: true,
        sameWindow: Boolean(sameWindow),
        inSplitView: Boolean(inSplitView),
      };
    }

    if (autoTriggered) {
      return {
        ok: false,
        blocked: Boolean(inPageRes && inPageRes.blocked),
        error:
          inPageRes && inPageRes.blocked
            ? '右侧 X 需要登录或完成验证，已暂停自动同步（未刷新页面）'
            : '未定位到右侧 X 搜索框，已跳过整页刷新以免触发风控（可手动点「在 X 打开」）',
      };
    }
  }

  if (isXUrl(currentRawUrl) && isXUrl(targetUrl)) {
    var inPageNav = await tryInPageXNavigate(tab.id, targetUrl, autoTriggered);
    if (inPageNav && inPageNav.ok) {
      xNavState.tabId = tab.id;
      xNavState.lastUrl = normalizeCompareUrl(targetUrl);
      xNavState.lastQueryKey = '';
      xNavState.lastNavAt = Date.now();
      if (!inSplitView && !(sameWindow && autoTriggered)) {
        try {
          await chrome.tabs.update(tab.id, { active: true });
        } catch (e) {}
      }
      return {
        ok: true,
        url: targetUrl,
        method: 'inpage_navigate',
        reused: true,
        sameWindow: Boolean(sameWindow),
        inSplitView: Boolean(inSplitView),
      };
    }
    if (inPageNav && inPageNav.blocked) {
      return {
        ok: false,
        blocked: true,
        error: '右侧 X 需要登录或完成验证，已暂停跳转（未刷新页面）',
      };
    }
    if (autoTriggered) {
      return {
        ok: false,
        error: '右侧 X 页面尚未就绪，已跳过整页刷新以免触发风控',
      };
    }
  }

  await performQueuedXUpdate(tab.id, targetUrl, cleanQuery, searchTab, sameWindow, inSplitView, autoTriggered);
  return {
    ok: true,
    url: targetUrl,
    method: 'url_update',
    fallbackUsed: Boolean(isXUrl(currentRawUrl) && (cleanQuery || isXUrl(targetUrl))),
    reused: true,
    sameWindow: Boolean(sameWindow),
    inSplitView: Boolean(inSplitView),
  };
}

function clearPendingAutoNav() {
  xNavState.pendingUrl = '';
  xNavState.pendingQuery = '';
  xNavState.pendingSearchTab = '';
  if (xNavState.pendingTimer) {
    clearTimeout(xNavState.pendingTimer);
    xNavState.pendingTimer = null;
  }
}

function schedulePendingAutoNav(tabId, targetUrl, query, searchTab, sameWindow, inSplitView, delayMs) {
  xNavState.tabId = tabId;
  xNavState.pendingUrl = targetUrl;
  xNavState.pendingQuery = query || '';
  xNavState.pendingSearchTab = searchTab || 'top';
  xNavState.pendingSameWindow = Boolean(sameWindow);
  xNavState.pendingInSplitView = Boolean(inSplitView);
  if (xNavState.pendingTimer) {
    clearTimeout(xNavState.pendingTimer);
    xNavState.pendingTimer = null;
  }
  xNavState.pendingTimer = setTimeout(function () {
    xNavState.pendingTimer = null;
    flushPendingAutoNav(true);
  }, Math.max(250, delayMs || AUTO_NAV_COOLDOWN_MS));
}

async function flushPendingAutoNav(forceOnTimeout) {
  if (!xNavState.pendingUrl || typeof xNavState.tabId !== 'number') return;
  var targetUrl = xNavState.pendingUrl;
  var pendingQuery = xNavState.pendingQuery;
  var pendingSearchTab = xNavState.pendingSearchTab;
  var tabId = xNavState.tabId;
  var sameWindow = xNavState.pendingSameWindow;
  var inSplitView = xNavState.pendingInSplitView;

  var elapsed = Date.now() - xNavState.lastNavAt;
  if (elapsed < AUTO_NAV_COOLDOWN_MS) {
    schedulePendingAutoNav(
      tabId,
      targetUrl,
      pendingQuery,
      pendingSearchTab,
      sameWindow,
      inSplitView,
      AUTO_NAV_COOLDOWN_MS - elapsed + 80
    );
    return;
  }

  try {
    var tab = await chrome.tabs.get(tabId);
    if (!tab) {
      clearPendingAutoNav();
      return;
    }
    if (!inSplitView && !isXUrl(tab.url || tab.pendingUrl || '')) {
      clearPendingAutoNav();
      return;
    }
    if (tab.status === 'loading' && !forceOnTimeout) {
      return;
    }
    var curRaw = tab.pendingUrl || tab.url || '';
    var currentNorm = normalizeCompareUrl(curRaw);
    var targetNorm = normalizeCompareUrl(targetUrl);
    var curSearch = extractSearchFromUrl(curRaw);
    var curKey = buildQueryCompareKey(curSearch.query, curSearch.searchTab);
    var targetKey = buildQueryCompareKey(pendingQuery, pendingSearchTab);
    clearPendingAutoNav();
    if (currentNorm === targetNorm || (isXUrl(curRaw) && targetKey && curKey === targetKey)) {
      return;
    }
    await executeXSyncOnExistingTab(tab, targetUrl, pendingQuery, pendingSearchTab, sameWindow, inSplitView, true);
  } catch (e) {
    clearPendingAutoNav();
  }
}

chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
  if (tabId === xNavState.tabId && changeInfo && changeInfo.status === 'complete' && xNavState.pendingUrl) {
    flushPendingAutoNav(false);
  }
  if (changeInfo && changeInfo.status === 'complete' && tab && isXUrl(tab.url || '')) {
    (async function () {
      try {
        var latestTok = await readXAuthToken(tab.cookieStoreId || '');
        if (latestTok && latestTok !== lastPushedToken) {
          await syncTokenToBackend({
            preferredOrigin: activeConsoleOrigin,
            explicitToken: latestTok,
            storeId: tab.cookieStoreId || '',
            force: false,
            broadcastToTabs: true,
          });
        }
      } catch (e) {}
    })();
  }
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || typeof msg.type !== 'string') return false;

  var senderOrigin = '';
  if (sender && sender.url && isConsoleUrl(sender.url)) {
    try {
      senderOrigin = new URL(sender.url).origin;
      setActiveConsoleOrigin(senderOrigin);
    } catch (e) {}
  }

  if (msg.type === 'PING') {
    (async function () {
      var found = await findTargetXTab(sender.tab);
      var syncRes = await syncTokenToBackend({
        preferredOrigin: senderOrigin || activeConsoleOrigin,
        storeId: found.tab && found.tab.cookieStoreId ? found.tab.cookieStoreId : '',
        backendTokenFingerprint:
          typeof msg.backendTokenFingerprint === 'string' ? msg.backendTokenFingerprint : undefined,
        force: false,
        broadcastToTabs: false,
      });
      if (cachedLexicon.updatedAt === 0) {
        refreshLexiconCacheFromBackend();
      }
      sendResponse({
        ok: true,
        hasXTab: Boolean(found.tab),
        sameWindow: Boolean(found.sameWindow),
        inSplitView: Boolean(found.inSplitView),
        xUrl: found.tab ? (found.tab.url || found.tab.pendingUrl || '') : '',
        tokenSynced: Boolean(syncRes.synced),
        tokenChanged: Boolean(syncRes.changed),
        auth_token: syncRes.auth_token || '',
        token_fingerprint: syncRes.token_fingerprint || '',
        lastSyncAt: syncRes.lastSyncAt || lastSyncAt || '',
      });
    })();
    return true;
  }

  if (msg.type === 'NAVIGATE_X') {
    (async function () {
      var targetUrl = String(msg.url || '').trim();
      var autoTriggered = Boolean(msg.autoTriggered);
      if (!isAllowedTargetUrl(targetUrl)) {
        sendResponse({ ok: false, error: '仅支持 http:// 或 https:// 链接' });
        return;
      }
      var extracted = extractSearchFromUrl(targetUrl);
      var searchQuery = normalizeQueryText(msg.query || extracted.query || '');
      var searchTab = normalizeSearchTabName(msg.searchTab || extracted.searchTab || 'top');
      var targetQueryKey = buildQueryCompareKey(searchQuery, searchTab);

      try {
        var found = await findTargetXTab(sender.tab);
        if (found.tab) {
          var currentRawUrl = found.tab.pendingUrl || found.tab.url || '';
          var currentNorm = normalizeCompareUrl(currentRawUrl);
          var targetNorm = normalizeCompareUrl(targetUrl);
          var currentSearch = extractSearchFromUrl(currentRawUrl);
          var currentQueryKey = buildQueryCompareKey(currentSearch.query, currentSearch.searchTab);

          if (
            autoTriggered &&
            (currentNorm === targetNorm ||
              (isXUrl(currentRawUrl) && targetQueryKey && currentQueryKey === targetQueryKey))
          ) {
            clearPendingAutoNav();
            sendResponse({
              ok: true,
              url: targetUrl,
              reused: true,
              skipped: true,
              sameWindow: found.sameWindow,
              inSplitView: found.inSplitView,
            });
            return;
          }

          var now = Date.now();
          var sinceLast = now - xNavState.lastNavAt;
          var isTabLoading = found.tab.status === 'loading';

          if (autoTriggered && (isTabLoading || sinceLast < AUTO_NAV_COOLDOWN_MS)) {
            var waitMs = Math.max(isTabLoading ? 900 : 0, AUTO_NAV_COOLDOWN_MS - sinceLast + 80);
            schedulePendingAutoNav(
              found.tab.id,
              targetUrl,
              searchQuery,
              searchTab,
              found.sameWindow,
              found.inSplitView,
              waitMs
            );
            sendResponse({
              ok: true,
              url: targetUrl,
              reused: true,
              queued: true,
              sameWindow: found.sameWindow,
              inSplitView: found.inSplitView,
            });
            return;
          }

          clearPendingAutoNav();

          var inSplit = found.inSplitView;
          if (!autoTriggered && !inSplit && sender.tab && typeof sender.tab.id === 'number') {
            var pairedNow = await tryPairSplitView(sender.tab, found.tab);
            if (pairedNow) {
              inSplit = true;
              found.sameWindow = true;
            }
          }

          var syncOutcome = await executeXSyncOnExistingTab(
            found.tab,
            targetUrl,
            searchQuery,
            searchTab,
            found.sameWindow,
            inSplit,
            autoTriggered
          );
          sendResponse(syncOutcome);
        } else {
          var createdRes = await createRightSplitOrTab(sender.tab, targetUrl, !autoTriggered);
          if (createdRes.tab && typeof createdRes.tab.id === 'number') {
            xNavState.tabId = createdRes.tab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastQueryKey = targetQueryKey;
            xNavState.lastNavAt = Date.now();
          }
          sendResponse({
            ok: true,
            url: targetUrl,
            created: true,
            sameWindow: true,
            inSplitView: Boolean(createdRes.inSplitView),
          });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.type === 'DUAL_TABS' || msg.type === 'SPLIT_WINDOWS') {
    (async function () {
      var targetUrl = isAllowedTargetUrl(msg.url) ? String(msg.url).trim() : 'https://x.com';
      var extracted = extractSearchFromUrl(targetUrl);
      var searchQuery = normalizeQueryText(msg.query || extracted.query || '');
      var searchTab = normalizeSearchTabName(msg.searchTab || extracted.searchTab || 'top');

      try {
        var found = await findTargetXTab(sender.tab);
        var winId = sender.tab && typeof sender.tab.windowId === 'number' ? sender.tab.windowId : undefined;
        var targetIndex = sender.tab && typeof sender.tab.index === 'number' ? sender.tab.index + 1 : undefined;

        if (found.tab) {
          var paired = found.inSplitView;
          if (!paired) {
            paired = await tryPairSplitView(sender.tab, found.tab);
          }
          if (!paired) {
            if (!found.sameWindow && typeof winId === 'number') {
              await chrome.tabs.move(found.tab.id, {
                windowId: winId,
                index: typeof targetIndex === 'number' ? targetIndex : -1,
              });
            } else if (found.sameWindow && typeof targetIndex === 'number' && found.tab.index !== targetIndex) {
              await chrome.tabs.move(found.tab.id, { index: targetIndex });
            }
          }

          var curUrl = found.tab.pendingUrl || found.tab.url || '';
          if (isXUrl(curUrl) && isXUrl(targetUrl) && (searchQuery || targetUrl !== 'https://x.com')) {
            await executeXSyncOnExistingTab(found.tab, targetUrl, searchQuery, searchTab, true, paired, false);
          } else {
            var shouldUpdateUrl =
              !isXUrl(curUrl) || (targetUrl && targetUrl !== 'https://x.com' && normalizeCompareUrl(curUrl) !== normalizeCompareUrl(targetUrl));
            if (shouldUpdateUrl) {
              xNavState.tabId = found.tab.id;
              xNavState.lastUrl = normalizeCompareUrl(targetUrl);
              xNavState.lastQueryKey = buildQueryCompareKey(searchQuery, searchTab);
              xNavState.lastNavAt = Date.now();
              await chrome.tabs.update(found.tab.id, { url: targetUrl });
            } else {
              xNavState.tabId = found.tab.id;
            }
          }

          sendResponse({
            ok: true,
            reused: true,
            inSplitView: paired,
            detail: paired
              ? '已将右侧拆分视图中的 X 页面与控制台绑定并同步。'
              : '已将你的 X 标签页移至控制台右侧；如未处于分屏状态，可在标签栏右键「添加到拆分视图」。',
          });
        } else {
          var created = await createRightSplitOrTab(sender.tab, targetUrl, false);
          if (created.tab && typeof created.tab.id === 'number') {
            xNavState.tabId = created.tab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastQueryKey = buildQueryCompareKey(searchQuery, searchTab);
            xNavState.lastNavAt = Date.now();
          }
          sendResponse({
            ok: true,
            created: true,
            inSplitView: Boolean(created.inSplitView),
            detail: created.inSplitView
              ? '已在右侧拆分视图中打开 X 页面，后续搜索将自动在该分屏内免刷新同步。'
              : '已在当前窗口右侧打开 X 标签页；在标签栏右键「添加到拆分视图」即可并排同步。',
          });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.type === 'SYNC_TOKEN') {
    (async function () {
      var found = await findTargetXTab(sender.tab);
      var res = await syncTokenToBackend({
        preferredOrigin: senderOrigin || activeConsoleOrigin,
        storeId: found.tab && found.tab.cookieStoreId ? found.tab.cookieStoreId : '',
        force: true,
        broadcastToTabs: true,
      });
      sendResponse(res);
    })();
    return true;
  }

  if (msg.type === 'LEXICON_SNAPSHOT') {
    (async function () {
      updateLexiconCache(msg.entries || [], msg.zhWords || []);
      try {
        var xTabs = await chrome.tabs.query({});
        for (var i = 0; i < xTabs.length; i++) {
          var xt = xTabs[i];
          if (xt && typeof xt.id === 'number' && isXUrl(xt.url)) {
            chrome.tabs.sendMessage(
              xt.id,
              {
                type: 'LEXICON_CACHE_SYNC',
                termToZh: cachedLexicon.termToZh,
                zhWords: cachedLexicon.zhWords,
              },
              function () {
                void chrome.runtime.lastError;
              }
            );
          }
        }
      } catch (e) {}
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'GET_LEXICON_CACHE') {
    (async function () {
      await ensureLexiconCacheLoadedFromStorage();
      if (cachedLexicon.updatedAt === 0 || Date.now() - cachedLexicon.updatedAt > 60000) {
        await refreshLexiconCacheFromBackend();
      }
      sendResponse({
        ok: true,
        termToZh: cachedLexicon.termToZh,
        zhWords: cachedLexicon.zhWords,
      });
    })();
    return true;
  }

  if (msg.type === 'ADD_LEXICON_TAG') {
    (async function () {
      var cleanWord = String(msg.word || '').trim().replace(/^#+/, '').trim();
      if (!cleanWord) {
        sendResponse({ ok: false, error: '无效的标签名称' });
        return;
      }
      try {
        var result = await fetchJsonWithOriginFallback('/api/lexicon/builtin/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word: cleanWord, sourceLang: 'auto' }),
        });
        var payload = (result && result.data) || {};
        if (Array.isArray(payload.entries)) {
          updateLexiconCache(payload.entries, payload.zhWords || []);
          await broadcastLexiconUpdate(payload);
        }
        sendResponse({
          ok: true,
          existed: Boolean(payload.existed),
          word: payload.word || cleanWord,
          sourceLang: payload.sourceLang || 'auto',
          displayZh: payload.displayZh || cleanWord,
          entry: payload.entry || null,
          warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err && err.message ? err.message : '未能连接本地控制台服务，请确认控制台已启动',
        });
      }
    })();
    return true;
  }

  return false;
});

async function reinjectOpenTabs() {
  if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') return;
  try {
    var tabs = await chrome.tabs.query({});
    for (var i = 0; i < tabs.length; i++) {
      var tab = tabs[i];
      if (!tab || typeof tab.id !== 'number' || !tab.url) continue;
      if (isConsoleUrl(tab.url)) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content_console.js'],
          });
        } catch (e) {}
      } else if (isXUrl(tab.url)) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content_x_unblock.js', 'content_x_lexicon.js', 'content_x_search.js'],
          });
        } catch (e) {}
      }
    }
  } catch (e) {}
}

chrome.runtime.onInstalled.addListener(function () {
  reinjectOpenTabs();
});

chrome.runtime.onStartup.addListener(function () {
  reinjectOpenTabs();
});
