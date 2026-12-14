(function () {
  const $ = id => document.getElementById(id);
  const CATS = [
    ["inbox", "Inbox", "Everything in your inbox except Promotions and Social"],
    ["sent", "Sent", "Emails you wrote"],
    ["promotions", "Promotions", "Offers and newsletters"],
    ["social", "Social", "Alerts from social networks"],
    ["spam", "Spam", "Junk caught by Gmail. Don’t reply or click links in it"],
    ["archived", "Archived", "Kept, but no longer in your inbox"],
    ["trash", "Trash", "Still using space until it’s emptied"]
  ];
  const NAME = Object.fromEntries(CATS.map(c => [c[0], c[1]]));
  const n = x => x.toLocaleString("en"), emails = x => `${n(x)} ${x === 1 ? "email" : "emails"}`;
  const size = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? n(Math.round(b / 1e6)) + " MB" : b > 0 ? Math.max(1, Math.round(b / 1e3)) + " KB" : "0 MB";
  const sum = a => a.reduce((t, m) => t + m.bytes, 0);

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const k in props) k.startsWith("on") ? e.addEventListener(k.slice(2), props[k]) : k === "class" ? e.className = props[k] : k in e ? e[k] = props[k] : e.setAttribute(k, props[k]);
    e.append(...kids.flat().filter(x => x != null && x !== false)); return e;
  }
  const colour = cat => { const c = h("span", { class: "chip" }); c.style.setProperty("--c", `var(--${cat})`); return c; };

  let box = null, mail = [], picked = new Set(), sender = null, history = [], histKey = null, scanStop = null, capacity = 1;
  let tab = "clean", subs = null, subsStop = null, subsPicked = new Set();

  /* ---------- the hard drive: each block is the same share of the mailbox's space ---------- */
  const BLOCKS = 160;
  function makeDrive(el) {
    if (el.firstChild) return;
    el.append(h("div", { class: "drive-window" }, Array.from({ length: BLOCKS }, () => document.createElement("i"))),
      h("div", { class: "drive-front" }, h("span", { class: "led" }), h("span", { class: "drive-read" }), h("span", { class: "vents" })));
  }
  // used and marked are bytes per category. Anything left of the capacity shows as empty slots at the top.
  function drawDrive(el, used, marked, capacity, text) {
    makeDrive(el);
    const per = capacity / BLOCKS || 1, plan = CATS.map(([cat]) => ({ cat, n: used[cat] > 0 ? Math.max(1, Math.round(used[cat] / per)) : 0 }));
    const total = Object.values(used).reduce((a, b) => a + b, 0), most = total >= capacity * .999 ? BLOCKS : Math.min(BLOCKS, Math.max(total > 0 ? 1 : 0, Math.round(total / per)));
    let gap = most - plan.reduce((t, p) => t + p.n, 0); const big = plan.reduce((a, p) => p.n > a.n ? p : a); big.n = Math.max(0, big.n + gap);
    const cells = el.querySelectorAll("i"); let at = BLOCKS - plan.reduce((t, p) => t + p.n, 0);
    cells.forEach((c, i) => { if (i < at) { c.className = ""; delete c.dataset.cat; } });
    for (const p of plan) {
      const k = marked[p.cat] > 0 ? (marked[p.cat] >= used[p.cat] ? p.n : Math.min(p.n, Math.max(1, Math.round(marked[p.cat] / per)))) : 0;
      for (let i = 0; i < p.n; i++) { const c = cells[at++]; if (!c) break; c.dataset.cat = p.cat; c.style.setProperty("--c", `var(--${p.cat})`); c.className = "full" + (i < k ? " marked" : ""); }
    }
    el.querySelector(".drive-read").textContent = text; el.setAttribute("aria-label", `A hard drive showing your email. ${text}.`);
  }
  function drawLegend(el, used, hover) {
    el.replaceChildren(...CATS.filter(([c]) => used[c] > 0).map(([c, name]) => h("li", hover ? { onmouseenter: () => hint(c), onmouseleave: () => hint() } : {}, colour(c), name, h("span", {}, size(used[c])))));
  }

  /* ---------- views and dialog ---------- */
  function show(view) { for (const v of ["home", "scan", "dash"]) $("view-" + v).hidden = v !== view; $("account").hidden = view !== "dash"; $("foot-nav").hidden = view !== "home"; scrollTo(0, 0); }
  const dlg = $("dlg"); let locked = false;
  dlg.addEventListener("cancel", e => { if (locked) e.preventDefault(); });
  function dialog(title, ...kids) { $("dlg-body").replaceChildren(h("h2", { id: "dlg-title" }, title), ...kids.flat().filter(Boolean)); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
  const close = () => { locked = false; dlg.close(); };
  const cheer = () => h("img", { class: "cheer", src: "mascot-happy.svg", alt: "", width: 220, height: 204 });
  const btn = (text, cls, onclick) => h("button", { class: "btn " + cls, type: "button", onclick }, text);
  const acts = (...b) => h("div", { class: "acts" }, b);
  // Opens an email with the error already written in it. Nothing from the mailbox is included.
  const contactEmail = (window.INBOXZERO || {}).contactEmail;
  function contactUs(title, text) {
    if (!contactEmail) return null;
    const body = `What I was doing:\n\n\nThe message I saw:\n${title}\n${text}`;
    return h("p", { class: "fine" }, "Still stuck? ", h("a", { href: `mailto:${contactEmail}?subject=${encodeURIComponent("Problem with InboxZero")}&body=${encodeURIComponent(body)}` }, "Contact us"), ` at ${contactEmail}`, /@example\.com$/.test(contactEmail) && " (example address)");
  }
  function problem(title, e) {
    const again = e.code === "expired", text = e.code ? e.message : "Something unexpected went wrong. Please try again.";
    locked = false;
    dialog(title, h("p", {}, text), contactUs(title, text), acts(btn("Close", again ? "" : "primary", close), again && btn("Connect again", "primary", () => { close(); connect(); })));
    $("dlg-body").querySelector(".acts .btn").focus();
  }

  /* ---------- the free try: one clean-up of up to FREE emails per mailbox ----------
     Remembered in this browser only. "Once ever" on every device needs the online service that will also confirm payments. */
  const FREE = 700;
  let trial = false, freeUsed = 0;
  const freeLeft = () => trial ? Math.max(0, FREE - freeUsed) : Infinity;
  function loadFree() { freeUsed = 0; if (trial && histKey) try { freeUsed = +localStorage.getItem(histKey + "-free") || 0; } catch {} }
  function useFree(count) { // Undo does not give the free try back
    if (!trial) return;
    freeUsed = Math.min(FREE, freeUsed + count);
    if (histKey) try { localStorage.setItem(histKey + "-free", freeUsed); } catch {}
  }
  const price = (window.INBOXZERO || {}).price || "$10";
  /* ---------- paying ----------
     People pay on PayPal's own page, in another tab or on their phone, while this page keeps the scan and waits. The payment service checks the money arrived and remembers the account
     by a scrambled version of its address. Hidden until paymentsOpen is true in config.js; opening the page with ?paytest shows it in this tab.
     ?paytest=2 (or 3, 4 ...) counts as someone who hasn't paid yet, so the same Gmail address can be tested again. */
  const PAY = (window.INBOXZERO || {}).payService, query = new URLSearchParams(location.search);
  let payOn = !!PAY && (window.INBOXZERO || {}).paymentsOpen === true, account = "", payTest = "";
  try { if (PAY && query.has("paytest")) sessionStorage.setItem("inboxzero-paytest", "#" + query.get("paytest")); payTest = PAY && sessionStorage.getItem("inboxzero-paytest") || ""; payOn = payOn || !!payTest; } catch {}
  async function payService(path, body) {
    const r = await fetch(PAY + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error("payment service: " + r.status);
    return r.json();
  }
  const WAYS = [["PayPal", "With your PayPal account"], ["Card", "On PayPal’s page. In many countries you don’t need an account"]];
  function payScreen(title, intro) {
    const ready = payOn && box && !box.sample && account, msg = h("p", { role: "status" });
    const pay = async by => {
      const phone = by === "phone";
      const tab = phone ? null : window.open("", "_blank"); // has to open on the click itself, or browsers block it
      if (tab) tab.opener = null;
      for (const b of ways) b.disabled = true; msg.textContent = phone ? "Making your code" : "Opening PayPal";
      try {
        const r = await payService("/start", { account, by });
        if (r.paid) { tab?.close(); return unlock("You’ve already paid", "Nothing was charged."); }
        if (tab) tab.location.replace(r.go);
        waitForPayment(r.go, phone, !!tab);
      } catch { tab?.close(); for (const b of ways) b.disabled = false; msg.textContent = "PayPal couldn’t be opened, and nothing was charged. Please try again in a moment."; }
    };
    const ways = [btn(`Pay ${price} by card`, "primary big", () => pay("card")), btn(`Pay ${price} with PayPal`, "big", () => pay("paypal")), btn("Scan a code and pay on my phone", "big", () => pay("phone"))];
    ways[2].hidden = matchMedia("(pointer:coarse)").matches; // already on a phone
    dialog(title, intro && h("p", {}, intro), h("p", {}, `The full clean-up is ${price}, paid once for one Gmail address. There’s no subscription.`),
      !ready && h("ul", { class: "pay-ways" }, WAYS.map(([name, text]) => h("li", {}, h("b", {}, name), h("small", {}, text)))),
      ready ? [h("div", { class: "pay-buttons" }, ways), msg, h("p", { class: "fine" }, `For ${box.name}. PayPal handles the payment in a new tab, and you don’t need a PayPal account to use a card in most countries. Keep this page open, and it unlocks by itself when you’ve paid.`),
        acts(btn(trial && freeLeft() ? "Use the free try" : "Not now", "quiet", close))]
      : payOn ? [h("p", {}, "Connect your Gmail first, so the payment goes to the right address. You’ll see what can be cleared before you pay."), acts(btn("Close", "", close), btn("Connect Gmail", "primary", () => { close(); connect(false); }))]
      : [h("p", { class: "free-cut" }, "Payments aren’t open yet, so nothing can be charged today."), acts(btn("Close", "primary", close))]);
  }
  function unlock(title, text) {
    trial = false; render();
    dialog(title, cheer(), h("p", {}, `${text} The full clean-up is open for this Gmail address, and your mailbox is ready.`), acts(btn("Start cleaning", "primary", close)));
  }
  let waiting = null;
  async function waitForPayment(go, phone, opened) {
    const me = waiting = {}, mine = box, order = new URL(go).searchParams.get("token") || "", msg = h("p", { role: "status" }, "Waiting for your payment");
    const check = async finish => { // /finish takes an approved payment even if PayPal's page was closed before it came back here
      try { return (finish && order ? await payService("/finish", { order }) : await payService("/paid", { account })).paid === true; } catch { return false; }
    };
    const done = () => { if (waiting !== me || box !== mine) return; waiting = null; if (locked) { trial = false; render(); } else unlock("Payment received. Thank you!", ""); };
    const now = btn("I’ve paid", "", async () => {
      now.disabled = true; msg.textContent = "Checking with PayPal";
      if (await check(true)) return done();
      now.disabled = false; msg.textContent = "PayPal hasn’t confirmed a payment yet. If you’ve just paid, wait a moment and check again.";
    });
    const link = text => h("a", { href: go, target: "_blank", rel: "noopener noreferrer" }, text);
    dialog(phone ? "Scan to pay on your phone" : "Finish paying on PayPal",
      phone ? [h("p", {}, "Point your phone’s camera at this code and tap the link. Pay on PayPal’s page."), window.qrCode(go, "Code that opens PayPal’s payment page on your phone")]
        : opened ? h("p", {}, "PayPal is open in another tab. ", link("Open it again"))
        : h("p", {}, "Your browser stopped PayPal from opening. ", link("Open PayPal here")),
      h("p", {}, "Keep this page open. It unlocks by itself when you’ve paid, and you won’t have to scan your mailbox again."), msg,
      acts(btn("Go back", "", close), now));
    for (let i = 1; i <= 300 && waiting === me && box === mine; i++) { // about 20 minutes
      await new Promise(ok => setTimeout(ok, 4000));
      if (waiting === me && box === mine && await check(i % 5 === 0)) return done();
    }
  }
  // After a scan: someone who paid gets everything. Anyone else has the free try and can pay.
  async function checkPaid() {
    if (!payOn || box.sample || !account) return;
    const wanted = !trial; let paid = false, failed = false;
    try { paid = (await payService("/paid", { account })).paid === true; } catch { failed = true; }
    trial = !paid; loadFree();
    if (paid || !wanted) return;
    return () => failed
      ? dialog("We couldn’t check your payment", h("p", {}, "The payment service didn’t answer. If you’ve paid, you won’t need to pay again."),
          acts(btn("Carry on with the free try", "", close), btn("Check again", "primary", async () => { close(); trial = false; const next = await checkPaid(); render(); if (next) next(); })))
      : payScreen("Your mailbox is ready to clean", `We found ${emails(mail.length)}, about ${size(sum(mail))}.`);
  }
  // Back from PayPal. The order stays in the address until there is a clear answer, so a reload is safe.
  async function payReturn() {
    const how = query.get("pay"), order = query.get("token"), tidy = () => window.history.replaceState(null, "", location.pathname);
    if (how !== "done" && how !== "cancelled" || !PAY) return false;
    const cancelled = () => { tidy(); dialog("Nothing was paid", h("p", {}, "You left PayPal before the payment finished, so nothing was charged."), acts(btn("Close", "primary", close))); };
    if (how === "cancelled" || !order) { cancelled(); return true; }
    locked = true; dialog("Checking your payment", h("p", { role: "status" }, "This takes a few seconds. Please keep this page open."));
    let r = null; try { r = await payService("/finish", { order }); } catch {}
    locked = false;
    if (r && r.paid) { tidy(); dialog("Payment received. Thank you!", cheer(), h("p", {}, "Go back to the InboxZero page where you were cleaning. It unlocks by itself in a few seconds, and you can close this one."), h("p", { class: "fine" }, "Closed that page? Connect Gmail here instead. You won’t pay again."), acts(btn("Connect Gmail here", "", () => connect(false)), btn("Close this page", "primary", () => { window.close(); close(); }))); }
    else if (r && r.why === "not-approved") cancelled();
    else {
      const title = r && r.why === "pending" ? "PayPal is still checking the payment" : "We couldn’t confirm the payment yet", text = r && r.why === "pending" ? "This can take a while with some ways of paying. Please don’t pay again." : "Please don’t pay again yet. Check again in a moment.";
      dialog(title, h("p", {}, text), contactUs(title, `${text}\nPayPal order: ${order}`), acts(btn("Check again", "primary", payReturn)));
    }
    return true;
  }
  const freeOver = () => payScreen("You’ve used your free clean-up");

  /* ---------- connecting ---------- */
  const clientId = (window.INBOXZERO || {}).googleClientId;
  if (clientId) GmailMailbox.prepare();
  async function connect(free = trial) {
    if (!clientId) return dialog("Gmail isn’t switched on yet",
      h("p", {}, "This site still has to be registered with Google before anyone can connect a real account. That’s a one-time step for the site’s owner."),
      h("p", {}, "The sample mailbox works in the same way, with made-up emails."),
      acts(btn("Close", "", close), btn("Try a sample mailbox", "primary", () => { close(); start(SampleMailbox()); })));
    // Google's sign-in page cannot open when this page is shown inside another app's preview.
    if (window.self !== window.top) return dialog("Open this page in your browser",
      h("p", {}, "Google’s sign-in page can’t open inside this preview. Open the page in your normal browser, then press the same button there."),
      h("p", {}, "The address is ", h("strong", {}, location.origin + location.pathname)),
      acts(btn("Close", "primary", close)));
    try { GmailMailbox.connect(clientId, { free }); } catch (e) { problem("Gmail wasn’t connected", e); }
  }

  // Back from Google: carry straight on with the scan, or with emptying the Trash if that's what the trip was for.
  async function comeBack() {
    const r = GmailMailbox.returned(clientId);
    if (!r) return;
    trial = !!r.note.free;
    if (r.error) return problem(r.note.purge ? "Nothing was deleted" : "Gmail wasn’t connected", r.error);
    if (!await start(r.box) || !r.note.purge) return;
    if (histKey !== r.note.purge) return dialog("Nothing was deleted", h("p", {}, "That was a different Google account. You’re now looking at that account’s mailbox."), acts(btn("Close", "primary", close)));
    if (mail.some(m => m.cat === "trash")) emptyTrash();
  }

  async function start(b) {
    if (b.sample) trial = false;
    box = b; scanStop = new AbortController(); show("scan");
    const disk = $("drive-scan"); drawDrive(disk, {}, {}, 1, "Reading your mailbox"); $("scan-bar").value = 0; $("scan-text").textContent = "Getting started";
    try {
      mail = await box.scan((f, text) => {
        $("scan-bar").value = f; $("scan-text").textContent = text;
        drawDrive(disk, { inbox: f }, {}, 1, "Reading your mailbox");
      }, scanStop.signal);
    } catch (e) {
      if (!box.sample) box.disconnect().catch(() => {});
      box = null; show("home"); if (!scanStop.signal.aborted) problem("The scan didn’t finish", e); return;
    }
    capacity = sum(mail) || 1; picked = new Set(); resetFilters(); resetSubs();
    await loadHistory(); loadFree(); const ask = await checkPaid();
    $("account-name").textContent = box.sample ? "" : box.name; $("sample-note").hidden = !box.sample; $("disconnect").textContent = box.sample ? "Leave sample" : "Disconnect";
    show("dash"); render();
    if (ask) ask();
    return true;
  }
  $("scan-cancel").onclick = () => scanStop.abort();

  $("disconnect").onclick = async () => {
    const b = box; let failed = false;
    try { await b.disconnect(); } catch { failed = true; }
    resetSubs(); box = null; mail = []; picked.clear(); history = []; histKey = null; $("account-name").textContent = ""; show("home");
    if (b.sample) return;
    failed
      ? dialog("Access may still be on", h("p", {}, "Your mailbox is cleared from this page, but Google didn’t confirm that access was removed. You can remove InboxZero yourself in your Google Account, under third-party connections."), acts(btn("Close", "primary", close)))
      : dialog("Disconnected", h("p", {}, "InboxZero no longer has access to your Gmail."), acts(btn("Close", "primary", close)));
  };

  /* ---------- filters ---------- */
  const filtered = () => +$("f-age").value || +$("f-size").value || $("f-att").checked || sender;
  function matches(m) {
    if (m.cat === "trash") return false; // Trash is only ever emptied as a whole
    return m.age >= +$("f-age").value && m.size >= +$("f-size").value && (!$("f-att").checked || m.att) && (!$("f-star").checked || !m.starred) && (!sender || sender.has(m.id));
  }
  function resetFilters() { $("filters").reset(); sender = null; $("f-msg").textContent = ""; }
  for (const id of ["f-age", "f-size", "f-att", "f-star"]) $(id).onchange = render;
  $("f-clear").onclick = () => { resetFilters(); render(); };
  let searchNo = 0;
  async function find() {
    const text = $("f-from").value.trim(), no = ++searchNo;
    if (!text) { sender = null; $("f-msg").textContent = ""; return render(); }
    $("f-msg").textContent = "Searching"; $("review").disabled = true;
    try {
      const found = await box.search(text); if (no !== searchNo) return;
      sender = found; const c = mail.filter(m => m.cat !== "trash" && found.has(m.id)).length;
      $("f-msg").textContent = c ? `${emails(c)} from “${text}”` : `No emails from “${text}”. Check the spelling, or try part of the address.`;
    } catch (e) { if (no !== searchNo) return; sender = null; $("f-from").value = ""; $("f-msg").textContent = ""; problem("The search didn’t finish", e); }
    render();
  }
  $("filters").onsubmit = e => { e.preventDefault(); find(); };
  $("f-from").onchange = () => { if (!$("f-from").value.trim()) find(); };

  /* ---------- dashboard ---------- */
  const selection = () => mail.filter(m => picked.has(m.cat) && matches(m));
  function group(list) { const g = Object.fromEntries(CATS.map(c => [c[0], []])); for (const m of list) g[m.cat].push(m); return g; }

  function render() {
    if (!box) return;
    const all = group(mail), hit = group(mail.filter(matches)), focus = document.activeElement && document.activeElement.dataset.cat;
    $("rows").replaceChildren(...CATS.map(([cat, name, desc]) => {
      const total = all[cat].length, isTrash = cat === "trash", list = isTrash ? all.trash : hit[cat], on = picked.has(cat) && list.length > 0;
      const label = h("span", {}, h("b", {}, name), h("small", {}, desc));
      const nums = [h("span", { class: "num" }, h("b", {}, n(list.length)), list.length !== total && h("small", {}, `of ${n(total)}`)), h("span", { class: "num" }, size(sum(list)))];
      const hover = { onmouseenter: () => hint(cat), onmouseleave: () => hint() };
      if (isTrash) return h("li", hover, h("div", { class: "row off" },
        h("span", { class: "name" }, btn("Empty", "quiet", emptyTrash), colour(cat), label), nums));
      const box_ = h("input", { type: "checkbox", checked: on, disabled: !list.length, onchange: e => { e.target.checked ? picked.add(cat) : picked.delete(cat); render(); } });
      box_.dataset.cat = cat;
      return h("li", hover, h("label", { class: "row" + (on ? " on" : "") + (list.length ? "" : " off") }, h("span", { class: "name" }, box_, colour(cat), label), nums));
    }));
    $("rows").querySelector(".btn").disabled = !all.trash.length;
    if (focus) $("rows").querySelector(`[data-cat=${focus}]`)?.focus();

    const sel = tab === "subs" ? subsMail([...subsPicked]) : selection(), selG = group(sel), usable = CATS.filter(c => hit[c[0]].length), count = usable.filter(c => picked.has(c[0])).length;
    $("all").checked = usable.length > 0 && count === usable.length; $("all").indeterminate = count > 0 && count < usable.length; $("all").disabled = !usable.length;
    $("f-clear").hidden = !filtered();
    const used = weights(all), now = sum(mail), freed = capacity - now;
    drawDrive($("drive-dash"), used, weights(selG), capacity, sel.length ? `${size(sum(sel))} ready to clear` : freed > 0 ? `${size(now)} used, ${size(freed)} free` : `${size(now)} of email`);
    drawLegend($("legend-dash"), used, true); hint();
    $("t-count").textContent = n(mail.length); $("t-size").textContent = size(sum(mail));
    $("t-cleared").textContent = size(history.filter(x => x.state !== "restored" && x.state !== "emptied").reduce((t, x) => t + x.bytes, 0));
    $("bar-text").textContent = sel.length ? `${emails(sel.length)} selected, about ${size(sum(sel))}` : "Tick a category to begin";
    $("free-note").hidden = !trial;
    if (trial) $("free-note").replaceChildren(freeLeft() ? `Free try: you have one clean-up of up to ${emails(freeLeft())}.` : "This Gmail address has used its free clean-up.", ...(payOn ? [" ", h("button", { class: "link", type: "button", onclick: () => payScreen("Clear as much as you like") }, `Get the full clean-up for ${price}`)] : []));
    $("review").disabled = !sel.length; $("review").hidden = tab === "subs"; $("unsub").hidden = tab !== "subs";
    if (tab === "subs") renderSubs();
    renderHistory();
  }
  const weights = g => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, sum(v)]));
  $("all").onchange = e => { for (const [c] of CATS) if (c !== "trash") e.target.checked ? picked.add(c) : picked.delete(c); render(); };

  function hint(cat) {
    const d = $("drive-dash"); d.classList.toggle("hint", !!cat);
    for (const c of d.querySelectorAll("i")) c.classList.toggle("lit", !!cat && c.dataset.cat === cat);
    const list = cat && mail.filter(m => m.cat === cat), now = sum(mail);
    $("drive-cap").textContent = cat ? `${NAME[cat]}: ${emails(list.length)} taking up ${size(sum(list))}, ${now ? Math.round(sum(list) / now * 100) : 0}% of your mail`
      : d.querySelector(".marked") ? "Striped blocks are what you’ve picked to clear."
      : d.querySelector("i:not(.full)") ? "Empty slots are the space you’ve freed." : "Every block is space your emails take up.";
  }
  $("drive-dash").onmousemove = e => { if (e.target.dataset.cat) hint(e.target.dataset.cat); };
  $("drive-dash").onmouseleave = () => hint();

  /* ---------- review, then move to Trash ---------- */
  $("review").onclick = () => review(selection());
  function review(sel) {
    if (!sel.length) return;
    if (!freeLeft()) return freeOver();
    const keep = new Set(), asked = sel.length;
    if (asked > freeLeft()) sel = sel.slice(-freeLeft()); // Gmail lists newest first, so this keeps the oldest
    const go = btn("", "danger", () => moveToTrash(sel.filter(m => !keep.has(m.id)))), parts = h("ul", { class: "sum" }), listEl = h("ul", { class: "mails", tabIndex: 0, ariaLabel: "Emails to be moved" });
    const update = () => {
      const left = sel.filter(m => !keep.has(m.id)), g = group(left);
      go.textContent = `Move ${emails(left.length)} to Trash`; go.disabled = !left.length;
      parts.replaceChildren(...CATS.filter(c => g[c[0]].length).map(([c, name]) => h("li", {}, colour(c), name, h("span", { class: "num" }, emails(g[c].length)), h("span", { class: "num" }, size(sum(g[c]))))));
    };
    let shown = 0;
    const more = async () => {
      const part = sel.slice(shown, shown + 15), wait = h("li", { class: "wait" }, "Loading emails"); shown += part.length;
      listEl.querySelector(".more")?.remove(); listEl.append(wait);
      let rows; try { rows = await box.peek(part.map(m => m.id)); }
      catch (e) { shown -= part.length; wait.remove(); listEl.append(h("li", { class: "more" }, "These emails couldn’t be loaded. ", h("button", { class: "link", type: "button", onclick: more }, "Try again"))); return; }
      wait.remove();
      part.forEach((m, i) => { const r = rows[i], li = h("li", {}, h("label", {},
        h("input", { type: "checkbox", checked: true, onchange: e => { e.target.checked ? keep.delete(m.id) : keep.add(m.id); li.classList.toggle("kept", !e.target.checked); update(); } }),
        h("span", {}, h("b", {}, r.subject), h("small", {}, r.from)), h("small", {}, new Date(r.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })))); listEl.append(li); });
      if (shown < sel.length) listEl.append(h("li", { class: "more" }, h("button", { class: "link", type: "button", onclick: more }, "Show more")));
    };
    update(); dlg.scrollTop = 0;
    dialog("Look it over", asked > sel.length && h("p", { class: "free-cut" }, `You picked ${emails(asked)}. Your free try covers the oldest ${n(sel.length)} of them, and the rest stay where they are.`), trial && h("p", {}, h("strong", {}, "This is your one free clean-up."), " Undo puts the emails back, but doesn’t give you another free go."), parts, h("p", { class: "fine" }, "Untick any email you want to keep."), listEl,
      h("p", {}, "They’ll wait in your Gmail Trash for up to 30 days, then Gmail deletes them for good. The space comes back at that point, or sooner if you empty the Trash."),
      acts(btn("Go back", "", close), go));
    more();
  }

  async function inParts(title, list, act, after, size = 500, name = emails) {
    let done = 0, stop = false; locked = true;
    const bar = h("progress", { max: list.length, value: 0, ariaLabel: "Progress" }), text = h("p", { role: "status" }, `0 of ${name(list.length)}`);
    const halt = btn("Stop", "", () => { stop = true; halt.disabled = true; halt.textContent = "Stopping"; });
    dialog(title, bar, text, acts(halt));
    let error = null;
    while (done < list.length && !stop) {
      const part = list.slice(done, done + size);
      try { await act(part); } catch (e) { error = e; break; }
      after(part); done += part.length; bar.value = done; text.textContent = `${n(done)} of ${name(list.length)}`;
    }
    locked = false; return { done, error };
  }

  async function moveToTrash(list) {
    if (list.length > freeLeft()) return freeOver();
    const cats = CATS.filter(c => list.some(m => m.cat === c[0])).map(c => c[1]), moved = [];
    const { done, error } = await inParts("Moving to Trash", list, p => box.trash(p), p => { for (const m of p) { m.was = m.cat; m.cat = "trash"; moved.push(m); } useFree(p.length); });
    if (done && !error) useFree(FREE); // finished or stopped on purpose; after a dropped connection the rest can still be cleared
    let entry = null;
    if (done) { entry = { at: Date.now(), what: cats.join(", "), count: done, bytes: sum(moved), state: "moved" }; undo.set(entry, moved); history.unshift(entry); saveHistory(); picked.clear(); }
    render();
    if (error) return problem(done ? `Stopped after ${emails(done)}` : "Nothing was moved", error);
    if (!done) return close();
    dialog(`${emails(done)} moved to Trash`, done === list.length && cheer(),
      h("p", {}, done < list.length ? `You stopped early, so ${emails(list.length - done)} stayed where they were.` : `That’s about ${size(sum(moved))}. It still counts towards your storage until the Trash is emptied.`),
      acts(btn("Undo", "", () => restore(entry)), btn("Done", "primary", close)));
  }

  const undo = new Map();
  async function restore(entry) {
    const list = undo.get(entry).filter(m => m.cat === "trash");
    const { done, error } = await inParts("Putting emails back", list, p => box.restore(p), p => { for (const m of p) m.cat = m.was; });
    const left = list.slice(done);
    if (left.length) { undo.set(entry, left); entry.count = left.length; entry.bytes = sum(left); } else { undo.delete(entry); entry.state = "restored"; }
    saveHistory(); render();
    if (error) return problem(`${emails(done)} put back, ${n(left.length)} still in Trash`, error);
    dialog(`${emails(done)} put back`, h("p", {}, "They’re where they were before."), acts(btn("Done", "primary", close)));
  }

  function emptyTrash() {
    if (!box.canPurge) return dialog("Empty the Trash?", h("p", {}, "Deleting for good needs one extra permission from Google. We’ll take you to Google’s page and bring you straight back."),
      h("p", {}, "Your mailbox is then scanned again, and you confirm before anything is deleted. Undo for earlier clean-ups ends when you leave this page."),
      acts(btn("Go back", "", close), btn("Continue to Google", "primary", () => { try { box.allowPurge({ free: trial, purge: histKey }); } catch (e) { problem("Nothing was deleted", e); } })));
    const list = mail.filter(m => m.cat === "trash"), go = btn(`Delete ${emails(list.length)} for good`, "danger", async () => {
      go.disabled = true;
      const gone = new Set();
      const { done, error } = await inParts("Emptying Trash", list, p => box.purge(p), p => p.forEach(m => gone.add(m)));
      if (done) {
        mail = mail.filter(m => !gone.has(m)); 
        for (const [e, l] of undo) { const rest = l.filter(m => !gone.has(m)); rest.length ? undo.set(e, rest) : undo.delete(e); }
        history.unshift({ at: Date.now(), what: "Trash", count: done, bytes: sum([...gone]), state: "emptied" }); saveHistory();
      }
      render();
      if (error) return problem(done ? `Stopped after ${emails(done)}` : "Nothing was deleted", error);
      if (!done) return close();
      dialog("Trash emptied", done === list.length && cheer(), h("p", {}, `${emails(done)} deleted. About ${size(sum([...gone]))} is free again, though Google can take a while to show it.`), acts(btn("Done", "primary", close)));
    });
    go.disabled = true;
    dialog("Empty the Trash?", h("p", {}, `This deletes ${emails(list.length)}, about ${size(sum(list))}. Nobody can bring them back, including Google.`),
      h("label", { class: "agree" }, h("input", { type: "checkbox", onchange: e => { go.disabled = !e.target.checked; } }), "I understand this can’t be undone"),
      acts(btn("Go back", "", close), go));
  }

  /* ---------- unsubscribe ---------- */
  const senders = x => `${n(x)} ${x === 1 ? "sender" : "senders"}`;
  const HOW = { click: "Unsubscribes in one step", mail: "Unsubscribes by email", page: "You finish on their page" };
  function subsMail(list) { const ids = new Set(list.flatMap(s => s.ids)); return mail.filter(m => ids.has(m.id) && m.cat !== "trash" && m.cat !== "spam"); }
  function resetSubs() { if (subsStop) subsStop.abort(); subs = null; subsStop = null; subsPicked = new Set(); tab = "clean"; tabs(); }
  function tabs() {
    for (const t of ["clean", "subs"]) { $("panel-" + t).hidden = t !== tab; $("tab-" + t).setAttribute("aria-selected", t === tab); $("tab-" + t).tabIndex = t === tab ? 0 : -1; }
  }
  function openTab(t) { tab = t; tabs(); render(); if (t === "subs" && !subs && !subsStop) findSubs(); }
  for (const [t, other] of [["clean", "subs"], ["subs", "clean"]]) {
    $("tab-" + t).onclick = () => openTab(t);
    $("tab-" + t).onkeydown = e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { openTab(other); $("tab-" + other).focus(); } };
  }
  async function findSubs() {
    const stop = subsStop = new AbortController();
    $("subs-none").hidden = $("subs-list").hidden = true; $("subs-wait").hidden = false; $("subs-bar").value = 0; $("subs-text").textContent = "Looking for mailing lists";
    try {
      const r = await box.subscriptions((f, k) => { if (stop === subsStop) { $("subs-bar").value = f; $("subs-text").textContent = `Looking for mailing lists, ${n(k)} found so far`; } }, stop.signal);
      if (stop !== subsStop) return;
      const live = new Set(subsMail(r.list).map(m => m.id)), size = new Map(r.list.map(s => [s, s.ids.filter(i => live.has(i)).length]));
      subs = r.list.sort((a, b) => size.get(b) - size.get(a)); $("subs-wait").hidden = true;
      $("subs-none").hidden = subs.length > 0 && !r.partial;
      $("subs-none").replaceChildren(h("p", {}, subs.length ? "You have a lot of mailing lists, so this shows the most recent ones." : "No mailing lists found in the past year."));
    } catch (e) {
      if (stop !== subsStop) return;
      $("subs-wait").hidden = true; $("subs-none").hidden = false;
      $("subs-none").replaceChildren(h("p", {}, e.code ? e.message : "The search didn’t finish."), btn("Try again", "", () => e.code === "expired" ? connect() : findSubs()), contactUs("The search for mailing lists didn’t finish", e.code ? e.message : "The search didn’t finish.") || "");
      return;
    }
    render();
  }
  const pageLink = s => s.page ? h("a", { href: s.page, target: "_blank", rel: "noopener noreferrer" }, "Open their page") : h("small", {}, "Their page would open here");
  function renderSubs() {
    const open = (subs || []).filter(s => !s.state), spam = mail.filter(m => m.cat === "spam");
    $("spam-note").replaceChildren(h("div", {},
      h("h3", {}, spam.length ? `Don’t unsubscribe from spam. You have ${emails(spam.length)} there.` : "Don’t unsubscribe from spam"),
      h("p", {}, "Answering spam, or clicking its links, tells the sender your address works and can bring more. Those senders aren’t in this list. Gmail deletes spam by itself after 30 days" + (spam.length ? ", or you can clear it now." : "."))),
      ...(spam.length ? [btn("Clear spam", "", () => review(spam))] : []));
    $("bar-text").textContent = subsPicked.size ? `${senders(subsPicked.size)} selected` : subs ? "Tick a sender to begin" : "Looking for mailing lists";
    $("unsub").disabled = !subsPicked.size;
    if (!subs) return;
    const focus = document.activeElement && document.activeElement.dataset.addr;
    $("subs-list").hidden = !subs.length;
    $("subs-all").checked = open.length > 0 && subsPicked.size === open.length; $("subs-all").indeterminate = subsPicked.size > 0 && subsPicked.size < open.length; $("subs-all").disabled = !open.length;
    const live = new Set(subsMail(subs).map(m => m.id));
    $("subs-rows").replaceChildren(...subs.map(s => {
      const tick = h("input", { type: "checkbox", checked: subsPicked.has(s), disabled: !!s.state, onchange: e => { e.target.checked ? subsPicked.add(s) : subsPicked.delete(s); render(); } });
      tick.dataset.addr = s.addr;
      const note = s.state === "sent" ? "Asked to stop" : s.state === "page" ? "Waiting for you to finish on their page" : HOW[s.how];
      return h("li", {}, h("label", { class: "row" + (subsPicked.has(s) ? " on" : "") + (s.state ? " off" : "") },
        h("span", { class: "name" }, tick, h("span", {}, h("b", {}, s.from), h("small", {}, s.addr), h("small", {}, note), s.state === "page" && pageLink(s))),
        h("span", { class: "num" }, h("b", {}, n(s.ids.filter(i => live.has(i)).length))),
        h("span", { class: "num" }, new Date(s.last).toLocaleDateString(undefined, { day: "numeric", month: "short" }))));
    }));
    if (focus) [...$("subs-rows").querySelectorAll("input")].find(i => i.dataset.addr === focus)?.focus();
  }
  $("subs-all").onchange = e => { subsPicked = new Set(e.target.checked ? subs.filter(s => !s.state) : []); render(); };

  $("unsub").onclick = () => {
    const list = [...subsPicked], k = how => list.filter(s => s.how === how).length;
    const line = (c, text) => c > 0 && h("li", {}, h("strong", {}, senders(c)), " " + text);
    dialog(`Unsubscribe from ${senders(list.length)}?`,
      h("ul", { class: "ways" }, line(k("click"), "will be asked directly."), line(k("mail"), "will get a short email from your Gmail address."), line(k("page"), "will need you to finish on their own page.")),
      h("p", { class: "fine" }, list.slice(0, 12).map(s => s.from).join(", ") + (list.length > 12 ? ` and ${n(list.length - 12)} more` : "")),
      h("p", {}, "There’s no undo. To hear from a sender again, you’d sign up with them again. Your old emails stay until you clear them."),
      acts(btn("Go back", "", close), btn("Unsubscribe", "primary", () => unsubscribe(list))));
  };

  async function unsubscribe(list) {
    const failed = [];
    const { done, error } = await inParts("Unsubscribing", list, async ([s]) => {
      try { s.state = await box.unsubscribe(s); if (s.state === "page" && !s.page && !box.sample) s.state = ""; }
      catch (e) { if (["expired", "busy", "offline"].includes(e.code)) throw e; failed.push(s); }
    }, ([s]) => subsPicked.delete(s), 1, senders);
    const tried = list.slice(0, done), sent = tried.filter(s => s.state === "sent"), pages = tried.filter(s => s.state === "page"), old = subsMail([...sent, ...pages]).filter(m => !m.starred);
    if (sent.length) { history.unshift({ at: Date.now(), what: "", count: sent.length, bytes: 0, state: "unsub" }); saveHistory(); }
    render();
    if (error) return problem(sent.length ? `Stopped after asking ${senders(sent.length)}` : "Nobody was unsubscribed", error);
    if (!done) return close();
    dialog(sent.length ? `${senders(sent.length)} asked to stop` : pages.length ? "One more step" : "That didn’t work", sent.length > 0 && !failed.length && cheer(),
      sent.length > 0 && h("p", {}, "Most stop within a few days. We can’t see their replies, so if one keeps writing, mark it as spam in Gmail."),
      pages.length > 0 && h("div", {}, h("p", {}, "Finish these on the sender’s own page:"), h("ul", { class: "pages" }, pages.map(s => h("li", {}, s.from, pageLink(s))))),
      failed.length > 0 && h("p", {}, `These couldn’t be reached: ${failed.map(s => s.from).join(", ")}. You can try them again.`),
      old.length > 0 && h("p", {}, `You still have ${emails(old.length)} from them. Starred ones aren’t counted.`),
      acts(btn("Done", old.length ? "" : "primary", close), old.length > 0 && btn("Clear their old emails", "primary", () => review(old))));
  }

  /* ---------- history: dates and totals only, kept in this browser ---------- */
  async function loadHistory() {
    undo.clear(); history = []; histKey = null; account = "";
    if (box.sample) return;
    try {
      const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(box.name));
      const again = payTest.length > 1 ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(box.name + payTest)) : d;
      account = [...new Uint8Array(again)].map(b => b.toString(16).padStart(2, "0")).join("");
      histKey = "inboxzero-" + [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
      history = JSON.parse(localStorage.getItem(histKey)) || [];
    } catch { history = []; }
  }
  function saveHistory() { if (histKey) try { localStorage.setItem(histKey, JSON.stringify(history.slice(0, 50))); } catch {} }
  const STATE = { moved: "Moved to Trash", restored: "Put back", emptied: "Deleted for good" };
  function renderHistory() {
    $("history").replaceChildren(history.length ? h("ul", {}, history.slice(0, 10).map(x => h("li", {},
      x.state === "unsub" ? h("span", {}, h("b", {}, `Asked ${senders(x.count)} to stop`), h("small", {}, new Date(x.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))) : h("span", {}, h("b", {}, `${emails(x.count)}, about ${size(x.bytes)}`), h("small", {}, `${STATE[x.state]}${x.state === "restored" ? ":" : " from"} ${x.what}, ${new Date(x.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`)),
      undo.has(x) && btn("Undo", "", () => restore(x))))) : h("p", { class: "fine" }, "Nothing yet. Your clean-ups will be listed here."));
  }

  /* ---------- home ---------- */
  // Moves along by itself, can be swiped, and goes round in a circle: a copy of the first picture sits after the last.
  function slideshow() {
    const track = $("slides"), real = [...track.children], N = real.length, play = $("show-play");
    const copy = real[0].cloneNode(true); copy.setAttribute("aria-hidden", "true"); track.append(copy);
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let at = 0, running = !still.matches, over = false, seen = true, timer, settle;
    const go = (i, smooth = true) => track.scrollTo({ left: track.children[i].offsetLeft - real[0].offsetLeft, behavior: smooth && !still.matches ? "smooth" : "instant" });
    const dots = real.map((s, i) => h("button", { type: "button", class: "dot", ariaLabel: s.querySelector("strong").textContent, onclick: () => { run(false); go(i); } }));
    $("dots").append(...dots);
    const mark = () => dots.forEach((d, i) => i === at % N ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current"));
    const wait = () => { clearTimeout(timer); if (running) timer = setTimeout(() => { if (over || !seen || document.hidden || $("view-home").hidden) return wait(); go(at + 1); wait(); }, 4500); };
    function run(on) { running = on; play.textContent = on ? "Pause" : "Play"; wait(); }
    track.addEventListener("scroll", () => {
      const step = track.children[1].offsetLeft - real[0].offsetLeft; if (!step) return;
      at = Math.round(track.scrollLeft / step); mark();
      clearTimeout(settle); settle = setTimeout(() => { if (at >= N) { at = 0; go(0, false); } wait(); }, 160);
    }, { passive: true });
    $("show").addEventListener("pointerenter", e => { over = e.pointerType === "mouse"; });
    $("show").addEventListener("pointerleave", () => { over = false; });
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; }, { threshold: .3 }).observe(track);
    play.onclick = () => { over = false; run(!running); };
    mark(); run(running);
  }
  document.querySelectorAll("[data-act]").forEach(b => b.onclick = () => connect(b.dataset.act === "free"));
  document.querySelectorAll("[data-price]").forEach(e => { e.textContent = price; });
  $("how-pay").onclick = () => payScreen("Ways to pay");
  // Leaving the page would drop the Gmail connection, so while connected the logos do nothing and footer links open beside it.
  document.querySelectorAll(".brand").forEach(b => b.addEventListener("click", e => { if (box) e.preventDefault(); }));
  document.querySelectorAll(".foot-col a").forEach(a => a.addEventListener("click", () => { if (box) a.target = "_blank"; else if (a.origin === location.origin) a.target = ""; }));
  const demo = { inbox: 1.04e9, sent: .49e9, promotions: .29e9, social: .05e9, spam: .01e9, archived: 1.72e9, trash: .3e9 }, full = 3.9e9;
  const scene = k => document.querySelector(`[data-scene=${k}]`), old = { promotions: .29e9, social: .05e9, archived: .9e9 };
  drawDrive(scene("full"), demo, {}, full, "3.9 GB of email"); drawLegend($("legend-home"), demo);
  drawDrive(scene("pick"), demo, old, full, "1.2 GB ready to clear");
  drawDrive(scene("trash"), { inbox: 1.04e9, sent: .49e9, spam: .01e9, archived: .82e9, trash: 1.54e9 }, {}, full, "1.2 GB moved to Trash");
  drawDrive(scene("stop"), demo, {}, full, "3 senders asked to stop");
  scene("stop").querySelector(".drive-window").replaceChildren(...[["Fern & Field", 1], ["Daily Coupon Desk", 1], ["Chirrup", 1], ["Bluebird Air", 0]].map(([name, stop]) =>
    h("div", { class: "sender" + (stop ? " stopped" : "") }, h("b", {}, name), h("span", {}, stop ? "Asked to stop" : "Keep"))));
  scene("stop").querySelector(".drive-window").classList.add("senders");
  scene("stop").setAttribute("aria-label", "A list of senders. Three have been asked to stop writing, and one is kept.");
  drawDrive(scene("free"), { inbox: 1.04e9, sent: .49e9, spam: .01e9, archived: .82e9 }, {}, full, "1.5 GB free again");
  slideshow();
  drawDrive($("drive-how"), { inbox: 1.04e9, sent: .49e9, spam: .01e9, archived: .82e9 }, {}, full, "1.5 GB free again");
  if (new URLSearchParams(location.search).has("sample")) start(SampleMailbox()); else payReturn().then(was => was || comeBack());
})();
