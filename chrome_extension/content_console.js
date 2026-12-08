(function () {
  'use strict';

  var BRIDGE_TOKEN = 'xb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  var retired = false;

  function postToPage(payload) {
    var targetOrigin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.postMessage(Object.assign({ source: 'x_split_bridge' }, payload), targetOrigin);
  }

  function isInvalidatedError(errOrMsg) {
    var s = String(errOrMsg || '').toLowerCase();
    return s.indexOf('context invalidated') !== -1 || s.indexOf('receiving end does not exist') !== -1;
  }

  function retireSelf(clearDataset) {
    retired = true;
    try {
      window.removeEventListener('message', onWindowMessage);
    } catch (e) {}
    if (clearDataset) {
      try {
        if (document.documentElement.dataset.xSplitBridgeToken === BRIDGE_TOKEN) {
          delete document.documentElement.dataset.xSplitExtension;
          delete document.documentElement.dataset.xSplitBridgeToken;
        }
      } catch (e) {}
    }
  }

  function isSuperseded() {
    if (retired) return true;
    try {
      var curToken = document.documentElement.dataset.xSplitBridgeToken;
      if (curToken && curToken !== BRIDGE_TOKEN) {
        retireSelf(false);
        return true;
      }
    } catch (e) {}
    return false;
  }

  function forwardToBackground(bgMsg, replyType, requestId, fallbackExtra) {
    if (isSuperseded()) return;
    try {
      chrome.runtime.sendMessage(bgMsg, function (resp) {
        if (isSuperseded()) return;
        if (chrome.runtime.lastError || !resp) {
          var errMsg = chrome.runtime.lastError ? chrome.runtime.lastError.message : '扩展通信无响应';
          var invalidated = isInvalidatedError(errMsg);
          if (invalidated) {
            retireSelf(true);
          }
          postToPage(
            Object.assign(
              {
                type: replyType,
                requestId: requestId,
                ok: false,
                error: errMsg,
                errorCode: invalidated ? 'CONTEXT_INVALIDATED' : 'RUNTIME_ERROR',
              },
              fallbackExtra || {}
            )
          );
          return;
        }
        try {
          document.documentElement.dataset.xSplitExtension = '1';
          document.documentElement.dataset.xSplitBridgeToken = BRIDGE_TOKEN;
        } catch (e) {}
        postToPage(Object.assign({ type: replyType, requestId: requestId }, resp));
      });
    } catch (err) {
      var msg = err && err.message ? err.message : String(err);
      var invalidated = isInvalidatedError(msg);
      if (invalidated) {
        retireSelf(true);
      }
      postToPage(
        Object.assign(
          {
            type: replyType,
            requestId: requestId,
            ok: false,
            error: msg,
            errorCode: invalidated ? 'CONTEXT_INVALIDATED' : 'EXCEPTION',
          },
          fallbackExtra || {}
        )
      );
    }
  }

  try {
    document.documentElement.dataset.xSplitExtension = '1';
    document.documentElement.dataset.xSplitBridgeToken = BRIDGE_TOKEN;
  } catch (e) {}

  function onWindowMessage(event) {
    if (isSuperseded()) return;
    if (event.source !== window || !event.data || event.data.source !== 'x_console_page') {
      return;
    }
    var data = event.data;
    var requestId = data.requestId || '';

    if (data.type === 'PING') {
      forwardToBackground(
        {
          type: 'PING',
          backendTokenFingerprint:
            typeof data.backendTokenFingerprint === 'string' ? data.backendTokenFingerprint : '',
        },
        'PONG',
        requestId
      );
      return;
    }

    if (data.type === 'NAVIGATE_X') {
      forwardToBackground(
        {
          type: 'NAVIGATE_X',
          url: data.url,
          query: typeof data.query === 'string' ? data.query : '',
          searchTab: typeof data.searchTab === 'string' ? data.searchTab : '',
          autoTriggered: Boolean(data.autoTriggered),
        },
        'NAVIGATE_RESULT',
        requestId
      );
      return;
    }

    if (data.type === 'SPLIT_WINDOWS' || data.type === 'DUAL_TABS') {
      forwardToBackground(
        {
          type: data.type,
          url: data.url || data.xUrl,
          query: typeof data.query === 'string' ? data.query : '',
          searchTab: typeof data.searchTab === 'string' ? data.searchTab : '',
          screenBounds: data.screenBounds,
        },
        data.type + '_RESULT',
        requestId
      );
      return;
    }

    if (data.type === 'SYNC_TOKEN') {
      forwardToBackground({ type: 'SYNC_TOKEN' }, 'SYNC_TOKEN_RESULT', requestId, {
        synced: false,
        detail: '扩展通信失败，请刷新当前控制台页面后重试',
      });
      return;
    }

    if (data.type === 'LEXICON_SNAPSHOT') {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'LEXICON_SNAPSHOT',
            entries: Array.isArray(data.entries) ? data.entries : [],
            zhWords: Array.isArray(data.zhWords) ? data.zhWords : [],
          },
          function () {
            void chrome.runtime.lastError;
          }
        );
      } catch (e) {}
    }
  }

  window.addEventListener('message', onWindowMessage);

  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'LEXICON_UPDATED') {
        postToPage({
          type: 'LEXICON_UPDATED',
          entries: Array.isArray(msg.entries) ? msg.entries : [],
          zhWords: Array.isArray(msg.zhWords) ? msg.zhWords : [],
          categories: Array.isArray(msg.categories) ? msg.categories : [],
          word: msg.word || '',
          displayZh: msg.displayZh || '',
          existed: Boolean(msg.existed),
        });
      } else if (msg.type === 'TOKEN_SYNCED') {
        postToPage({
          type: 'TOKEN_SYNCED',
          ok: msg.ok !== false,
          synced: Boolean(msg.synced),
          changed: Boolean(msg.changed),
          auth_token: typeof msg.auth_token === 'string' ? msg.auth_token : '',
          token_fingerprint: typeof msg.token_fingerprint === 'string' ? msg.token_fingerprint : '',
          lastSyncAt: msg.lastSyncAt || '',
          detail: msg.detail || '',
        });
      }
    });
  } catch (e) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      postToPage({ type: 'BRIDGE_READY' });
    });
  } else {
    postToPage({ type: 'BRIDGE_READY' });
  }
})();
