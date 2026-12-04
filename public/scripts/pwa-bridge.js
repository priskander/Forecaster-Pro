/**
 * FORECASTER PRO - ENTERPRISE PWA & WEBVIEW BRIDGE
 * Handles System Preferences, Service Worker registration, in-app PWA install flow,
 * offline connectivity status, and native iOS/Android WebView messaging.
 */
(function() {
  'use strict';

  // 1. System Preference Theme Detection
  const colorSchemeQuery = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  if (colorSchemeQuery) {
    colorSchemeQuery.addEventListener('change', function(e) {
      const savedTheme = localStorage.getItem('pro_theme');
      // If user hasn't explicitly set a preference, or selected system, follow OS
      if (!savedTheme) {
        if (e.matches) {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
        if (typeof window.syncChartDefaultsToTheme === 'function') {
          window.syncChartDefaultsToTheme();
        }
        if (typeof window.renderAllViews === 'function') {
          window.renderAllViews();
        }
      }
    });
  }

  // 2. Service Worker Registration
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    const swRefreshGuardKey = 'fp_sw_refresh_done_20261130';
    let reloadTriggered = false;

    const triggerOneTimeSwReload = function() {
      if (reloadTriggered) return;
      reloadTriggered = true;
      try {
        if (sessionStorage.getItem(swRefreshGuardKey)) return;
        sessionStorage.setItem(swRefreshGuardKey, '1');
      } catch (_) {}
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('message', function(event) {
      if (event && event.data && event.data.type === 'FP_SW_PURGED' && hadController) {
        triggerOneTimeSwReload();
      }
    });

    navigator.serviceWorker.addEventListener('controllerchange', function() {
      if (hadController) {
        triggerOneTimeSwReload();
      }
    });

    window.addEventListener('load', function() {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(function(reg) {
        console.log('[Forecaster PWA] Service Worker registered with scope:', reg.scope);
        if (typeof reg.update === 'function') {
          reg.update().catch(function() {});
        }
      }).catch(function(err) {
        console.warn('[Forecaster PWA] Service Worker registration failed:', err);
      });
    });
  }

  // 3. In-App PWA Install Flow
  let deferredPrompt = null;
  const isIOS = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());
  const isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
                       window.navigator.standalone === true;

  window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredPrompt = e;
    window.showPWAInstallButtons(true);
  });

  window.addEventListener('appinstalled', function() {
    deferredPrompt = null;
    window.showPWAInstallButtons(false);
    if (typeof window.triggerToast === 'function') {
      window.triggerToast('Forecaster Pro installed successfully!', 'success');
    }
  });

  window.showPWAInstallButtons = function(show) {
    const headerBtn = document.getElementById('header-pwa-install-btn');
    const drawerBtn = document.getElementById('drawer-pwa-install-btn');
    if (headerBtn) headerBtn.classList.toggle('hidden', !show);
    if (drawerBtn) drawerBtn.classList.toggle('hidden', !show);
  };

  window.triggerPWAInstall = async function() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        window.showPWAInstallButtons(false);
      }
      deferredPrompt = null;
    } else if (isIOS && !isStandalone) {
      window.openIOSInstallGuide();
    } else {
      if (typeof window.triggerToast === 'function') {
        window.triggerToast('App is already running in installed standalone mode or unsupported browser.', 'info');
      }
    }
  };

  window.openIOSInstallGuide = function() {
    const modal = document.getElementById('pwa-ios-guide-modal');
    if (modal) {
      modal.classList.remove('hidden');
      if (modal.style) modal.style.display = 'flex';
    }
  };

  window.closeIOSInstallGuide = function() {
    const modal = document.getElementById('pwa-ios-guide-modal');
    if (modal) {
      modal.classList.add('hidden');
      if (modal.style) modal.style.display = 'none';
    }
  };

  window.openAndroidAPKModal = function() {
    const modal = document.getElementById('pwa-android-apk-modal');
    if (modal) {
      modal.classList.remove('hidden');
      if (modal.style) modal.style.display = 'flex';
    }
  };

  window.closeAndroidAPKModal = function() {
    const modal = document.getElementById('pwa-android-apk-modal');
    if (modal) {
      modal.classList.add('hidden');
      if (modal.style) modal.style.display = 'none';
    }
  };

  // 4. Offline Connectivity Listener
  function updateOnlineStatus() {
    const banner = document.getElementById('pwa-offline-indicator');
    const supabaseConnected = Boolean(
      window.__forecasterSupabaseConnected ||
      (window.ForecasterSupabase && typeof window.ForecasterSupabase.isConnected === 'function' && window.ForecasterSupabase.isConnected())
    );
    if (navigator.onLine || supabaseConnected) {
      window.isOfflineMode = false;
      if (banner) banner.classList.add('hidden');
    } else if (banner) {
      banner.classList.add('hidden');
    }
    if (typeof window.updateHeaderSyncStatusPill === 'function') {
      window.updateHeaderSyncStatusPill();
    }
  }

  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
  window.addEventListener('DOMContentLoaded', function() {
    updateOnlineStatus();
    if (isIOS && !isStandalone) {
      // Show iOS install option in menu
      window.showPWAInstallButtons(true);
    }
  });

  // 5. Native WebView Bridge
  window.ForecasterNativeBridge = {
    isWebView: function() {
      const ua = navigator.userAgent;
      return /(wv|WebView|iPhone.*Mobile.*Safari.*AppleWebKit(?!.*Version))/i.test(ua) ||
             !!(window.webkit && window.webkit.messageHandlers) ||
             !!window.AndroidBridge ||
             !!window.ReactNativeWebView;
    },
    postMessage: function(action, payload) {
      const msg = JSON.stringify({ action: action, payload: payload, timestamp: Date.now() });
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(msg);
      } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.forecaster) {
        window.webkit.messageHandlers.forecaster.postMessage(msg);
      } else if (window.AndroidBridge && window.AndroidBridge.postMessage) {
        window.AndroidBridge.postMessage(msg);
      }
    },
    haptic: function(type = 'light') {
      this.postMessage('hapticFeedback', { type: type });
      if (navigator.vibrate) {
        navigator.vibrate(type === 'heavy' ? [30, 40, 30] : [15]);
      }
    }
  };
})();
