'use strict';

var lastPushedToken = '';
var lastSyncAt = '';
var activeConsoleOrigin = 'http://127.0.0.1:8765';

function isXUrl(url) {
  if (!url) return false;
  return /^https?:\/\/([^/]+\.)?(x|twitter)\.com(\/|$)/i.test(url);
}

function isAllowedTargetUrl(url) {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

function formatNowTime() {
  var d = new Date();
  var pad = function (n) {
    return n < 10 ? '0' + n : String(n);
  };
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

async function findTargetXTab(senderTab) {
  var senderWinId = senderTab && typeof senderTab.windowId === 'number' ? senderTab.windowId : undefined;
  var senderId = senderTab && typeof senderTab.id === 'number' ? senderTab.id : -1;
  var senderIndex = senderTab && typeof senderTab.index === 'number' ? senderTab.index : -1;

  if (typeof senderWinId === 'number') {
    var winTabs = await chrome.tabs.query({ windowId: senderWinId });
    var sameWinX = winTabs.filter(function (t) {
      return t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
    });
    if (sameWinX.length > 0) {
      // Prefer a tab to the right of the console (typical Split View right pane)
      var rightPane = sameWinX.find(function (t) {
        return typeof t.index === 'number' && t.index > senderIndex;
      });
      return { tab: rightPane || sameWinX[0], sameWindow: true };
    }
  }

  var allTabs = await chrome.tabs.query({});
  var anyX = allTabs.find(function (t) {
    return t.id !== senderId && isXUrl(t.url || t.pendingUrl || '');
  });
  if (anyX) {
    return { tab: anyX, sameWindow: false };
  }
  return { tab: null, sameWindow: false };
}

async function readXAuthToken() {
  var urls = ['https://x.com', 'https://twitter.com'];
  for (var i = 0; i < urls.length; i++) {
    try {
      var cookie = await chrome.cookies.get({ url: urls[i], name: 'auth_token' });
      if (cookie && cookie.value && cookie.value.trim()) {
        return cookie.value.trim();
      }
    } catch (e) {}
  }
  return '';
}

async function syncTokenToBackend(originUrl, force) {
  var origin = originUrl || activeConsoleOrigin || 'http://127.0.0.1:8765';
  var token = await readXAuthToken();
  if (!token) {
    return { ok: true, synced: false, detail: '尚未在 Chrome 中检测到 X 登录状态（auth_token）' };
  }
  if (!force && token === lastPushedToken && lastSyncAt) {
    return { ok: true, synced: true, detail: 'auth_token 已是最新', lastSyncAt: lastSyncAt };
  }

  try {
    var resp = await fetch(origin + '/api/x-browser/extension-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_token: token }),
    });
    if (!resp.ok) {
      throw new Error('HTTP ' + resp.status);
    }
    lastPushedToken = token;
    lastSyncAt = formatNowTime();
    return { ok: true, synced: true, detail: '已从 Chrome 自动同步 auth_token', lastSyncAt: lastSyncAt };
  } catch (err) {
    return { ok: false, synced: false, detail: '回传本地服务失败: ' + (err && err.message ? err.message : String(err)) };
  }
}

chrome.cookies.onChanged.addListener(function (changeInfo) {
  if (!changeInfo || changeInfo.removed || !changeInfo.cookie) return;
  var cookie = changeInfo.cookie;
  if (cookie.name !== 'auth_token') return;
  var domain = (cookie.domain || '').toLowerCase();
  if (domain.indexOf('x.com') !== -1 || domain.indexOf('twitter.com') !== -1) {
    syncTokenToBackend(activeConsoleOrigin, true);
  }
});

var AUTO_NAV_COOLDOWN_MS = 3000;
var xNavState = {
  tabId: null,
  lastUrl: '',
  lastNavAt: 0,
  pendingUrl: '',
  pendingSameWindow: true,
  pendingTimer: null,
};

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

async function performQueuedXUpdate(tabId, targetUrl, sameWindow) {
  var updateProps = sameWindow ? { url: targetUrl } : { url: targetUrl, active: true };
  xNavState.tabId = tabId;
  xNavState.lastUrl = normalizeCompareUrl(targetUrl);
  xNavState.lastNavAt = Date.now();
  await chrome.tabs.update(tabId, updateProps);
}

function schedulePendingAutoNav(tabId, targetUrl, sameWindow, delayMs) {
  xNavState.tabId = tabId;
  xNavState.pendingUrl = targetUrl;
  xNavState.pendingSameWindow = Boolean(sameWindow);
  if (xNavState.pendingTimer) {
    clearTimeout(xNavState.pendingTimer);
    xNavState.pendingTimer = null;
  }
  xNavState.pendingTimer = setTimeout(function () {
    xNavState.pendingTimer = null;
    flushPendingAutoNav(true);
  }, Math.max(300, delayMs || AUTO_NAV_COOLDOWN_MS));
}

async function flushPendingAutoNav(forceOnTimeout) {
  if (!xNavState.pendingUrl || typeof xNavState.tabId !== 'number') return;
  var targetUrl = xNavState.pendingUrl;
  var tabId = xNavState.tabId;
  var sameWindow = xNavState.pendingSameWindow;

  var elapsed = Date.now() - xNavState.lastNavAt;
  if (elapsed < AUTO_NAV_COOLDOWN_MS) {
    schedulePendingAutoNav(tabId, targetUrl, sameWindow, AUTO_NAV_COOLDOWN_MS - elapsed + 100);
    return;
  }

  try {
    var tab = await chrome.tabs.get(tabId);
    if (!tab || !isXUrl(tab.url || tab.pendingUrl || '')) {
      xNavState.pendingUrl = '';
      return;
    }
    if (tab.status === 'loading' && !forceOnTimeout) {
      return;
    }
    var currentNorm = normalizeCompareUrl(tab.pendingUrl || tab.url || '');
    var targetNorm = normalizeCompareUrl(targetUrl);
    xNavState.pendingUrl = '';
    if (currentNorm === targetNorm) {
      return;
    }
    await performQueuedXUpdate(tabId, targetUrl, sameWindow);
  } catch (e) {
    xNavState.pendingUrl = '';
  }
}

chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if (tabId === xNavState.tabId && changeInfo && changeInfo.status === 'complete' && xNavState.pendingUrl) {
    flushPendingAutoNav(false);
  }
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || typeof msg.type !== 'string') return false;

  if (sender && sender.url) {
    try {
      var u = new URL(sender.url);
      if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
        activeConsoleOrigin = u.origin;
      }
    } catch (e) {}
  }

  if (msg.type === 'PING') {
    (async function () {
      var found = await findTargetXTab(sender.tab);
      var syncRes = await syncTokenToBackend(activeConsoleOrigin, false);
      sendResponse({
        ok: true,
        hasXTab: Boolean(found.tab),
        sameWindow: Boolean(found.sameWindow),
        xUrl: found.tab ? (found.tab.url || found.tab.pendingUrl || '') : '',
        tokenSynced: Boolean(syncRes.synced),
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
      try {
        var found = await findTargetXTab(sender.tab);
        if (found.tab) {
          var currentRawUrl = found.tab.pendingUrl || found.tab.url || '';
          var currentNorm = normalizeCompareUrl(currentRawUrl);
          var targetNorm = normalizeCompareUrl(targetUrl);

          if (currentNorm === targetNorm) {
            xNavState.pendingUrl = '';
            if (xNavState.pendingTimer) {
              clearTimeout(xNavState.pendingTimer);
              xNavState.pendingTimer = null;
            }
            sendResponse({
              ok: true,
              url: targetUrl,
              reused: true,
              skipped: true,
              sameWindow: found.sameWindow,
            });
            return;
          }

          var now = Date.now();
          var sinceLast = now - xNavState.lastNavAt;
          var isTabLoading = found.tab.status === 'loading';

          if (autoTriggered && (isTabLoading || sinceLast < AUTO_NAV_COOLDOWN_MS)) {
            var waitMs = Math.max(isTabLoading ? 1800 : 0, AUTO_NAV_COOLDOWN_MS - sinceLast + 120);
            schedulePendingAutoNav(found.tab.id, targetUrl, found.sameWindow, waitMs);
            sendResponse({
              ok: true,
              url: targetUrl,
              reused: true,
              queued: true,
              sameWindow: found.sameWindow,
            });
            return;
          }

          // Cancel any older queued auto-sync because a direct/fresh navigation supersedes it
          xNavState.pendingUrl = '';
          if (xNavState.pendingTimer) {
            clearTimeout(xNavState.pendingTimer);
            xNavState.pendingTimer = null;
          }
          await performQueuedXUpdate(found.tab.id, targetUrl, found.sameWindow);
          sendResponse({
            ok: true,
            url: targetUrl,
            reused: true,
            sameWindow: found.sameWindow,
          });
        } else {
          var createProps = { url: targetUrl, active: true };
          if (sender.tab && typeof sender.tab.windowId === 'number') {
            createProps.windowId = sender.tab.windowId;
            if (typeof sender.tab.index === 'number') {
              createProps.index = sender.tab.index + 1;
            }
          }
          var createdTab = await chrome.tabs.create(createProps);
          if (createdTab && typeof createdTab.id === 'number') {
            xNavState.tabId = createdTab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
          }
          sendResponse({ ok: true, url: targetUrl, created: true, sameWindow: true });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.type === 'DUAL_TABS') {
    (async function () {
      var targetUrl = isAllowedTargetUrl(msg.url) ? String(msg.url).trim() : 'https://x.com';
      try {
        var found = await findTargetXTab(sender.tab);
        var winId = sender.tab && typeof sender.tab.windowId === 'number' ? sender.tab.windowId : undefined;
        var targetIndex = sender.tab && typeof sender.tab.index === 'number' ? sender.tab.index + 1 : undefined;
        if (found.tab) {
          if (!found.sameWindow && typeof winId === 'number') {
            var moveProps = { windowId: winId, index: typeof targetIndex === 'number' ? targetIndex : -1 };
            await chrome.tabs.move(found.tab.id, moveProps);
          } else if (found.sameWindow && typeof targetIndex === 'number' && found.tab.index !== targetIndex) {
            await chrome.tabs.move(found.tab.id, { index: targetIndex });
          }
          if (targetUrl && targetUrl !== 'https://x.com') {
            xNavState.tabId = found.tab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
            await chrome.tabs.update(found.tab.id, { url: targetUrl });
          }
          sendResponse({
            ok: true,
            reused: true,
            detail: '已将你当前已登录的 X 标签页排列到控制台右侧，直接在标签栏右键「拆分视图」即可并排使用。',
          });
        } else {
          var createProps = { url: targetUrl, active: false };
          if (typeof winId === 'number') createProps.windowId = winId;
          if (typeof targetIndex === 'number') createProps.index = targetIndex;
          var createdDual = await chrome.tabs.create(createProps);
          if (createdDual && typeof createdDual.id === 'number') {
            xNavState.tabId = createdDual.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
          }
          sendResponse({
            ok: true,
            created: true,
            detail: '已在当前 Chrome 窗口右侧打开你的 X 标签页，直接在标签栏右键「拆分视图」即可并排使用。',
          });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.type === 'SPLIT_WINDOWS') {
    (async function () {
      var targetUrl = isAllowedTargetUrl(msg.url) ? String(msg.url).trim() : 'https://x.com';
      var sb = msg.screenBounds || {};
      var availLeft = Number.isFinite(sb.availLeft) ? Math.round(sb.availLeft) : 0;
      var availTop = Number.isFinite(sb.availTop) ? Math.round(sb.availTop) : 0;
      var availWidth = Number.isFinite(sb.availWidth) && sb.availWidth >= 600 ? Math.round(sb.availWidth) : 1440;
      var availHeight = Number.isFinite(sb.availHeight) && sb.availHeight >= 400 ? Math.round(sb.availHeight) : 900;
      var halfW = Math.floor(availWidth / 2);

      var leftPos = {
        left: availLeft,
        top: availTop,
        width: halfW,
        height: availHeight,
      };
      var rightPos = {
        left: availLeft + halfW,
        top: availTop,
        width: availWidth - halfW,
        height: availHeight,
      };

      try {
        var senderWinId = sender.tab && typeof sender.tab.windowId === 'number' ? sender.tab.windowId : undefined;
        if (typeof senderWinId === 'number') {
          await chrome.windows.update(senderWinId, { state: 'normal' });
          await chrome.windows.update(senderWinId, leftPos);
        }

        var found = await findTargetXTab(sender.tab);
        if (found.tab && !found.sameWindow && typeof found.tab.windowId === 'number') {
          await chrome.windows.update(found.tab.windowId, { state: 'normal' });
          await chrome.windows.update(found.tab.windowId, Object.assign({}, rightPos, { focused: false }));
          await chrome.tabs.update(found.tab.id, { active: true });
          if (targetUrl && targetUrl !== 'https://x.com') {
            xNavState.tabId = found.tab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
            await chrome.tabs.update(found.tab.id, { url: targetUrl });
          }
        } else if (found.tab && found.sameWindow) {
          await chrome.windows.create(Object.assign({ tabId: found.tab.id, focused: false }, rightPos));
          if (targetUrl && targetUrl !== 'https://x.com') {
            xNavState.tabId = found.tab.id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
            await chrome.tabs.update(found.tab.id, { url: targetUrl });
          }
        } else {
          var createdWin = await chrome.windows.create(Object.assign({ url: targetUrl, focused: false }, rightPos));
          if (createdWin && Array.isArray(createdWin.tabs) && createdWin.tabs[0]) {
            xNavState.tabId = createdWin.tabs[0].id;
            xNavState.lastUrl = normalizeCompareUrl(targetUrl);
            xNavState.lastNavAt = Date.now();
          }
        }

        sendResponse({
          ok: true,
          detail: '已用你当前已登录的 Chrome 账号排好「左控制台 + 右 X」并排窗口。',
        });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.type === 'SYNC_TOKEN') {
    (async function () {
      var res = await syncTokenToBackend(activeConsoleOrigin, true);
      sendResponse(res);
    })();
    return true;
  }

  return false;
});
