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
      else say('The game was closed. Your saves are kept.');
      stopped();
    },
    onAbort: function (what) { broken(what); if (running) failed(what); }
  };

  var running = false, lastMessage = '';
  var TOUCH = matchMedia('(pointer: coarse)').matches;
  /* One step at a time: first, options, again, over, or none of them. */
  function show(step) {
    ['first', 'options', 'again', 'over'].forEach(function (id) { $(id).hidden = id !== step; });
    $('savesBox').hidden = dead || !step;
    $('filesBox').hidden = step !== 'again';
  }
  function stopped() {
    running = false;
    document.body.classList.remove('playing');
    show(dead ? '' : 'over');
    $('start').hidden = false;
    $('export').hidden = $('fullscreen').hidden = true;
    if (!dead) tellSaves();
    if (document.fullscreenElement) document.exitFullscreen();
  }
  function fullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    $('stage').requestFullscreen().then(function () {
      if (TOUCH && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {});
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(function () {});
    }, function (err) { console.warn('fullscreen: ' + err); });
  }

  function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }
  function say(text, bad) { $('status').textContent = text; $('status').className = bad ? 'error' : 'voice';
    if (text) $('status').scrollIntoView({ block: 'nearest' }); }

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
    var next = 0;
    async function reader() {
      while (next < names.length) {
        say('Reading the game files: ' + Math.round(100 * next / names.length) + '%');
        var key = names[next++], path = '/game/' + key, cut = path.lastIndexOf('/'), dir = path.slice(0, cut), name = path.slice(cut + 1);
        FS.mkdirTree(dir);
        if (onDisk(key, files[key])) { diskFile(FS, dir, name, files[key]); continue; }
        var data = new Uint8Array(await files[key].arrayBuffer());
        bytes += data.length;
        FS.createDataFile(dir, name, data, true, true, true);
      }
    }
    /* Several at a time: a phone takes long over each, not over their size. */
    await Promise.all([1, 2, 3, 4, 5, 6].map(reader));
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
        if (err) console.warn('saves: ' + err);
        notice(err ? 'Saves are not being kept. Export them.' : '');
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
    show('');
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
    document.body.classList.add('playing');
    $('canvas').focus();
    mark('main');
    running = true;
    Module.callMain(['--game-dir', '/game', '--user-dir', USER].concat(query.getAll('arg')));
  }
  function failed(err) {
    window.webAbort = String(err);
    stopped();
    say('Could not run the game: ' + (err && err.message || err), true);
    if (!dead && !(window.Module && Module._Web_Frames && Module._Web_Frames())) show('first');
  }

  function sizeOf(files) {
    var names = Object.keys(files), size = names.reduce(function (n, k) { return n + files[k].size; }, 0);
    return names.length + (names.length === 1 ? ' file, ' : ' files, ') + Math.round(size / 1048576) + ' MB';
  }
  /* A phone's page leaves the game a strip between two bars. Only a press may ask for this. */
  function fillPhone() { if (TOUCH && document.fullscreenEnabled && !document.fullscreenElement) fullscreen(); }

  var picked = null;
  function offer(files) {
    picked = files;
    $('found').textContent = 'Found the game: ' + sizeOf(files) + '.';
    show('options');
    say('');
  }

  $('pick').onclick = $('other').onclick = $('change').onclick = function () { $('folder').value = ''; $('folder').click(); };
  $('pickImage').onclick = function () { $('image').value = ''; $('image').click(); };
  $('pick').hidden = !('webkitdirectory' in $('folder'));
  $('reload').onclick = function () { location.reload(); };
  $('folder').onchange = $('image').onchange = function (e) {
    var files = choose(e.target.files);
    if (files) offer(files);
    else say(e.target === $('image') ? 'That is not a disc image. They end in .gog, .iso, .bin or .img.'
      : 'There is no LBA2.HQR or disc image in that folder. Choose the folder the game is installed in.', true);
  };
  $('go').onclick = async function () {
    var files = picked;
    fillPhone();
    show('');
    if ($('keep').checked) {
      say('Storing the game files in this browser');
      mark('storeStart');
      try {
        await db('readwrite', function (st) { st.clear(); Object.keys(files).forEach(function (k) { st.put(files[k], k); }); });
        window.webStored = true;
      } catch (err) { window.webStored = String(err); console.warn('not stored: ' + err); notice('No room to keep the game files.'); }
      mark('stored');
    }
    start(files).catch(failed);
  };
  $('forget').onclick = async function () {
    if (!confirm('Remove the game files from this browser? Your saves stay.')) return;
    await db('readwrite', function (st) { st.clear(); });
    show('first');
    say('The game files are removed. Your saves are still here.');
  };
  $('fullscreen').onclick = function () { fullscreen(); $('canvas').focus(); };

  /* An export holds the saves and the .cfg files, by their paths in the user folder. */
  function kept(name) { return /\.(lba|cfg)$/i.test(name); }
  /* Where an imported file goes: another version's user folder may be zipped with a folder
     around it, and a file on its own has no path at all. Empty for what is not ours. */
  function place(name) {
    var parts = name.split(/[\/\\]/).filter(Boolean), base = parts[parts.length - 1] || '', i;
    if (parts.indexOf('..') >= 0 || base[0] === '.' || parts[0] === '__MACOSX') return '';
    if (/\.cfg$/i.test(base)) return /^(lba2|autoexec)\.cfg$/i.test(base) ? base.toLowerCase() : '';
    if (!/\.lba$/i.test(base)) return '';
    for (i = parts.length - 2; i >= 0; i--) if (parts[i].toLowerCase() === 'save') return 'save/' + parts.slice(i + 1).join('/');
    return 'save/' + base;
  }
  /* What is there, in a player's words. */
  function contents(names) {
    var has = function (re) { return names.some(function (n) { return re.test(n); }); }, out = [];
    var n = names.filter(function (x) { return /\.lba$/i.test(x) && !/^save\/(current|autosave)\.lba$/i.test(x); }).length;
    if (n) out.push(n + (n === 1 ? ' saved game' : ' saved games'));
    if (has(/^save\/(current|autosave)\.lba$/i)) out.push('the game in progress');
    if (has(/\.cfg$/i)) out.push('the settings');
    return out.length > 1 ? out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1] : out[0] || '';
  }
  function tellSaves() {
    var names = userFiles(USER).map(function (f) { return f.name; });
    $('saves').textContent = names.length ? 'In this browser: ' + contents(names) + '.' : 'There are none in this browser yet.';
    $('exportHere').disabled = !names.length;
    $('import').disabled = false;
  }
  isReady.then(tellSaves, function () {});
  if (/safari/i.test(navigator.userAgent) && !/chrome|chromium|android|crios|fxios/i.test(navigator.userAgent))
    $('clears').textContent = 'Safari clears them after seven days of use without a visit here';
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
  function exportSaves() {
    if (running) Module._Web_Suspend(); /* the settings as they are now */
    var d = new Date(), two = function (n) { return ('0' + n).slice(-2); }, a = document.createElement('a');
    a.href = URL.createObjectURL(zipWrite(userFiles(USER)));
    a.download = 'lba2cc-saves-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.zip';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    if (running) $('canvas').focus();
  }
  $('export').onclick = $('exportHere').onclick = exportSaves;
  $('import').onclick = function () { $('backup').value = ''; $('backup').click(); };
  $('backup').onchange = async function (e) {
    try {
      var list = [];
      for (var f of Array.from(e.target.files)) {
        if (/\.zip$/i.test(f.name)) list = list.concat(await zipRead(await f.arrayBuffer()));
        else list.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
      }
      /* The one nearest the top wins when two would go to the same place. */
      var depth = function (x) { return x.name.split(/[\/\\]/).length; }, skipped = [], to = {};
      list.sort(function (x, y) { return depth(y) - depth(x); }).forEach(function (x) {
        var path = place(x.name);
        if (path) to[path] = x.data; else skipped.push(x.name);
      });
      var names = Object.keys(to);
      if (!names.length) { say('There are no LBA2 saves or settings in that.', true); return; }
      await isReady;
      var old = names.filter(function (n) { return Module.FS.analyzePath(USER + '/' + n).exists; });
      if (old.length && !confirm('This replaces ' + contents(old) + ' in this browser. Go on?')) return;
      names.forEach(function (n) { put(n, to[n]); });
      await sync(false);
      tellSaves();
      say('Imported ' + contents(names) + '.' + (skipped.length ? ' Left out: ' + skipped.join(', ') + '.' : ''));
    } catch (err) { say('Could not import that: ' + (err.message || err), true); }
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
    if (running || picked) return;
    $('files').textContent = 'Kept in this browser: ' + sizeOf(files) + '.';
    show('again');
    $('play').onclick = function () { fillPhone(); start(files).catch(failed); };
  }).catch(function (e) { console.warn('no stored files: ' + e); });
})();
