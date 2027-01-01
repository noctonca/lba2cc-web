'use strict';
/* The page around the engine: takes the player's own game folder, puts the files the
   engine reads into its in-memory file system, and starts it. Saves and settings live in
   IndexedDB (USER below). On localhost, ?arg= and ?env=NAME=VALUE add command-line
   arguments and environment variables, for tests; elsewhere a link could harm saves. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MARKER = 'lba2.hqr';
  var WANTED = /\.(hqr|ile|obl|vox|smk|ogg|wav|cfg|txt|gog|iso|bin|cue|dat|img|lba)$/i;
  var DB = 'lba2cc-game', STORE = 'files';
  /* Also the name of the saves' database, which every page of this origin can see. */
  var USER = '/lba2cc-user';
  var query = new URLSearchParams(/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? location.search : '');
  var ready, broken, isReady = new Promise(function (r, j) { ready = r; broken = j; });
  var dead = false; /* only a reload can help */
  isReady.catch(function (err) { dead = true; failed(err); });
  var t0 = performance.now();
  window.webTimes = {};
  function mark(name) { webTimes[name] = Math.round(performance.now() - t0); }

  window.Module = {
    canvas: $('canvas'),
    preRun: [function () { /* before the C library reads the environment */
      query.getAll('env').forEach(function (e) { var at = e.indexOf('='); Module.ENV[e.slice(0, at)] = e.slice(at + 1); });
    }],
    print: function (t) { (window.webLog = window.webLog || []).push(t); console.log(t); },
    printErr: function (t) { (window.webLog = window.webLog || []).push(t); console.warn(t); },
    onRuntimeInitialized: function () { mark('runtime'); mountUser().then(ready, broken); },
    gameMessage: function (text) { lastMessage = text; },
    gameOver: function (code) {
      window.webExit = code;
      var error = (window.webLog || []).filter(function (t) { return t.indexOf('[ERROR]') >= 0; })[0];
      var why = [lastMessage.split('\n')[0], error && error.replace(/^.*\[ERROR\]\s*/, '')].filter(Boolean).join(' ') || 'error ' + code;
      if (code) say('The game stopped: ' + why, true);
      else say('The game was closed. Reload the page to play again.');
      stopped();
    },
    onAbort: function (what) { broken(what); if (running) failed(what); }
  };

  var running = false, lastMessage = '';
  function stopped() {
    running = false;
    $('first').hidden = $('options').hidden = $('again').hidden = $('savesBox').hidden = true;
    $('start').hidden = false;
    if (document.fullscreenElement) document.exitFullscreen();
  }
  function fullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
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
    var left = [];
    all.forEach(function (e) {
      if (e.path.indexOf(base) !== 0) return;
      if (WANTED.test(e.path)) out[e.path.slice(base.length)] = e.file;
      else left.push(e.path.slice(base.length));
    });
    if (left.length) console.info('not given to the game: ' + left.join(', '));
    return out;
  }

  /* Read from disk as the game asks: the films, the voices, and whatever is very big. */
  function onDisk(path, file) { return /(^|\/)video\/|\.(smk|vox|gog|iso|bin|img)$/i.test(path) || file.size > 33554432; }

  async function mount(files) {
    var FS = Module.FS, names = Object.keys(files), bytes = 0;
    if (FS.analyzePath('/game').exists) empty('/game'); /* an earlier try that failed */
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

  function empty(dir) {
    var FS = Module.FS;
    FS.readdir(dir).forEach(function (n) {
      if (n === '.' || n === '..') return;
      var path = dir + '/' + n;
      if (FS.isDir(FS.stat(path).mode)) { empty(path); FS.rmdir(path); } else FS.unlink(path);
    });
  }

  /* One page at a time: each keeps all of the saves in memory and writes its own set back,
     so a second one would delete what the first had saved. Held until the page goes. */
  function onlyPage() {
    if (!navigator.locks) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      navigator.locks.request('lba2cc-saves', { ifAvailable: true }, function (lock) {
        if (!lock) { reject('The game is open in another tab. Close that one, then reload this page.'); return; }
        resolve();
        return new Promise(function () {});
      }).catch(reject);
    });
  }
  function sync(load) {
    return new Promise(function (resolve, reject) { Module.FS.syncfs(load, function (err) { if (err) reject(err); else resolve(); }); });
  }
  async function mountUser() {
    await onlyPage();
    var FS = Module.FS, IDBFS = Module.IDBFS, write = IDBFS.syncfs;
    FS.mkdirTree(USER);
    FS.mount(IDBFS, { autoPersist: true }, USER);
    try { await sync(true); } catch (err) { throw new Error('the saves in this browser could not be read (' + (err.message || err) + ')'); }
    await moveOldSaves();
    /* IDBFS drops the error of a write it makes by itself. */
    IDBFS.syncfs = function (mount, load, done) {
      write(mount, load, function (err) {
        $('notice').hidden = !err;
        if (err) { console.warn('saves: ' + err); $('notice').textContent = 'Saves are not being kept by this browser. Back them up.'; }
        done(err);
      });
    };
  }
  /* The first builds kept the saves in a database called /user. */
  async function moveOldSaves() {
    var FS = Module.FS;
    if (userFiles(USER).length || !indexedDB.databases) return;
    if (!(await indexedDB.databases()).some(function (d) { return d.name === '/user'; })) return;
    FS.mkdirTree('/user');
    FS.mount(Module.IDBFS, {}, '/user');
    try {
      await sync(true);
      userFiles('/user').forEach(function (f) { put(f.name, f.data); });
      await sync(false);
    } finally { FS.unmount('/user'); }
  }
  function put(name, data) {
    var path = USER + '/' + name;
    Module.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    Module.FS.writeFile(path, data);
  }

  async function start(files) {
    $('first').hidden = $('options').hidden = $('again').hidden = $('savesBox').hidden = true;
    say('Loading the engine');
    /* The browser may ask the player; the game does not wait for the answer. */
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    await isReady;
    mark('mountStart');
    await mount(files);
    mark('mounted');
    say('');
    $('start').hidden = true;
    $('export').hidden = false;
    $('fullscreen').hidden = !document.fullscreenEnabled;
    $('canvas').focus();
    mark('main');
    running = true;
    Module.callMain(['--game-dir', '/game', '--user-dir', USER].concat(query.getAll('arg')));
  }
  function failed(err) {
    window.webAbort = String(err);
    stopped();
    say('Could not run the game: ' + (err && err.message || err), true);
    if (!dead && !(window.Module && Module._Web_Frames && Module._Web_Frames())) $('first').hidden = false;
  }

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
  $('fullscreen').onclick = function () { fullscreen(); $('canvas').focus(); };

  /* A backup holds the saves and the .cfg files, by their paths in the user folder. */
  function kept(name) { return /\.(lba|cfg)$/i.test(name) && !/(^|\/)\.\.(\/|$)|\\|^\//.test(name); }
  function userFiles(root) {
    var FS = Module.FS, out = [];
    (function walk(dir) {
      FS.readdir(dir).forEach(function (n) {
        if (n === '.' || n === '..') return;
        var path = dir + '/' + n, name = path.slice(root.length + 1), st = FS.stat(path);
        if (FS.isDir(st.mode)) walk(path);
        else if (kept(name)) out.push({ name: name, data: FS.readFile(path), date: new Date(st.mtime) });
      });
    })(root);
    return out;
  }
  function backUp() {
    var d = new Date(), two = function (n) { return ('0' + n).slice(-2); }, a = document.createElement('a');
    a.href = URL.createObjectURL(zipWrite(userFiles(USER)));
    a.download = 'lba2cc-saves-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.zip';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    $('canvas').focus();
  }
  $('export').onclick = backUp;
  $('import').onclick = function () { $('backup').value = ''; $('backup').click(); };
  $('backup').onchange = async function (e) {
    try {
      var list = [];
      for (var f of Array.from(e.target.files)) {
        if (/\.zip$/i.test(f.name)) list = list.concat(await zipRead(await f.arrayBuffer()));
        else list.push({ name: 'save/' + f.name, data: new Uint8Array(await f.arrayBuffer()) });
      }
      var skipped = list.filter(function (x) { return !kept(x.name); }).map(function (x) { return x.name; });
      list = list.filter(function (x) { return kept(x.name); });
      if (!list.length) { say('There are no LBA2 saves in that file.', true); return; }
      await isReady;
      var old = list.filter(function (x) { return Module.FS.analyzePath(USER + '/' + x.name).exists; });
      if (old.length && !confirm('Replace ' + old.length + (old.length === 1 ? ' file' : ' files') + ' already in this browser with the backup\'s?')) return;
      list.forEach(function (x) { put(x.name, x.data); });
      await sync(false);
      var saves = list.filter(function (x) { return /\.lba$/i.test(x.name); }).length;
      say('Restored ' + saves + (saves === 1 ? ' save' : ' saves') + (list.length > saves ? ' and the settings.' : '.') + (skipped.length ? ' Left out: ' + skipped.join(', ') + '.' : ''));
    } catch (err) { say('Could not read that backup: ' + (err.message || err), true); }
  };

  /* A script error that stops the picture must not leave a black page. */
  function broke(what) {
    if (!running) return;
    if (document.hidden) { /* no pictures are due there */
      document.addEventListener('visibilitychange', function () { broke(what); }, { once: true });
      return;
    }
    var at = Module._Web_Frames();
    setTimeout(function () {
      if (running && document.hidden) broke(what);
      else if (running && Module._Web_Frames() === at) failed(what);
    }, 2000);
  }
  window.addEventListener('error', function (e) { broke(e.message); });
  window.addEventListener('unhandledrejection', function (e) { broke(e.reason); });

  /* The engine writes its settings when it is left; a closed tab gives no other moment. */
  function leaving() { if (running) Module._Web_Suspend(); }
  document.addEventListener('visibilitychange', function () { if (document.hidden) leaving(); });
  window.addEventListener('pagehide', leaving);
  var engine = document.createElement('script');
  engine.src = 'lba2cc.js';
  engine.onerror = function () { broken('the engine could not be loaded. Check the connection and reload the page.'); };
  document.body.appendChild(engine);

  window.addEventListener('beforeunload', function (e) { if (running) e.preventDefault(); });

  stored().then(function (files) {
    if (dead || !Object.keys(files).length) return;
    window.webStoredFiles = Object.keys(files).length;
    $('first').hidden = true; $('again').hidden = false;
    $('play').onclick = function () { start(files).catch(failed); };
  }).catch(function (e) { console.warn('no stored files: ' + e); });
})();
