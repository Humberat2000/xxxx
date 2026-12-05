(function () {
  'use strict';

  if (window.__xWarningInterceptorInstalled) return;
  window.__xWarningInterceptorInstalled = true;

  var WARN_TEXT_RE = /sensitive|warning|adult|nudity|violence|gore|age[-_ ]?restricted|敏感|警告|成人|暴力/i;

  function isTargetApiUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (/\/jot\/|client_event|onboarding\/task/i.test(url)) return false;
    return /\/i\/api\/(?:graphql|2|1\.1)\/|\/graphql\/|api\.(?:x|twitter)\.com\//i.test(url);
  }

  function isSoftWarningInterstitial(interstitial) {
    if (!interstitial || typeof interstitial !== 'object') return false;
    if (interstitial.revealText || interstitial.reveal_text) return true;
    var dt = String(interstitial.displayType || interstitial.display_type || '');
    if (dt === 'MediaOnly') return true;
    try {
      return WARN_TEXT_RE.test(JSON.stringify(interstitial));
    } catch (e) {
      return false;
    }
  }

  function scrubSensitivePayload(node, depth) {
    if (!node || typeof node !== 'object' || depth > 60) return false;
    var changed = false;

    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) {
        if (scrubSensitivePayload(node[i], depth + 1)) changed = true;
      }
      return changed;
    }

    if (node.possibly_sensitive === true) {
      node.possibly_sensitive = false;
      changed = true;
    }

    if (Object.prototype.hasOwnProperty.call(node, 'sensitive_media_warning')) {
      if (Array.isArray(node.sensitive_media_warning)) {
        if (node.sensitive_media_warning.length > 0) {
          node.sensitive_media_warning = [];
          changed = true;
        }
      } else if (node.sensitive_media_warning && typeof node.sensitive_media_warning === 'object') {
        delete node.sensitive_media_warning;
        changed = true;
      }
    }

    if (node.ext_sensitive_media_warning && typeof node.ext_sensitive_media_warning === 'object') {
      delete node.ext_sensitive_media_warning;
      changed = true;
    }

    if (node.media_visibility_results && typeof node.media_visibility_results === 'object') {
      if (Object.prototype.hasOwnProperty.call(node.media_visibility_results, 'blurred_image_interstitial')) {
        delete node.media_visibility_results.blurred_image_interstitial;
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(node.media_visibility_results, 'blurredImageInterstitial')) {
        delete node.media_visibility_results.blurredImageInterstitial;
        changed = true;
      }
    }

    if (node.mediaVisibilityResults && typeof node.mediaVisibilityResults === 'object') {
      if (Object.prototype.hasOwnProperty.call(node.mediaVisibilityResults, 'blurredImageInterstitial')) {
        delete node.mediaVisibilityResults.blurredImageInterstitial;
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(node.mediaVisibilityResults, 'blurred_image_interstitial')) {
        delete node.mediaVisibilityResults.blurred_image_interstitial;
        changed = true;
      }
    }

    if (node.__typename === 'TweetWithVisibilityResults' && node.tweet) {
      if (node.tweetInterstitial && isSoftWarningInterstitial(node.tweetInterstitial)) {
        delete node.tweetInterstitial;
        changed = true;
      }
      if (node.tweet_interstitial && isSoftWarningInterstitial(node.tweet_interstitial)) {
        delete node.tweet_interstitial;
        changed = true;
      }
    }

    if (
      typeof node.profile_interstitial_type === 'string' &&
      node.profile_interstitial_type &&
      /sensitive|offensive|media|warning/i.test(node.profile_interstitial_type)
    ) {
      node.profile_interstitial_type = '';
      changed = true;
    }

    if (node.interstitial && isSoftWarningInterstitial(node.interstitial)) {
      delete node.interstitial;
      changed = true;
    }

    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) {
      var val = node[keys[k]];
      if (val && typeof val === 'object') {
        if (scrubSensitivePayload(val, depth + 1)) changed = true;
      }
    }
    return changed;
  }

  // 1. Intercept window.fetch
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var reqUrl = '';
      try {
        reqUrl = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : '';
      } catch (e) {}

      return origFetch.apply(this, arguments).then(function (res) {
        try {
          if (!res || !res.ok) return res;
          var targetUrl = res.url || reqUrl;
          if (!isTargetApiUrl(targetUrl)) return res;
          var ct = (res.headers && res.headers.get('content-type')) || '';
          if (ct.toLowerCase().indexOf('json') === -1) return res;

          return res
            .clone()
            .text()
            .then(function (text) {
              if (!text || (text[0] !== '{' && text[0] !== '[')) return res;
              var data = JSON.parse(text);
              if (!scrubSensitivePayload(data, 0)) return res;

              var headers = new Headers(res.headers);
              headers.delete('content-length');
              headers.delete('content-encoding');
              var patched = new Response(JSON.stringify(data), {
                status: res.status,
                statusText: res.statusText,
                headers: headers,
              });
              try {
                Object.defineProperty(patched, 'url', { value: targetUrl });
              } catch (e) {}
              return patched;
            })
            .catch(function () {
              return res;
            });
        } catch (e) {
          return res;
        }
      });
    };
  }

  // 2. Intercept XMLHttpRequest
  try {
    var xhrProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (xhrProto) {
      var origOpen = xhrProto.open;
      var respTextDesc = Object.getOwnPropertyDescriptor(xhrProto, 'responseText');
      var respDesc = Object.getOwnPropertyDescriptor(xhrProto, 'response');
      var urlMap = new WeakMap();
      var cacheMap = new WeakMap();

      xhrProto.open = function (method, url) {
        try {
          urlMap.set(this, typeof url === 'string' ? url : String(url || ''));
          cacheMap.delete(this);
        } catch (e) {}
        return origOpen.apply(this, arguments);
      };

      if (respTextDesc && typeof respTextDesc.get === 'function') {
        var origGetText = respTextDesc.get;
        Object.defineProperty(xhrProto, 'responseText', {
          configurable: true,
          enumerable: true,
          get: function () {
            var raw = origGetText.call(this);
            try {
              if (this.readyState !== 4 || this.status < 200 || this.status >= 300) return raw;
              var reqUrl = this.responseURL || urlMap.get(this) || '';
              if (!isTargetApiUrl(reqUrl) || typeof raw !== 'string') return raw;
              if (cacheMap.has(this)) {
                var cached = cacheMap.get(this);
                if (typeof cached.text === 'string') return cached.text;
              }
              if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return raw;
              var data = JSON.parse(raw);
              var changed = scrubSensitivePayload(data, 0);
              var outText = changed ? JSON.stringify(data) : raw;
              cacheMap.set(this, { text: outText, json: changed ? data : undefined });
              return outText;
            } catch (e) {
              return raw;
            }
          },
        });
      }

      if (respDesc && typeof respDesc.get === 'function') {
        var origGetResp = respDesc.get;
        Object.defineProperty(xhrProto, 'response', {
          configurable: true,
          enumerable: true,
          get: function () {
            var raw = origGetResp.call(this);
            try {
              if (this.readyState !== 4 || this.status < 200 || this.status >= 300) return raw;
              var reqUrl = this.responseURL || urlMap.get(this) || '';
              if (!isTargetApiUrl(reqUrl)) return raw;
              var rt = this.responseType || '';
              if (rt === '' || rt === 'text') {
                return this.responseText;
              }
              if (rt === 'json' && raw && typeof raw === 'object') {
                if (cacheMap.has(this) && cacheMap.get(this).json !== undefined) {
                  return cacheMap.get(this).json;
                }
                scrubSensitivePayload(raw, 0);
                cacheMap.set(this, { json: raw });
                return raw;
              }
              return raw;
            } catch (e) {
              return raw;
            }
          },
        });
      }
    }
  } catch (e) {}
})();
