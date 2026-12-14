// The Google "client ID" for this site. It is public, not a password.
// Until it is filled in, "Connect Gmail" explains that the connection is not switched on yet.
window.INBOXZERO = { googleClientId: "827677863274-3hfg3d6rn6k0quefr50i3sjtt87qohq9.apps.googleusercontent.com",
  // The price of the full clean-up. Chosen by the owner. Also in terms.html. The same price is in wrangler.jsonc.
  price: "$10",
  // The service that confirms payments (service/pay.js, running at Cloudflare). While paymentsOpen is false nobody is asked to pay,
  // except in a tab opened with ?paytest. Before setting it to true: real PayPal details in Cloudflare, "live" in wrangler.jsonc,
  // and new wording in index.html, terms.html and privacy.html.
  payService: "https://inboxzero-pay.megabitzco.workers.dev",
  paymentsOpen: false,
  // Where "Contact us" in error messages goes. Public. Also in the footers, privacy.html and terms.html.
  contactEmail: "megabitzco@outlook.com" };
