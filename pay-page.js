/* InboxZero's payment page. It is opened from the clean-up page in a new tab (or on a phone by QR code), with the
   scrambled Gmail address after the #. It has no access to Gmail. PayPal's own buttons run here, including the
   "Debit or Credit Card" button, which shows a card form on this page without a PayPal login.
   The payment service (service/pay.js) makes the order and checks the money arrived; the clean-up page then unlocks by itself. */
(() => {
  const C = window.INBOXZERO || {}, PAY = C.payService, [account, sent = ""] = location.hash.slice(1).split("/");
  let email = ""; try { email = decodeURIComponent(sent); } catch {}
  if (!/^[^@\s]{1,64}@[^@\s]{1,190}$/.test(email)) email = ""; // only to fill in PayPal's form, so the receipt goes there
  const $ = id => document.getElementById(id), msg = $("pay-msg");
  const say = (text, bad) => { msg.textContent = text; msg.classList.toggle("pay-bad", !!bad); };
  const contact = C.contactEmail ? ` If it keeps happening, write to ${C.contactEmail}.` : "";
  if (C.price) $("pay-price").textContent = C.price;

  async function service(path, body) {
    const r = await fetch(PAY + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    if (!r.ok) throw new Error("payment service: " + r.status);
    return r.json();
  }
  function done(title, text) {
    $("buttons").replaceChildren(); $("pay-help").hidden = true;
    $("pay-pic").src = "mascot-happy.svg"; $("pay-title").textContent = title; say(text);
    const back = document.createElement("p"); back.className = "pay-ok";
    back.textContent = "Go back to your InboxZero page. It unlocks by itself in a few seconds, and you can close this one. Paid on your phone? The page on your computer unlocks too.";
    msg.after(back);
  }

  async function start() {
    if (!PAY || !/^[0-9a-f]{64}$/.test(account)) return say("Please open this page from InboxZero, with the Pay button after your scan, so the payment goes to the right Gmail address.", true);
    let info;
    try { info = await service("/"); } catch { return say("The payment service didn’t answer, and nothing was charged. Please reload this page in a moment." + contact, true); }
    if (!info.ready || !info.clientId) return say("Payments aren’t switched on yet, so nothing can be charged today.", true);
    try { if ((await service("/paid", { account })).paid) return done("You’ve already paid", "Nothing was charged. The full clean-up is open for this Gmail address."); } catch {}
    const note = [email && `PayPal sends the receipt to ${email}. You can change it in the card form.`, info.money === "pretend" && "Test mode: pretend money only."].filter(Boolean).join(" ");
    if (note) $("pay-for").hidden = false, $("pay-for").textContent = note;

    const sdk = document.createElement("script");
    sdk.src = "https://www.paypal.com/sdk/js?" + new URLSearchParams({ "client-id": info.clientId, currency: info.currency || "USD", intent: "capture",
      components: "buttons", "enable-funding": "card", "disable-funding": "paylater,credit" });
    sdk.onerror = () => say("PayPal’s buttons couldn’t load, and nothing was charged. Please reload this page. An ad blocker can stop them too." + contact, true);
    sdk.onload = () => {
      say("Choose how to pay");
      let order = "";
      window.paypal.Buttons({
        style: { layout: "vertical", shape: "rect", label: "pay", height: 48 },
        createOrder: async () => {
          say("Choose how to pay");
          const r = await service("/start", { account, by: "buttons", email });
          if (r.paid) { done("You’ve already paid", "Nothing was charged."); throw new Error("already paid"); }
          return order = r.order;
        },
        onApprove: async data => {
          say("Finishing your payment. Please keep this page open.");
          let r = null;
          for (let i = 0; i < 3 && !(r && r.paid); i++) { try { r = await service("/finish", { order: data.orderID || order }); } catch { await new Promise(ok => setTimeout(ok, 2000)); } }
          if (r && r.paid) return done("Payment received. Thank you!", "The full clean-up is now open for your Gmail address.");
          if (r && r.why === "pending") return say("PayPal is still checking the payment. Please don’t pay again. Your InboxZero page unlocks by itself when it’s through.");
          say(`We couldn’t confirm the payment yet. Please don’t pay again. Reload this page in a moment.${contact} PayPal order: ${data.orderID || order}`, true);
        },
        onCancel: () => say("Nothing was paid. You can try again whenever you like."),
        onError: () => say("PayPal couldn’t take the payment, and nothing was charged. Please try again in a moment." + contact, true)
      }).render("#buttons").then(() => { $("pay-help").hidden = false; }, () => say("PayPal’s buttons couldn’t load, and nothing was charged. Please reload this page." + contact, true));
    };
    document.head.append(sdk);
  }
  start();
})();
