(function () {
  'use strict';

  function postToPage(payload) {
    window.postMessage(Object.assign({ source: 'x_split_bridge' }, payload), window.location.origin);
  }

  try {
    document.documentElement.dataset.xSplitExtension = '1';
  } catch (e) {}

  window.addEventListener('message', function (event) {
    if (event.source !== window || !event.data || event.data.source !== 'x_console_page') {
      return;
    }
    var data = event.data;
    var requestId = data.requestId || '';

    if (data.type === 'PING') {
      try {
        chrome.runtime.sendMessage({ type: 'PING' }, function (resp) {
          if (chrome.runtime.lastError || !resp) {
            postToPage({ type: 'PONG', requestId: requestId, ok: false });
            return;
          }
          postToPage(Object.assign({ type: 'PONG', requestId: requestId }, resp));
        });
      } catch (err) {
        postToPage({ type: 'PONG', requestId: requestId, ok: false });
      }
      return;
    }

    if (data.type === 'NAVIGATE_X') {
      try {
        chrome.runtime.sendMessage(
          { type: 'NAVIGATE_X', url: data.url, autoTriggered: Boolean(data.autoTriggered) },
          function (resp) {
          if (chrome.runtime.lastError || !resp) {
            postToPage({
              type: 'NAVIGATE_RESULT',
              requestId: requestId,
              ok: false,
              error: chrome.runtime.lastError ? chrome.runtime.lastError.message : '扩展通信失败',
            });
            return;
          }
          postToPage(Object.assign({ type: 'NAVIGATE_RESULT', requestId: requestId }, resp));
        });
      } catch (err) {
        postToPage({ type: 'NAVIGATE_RESULT', requestId: requestId, ok: false, error: String(err) });
      }
      return;
    }

    if (data.type === 'SPLIT_WINDOWS' || data.type === 'DUAL_TABS') {
      try {
        chrome.runtime.sendMessage(
          { type: data.type, url: data.url || data.xUrl, screenBounds: data.screenBounds },
          function (resp) {
            if (chrome.runtime.lastError || !resp) {
              postToPage({
                type: data.type + '_RESULT',
                requestId: requestId,
                ok: false,
                error: chrome.runtime.lastError ? chrome.runtime.lastError.message : '扩展通信失败',
              });
              return;
            }
            postToPage(Object.assign({ type: data.type + '_RESULT', requestId: requestId }, resp));
          }
        );
      } catch (err) {
        postToPage({ type: data.type + '_RESULT', requestId: requestId, ok: false, error: String(err) });
      }
      return;
    }

    if (data.type === 'SYNC_TOKEN') {
      try {
        chrome.runtime.sendMessage({ type: 'SYNC_TOKEN' }, function (resp) {
          if (chrome.runtime.lastError || !resp) {
            postToPage({
              type: 'SYNC_TOKEN_RESULT',
              requestId: requestId,
              ok: false,
              synced: false,
              detail: '扩展通信失败，请刷新页面重试',
            });
            return;
          }
          postToPage(Object.assign({ type: 'SYNC_TOKEN_RESULT', requestId: requestId }, resp));
        });
      } catch (err) {
        postToPage({ type: 'SYNC_TOKEN_RESULT', requestId: requestId, ok: false, synced: false, detail: String(err) });
      }
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      postToPage({ type: 'BRIDGE_READY' });
    });
  } else {
    postToPage({ type: 'BRIDGE_READY' });
  }
})();
