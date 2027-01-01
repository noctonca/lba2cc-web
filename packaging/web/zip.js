'use strict';
/* The saves' backup: a plain .zip, written uncompressed, read stored or deflated. */
(function () {
  var table = new Uint32Array(256).map(function (_, n) { for (var k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
  function crc(data) { var c = 0xFFFFFFFF; for (var i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function record(size, fields) { /* [offset, bytes, value] */
    var v = new DataView(new ArrayBuffer(size));
    fields.forEach(function (f) { if (f[1] === 2) v.setUint16(f[0], f[2], true); else v.setUint32(f[0], f[2], true); });
    return new Uint8Array(v.buffer);
  }
  function dosTime(d) { return ((d.getFullYear() - 1980) << 25 | (d.getMonth() + 1) << 21 | d.getDate() << 16 | d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1) >>> 0; }

  window.zipWrite = function (files) { /* [{name, data, date}] -> Blob */
    var parts = [], central = [], at = 0, size = 0;
    files.forEach(function (f) {
      var name = new TextEncoder().encode(f.name), sum = crc(f.data), n = f.data.length, when = dosTime(f.date);
      parts.push(record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x800], [10, 4, when], [14, 4, sum], [18, 4, n], [22, 4, n], [26, 2, name.length]]), name, f.data);
      central.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x800], [12, 4, when], [16, 4, sum], [20, 4, n], [24, 4, n], [28, 2, name.length], [42, 4, at]]), name);
      at += 30 + name.length + n; size += 46 + name.length;
    });
    var end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, at]]);
    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  };

  window.zipRead = async function (buffer) { /* -> [{name, data}] */
    var v = new DataView(buffer), end = buffer.byteLength - 22, out = [];
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('not a zip file');
    var count = v.getUint16(end + 10, true), p = v.getUint32(end + 16, true);
    for (var i = 0; i < count; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('the zip file is damaged');
      var method = v.getUint16(p + 10, true), sum = v.getUint32(p + 16, true), packed = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      var name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
      var from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = new Uint8Array(buffer, from, packed);
      if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else if (method !== 0) throw new Error(name + ' is packed in a way this page does not read');
      if (crc(data) !== sum) throw new Error(name + ' is damaged');
      if (!/\/$/.test(name)) out.push({ name: name, data: data });
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return out;
  };
})();
