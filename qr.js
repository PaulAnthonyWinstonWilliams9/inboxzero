// Draws a QR code for a web address of up to 134 characters. No outside service sees the address.
(function () {
  // size 5 and size 6 codes: modules, data bytes per block, blocks, check bytes per block, alignment centre, error correction
  // (lvl 0 = medium, used when the address fits; lvl 1 = low, for longer addresses such as the payment page's)
  const KINDS = [{ n: 37, data: 43, blocks: 2, ec: 24, mid: 30, lvl: 0 }, { n: 41, data: 27, blocks: 4, ec: 16, mid: 34, lvl: 0 }, { n: 41, data: 68, blocks: 2, ec: 18, mid: 34, lvl: 1 }];
  const EXP = [], LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 285; }
  const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
  function check(data, ec) {
    let g = [1];
    for (let i = 0; i < ec; i++) { const next = [...g, 0]; g.forEach((c, j) => { next[j + 1] ^= mul(c, EXP[i]); }); g = next; }
    const rest = [...data, ...Array(ec).fill(0)];
    for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) g.forEach((c, j) => { rest[i + j] ^= mul(c, f); }); }
    return rest.slice(data.length);
  }
  const MASKS = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2,
    (r, c) => (r * c) % 2 + (r * c) % 3, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2];

  function matrix(text, forced) {
    const bytes = [...new TextEncoder().encode(text)], k = KINDS.find(k => bytes.length + 2 <= k.data * k.blocks);
    if (!k) throw new Error("too long for a QR code");
    const N = k.n, total = k.data * k.blocks;
    let bits = "0100" + bytes.length.toString(2).padStart(8, "0") + bytes.map(b => b.toString(2).padStart(8, "0")).join("");
    bits += "0".repeat(Math.min(4, total * 8 - bits.length)); bits += "0".repeat((8 - bits.length % 8) % 8);
    const all = bits.match(/.{8}/g).map(b => parseInt(b, 2)); for (let i = 0; all.length < total; i++) all.push(i % 2 ? 17 : 236);
    const blocks = Array.from({ length: k.blocks }, (_, i) => all.slice(i * k.data, (i + 1) * k.data)), checks = blocks.map(b => check(b, k.ec)), out = [];
    for (let i = 0; i < k.data; i++) for (const b of blocks) out.push(b[i]);
    for (let i = 0; i < k.ec; i++) for (const b of checks) out.push(b[i]);

    const m = Array.from({ length: N }, () => Array(N).fill(0)), fixed = Array.from({ length: N }, () => Array(N).fill(false));
    const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < N && c < N) { m[r][c] = +v; fixed[r][c] = true; } };
    for (let i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (const [r, c] of [[3, 3], [3, N - 4], [N - 4, 3]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(r + y, c + x, d !== 2 && d !== 4); }
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(k.mid + y, k.mid + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    const format = mask => { // five bits: the correction level (medium 00, low 01), then the mask number
      const five = k.lvl << 3 | mask;
      let d = five << 10; for (let i = 4; i >= 0; i--) if (d >> (i + 10) & 1) d ^= 0x537 << i;
      const f = (five << 10 | d) ^ 0x5412, bit = i => f >> i & 1;
      for (let i = 0; i < 6; i++) { set(i, 8, bit(i)); set(8, 5 - i, bit(9 + i)); }
      set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8));
      for (let i = 0; i < 8; i++) set(8, N - 1 - i, bit(i));
      for (let i = 8; i < 15; i++) set(N - 15 + i, 8, bit(i));
      set(N - 8, 8, 1);
    };
    format(0);
    const free = []; let up = true;
    for (let c = N - 1; c > 0; c -= 2) { if (c === 6) c--; for (let i = 0; i < N; i++) for (const x of [c, c - 1]) { const r = up ? N - 1 - i : i; if (!fixed[r][x]) free.push([r, x]); } up = !up; }
    free.forEach(([r, c], i) => { m[r][c] = i < out.length * 8 ? out[i >> 3] >> (7 - i % 8) & 1 : 0; });
    const flip = mask => free.forEach(([r, c]) => { if (!MASKS[mask](r, c)) m[r][c] ^= 1; });
    const ugly = () => { // long runs and solid squares are harder for a camera
      let s = 0, dark = 0;
      for (let a = 0; a < N; a++) for (const at of [b => m[a][b], b => m[b][a]]) { let run = 1; for (let b = 1; b <= N; b++) if (b < N && at(b) === at(b - 1)) run++; else { if (run > 4) s += run - 2; run = 1; } }
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { dark += m[r][c]; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) s += 3; }
      return s + Math.floor(Math.abs(dark / N / N - .5) * 20) * 10;
    };
    let best = forced;
    if (best === undefined) { let low = Infinity; for (let i = 0; i < 8; i++) { flip(i); format(i); const s = ugly(); flip(i); if (s < low) { low = s; best = i; } } }
    flip(best); format(best);
    return m;
  }

  window.qrCode = (text, label) => {
    const m = matrix(text), N = m.length + 8, ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", `0 0 ${N} ${N}`); svg.setAttribute("class", "qr"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); svg.setAttribute("shape-rendering", "crispEdges");
    path.setAttribute("d", m.map((row, r) => row.map((v, c) => v ? `M${c + 4} ${r + 4}h1v1h-1z` : "").join("")).join(""));
    svg.append(path); return svg;
  };
  window.qrCode.matrix = matrix;
})();
