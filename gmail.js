// The real Gmail connection. Everything runs in the visitor's browser and talks to Google directly.
// The access token is held in memory only. It is never saved or sent anywhere except Google.
(function () {
  const MODIFY = "https://www.googleapis.com/auth/gmail.modify";
  const FULL = "https://mail.google.com/"; // asked for only when someone empties their Trash
  const API = "https://gmail.googleapis.com/gmail/v1/users/me/";
  const SIZES = ["50K", "200K", "1M", "5M", "10M"], TYPICAL = [18e3, 95e3, 45e4, 23e5, 7e6, 15e6];
  const AGES = ["6m", "1y", "2y", "5y"];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const fail = (code, msg) => Object.assign(new Error(msg), { code });

  let loading;
  const loadGoogle = () => loading || (loading = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = ok; s.onerror = () => { loading = null; s.remove(); no(fail("offline", "Google’s sign-in page could not be reached. Check your connection and try again.")); };
    document.head.append(s);
  }));

  // Signing in happens in this same tab: the page goes to Google, and Google sends the person back here.
  // The address below must be listed under "Authorized redirect URIs" in the Google project.
  const HERE = location.origin + location.pathname.replace(/index\.html$/, ""), NOTE = "inboxzero-signin";
  function leaveForGoogle(clientId, scope, note, hint) {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
    try { sessionStorage.setItem(NOTE, JSON.stringify({ ...note, state, scope })); }
    catch { throw fail("storage", "Your browser is blocking this site from saving anything, so Google couldn’t send you back here. Allow site data for this page and try again."); }
    const q = new URLSearchParams({ client_id: clientId, redirect_uri: HERE, response_type: "token", scope, state });
    hint ? q.set("login_hint", hint) : q.set("prompt", "select_account");
    location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
  }
  // Google's answer arrives after the # in the address. Take it out of the address bar straight away.
  const answer = (() => {
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.has("state") || !(p.has("access_token") || p.has("error"))) return null;
    history.replaceState(null, "", location.pathname + location.search);
    let note = null;
    try { note = JSON.parse(sessionStorage.getItem(NOTE)); sessionStorage.removeItem(NOTE); } catch {}
    if (!note || note.state !== p.get("state")) return { note: {}, error: fail("denied", "That sign-in couldn’t be matched to this page, so nothing was connected. Please try again.") };
    if (p.has("error")) return { note, error: fail("denied", "Google did not give access, so nothing was connected.") };
    const given = (p.get("scope") || "").split(" ");
    if (!note.scope.split(" ").every(s => given.includes(s))) return { note, error: fail("denied", "Gmail access was left unticked on Google’s page. Try again and tick the Gmail box.") };
    return { note, token: p.get("access_token"), full: given.includes(FULL) };
  })();

  // What a sender's own headers say about how to unsubscribe.
  function unsubscribeInfo(header, post) {
    const links = [...header.matchAll(/<\s*([^>]+?)\s*>/g)].map(m => m[1].replace(/\s+/g, ""));
    let web = "", mail = null;
    for (const l of links) {
      try {
        if (/^https?:/i.test(l) && !web) {
          const u = new URL(l), host = u.hostname;
          if (host.includes(".") && !/^[\d.]+$/.test(host) && !host.includes(":") && !/\.(local|localhost|internal|lan|home|arpa)\.?$/i.test(host)) web = u.href;
        } else if (/^mailto:/i.test(l) && !mail) {
          const [to, query = ""] = l.slice(7).split("?"), q = new URLSearchParams(query.replace(/\+/g, "%2B")), get = k => [...q].find(([n]) => n.toLowerCase() === k)?.[1] || "";
          const addr = decodeURIComponent(to);
          if (/^[^\s<>,;:"]+@[^\s<>,;:"]+$/.test(addr)) mail = { to: addr, subject: get("subject").replace(/[\r\n]+/g, " ") || "unsubscribe", body: get("body") || "unsubscribe" };
        }
      } catch {}
    }
    const click = /^https:/i.test(web) && /One-Click/i.test(post);
    return web || mail ? { how: click ? "click" : mail ? "mail" : "page", page: web, mail } : null;
  }
  const b64 = s => { let t = ""; for (const c of new TextEncoder().encode(s)) t += String.fromCharCode(c); return btoa(t); };

  window.GmailMailbox = {
    prepare: () => loadGoogle().catch(() => {}),
    // Goes to Google. note is handed back by returned() when the person comes back.
    connect: (clientId, note) => leaveForGoogle(clientId, MODIFY, note),
    // null on an ordinary visit, otherwise { note, error } or { note, box }
    returned: clientId => answer && { note: answer.note, error: answer.error, box: answer.token && GmailMailbox.open(clientId, answer.token, answer.full) },
    open(clientId, token, full) {
      let email = "";

      async function api(path, { method = "GET", body, signal } = {}) {
        for (let attempt = 0; ; attempt++) {
          if (signal && signal.aborted) throw fail("cancelled", "Cancelled");
          let r;
          try {
            r = await fetch(API + path, { method, signal, headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
          } catch (e) {
            if (signal && signal.aborted) throw fail("cancelled", "Cancelled");
            if (attempt < 3) { await wait(800 * 2 ** attempt); continue; }
            throw fail("offline", "The connection to Gmail dropped. Check your internet and try again.");
          }
          if (r.ok) return r.status === 204 ? null : r.text().then(t => t ? JSON.parse(t) : null);
          if (r.status === 401) throw fail("expired", "Your Google sign-in has run out. Connect again to carry on.");
          const err = await r.json().catch(() => ({})), why = JSON.stringify(err);
          const busy = r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit|quota|RESOURCE_EXHAUSTED/i.test(why));
          if (busy && attempt < 6) { await wait(Math.min(1000 * 2 ** attempt, 32000) + Math.random() * 500); continue; }
          if (/SERVICE_DISABLED|accessNotConfigured/.test(why)) {
            console.error("Gmail refused: the Gmail API is not enabled for this Google project");
            throw fail("off", "Gmail access isn’t turned on in this site’s Google project yet. The site’s owner needs to enable the Gmail API, wait a few minutes, then connect again.");
          }
          if (!busy) console.error("Gmail refused:", r.status, (err.error && (err.error.errors || []).map(x => x.reason).join(", ") || err.error && err.error.status) || "no reason given", path.split("?")[0].split("/")[0]);
          throw fail(busy ? "busy" : "refused", busy ? "Gmail is busy right now. Wait a minute and try again." : "Gmail refused the request. Disconnect, then connect again.");
        }
      }

      async function list(params, signal, onPage) {
        const ids = []; let pageToken;
        do {
          const q = new URLSearchParams({ maxResults: "500", includeSpamTrash: "true", fields: "messages/id,nextPageToken", ...params });
          if (pageToken) q.set("pageToken", pageToken);
          const r = await api("messages?" + q, { signal });
          for (const m of (r && r.messages) || []) ids.push(m.id);
          pageToken = r && r.nextPageToken;
          if (onPage) onPage(ids.length);
        } while (pageToken);
        return ids;
      }

      async function pool(jobs, n) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++](); })); }

      return {
        sample: false,
        get name() { return email; },
        async scan(on, signal) {
          const p = await api("profile", { signal }); email = p.emailAddress;
          const total = p.messagesTotal || 1, fmt = n => n.toLocaleString("en");
          const ids = await list({}, signal, n => on(Math.min(n / total, 1) * .5, `${fmt(n)} of about ${fmt(Math.max(total, n))} emails`));
          const sets = {}, jobs = [], asks = {};
          for (const l of ["INBOX", "SENT", "SPAM", "TRASH", "DRAFT", "STARRED", "CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL"]) asks[l] = { labelIds: l };
          for (const s of SIZES) asks["size" + s] = { q: "larger:" + s };
          for (const a of AGES) asks["age" + a] = { q: "older_than:" + a };
          asks.att = { q: "has:attachment" };
          for (const k of ["chats", "snoozed", "scheduled"]) asks[k] = { q: "in:" + k };
          const keys = Object.keys(asks); let done = 0;
          for (const k of keys) jobs.push(async () => { sets[k] = new Set(await list(asks[k], signal)); on(.5 + .5 * ++done / keys.length, "Sorting by category, size and age"); });
          await pool(jobs, 3);
          const has = (k, id) => sets[k].has(id), out = [];
          for (const id of ids) {
            if (["DRAFT", "chats", "snoozed", "scheduled"].some(k => has(k, id))) continue;
            const cat = has("TRASH", id) ? "trash" : has("SPAM", id) ? "spam" : has("CATEGORY_PROMOTIONS", id) ? "promotions" : has("CATEGORY_SOCIAL", id) ? "social" : has("INBOX", id) ? "inbox" : has("SENT", id) ? "sent" : "archived";
            const size = SIZES.filter(s => has("size" + s, id)).length;
            out.push({ id, cat, size, bytes: TYPICAL[size], age: AGES.filter(a => has("age" + a, id)).length, att: has("att", id), starred: has("STARRED", id), inInbox: has("INBOX", id) });
          }
          return out;
        },
        async search(text) {
          const clean = text.replace(/["(){}\\]/g, " ").trim();
          return new Set(clean ? await list({ q: `from:("${clean}")` }) : []);
        },
        async peek(ids) {
          const out = [];
          await pool(ids.map((id, i) => async () => {
            const r = await api(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=internalDate,payload/headers`);
            const h = n => ((r.payload && r.payload.headers) || []).find(x => x.name.toLowerCase() === n)?.value || "";
            out[i] = { from: h("from").replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "") || h("from"), subject: h("subject") || "(no subject)", date: +r.internalDate };
          }), 5);
          return out;
        },
        trash: msgs => api("messages/batchModify", { method: "POST", body: { ids: msgs.map(m => m.id), addLabelIds: ["TRASH"], removeLabelIds: ["INBOX", "SPAM"] } }),
        async restore(msgs) {
          const groups = { INBOX: msgs.filter(m => m.inInbox), SPAM: msgs.filter(m => !m.inInbox && m.was === "spam"), "": msgs.filter(m => !m.inInbox && m.was !== "spam") };
          for (const l in groups) if (groups[l].length) await api("messages/batchModify", { method: "POST", body: { ids: groups[l].map(m => m.id), addLabelIds: l ? [l] : [], removeLabelIds: ["TRASH"] } });
        },
        // Look at one email per sender: once a sender is known, the rest of their emails are skipped.
        async subscriptions(on, signal) {
          const queue = [...new Set((await Promise.all([
            list({ q: "category:promotions newer_than:1y", includeSpamTrash: "false" }, signal),
            list({ q: "unsubscribe newer_than:1y -in:sent -in:drafts", includeSpamTrash: "false" }, signal)])).flat())];
          const seen = new Set(), senders = new Map(), LIMIT = 600; let at = 0, looked = 0;
          const worker = async () => {
            while (at < queue.length && looked < LIMIT) {
              const id = queue[at++]; if (seen.has(id)) continue;
              seen.add(id); looked++;
              const r = await api(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&fields=internalDate,payload/headers`, { signal });
              const h = n => ((r.payload && r.payload.headers) || []).find(x => x.name.toLowerCase() === n)?.value || "";
              const raw = h("from"), addr = ((raw.match(/<([^>]+)>\s*$/) || [, raw])[1]).trim().toLowerCase(), info = unsubscribeInfo(h("list-unsubscribe"), h("list-unsubscribe-post"));
              on(at / queue.length, [...senders.values()].filter(s => s.how).length);
              if (!addr.includes("@") || addr === email.toLowerCase()) continue;
              const known = senders.get(addr);
              if (known) { if (!known.how && info) Object.assign(known, info); known.last = Math.max(known.last, +r.internalDate); continue; }
              const s = { addr, from: raw.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "") || addr, ids: [id], last: +r.internalDate, ...(info || {}) };
              senders.set(addr, s);
              if (!info) continue;
              s.ids = await list({ q: `from:("${addr.replace(/["(){}\\]/g, "")}")`, includeSpamTrash: "false" }, signal);
              for (const i of s.ids) seen.add(i);
            }
          };
          await Promise.all([worker(), worker(), worker(), worker()]);
          return { list: [...senders.values()].filter(s => s.how), partial: looked >= LIMIT && at < queue.length };
        },
        // "sent" means the request went out. Browsers don't let us read the sender's reply.
        async unsubscribe(s) {
          if (s.how === "click") {
            try {
              await fetch(s.page, { method: "POST", mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click", signal: AbortSignal.timeout(15000) });
              return "sent";
            } catch { if (!s.mail) return "page"; }
          }
          if (s.mail) {
            const raw = `To: ${s.mail.to}\r\nSubject: =?UTF-8?B?${b64(s.mail.subject)}?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(s.mail.body)}`;
            await api("messages/send", { method: "POST", body: { raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") } });
            return "sent";
          }
          return "page";
        },
        canPurge: full,
        allowPurge: note => leaveForGoogle(clientId, MODIFY + " " + FULL, note, email),
        purge: msgs => api("messages/batchDelete", { method: "POST", body: { ids: msgs.map(m => m.id) } }),
        disconnect: () => new Promise((ok, no) => {
          const t = setTimeout(() => no(new Error("timeout")), 8000);
          google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: MODIFY, callback() {} });
          google.accounts.oauth2.revoke(token, r => { clearTimeout(t); token = ""; r && r.successful === false && r.error !== "invalid_token" ? no(new Error(r.error)) : ok(); });
        })
      };
    }
  };
})();
