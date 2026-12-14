// The opening: the first screen is buried in mail and Dusty sweeps it clean. Decoration only, nothing waits for it.
(async function () {
  const from = document.referrer && new URL(document.referrer).origin === location.origin;
  const nav = performance.getEntriesByType("navigation")[0];
  if (matchMedia("(prefers-reduced-motion:reduce)").matches || document.hidden || scrollY > 0 || location.hash || from || (nav && nav.type === "back_forward")
    || document.getElementById("view-home").hidden || document.getElementById("dlg").open) return;

  const W = innerWidth, H = innerHeight, scale = Math.min(devicePixelRatio || 1, 2), css = getComputedStyle(document.documentElement);
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d"), dusty = new Image();
  canvas.className = "sweep-mail"; canvas.width = W * scale; canvas.height = H * scale; canvas.setAttribute("aria-hidden", "true");
  dusty.className = "sweep-dusty"; dusty.alt = ""; dusty.src = "mascot-happy.svg"; dusty.style.transform = "translateX(-110%)";
  const finish = () => { canvas.remove(); dusty.remove(); };
  const safety = setTimeout(finish, 5000);

  // one envelope picture per category colour
  const w = Math.max(84, Math.min(150, W / 10)), t = w * .7, pad = 6;
  const pictures = ["inbox", "sent", "promotions", "social", "spam", "archived", "trash"].map(name => {
    const c = document.createElement("canvas"), p = c.getContext("2d");
    c.width = (w + pad * 2) * scale; c.height = (t + pad * 2) * scale; p.scale(scale, scale); p.translate(pad, pad);
    p.lineWidth = w * .04; p.lineJoin = "round"; p.strokeStyle = css.getPropertyValue("--ink"); p.fillStyle = "#fff";
    p.beginPath(); p.roundRect(0, 0, w, t, w * .09); p.fill(); p.stroke();
    p.fillStyle = css.getPropertyValue("--" + name);
    p.beginPath(); p.moveTo(w * .03, t * .05); p.lineTo(w / 2, t * .55); p.lineTo(w * .97, t * .05); p.closePath(); p.fill(); p.stroke();
    return c;
  });
  const mail = [], rand = (a, b) => a + Math.random() * (b - a);
  for (let y = 0; y < H + t * .6; y += t * .62) for (let x = 0; x < W + w * .6; x += w * .66)
    mail.push({ x: x + rand(-.2, .2) * w, y: y + rand(-.2, .2) * t, a: rand(-.45, .45), vx: 0, vy: 0, va: 0, p: pictures[Math.floor(rand(0, 7))] });
  mail.sort(() => Math.random() - .5);

  function draw() {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height);
    for (const m of mail) {
      const c = Math.cos(m.a) * scale, s = Math.sin(m.a) * scale;
      g.setTransform(c, s, -s, c, m.x * scale, m.y * scale);
      g.drawImage(m.p, -w / 2 - pad, -t / 2 - pad, w + pad * 2, t + pad * 2);
    }
  }
  draw(); document.body.append(canvas, dusty);
  try { await dusty.decode(); } catch {}

  const HOLD = 450, RUN = 1250, wide = dusty.offsetWidth || 250; let begin = 0, last = 0;
  requestAnimationFrame(function step(now) {
    if (!canvas.isConnected) return;
    if (!begin) begin = last = now;
    const dt = Math.min(.034, (now - last) / 1000), k = Math.max(0, (now - begin - HOLD) / RUN); last = now;
    const front = -w + k * (W + wide + w * 2);
    dusty.style.transform = `translate(${front - wide}px,${-Math.abs(Math.sin(k * 14)) * 22}px) rotate(6deg)`;
    for (let i = mail.length; i--;) {
      const m = mail[i];
      if (m.x < front) { m.x = Math.max(m.x, front - w * .3); if (m.vx < 300) { m.vx = rand(700, 1900); m.vy = rand(-900, 150); m.va = rand(-7, 7); } }
      if (m.vx) { m.vy += 1500 * dt; m.x += m.vx * dt; m.y += m.vy * dt; m.a += m.va * dt; }
      if (m.x > W + w || m.y > H + w) mail.splice(i, 1);
    }
    draw();
    if (mail.length || front - wide < W) requestAnimationFrame(step); else { clearTimeout(safety); finish(); }
  });
})();
