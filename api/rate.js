// Vietcombank exchange rates (VND). Runs on Vercel because browsers cannot read the bank's feed directly.
const num = v => { const n = parseFloat(String(v).replace(/,/g, "")); return n > 0 ? n : null; };
const get = url => fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" }, signal: AbortSignal.timeout(4500) })
  .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r; });
const valid = d => d.date && ["AUD", "USD"].every(c => d[c] && d[c].transfer && d[c].cash);
const pack = d => { const rates = {}; for (const k of Object.keys(d)) if (/^[A-Z]{3}$/.test(k) && (d[k].cash || d[k].transfer)) rates[k] = { cash: d[k].cash, transfer: d[k].transfer }; return { date: d.date, rates }; };

async function fromXml() {
  const x = await (await get("https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx")).text();
  const out = { date: (x.match(/<DateTime>([^<]+)<\/DateTime>/) || [])[1] };
  for (const tag of x.match(/<Exrate\s[^>]*>/g) || []) {
    const a = k => (tag.match(new RegExp("\\s" + k + '="([^"]*)"')) || [])[1];
    out[a("CurrencyCode")] = { cash: num(a("Buy")), transfer: num(a("Transfer")), sell: num(a("Sell")) };
  }
  if (!valid(out)) throw new Error("unexpected XML");
  return out;
}

async function fromJson() {
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const j = await (await get("https://www.vietcombank.com.vn/api/exchangerates?date=" + day)).json();
  const out = { date: j.UpdatedDate || j.Date };
  for (const r of j.Data || []) out[r.currencyCode] = { cash: num(r.cash), transfer: num(r.transfer), sell: num(r.sell) };
  if (!valid(out)) throw new Error("unexpected JSON");
  return out;
}

// Reference rate for currencies Vietcombank does not list: Google Finance page first, then open.er-api.com.
async function reference(cur) {
  try {
    const h = await (await get("https://www.google.com/finance/quote/" + cur + "-VND?hl=en")).text();
    const m = h.match(/data-last-price="([\d.,]+)"/); const v = m && num(m[1]);
    if (v > 0) return { vnd: v, source: "Google Finance" };
  } catch (e) { console.error("google", e.message); }
  try {
    const j = await (await get("https://open.er-api.com/v6/latest/" + cur)).json();
    if (j.rates && j.rates.VND > 0) return { vnd: j.rates.VND, source: "open.er-api.com" };
  } catch (e) { console.error("er-api", e.message); }
  return null;
}

module.exports = async (req, res) => {
  const cur = String((req.query && req.query.cur) || "").toUpperCase();
  if (/^[A-Z]{3}$/.test(cur)) {
    const x = await reference(cur);
    if (!x) { res.setHeader("Cache-Control", "no-store"); return res.status(502).json({ error: "no reference rate" }); }
    res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=600");
    return res.status(200).json({ cur, ...x, date: new Date().toISOString() });
  }
  for (const source of [fromXml, fromJson]) {
    try {
      const d = await source();
      res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=300");
      return res.status(200).json(pack(d));
    } catch (e) { console.error(source.name, e.message); }
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(502).json({ error: "Vietcombank rates unavailable" });
};
