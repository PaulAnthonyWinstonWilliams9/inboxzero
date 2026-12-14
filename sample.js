// A made-up mailbox, with the same interface as the real Gmail connection.
(function () {
  const MB = 1e6, DAY = 864e5;
  const COUNTS = { inbox: 2450, sent: 1200, promotions: 3800, social: 650, spam: 120, archived: 4500, trash: 800 };
  const PEOPLE = ["Maya Lindqvist", "Tom Okafor", "Priya Raman", "Jonas Weber", "Elena Costa", "Sam Whitlock", "Aunt Rosa", "Coach Dan"];
  const people = PEOPLE.map(n => [n, n.toLowerCase().replace(/ /g, ".") + "@example.com"]);
  const FROM = {
    inbox: people.concat([["Harbour Dental", "reception@harbourdental.example"], ["Northside School", "office@northside.example"]]),
    promotions: [["Fern & Field", "offers@fernandfield.example"], ["Sole Parade", "deals@soleparade.example"], ["Cabin Breaks", "hello@cabinbreaks.example"], ["Daily Coupon Desk", "news@coupondesk.example"], ["Lamp Republic", "sale@lamprepublic.example"], ["Trailhead Outfitters", "gear@trailhead.example"]],
    social: [["Chirrup", "notify@chirrup.example"], ["Circleback", "updates@circleback.example"], ["PhotoNook", "alerts@photonook.example"]],
    spam: [["Prize Office", "winner@prizes.example"], ["Quick Loans", "now@quickloans.example"]],
    archived: people.concat([["City Power", "billing@citypower.example"], ["Bluebird Air", "trips@bluebirdair.example"], ["Parcel Point", "tracking@parcelpoint.example"]])
  };
  FROM.sent = [["Me", "you@example.com"]]; FROM.trash = FROM.promotions;
  const SUBJ = {
    inbox: ["Dinner on Saturday?", "Photos from the weekend", "Your appointment reminder", "Re: the kitchen quote", "Term dates and forms", "Can you call me back?"],
    sent: ["Re: the kitchen quote", "Photos from our trip", "Signed forms attached", "Running ten minutes late", "Re: Dinner on Saturday?"],
    promotions: ["48 hours only: 30% off everything", "New arrivals, picked for you", "You left something in your basket", "Free delivery ends tonight", "Our biggest sale of the year"],
    social: ["You have 4 new notifications", "Tom tagged you in a photo", "Someone you may know just joined", "Your weekly highlights"],
    spam: ["You have been selected!!", "Final notice: claim your prize", "Approved in 60 seconds"],
    archived: ["Your bill is ready", "Booking confirmation", "Your parcel was delivered", "Re: moving day", "Scanned documents", "Notes from Tuesday"]
  };
  SUBJ.trash = SUBJ.promotions;
  const CUTS = [5e4, 2e5, 1e6, 5e6, 1e7], AGES = [182, 365, 730, 1826];
  const wait = ms => new Promise(r => setTimeout(r, ms));

  window.SampleMailbox = function () {
    let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = a => a[Math.floor(rnd() * a.length)];
    const info = new Map();
    const build = () => {
      const out = [];
      for (const cat in COUNTS) for (let i = 0; i < COUNTS[cat]; i++) {
        const heavy = cat === "promotions" || cat === "social" || cat === "spam" ? 0 : rnd();
        const bytes = heavy > .985 ? (4 + rnd() * 18) * MB : heavy > .9 ? (.3 + rnd() * 3) * MB : (12 + rnd() * 130) * 1e3;
        const days = cat === "trash" || cat === "spam" ? rnd() * 29 : Math.pow(rnd(), 1.4) * 2900;
        const id = cat + i, [name, addr] = pick(FROM[cat]);
        info.set(id, { from: name, addr, subject: pick(SUBJ[cat]), date: Date.now() - days * DAY });
        out.push({ id, cat, bytes, size: CUTS.filter(c => bytes > c).length, age: AGES.filter(a => days > a).length, att: heavy > .9, starred: cat !== "trash" && cat !== "spam" && rnd() > .985, inInbox: cat === "inbox" });
      }
      return out.sort((a, b) => info.get(b.id).date - info.get(a.id).date);
    };
    return {
      sample: true, name: "Sample mailbox",
      async scan(on, signal) {
        const total = 13520;
        for (let i = 1; i <= 24; i++) { await wait(60); if (signal.aborted) throw new Error("cancelled"); on(i / 24, `${Math.round(total * i / 24).toLocaleString("en")} of ${total.toLocaleString("en")} emails`); }
        return build();
      },
      async search(text) { const t = text.toLowerCase(); return new Set([...info].filter(([, m]) => (m.from + " " + m.addr).toLowerCase().includes(t)).map(([id]) => id)); },
      async peek(ids) { await wait(150); return ids.map(id => info.get(id)); },
      async trash() { await wait(260); }, async restore() { await wait(120); }, async purge() { await wait(260); },
      async subscriptions(on, signal) {
        for (let i = 1; i <= 10; i++) { await wait(90); if (signal.aborted) throw new Error("cancelled"); on(i / 10, i); }
        const how = { "hello@cabinbreaks.example": "mail", "trips@bluebirdair.example": "mail", "alerts@photonook.example": "page" }, by = new Map();
        const lists = [...FROM.promotions, ...FROM.social, ["Bluebird Air", "trips@bluebirdair.example"]];
        for (const [from, addr] of lists) by.set(addr, { addr, from, ids: [], last: 0, how: how[addr] || "click", page: "" });
        for (const [id, m] of info) { const s = by.get(m.addr); if (s) { s.ids.push(id); s.last = Math.max(s.last, m.date); } }
        return { list: [...by.values()], partial: false };
      },
      async unsubscribe(s) { await wait(220); return s.how === "page" ? "page" : "sent"; },
      async allowPurge() {}, async disconnect() {}
    };
  };
})();
