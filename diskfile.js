'use strict';
/* The player's big files (films, voices, disc images) stay on disk: the engine sees an
   ordinary file, and each part is read from the browser's File as it is asked for.
   The engine reads synchronously, and on a page's main thread a synchronous request for a
   slice's blob: URL is the one synchronous read there is. */
(function () {
  var CHUNK = 262144, KEEP = 128; /* 32 MB held, the least recently read dropped first */
  var chunks = new Map(), nextId = 0;
  window.diskStats = { reads: 0, ms: 0, worst: 0 };

  function load(file, at) {
    var t = performance.now(), url = URL.createObjectURL(new Blob(['x', file.slice(at, at + CHUNK)])), ask = new XMLHttpRequest();
    try {
      ask.open('GET', url, false);
      ask.overrideMimeType('text/plain; charset=x-user-defined'); /* bytes as characters */
      ask.send();
    } finally { URL.revokeObjectURL(url); }
    var text = ask.responseText, data = new Uint8Array(text.length - 1); /* the x keeps a leading FF FE from being read as a byte order mark */
    for (var i = 0; i < data.length; i++) data[i] = text.charCodeAt(i + 1);
    if (data.length !== Math.min(CHUNK, file.size - at)) throw new Error('short read');
    t = performance.now() - t;
    diskStats.reads++; diskStats.ms += t; diskStats.worst = Math.max(diskStats.worst, t);
    return data;
  }
  function chunk(id, file, n) {
    var key = id + ':' + n, data = chunks.get(key);
    if (data) chunks.delete(key);
    else {
      data = load(file, n * CHUNK);
      if (chunks.size >= KEEP) chunks.delete(chunks.keys().next().value);
    }
    chunks.set(key, data);
    return data;
  }

  window.diskFile = function (FS, dir, name, file) {
    var node = FS.createFile(dir, name, {}, true, false), id = nextId++;
    var ops = Object.assign({}, node.stream_ops);
    node.usedBytes = file.size;
    var attr = node.node_ops.getattr;
    node.node_ops = Object.assign({}, node.node_ops, { getattr: function (n) { var a = attr(n); a.size = file.size; a.blocks = Math.ceil(a.size / a.blksize); return a; } });
    ops.llseek = function (stream, offset, whence) {
      var at = whence === 1 ? stream.position + offset : whence === 2 ? file.size + offset : offset;
      if (at < 0) throw new FS.ErrnoError(28);
      return at;
    };
    ops.read = function (stream, buffer, offset, length, position) {
      var end = Math.min(file.size, position + length), done = 0;
      while (position + done < end) {
        var at = position + done, n = Math.floor(at / CHUNK), data;
        try { data = chunk(id, file, n); } catch (err) { console.warn(name + ': ' + err); throw new FS.ErrnoError(29); }
        var part = data.subarray(at - n * CHUNK, Math.min(data.length, end - n * CHUNK));
        buffer.set(part, offset + done);
        done += part.length;
      }
      return done;
    };
    ops.write = function () { throw new FS.ErrnoError(63); };
    ops.mmap = function () { throw new FS.ErrnoError(43); };
    node.stream_ops = ops;
  };
})();
