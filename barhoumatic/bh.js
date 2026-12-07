/* Barhoumatic Event IV — shared helpers for houmahype.com/barhoumatic (Write · Organisers · Participants) */
(function (w) {
  'use strict';
  var API_URL = 'https://script.google.com/macros/s/AKfycbwh9bHBbVbkTaou9eryRXFCyh13lHKyEB3e-Z_YYMbeX67wfhZbe81CFexSuAxcJyRRhg/exec';
  var JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function show(el, on) { if (typeof el === 'string') el = $(el); if (el) el.classList.toggle('hidden', !on); }
  function rid() {
    var a = new Uint8Array(16); (w.crypto || w.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function store(key, val) {
    try { if (val === undefined) return JSON.parse(localStorage.getItem(key) || 'null'); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val)); } catch (e) { return null; }
  }

  /** POST to the Apps Script backend. Network problems come back as {ok:false, code:'NETWORK'}. */
  function api(action, data) {
    var body = Object.assign({ action: action }, data || {});
    return fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { return r.text(); })
      .then(function (t) { try { return JSON.parse(t); } catch (e) { return { ok: false, code: 'BAD_RESPONSE', message: 'The server sent an unexpected answer. Try again.' }; } })
      .catch(function () { return { ok: false, code: 'NETWORK', message: 'No connection. Nothing is confirmed yet.' }; });
  }

  /** Must match normCode_() in the Apps Script. */
  function normCode(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (/^([0-9a-f]{2}[:\-]){3,9}[0-9a-f]{2}$/i.test(s)) return serialCode(s);   // a chip serial like 04:bd:a5:21
    var m = s.match(/[?&]t=([A-Za-z0-9_-]{6,64})/);
    if (m) return m[1];
    if (/^https?:\/\//i.test(s) || /^www\./i.test(s)) {
      s = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
      var cut = s.search(/[\/?#]/);
      s = cut < 0 ? s.toLowerCase() : s.slice(0, cut).toLowerCase() + s.slice(cut);
      s = s.replace(/\/+$/, '');
    }
    if (/^\d+$/.test(s)) s = 'N' + s;
    return s.slice(0, 300);
  }
  function serialCode(sn) { sn = String(sn || '').replace(/^NFC-/i, ''); var h = sn.replace(/[^0-9a-f]/gi, '').toUpperCase(); return h ? 'NFC-' + h : ''; }

  var hasNFC = ('NDEFReader' in w) && w.isSecureContext;
  var SITE = /^https:\/\/(houmahype\.com|houmahype-bb4f9\.(web\.app|firebaseapp\.com))$/.test(location.origin) ? location.origin : 'https://houmahype.com';
  var TAP_URL = SITE + '/barhoumatic/?t=';   // what Write puts on the chip: a tap opens the player
  var isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /* ---------- NFC (Android Chrome): continuous listening until stop() ---------- */
  function NFC(onScan, onState) {
    var ctrl = null, lastKey = '', lastAt = 0, reader = null, quietUntil = 0;
    this.running = function () { return !!ctrl; };
    /** Write our own link on the chip that is touching the phone now (Android). */
    this.writeUrl = function (url) {
      if (!reader) return Promise.reject(new Error('NFC is not on'));
      quietUntil = Date.now() + 4000;                                   // ignore the re-read right after writing
      var wc = new AbortController(), t = setTimeout(function () { wc.abort(); }, 1500);   // never leave a write waiting for the NEXT bracelet
      return reader.write({ records: [{ recordType: 'url', data: url }] }, { overwrite: true, signal: wc.signal })
        .then(function () { clearTimeout(t); quietUntil = Date.now() + 2500; }, function (e) { clearTimeout(t); throw e; });
    };
    this.stop = function () { if (ctrl) { ctrl.abort(); ctrl = null; } reader = null; onState && onState('stopped'); };
    /** Start by itself (no button) when this site already has NFC permission. */
    this.autoStart = function () {
      var self = this;
      if (!hasNFC || !navigator.permissions) return Promise.resolve(false);
      return navigator.permissions.query({ name: 'nfc' }).then(function (p) { return p.state === 'granted' ? self.start() : false; }).catch(function () { return false; });
    };
    this.start = function () {
      if (!hasNFC) { onState && onState('unsupported'); return Promise.resolve(false); }
      if (ctrl) return Promise.resolve(true);
      ctrl = new AbortController();
      reader = new NDEFReader(); var self = this;
      return reader.scan({ signal: ctrl.signal }).then(function () {
        onState && onState('listening');
        reader.onreadingerror = function () { onState && onState('readerror'); };
        reader.onreading = function (ev) {
          var dec = new TextDecoder(), texts = [];
          (ev.message && ev.message.records || []).forEach(function (r) {
            try {
              if (!r.data) return;
              if (r.recordType === 'url' || r.recordType === 'absolute-url') texts.push(dec.decode(r.data));
              else if (r.recordType === 'text') texts.push(new TextDecoder(r.encoding || 'utf-8').decode(r.data));
            } catch (e) {}
          });
          var codes = [];
          texts.forEach(function (t) { var c = normCode(t); if (c && codes.indexOf(c) < 0) codes.push(c); });
          var sc = serialCode(ev.serialNumber); if (sc && codes.indexOf(sc) < 0) codes.push(sc);
          if (!codes.length) { onState && onState('empty'); return; }
          var key = sc || codes.join('|'), now = Date.now();
          if (key === lastKey && (now - lastAt < 2500 || now < quietUntil)) return;   // same tag still touching the phone
          lastKey = key; lastAt = now;
          if (navigator.vibrate) navigator.vibrate(60);
          onScan({ codes: codes, via: 'NFC', serial: sc, raw: texts[0] || ev.serialNumber || '' });
        };
        return true;
      }).catch(function (err) {
        ctrl = null; reader = null;
        onState && onState(err && err.name === 'NotAllowedError' ? 'denied' : 'error', err);
        return false;
      });
    };
  }

  /* ---------- QR with the camera (Android: BarcodeDetector, iPhone: jsQR) ---------- */
  var jsqrLoading = null;
  function loadJsQR() {
    if (w.jsQR) return Promise.resolve();
    if (jsqrLoading) return jsqrLoading;
    jsqrLoading = new Promise(function (res, rej) { var s = document.createElement('script'); s.src = JSQR_URL; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    return jsqrLoading;
  }
  function QR(box, onScan, onState) {
    var stream = null, stopped = true, video = null, timer = null;
    this.running = function () { return !stopped; };
    this.stop = function () {
      stopped = true; if (timer) clearTimeout(timer);
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null; box.innerHTML = ''; show(box, false); onState && onState('stopped');
    };
    this.start = function () {
      var self = this; if (!stopped) return;
      stopped = false; show(box, true);
      box.innerHTML = '<video playsinline muted></video><div class="frame"></div>';
      video = box.querySelector('video');
      var detector = null;
      var ready = ('BarcodeDetector' in w)
        ? w.BarcodeDetector.getSupportedFormats().then(function (f) { if (f.indexOf('qr_code') >= 0) detector = new w.BarcodeDetector({ formats: ['qr_code'] }); else return loadJsQR(); })
        : loadJsQR();
      return Promise.all([ready.catch(function () {}), navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })])
        .then(function (r) {
          stream = r[1]; if (stopped) { self.stop(); return; }
          video.srcObject = stream; return video.play();
        }).then(function () {
          if (stopped) return;
          onState && onState('scanning');
          var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
          var tick = function () {
            if (stopped) return;
            var done = function (txt) {
              if (stopped) return;
              if (txt) { var c = normCode(txt); if (c) { if (navigator.vibrate) navigator.vibrate(60); self.stop(); onScan({ codes: [c], via: 'QR', raw: txt }); return; } }
              timer = setTimeout(tick, 180);
            };
            if (video.readyState < 2) return done(null);
            if (detector) detector.detect(video).then(function (b) { done(b && b[0] && b[0].rawValue); }).catch(function () { done(null); });
            else if (w.jsQR) {
              var vw = video.videoWidth, vh = video.videoHeight, sc = Math.min(1, 720 / Math.max(vw, vh));
              canvas.width = Math.round(vw * sc); canvas.height = Math.round(vh * sc);
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              var q = w.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
              done(q && q.data);
            } else { onState && onState('noqr'); self.stop(); }
          };
          tick();
        }).catch(function (err) { self.stop(); onState && onState('camera', err); });
    };
  }

  function fmtErr(r) {
    if (!r) return 'Something went wrong';
    var map = { INSUFFICIENT_BARHAMS: 'Not enough Barhams', SESSION_EXPIRED: 'Please log in again', NETWORK: 'No connection' };
    return r.message || map[r.code] || r.code || 'Something went wrong';
  }

  function go(url) { w.__lastNav = url; location.href = url; }

  /* forgiving login input: Arabic/Persian digits -> 0-9, letter O after the first letter -> zero, no spaces */
  function arabicDigits(s) { return String(s || '').replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x0660; }).replace(/[\u06f0-\u06f9]/g, function (d) { return d.charCodeAt(0) - 0x06f0; }); }
  function cleanId(s) { s = arabicDigits(s).toUpperCase().replace(/\s+/g, ''); return s.charAt(0) + s.slice(1).replace(/O/g, '0'); }
  function cleanPin(s) { return arabicDigits(s).replace(/\D/g, ''); }
  /* iPhone: Safari can't read NFC, so the free NFC Helper app reads the chip and sends its ID straight back
     to this page (?tagid=...). Works on every bracelet, even blank ones (we use the chip's serial number). */
  function iosRead(extra) {
    store('bh_iosread', { page: location.pathname, at: Date.now(), extra: extra || null });
    var back = location.origin + location.pathname + '?tagid={serialnumber}';   // NFC Helper fills {serialnumber}
    go('nfchelper://read?callback=' + back + '&params=true');   // params=true: NFC Helper also adds the tag data to the link back
  }
  function iosReadResult() {
    var href = location.href, st = store('bh_iosread'), fresh = !!(st && Date.now() - st.at < 300000), dec = href;
    try { dec = decodeURIComponent(href); } catch (e) {}
    if (!/[?&#](nfc=1|tagid=|serial|uid=|id=)/i.test(dec) && !(fresh && location.search.length > 1)) return null;
    // NFC Helper may send the chip ID as tagid=, serialNumber=, uid=... (any case, with or without ":")
    var m = dec.match(/(?:tagid|serial_?number|serial|uid|identifier|id)=([0-9A-Fa-f]{2}(?:[:\- ]?[0-9A-Fa-f]{2}){3,9})(?![0-9A-Fa-f])/i)
         || dec.match(/([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){3,9})/);
    store('bh_iosread', null);
    history.replaceState(null, '', location.pathname);
    if (!m) return { error: true, raw: dec.slice(Math.max(0, dec.indexOf('?'))).slice(0, 160) };
    return { serial: m[1], code: serialCode(m[1]), extra: fresh ? st.extra : null };
  }
  w.BH = { cleanId: cleanId, iosRead: iosRead, iosReadResult: iosReadResult, cleanPin: cleanPin, go: go, $: $, esc: esc, show: show, rid: rid, store: store, api: api, normCode: normCode, serialCode: serialCode,
           hasNFC: hasNFC, isIOS: isIOS, TAP_URL: TAP_URL, NFC: NFC, QR: QR, fmtErr: fmtErr, API_URL: API_URL };
})(window);
