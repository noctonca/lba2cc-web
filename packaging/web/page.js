'use strict';
/* The page around the engine: takes the player's own game folder, puts the files the
   engine reads into its in-memory file system, and starts it. Saves and settings live in
   IndexedDB (/user). ?arg= and ?env=NAME=VALUE add command-line
   arguments and environment variables, for tests. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MARKER = 'lba2.hqr';
  var WANTED = /\.(hqr|ile|obl|vox|smk|ogg|wav|cfg|txt|gog|iso|bin|cue|dat|img|lba)$/i;
  var DB = 'lba2cc-game', STORE = 'files';
  var ready, isReady = new Promise(function (r) { ready = r; });
  var t0 = performance.now();
  window.webTimes = {};
  function mark(name) { webTimes[name] = Math.round(performance.now() - t0); }

  window.Module = {
    canvas: $('canvas'),
    setFullscreen: fullscreen,
    preRun: [function () { /* before the C library reads the environment */
      new URLSearchParams(location.search).getAll('env').forEach(function (e) { var at = e.indexOf('='); Module.ENV[e.slice(0, at)] = e.slice(at + 1); });
    }],
    print: function (t) { (window.webLog = window.webLog || []).push(t); console.log(t); },
    printErr: function (t) { (window.webLog = window.webLog || []).push(t); console.warn(t); },
    onRuntimeInitialized: function () { mark('runtime'); mountUser().then(ready); },
    gameOver: function (code) {
      window.webExit = code;
      if (code) say('The game stopped: ' + (window.webLog || []).filter(function (t) { return /error|missing/i.test(t); }).slice(-1).join('').replace(/\u001b\[[0-9;]*m/g, ''), true);
      else say('The game was closed. Reload the page to play again.');
      stopped();
    },
    onAbort: function (what) { window.webAbort = String(what); say('The game stopped: ' + what, true); stopped(); }
  };

  var running = false;
  function stopped() {
    running = false;
    $('first').hidden = $('options').hidden = $('again').hidden = $('savesBox').hidden = true;
    $('start').hidden = false;
    if (document.fullscreenElement) document.exitFullscreen();
  }
  /* A browser refuses fullscreen without a press, so at boot the game's own wish is dropped. */
  function fullscreen(on) {
    if (on === !!document.fullscreenElement || !document.fullscreenEnabled) return;
    if (!on) { document.exitFullscreen(); return; }
    if (!running || Module._Web_Frames() < 5 || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    $('stage').requestFullscreen().then(function () {
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(function () {});
    }, function (err) { console.warn('fullscreen: ' + err); });
  }

  function say(text, bad) { $('status').textContent = text; $('status').className = bad ? 'error' : 'voice'; }

  function db(mode, fn) {
    return new Promise(function (resolve, reject) {
      var open = indexedDB.open(DB, 1);
      open.onupgradeneeded = function () { open.result.createObjectStore(STORE); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () {
        var tx = open.result.transaction(STORE, mode), out = {};
        fn(tx.objectStore(STORE), out);
        tx.oncomplete = function () { open.result.close(); resolve(out); };
        tx.onabort = tx.onerror = function () { open.result.close(); reject(tx.error); };
      };
    });
  }
  function stored() {
    return db('readonly', function (st, out) {
      st.openCursor().onsuccess = function (e) { var c = e.target.result; if (c) { out[c.key] = c.value; c.continue(); } };
    });
  }

  /* The folder that holds LBA2.HQR (or, failing that, an image) and everything under it. */
  function choose(list) {
    var all = Array.prototype.map.call(list, function (f) { return { path: f.webkitRelativePath || f.name, file: f }; });
    var at = all.filter(function (e) { return e.path.split('/').pop().toLowerCase() === MARKER; })
      .sort(function (a, b) { return a.path.split('/').length - b.path.split('/').length || a.path.length - b.path.length; })[0]
      || all.filter(function (e) { return /\.(gog|iso|bin|img)$/i.test(e.path); })[0];
    if (!at) return null;
    var base = at.path.slice(0, at.path.lastIndexOf('/') + 1), out = {};
    all.forEach(function (e) {
      if (e.path.indexOf(base) === 0 && WANTED.test(e.path)) out[e.path.slice(base.length)] = e.file;
    });
    return out;
  }

  /* Read from disk as the game asks: the films, the voices, and whatever is very big. */
  function onDisk(path, file) { return /(^|\/)video\/|\.(smk|vox|gog|iso|bin|img)$/i.test(path) || file.size > 33554432; }

  async function mount(files) {
    var FS = Module.FS, names = Object.keys(files), bytes = 0;
    for (var i = 0; i < names.length; i++) {
      var path = '/game/' + names[i], cut = path.lastIndexOf('/'), dir = path.slice(0, cut), name = path.slice(cut + 1), file = files[names[i]];
      FS.mkdirTree(dir);
      if (onDisk(names[i], file)) { diskFile(FS, dir, name, file); continue; }
      say('Reading ' + names[i]);
      var data = new Uint8Array(await file.arrayBuffer());
      bytes += data.length;
      FS.createDataFile(dir, name, data, true, true, true);
    }
    window.webMounted = { files: names.length, bytes: bytes };
  }

  function mountUser() {
    Module.FS.mkdirTree('/user');
    Module.FS.mount(Module.IDBFS, { autoPersist: true }, '/user');
    return new Promise(function (resolve) { Module.FS.syncfs(true, function (err) { if (err) console.warn('saves: ' + err); resolve(); }); });
  }

  async function start(files) {
    $('first').hidden = $('options').hidden = $('again').hidden = $('savesBox').hidden = true;
    say('Loading the engine');
    await isReady;
    mark('mountStart');
    await mount(files);
    mark('mounted');
    say('');
    $('start').hidden = true;
    $('export').hidden = false;
    $('fullscreen').hidden = !document.fullscreenEnabled;
    $('canvas').focus();
    /* A page never opens in fullscreen, so the game must not start believing it is. */
    try {
      var cfg = Module.FS.readFile('/user/lba2.cfg', { encoding: 'binary' }), text = '';
      cfg.forEach(function (b) { text += String.fromCharCode(b); });
      var off = text.replace(/^(DisplayFullScreen:\s*)1/m, function (_, key) { return key + '0'; });
      if (off !== text) Module.FS.writeFile('/user/lba2.cfg', Uint8Array.from(off, function (c) { return c.charCodeAt(0); }));
    } catch (err) { /* no settings yet */ }
    mark('main');
    running = true;
    Module.callMain(['--game-dir', '/game', '--user-dir', '/user'].concat(new URLSearchParams(location.search).getAll('arg')));
  }
  function failed(err) { window.webAbort = String(err); say('Could not start: ' + err, true); $('first').hidden = false; }

  var picked = null;
  function offer(files) {
    var size = Object.keys(files).reduce(function (n, k) { return n + files[k].size; }, 0);
    picked = files;
    $('found').textContent = 'Found the game: ' + Object.keys(files).length + ' files, ' + Math.round(size / 1048576) + ' MB.';
    $('first').hidden = $('again').hidden = true;
    $('options').hidden = false;
    say('');
  }

  $('pick').onclick = $('other').onclick = function () { $('folder').value = ''; $('folder').click(); };
  $('folder').onchange = function (e) {
    var files = choose(e.target.files);
    if (files) offer(files);
    else say('There is no LBA2.HQR or disc image in that folder. Choose the folder the game is installed in.', true);
  };
  $('go').onclick = async function () {
    var files = picked;
    $('options').hidden = true;
    if ($('keep').checked) {
      say('Storing the game files in this browser');
      mark('storeStart');
      /* The browser may ask the player; the game does not wait for the answer. */
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      try {
        await db('readwrite', function (st) { st.clear(); Object.keys(files).forEach(function (k) { st.put(files[k], k); }); });
        window.webStored = true;
      } catch (err) { window.webStored = String(err); console.warn('not stored: ' + err); }
      mark('stored');
    }
    start(files).catch(failed);
  };
  $('forget').onclick = async function () {
    await db('readwrite', function (st) { st.clear(); });
    $('again').hidden = true; $('first').hidden = false;
    say('The stored game files are gone. Your saves are still here.');
  };
  $('fullscreen').onclick = function () { fullscreen(!document.fullscreenElement); $('canvas').focus(); };

  /* Saves: everything under /user but the logs, as one .zip. */
  function userFiles() {
    var FS = Module.FS, out = [];
    (function walk(dir) {
      FS.readdir(dir).forEach(function (n) {
        if (n === '.' || n === '..') return;
        var path = dir + '/' + n, st = FS.stat(path);
        if (FS.isDir(st.mode)) walk(path);
        else if (/\.(lba|cfg)$/i.test(n)) out.push({ name: path.slice('/user/'.length), data: FS.readFile(path), date: new Date(st.mtime) });
      });
    })('/user');
    return out;
  }
  function backUp() {
    var d = new Date(), two = function (n) { return ('0' + n).slice(-2); }, a = document.createElement('a');
    a.href = URL.createObjectURL(zipWrite(userFiles()));
    a.download = 'lba2cc-saves-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.zip';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    $('canvas').focus();
  }
  $('export').onclick = backUp;
  $('import').onclick = function () { $('backup').value = ''; $('backup').click(); };
  $('backup').onchange = async function (e) {
    try {
      var list = [], FS = Module.FS;
      for (var f of Array.from(e.target.files)) {
        if (/\.zip$/i.test(f.name)) list = list.concat(await zipRead(await f.arrayBuffer()));
        else list.push({ name: 'save/' + f.name, data: new Uint8Array(await f.arrayBuffer()) });
      }
      list = list.filter(function (x) { return !/(^|\/)\.\.(\/|$)|\\|^\//.test(x.name) && (/^save\/.+\.lba$/i.test(x.name) || x.name === 'lba2.cfg'); });
      if (!list.length) { say('There are no LBA2 saves in that file.', true); return; }
      await isReady;
      var old = list.filter(function (x) { return FS.analyzePath('/user/' + x.name).exists; });
      if (old.length && !confirm('Replace ' + old.length + (old.length === 1 ? ' file' : ' files') + ' already in this browser with the backup\'s?')) return;
      list.forEach(function (x) {
        var path = '/user/' + x.name;
        FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
        FS.writeFile(path, x.data);
      });
      await new Promise(function (resolve, reject) { FS.syncfs(false, function (err) { if (err) reject(err); else resolve(); }); });
      var saves = list.filter(function (x) { return /\.lba$/i.test(x.name); }).length;
      say('Restored ' + saves + (saves === 1 ? ' save.' : ' saves.'));
    } catch (err) { say('Could not read that backup: ' + (err.message || err), true); }
  };

  /* A script error that stops the picture must not leave a black page. */
  function broke(what) {
    if (!running) return;
    var at = Module._Web_Frames();
    setTimeout(function () {
      if (running && Module._Web_Frames() === at) { window.webAbort = String(what); say('The game stopped: ' + what, true); stopped(); }
    }, 2000);
  }
  window.addEventListener('error', function (e) { broke(e.message); });
  window.addEventListener('unhandledrejection', function (e) { broke(e.reason); });

  window.addEventListener('beforeunload', function (e) { if (running) e.preventDefault(); });

  stored().then(function (files) {
    if (!Object.keys(files).length) return;
    window.webStoredFiles = Object.keys(files).length;
    $('first').hidden = true; $('again').hidden = false;
    $('play').onclick = function () { start(files).catch(failed); };
  }).catch(function (e) { console.warn('no stored files: ' + e); });
})();
