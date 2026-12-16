/*
 * Blank-page guard. If the app has not drawn anything a few seconds after loading (for example an old cached copy
 * points to files that no longer exist after an update), it clears this site's saved app files and reloads once.
 * If the page is still blank it shows a short message with a Reload button. No personal data is touched:
 * only the "slsu-" app-file caches and the service worker are removed. Sign-in and saved offline work are kept.
 */
(function () {
  var FLAG = 'slsu_boot_recovered';
  function blank() {
    var root = document.getElementById('root');
    return !!root && root.childElementCount === 0 && !(root.textContent || '').trim();
  }
  function clearAppFiles() {
    var jobs = [];
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        jobs.push(navigator.serviceWorker.getRegistrations().then(function (list) {
          return Promise.all(list.map(function (item) { return item.unregister(); }));
        }));
      }
      if (window.caches && caches.keys) {
        jobs.push(caches.keys().then(function (keys) {
          return Promise.all(keys.filter(function (key) { return key.indexOf('slsu-') === 0; }).map(function (key) { return caches.delete(key); }));
        }));
      }
    } catch (e) { /* continue */ }
    return Promise.all(jobs).catch(function () { /* continue */ });
  }
  function showMessage() {
    var root = document.getElementById('root');
    if (!root || !blank()) return;
    root.innerHTML = '<div style="max-width:420px;margin:15vh auto;padding:24px;font-family:system-ui,sans-serif;text-align:center;color:#1e293b">' +
      '<h1 style="font-size:20px;margin:0 0 8px">The page could not start</h1>' +
      '<p style="font-size:14px;margin:0 0 16px;color:#475569">An old saved copy of the app may be in the way. Press Reload to get the latest version. Your data is safe.</p>' +
      '<button id="slsu-reload" style="min-height:44px;padding:0 20px;border:0;border-radius:8px;background:#0056A6;color:#fff;font-size:14px;font-weight:600;cursor:pointer">Reload</button></div>';
    var button = document.getElementById('slsu-reload');
    if (button) button.onclick = function () { clearAppFiles().then(function () { location.reload(); }); };
  }
  window.setTimeout(function () {
    if (!blank()) return;
    var tried = false;
    try { tried = sessionStorage.getItem(FLAG) === '1'; } catch (e) { /* ignore */ }
    if (tried) { showMessage(); return; }
    try { sessionStorage.setItem(FLAG, '1'); } catch (e) { /* ignore */ }
    clearAppFiles().then(function () { location.reload(); });
  }, 6000);
  window.addEventListener('load', function () {
    // After a successful start, allow a later recovery to run again.
    window.setTimeout(function () { if (!blank()) { try { sessionStorage.removeItem(FLAG); } catch (e) { /* ignore */ } } }, 7000);
  });
})();
