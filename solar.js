/* ---- KSEB LT-1 domestic energy rates, Rs/unit ----
   t = slabs of 50 units up to 250; n = flat rate up to 300, 350, 400, 500, above 500 */
const TARIFF = [
  { from: '2019-07-08', t: [3.15, 3.70, 4.80, 6.40, 7.60], n: [5.80, 6.60, 6.90, 7.10, 7.90] },
  { from: '2022-06-26', t: [3.15, 3.95, 5.00, 6.80, 8.00], n: [6.20, 7.00, 7.35, 7.60, 8.50] },
  { from: '2023-11-01', t: [3.25, 4.05, 5.10, 6.95, 8.20], n: [6.40, 7.25, 7.60, 7.90, 8.80] },
  { from: '2024-12-05', t: [3.30, 4.15, 5.25, 7.10, 8.35], n: [6.55, 7.40, 7.75, 8.05, 9.00] },
  { from: '2025-04-01', t: [3.35, 4.25, 5.35, 7.20, 8.50], n: [6.75, 7.60, 7.95, 8.25, 9.20] }
];
const TARIFF_ENDS = '2027-03-31', TOD_FROM = '2025-04-01', DUTY = 0.10, SURPLUS = 3;
const TOD = { day: 0.90, peak: 1.25, night: 1 };
const rates = d => TARIFF.filter(x => x.from <= d).pop() || TARIFF[0];
const r2 = x => Math.round(x * 100) / 100;

/* energy charge for units used in one month */
function energy(u, d) {
  const r = rates(d);
  if (u <= 250) return r.t.reduce((s, p, i) => s + Math.max(0, Math.min(u, 50 * i + 50) - 50 * i) * p, 0);
  return u * r.n[[300, 350, 400, 500, Infinity].findIndex(l => u <= l)];
}

/* ---- reading a bill ---- pages = [[{x,y,s}]] */
function parseBill(pages) {
  const all = pages.flatMap((p, i) => p.map(o => ({ ...o, p: i })));
  const num = s => { const m = String(s).replace(/,/g, '').trim(); return /^-?\d+(\.\d+)?$/.test(m) ? +m : null; };
  const right = (o, max = 1e9) => all.filter(q => q.p === o.p && Math.abs(q.y - o.y) <= 3.5 && q.x > o.x && q.x < o.x + max).sort((a, b) => a.x - b.x);
  const next = re => { for (const o of all.filter(q => re.test(q.s.trim()))) { const n = right(o)[0]; if (n) return n.s.trim(); } return ''; };
  const amt = re => { const o = all.find(q => re.test(q.s)); if (!o) return 0; const v = right(o).map(q => num(q.s)).filter(v => v !== null); return v.length ? v[v.length - 1] : 0; };
  const iso = s => { const m = /(\d\d)-(\d\d)-(\d{4})/.exec(s || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const zoneOf = s => /off/i.test(s) ? 'night' : /peak/i.test(s) ? 'peak' : 'day';
  const text = all.map(o => o.s).join(' ');
  if (!/KERALA STATE ELECTRICITY/i.test(text)) throw new Error('This PDF is not a KSEB bill.');

  const b = { bill: next(/^Bill#$/), consumer: next(/^Consumer#$/), date: iso(next(/^Bill Date$/)), due: iso(next(/^Due Date$/)) };
  const per = /(\d\d)\/(\d{4})/.exec(next(/^Billing Period$/)); b.period = per ? `${per[2]}-${per[1]}` : '';
  b.months = /\[\s*Bi/i.test(text) ? 2 : 1;
  const head = all.find(o => /^Last Billed Rdg/.test(o.s));
  if (head) {
    const ds = all.filter(o => o.p === head.p && o.y < head.y && o.y > head.y - 25 && iso(o.s)).sort((a, c) => a.x - c.x);
    if (ds.length) { b.start = iso(ds[0].s); b.end = iso(ds[ds.length - 1].s); }
  }
  const z = () => ({ day: 0, peak: 0, night: 0 }); b.imp = z(); b.exp = z(); b.gen = z(); b.solarOpen = 0; b.solarClose = 0;
  let meter = 0, sol = 0;
  for (const o of all) {
    const s = o.s.trim();
    if (/^(Import|Export)$/.test(s)) {
      const zone = all.find(q => q.p === o.p && Math.abs(q.y - o.y) <= 3.5 && /^(Normal|Off Peak|Peak)$/i.test(q.s.trim()));
      const v = right(o).map(q => num(q.s)).filter(v => v !== null);
      if (zone && v.length >= 4) { b[s === 'Import' ? 'imp' : 'exp'][zoneOf(zone.s)] += v[v.length - 1]; meter++; }
    }
    if (/^W(NL|OP|PK)$/.test(s)) {
      const v = right(o, 125).map(q => num(q.s)).filter(v => v !== null);
      if (v.length >= 4) { b.gen[{ WNL: 'day', WOP: 'night', WPK: 'peak' }[s]] += v[3]; b.solarOpen += v[0]; b.solarClose += v[1]; sol++; }
    }
  }
  b.fixed = amt(/Fixed Charge\[FC\]/); b.energy = amt(/Energy Charge\[EC\]/); b.fuel = amt(/\[FSM\]/);
  b.duty = amt(/\[ED\]/); b.rent = amt(/Meter Rent/); b.total = amt(/^Total Amt/);
  const bc = all.find(o => /^Billed Consumption$/.test(o.s.trim())), bu = bc && right(bc)[0];
  const sum = o => o.day + o.peak + o.night;
  b.billed = bu ? +bu.s.replace(/[^\d.]/g, '') : Math.max(0, sum(b.imp) - sum(b.exp));
  const cap = /([\d.]+)/.exec(next(/^Plant Capacity$/)); b.kw = cap ? +cap[1] : 0; b.connected = iso(next(/^Grid Connected On$/));

  const missing = [];
  if (!/^\d{8,}$/.test(b.bill)) missing.push('bill number');
  if (!b.date || !b.period) missing.push('bill date');
  if (!b.start || !b.end) missing.push('reading dates');
  if (!meter) missing.push('meter readings');
  if (!sol) missing.push('solar generation');
  if (!b.total) missing.push('bill total');
  if (missing.length) throw new Error('Could not read the ' + missing.join(', ') + '. Nothing was saved.');
  return b;
}

/* ---- what one bill would have cost without solar ---- */
function work(b) {
  const sum = o => o.day + o.peak + o.night, m = b.months || 1, use = {};
  for (const k of ['day', 'peak', 'night']) use[k] = Math.max(0, b.imp[k] - b.exp[k] + b.gen[k]);
  const used = sum(use), gen = sum(b.gen), per = used / m;
  let e = energy(per, b.end) * m;
  const tod = per > 250 && b.end >= TOD_FROM;
  if (tod) e = e / used * (use.day * TOD.day + use.peak * TOD.peak + use.night * TOD.night);
  const fuel = b.billed > 0 ? b.fuel / b.billed * used : 0;
  const without = e * (1 + DUTY) + fuel + b.fixed + b.rent;
  const expected = energy(b.billed / m, b.end) * m;
  return { use, used, gen, sent: sum(b.exp), bought: sum(b.imp), direct: Math.max(0, gen - sum(b.exp)), without, saved: without - b.total, tod,
    ratesOk: b.billed / m > 250 || Math.abs(expected - b.energy) < Math.max(2, b.energy * 0.02) };
}

/* ---- months with no bill, estimated from the solar meter's running total ---- */
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
function estimate(bills, avgUse) {
  if (!bills.length) return [];
  const s = [...bills].sort((a, b) => a.end < b.end ? -1 : 1), out = [];
  const span = (from, to, units) => {
    const n = Math.max(1, Math.round(days(from, to) / 30.44)), g = Math.max(0, units) / n;
    for (let i = 0; i < n; i++) {
      const d = new Date(Date.parse(from) + (i + 0.5) * days(from, to) / n * 864e5).toISOString().slice(0, 10);
      const saved = (energy(avgUse, d) - energy(Math.max(0, avgUse - g), d)) * (1 + DUTY) + Math.max(0, g - avgUse) * SURPLUS;
      out.push({ period: d.slice(0, 7), gen: g, saved });
    }
  };
  if (s[0].connected && days(s[0].connected, s[0].start) > 10) span(s[0].connected, s[0].start, s[0].solarOpen);
  for (let i = 1; i < s.length; i++) if (days(s[i - 1].end, s[i].start) > 10) span(s[i - 1].end, s[i].start, s[i].solarOpen - s[i - 1].solarClose);
  return out;
}
if (typeof module !== 'undefined') module.exports = { energy, parseBill, work, estimate, TARIFF };
