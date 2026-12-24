/* Trip planner: days, stops, county-line crossings and routes. app.js starts it once the map is ready. */
window.Planner = function (ctx) {
"use strict";
const C = window.Core, $ = id => document.getElementById(id), { map, feats, match, label, esc, num, plural } = ctx;
const COLORS = ["#1d4fb8", "#0e7490", "#b45309", "#9d174d", "#4d5a68"];
const ROADS = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/";
const byId = new Map(feats.map(f => [f.id, f]));
let days = [], active = 0, busy = false, seq = 1;
const say = m => { $("routeMsg").textContent = m || ""; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const lineSvg = L.svg();

/* ---------- Saved on this device only ---------- */
const KEY = "county-map-trip";
function save() { try { localStorage.setItem(KEY, JSON.stringify(days.map(({ title, start, end, items }) => ({ title, start, end, items })))); } catch (e) { /* private window */ } }
function newDay(title) { return { id: seq++, title: title || "", start: null, end: null, items: [], bad: [], route: null, marks: [] }; }
try {
  for (const d of JSON.parse(localStorage.getItem(KEY)) || [])
    days.push({ ...newDay(d.title), start: d.start, end: d.end, items: d.items.filter(i => !i.county || byId.has(i.county)) });
} catch (e) { days = []; }
if (!days.length) days.push(newDay());

const colour = d => COLORS[days.indexOf(d) % COLORS.length];
const dayName = (d, i) => d.title || "Day " + (i + 1);
const isEmpty = d => !d.start && !d.end && !d.items.length;
const pointsOf = d => [d.start, ...d.items.filter(i => !i.county), d.end].filter(Boolean);
const lnglat = p => [p.lng, p.lat];

/* ---------- Services ---------- */
let last = {};
async function polite(host, ms) { const gap = (last[host] || 0) + ms - Date.now(); last[host] = Date.now() + Math.max(0, gap); if (gap > 0) await wait(gap); }
async function osrm(kind, pts, opts) {
  await polite("osrm", 1100); // the public server allows 1 request a second
  const r = await fetch("https://router.project-osrm.org/" + kind + "/v1/driving/" + pts.map(p => p[0].toFixed(6) + "," + p[1].toFixed(6)).join(";") + "?" + opts, { signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  if (j.code === "NoRoute" || j.code === "NoSegment") throw new Error("No driving route connects those points.");
  if (j.code !== "Ok") throw new Error("The free route server is not answering. Wait a minute and try again.");
  return j;
}
async function place(q) {
  await polite("nominatim", 1100);
  const r = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=us&q=" + encodeURIComponent(q), { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("Place search is not answering. Click the map instead.");
  const [hit] = await r.json();
  if (!hit) throw new Error("No match for \"" + q + "\". Try adding the state, or click the map.");
  return { lat: +hit.lat, lng: +hit.lon, name: hit.display_name.split(", ").slice(0, 3).join(", ") };
}
// Named roads that touch the given border runs. rank: 0 highway, 1 farm or state route, 3 local road.
async function roadsTouching(runs) {
  if (!runs.length) return [];
  const geometry = JSON.stringify({ paths: runs.map(r => r.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)])), spatialReference: { wkid: 4326 } });
  const got = await Promise.all([[2, "1=1"], [6, "1=1"], [8, "MTFCC='S1400' AND NAME IS NOT NULL"]].map(async ([layer, where]) => {
    const r = await fetch(ROADS + layer + "/query", { method: "POST", signal: AbortSignal.timeout(45000), body: new URLSearchParams({
      geometry, geometryType: "esriGeometryPolyline", inSR: "4326", outSR: "4326", spatialRel: "esriSpatialRelIntersects",
      where, outFields: "NAME", geometryPrecision: "6", maxAllowableOffset: "0.00003", f: "geojson" }) });
    const j = await r.json();
    if (!j.features) throw new Error("Census roads did not load");
    return j.features.filter(f => f.geometry).map(f => {
      const name = f.properties.NAME || "", g = f.geometry;
      return { name, rank: layer !== 8 ? 0 : /^(FM|RM|RR|State|US|Hwy|SR|Co(unty)? Hwy|Farm|Ranch)\b/i.test(name) ? 1 : 3, paths: g.type === "LineString" ? [g.coordinates] : g.coordinates };
    });
  }));
  return got.flat();
}

/* ---------- Adding things ---------- */
function drop(d) { if (d.route) { d.route.layers.forEach(l => l.remove()); d.route = null; } }
function changed(d) { drop(d); save(); render(); ctx.restyle(); }
function put(d, kind, p) {
  if (kind === "start") { d.start = p; $("addAs").value = "county"; }
  else if (kind === "end") d.end = p;
  else d.items.push(p);
  changed(d);
}
const where = (lat, lng) => { const f = C.at(feats, lng, lat); return f ? "Point in " + label(f) : "Point " + lat.toFixed(3) + ", " + lng.toFixed(3); };

async function snapped(lat, lng) {
  const near = feats.filter(f => C.near(f, lng, lat, 0.12));
  await ctx.needDetail(near);
  const f = C.at(near, lng, lat);
  if (!f) return null;
  let r = 4, runs = [];
  while (!runs.length && r < 70) { runs = C.borderRuns(f, p => C.miles(p, [lng, lat]) < r); r *= 1.8; }
  if (!runs.length) return null;
  let spots = [];
  try { spots = C.roadsAtLine(runs, await roadsTouching(runs)); } catch (e) { console.warn(e); }
  if (!spots.length) spots = runs.flat().map(p => ({ p, name: "", rank: 0 }));
  const cost = s => C.miles(s.p, [lng, lat]) + s.rank * 0.15;
  const s = spots.reduce((a, b) => cost(a) <= cost(b) ? a : b);
  const both = feats.filter(g => C.near(g, s.p[0], s.p[1], 0.0008)).map(g => g.n);
  return { lat: s.p[1], lng: s.p[0], name: "Line: " + both.join(" / ") + (s.name ? " at " + s.name : "") };
}
async function pointAt(lat, lng) {
  if ($("snap").checked) {
    say("Looking for a road on the county line…");
    try { const s = await snapped(lat, lng); say(""); if (s) return s; say("No county line found near there, so the point was left where you put it."); }
    catch (e) { console.warn(e); say("The Census server is not answering, so the point was not snapped."); }
  }
  return { lat, lng, name: where(lat, lng) };
}
async function working(fn) {
  if (busy) return;
  busy = true; $("route").setAttribute("aria-busy", "true");
  try { await fn(); } catch (e) { console.warn(e); say(e.name === "TimeoutError" || e instanceof TypeError ? "A map service is not answering. Wait a minute and try again." : e.message); }
  busy = false; $("route").removeAttribute("aria-busy"); render();
}
map.on("click", e => {
  if (!ctx.tabOpen() || busy) return;
  const d = days[active], kind = $("addAs").value, p = e.latlng;
  if (kind === "county") {
    const f = C.at(feats, p.lng, p.lat);
    if (f) { d.items.push({ county: f.id }); changed(d); }
    return;
  }
  working(async () => put(d, kind, await pointAt(p.lat, p.lng)));
});
$("addText").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("addForm").requestSubmit(); } };
$("addForm").onsubmit = e => {
  e.preventDefault();
  const text = $("addText").value.trim(); if (!text || busy) return;
  const plan = C.parsePlan(text, match);
  if (plan.length) {
    plan.forEach(p => {
      let d = days[active];
      if (p.title || plan.length > 1) {
        if (d.items.length || d.end || d.title) { d = newDay(); d.start = days[days.length - 1].end; days.push(d); active = days.length - 1; }
        d.title = p.title;
      }
      drop(d);
      d.items.push(...p.counties.map(f => ({ county: f.id }))); d.bad = p.bad;
    });
    $("addText").value = ""; say(plan.length > 1 ? plan.length + " days added." : "");
    changed(days[active]); showCounties(days[active]);
    return;
  }
  const d = days[active], kind = $("addAs").value;
  if (kind === "county") {
    const m = /^(.+?),?\s+([A-Za-z]{2})$/.exec(text), f = m && match(m[2].toUpperCase(), m[1]);
    if (!f) { say("Write a county as \"Milam, TX\" or \"TX:Milam, Bell\". To add a town, choose Start, Stop or End."); return; }
    d.items.push({ county: f.id }); $("addText").value = ""; say(""); changed(d);
    return;
  }
  working(async () => {
    say("Looking up " + text + "…");
    const p = await place(text); say("");
    put(d, kind, $("snap").checked ? { ...await pointAt(p.lat, p.lng) } : p);
    $("addText").value = ""; if (!map.getBounds().contains([p.lat, p.lng])) map.panTo([p.lat, p.lng]);
  });
};
function showCounties(d) {
  const g = L.latLngBounds([]);
  for (const i of d.items) if (i.county) { const b = byId.get(i.county).bbox; g.extend([[b[1], b[0]], [b[3], b[2]]]); }
  for (const p of pointsOf(d)) g.extend([p.lat, p.lng]);
  if (g.isValid()) map.fitBounds(g, { padding: [30, 30] });
}

/* ---------- Plotting a day ---------- */
async function plot(d) {
  drop(d); ctx.restyle();
  const seqn = [...(d.start ? [d.start] : []), ...d.items, ...(d.end ? [d.end] : [])];
  if (seqn.length > 45) throw new Error("That is too much for one day on the free route server. Split it into days of 45 counties or fewer.");
  const cs = seqn.filter(i => i.county).map(i => byId.get(i.county));
  let rough = false;
  if (cs.length) {
    say("Loading county lines…");
    try { await ctx.needDetail(cs); } catch (e) { console.warn(e); rough = true; }
  }
  // One layer of candidate points per stop, and per line between two neighbouring counties.
  const layers = [], borders = [];
  let covered = false;
  await wait(0);
  seqn.forEach((it, i) => {
    if (!it.county) { layers.push([{ p: lnglat(it), name: it.name, rank: 0, fixed: true }]); covered = false; return; }
    const f = byId.get(it.county), nx = seqn[i + 1], g = nx && nx.county && nx.county !== it.county ? byId.get(nx.county) : null;
    const runs = g ? C.sharedBorder(f, g) : [];
    if (runs.length) { const b = { runs, at: layers.length }; borders.push(b); layers.push([]); covered = true; return; }
    if (!covered) layers.push(inside(f));
    covered = false;
  });
  if (layers.length < 2) throw new Error("Add a start, or more counties, so there is somewhere to drive to.");
  if (borders.length) {
    say("Finding roads that cross the county lines…");
    let roads = [];
    try { roads = await roadsTouching(borders.flatMap(b => b.runs)); } catch (e) { console.warn(e); rough = true; }
    for (const b of borders) {
      let c = C.roadsAtLine(b.runs, roads);
      if (!c.length) { const all = b.runs.flat(), step = Math.max(1, Math.floor(all.length / 8)); c = all.filter((_, i) => i % step === step >> 1 || all.length < 8).map(p => ({ p, name: "", rank: 2 })); }
      for (const x of c) x.line = true;
      layers[b.at] = c;
    }
  }
  say("Working out the best crossings…");
  const short = C.shortlist(layers, Math.max(2, Math.min(12, Math.floor(98 / layers.length))));
  let pick = C.bestPath(short, (a, b) => C.miles(a.p, b.p) / 40 + C.clip(a, b)).pick;
  if (borders.length) try {
    const flat = short.flat(); flat.forEach((c, i) => { c.i = i; });
    const t = await osrm("table", flat.map(c => c.p), "annotations=duration");
    // Drop candidates whose nearest routable road is somewhere else.
    const ok = short.map(L => { const k = L.filter(c => c.fixed || t.sources[c.i].distance < 60); return k.length ? k : L; });
    const best = C.bestPath(ok, (a, b) => { const v = t.durations[a.i][b.i]; return v == null ? Infinity : v / 3600 + C.clip(a, b); });
    if (best) pick = best.pick;
  } catch (e) { console.warn(e); }
  say("Finding the route…");
  const via = pick.filter((c, i) => !i || c.fixed || C.miles(c.p, pick[i - 1].p) > 0.02);
  if (via.length < 2) throw new Error("Those counties meet at one point. Add a start or an end.");
  const j = await osrm("route", via.map(c => c.p), "overview=full&geometries=geojson&steps=true&continue_straight=false");
  const R = j.routes[0], line = R.geometry.coordinates.map(([x, y]) => [x > 0 ? x - 360 : x, y]);

  // Fetch full-detail lines for every county the route may touch, then work out the order.
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of line) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y); }
  const thin = line.filter((_, i) => i % 5 === 0 || i === line.length - 1);
  const pool = feats.filter(f => f.bbox[0] <= bb[2] && f.bbox[2] >= bb[0] && f.bbox[1] <= bb[3] && f.bbox[3] >= bb[1] && thin.some(([x, y]) => x > f.bbox[0] - .02 && x < f.bbox[2] + .02 && y > f.bbox[1] - .02 && y < f.bbox[3] + .02));
  say("Checking county lines along the route…");
  if (pool.length > 160) rough = true; else try { await ctx.needDetail(pool); } catch (e) { console.warn(e); rough = true; }
  await wait(0);
  const planned = new Set(d.items.filter(i => i.county).map(i => i.county));
  const visits = C.visits(line, pool, planned);
  const total = visits.reduce((a, v) => Math.max(a, v.from + v.mi), 0) || 1;
  const steps = []; let m = 0;
  for (const leg of R.legs) for (const s of leg.steps) { steps.push([m, (s.ref || s.name || "").split(";")[0].trim()]); m += s.distance; }
  const roadAt = mile => { const x = mile / total * m; let n = ""; for (const [a, name] of steps) { if (a > x + 30) break; n = name; } return n; };
  visits.forEach((v, i) => { v.road = i ? roadAt(v.from) : ""; });
  const seen = new Set(visits.map(v => v.f.id));
  const touched = [...planned].filter(id => !seen.has(id)).map(id => byId.get(id));
  const c = colour(d), layersOut = [L.polyline(line.map(p => [p[1], p[0]]), { renderer: lineSvg, interactive: false, color: c, weight: 4, opacity: 0.9 }).addTo(map)];
  visits.forEach((v, i) => {
    if (!i) return;
    layersOut.push(L.circleMarker([v.at[1], v.at[0]], { renderer: lineSvg, radius: 5, color: c, weight: 2, fillColor: "#fff", fillOpacity: 1, bubblingMouseEvents: false })
      .bindTooltip(esc(visits[i - 1].f.n + " / " + v.f.n + " line" + (v.road ? " at " + v.road : ""))).addTo(map));
  });
  d.route = { layers: layersOut, visits, miles: R.distance / 1609.344, hours: R.duration / 3600, rough, bounds: layersOut[0].getBounds(),
    onLine: touched.filter(f => thin.concat(via.map(v => v.p)).some(([x, y]) => C.near(f, x, y, 0.0015))), };
  d.route.missed = touched.filter(f => !d.route.onLine.includes(f));
  say(""); ctx.restyle(); map.fitBounds(d.route.bounds, { padding: [30, 30] });
}
// A few well spread points inside a county that has no neighbour in the plan.
function inside(f) {
  const out = [], [a, b, c, e] = f.bbox;
  for (const i of [.5, .3, .7]) for (const k of [.5, .3, .7]) { const p = [a + (c - a) * i, b + (e - b) * k]; if (C.inPolys(f.polys, p[0], p[1])) out.push({ p, name: "", rank: 0, fixed: true }); }
  if (!out.length) out.push({ p: f.polys.reduce((x, y) => x[0].length > y[0].length ? x : y)[0][0], name: "", rank: 0, fixed: true });
  return out;
}

/* ---------- Panel ---------- */
const time = h => { const t = Math.round(h * 60); return (t >= 60 ? Math.floor(t / 60) + " h " : "") + t % 60 + " min"; };
function summary(d) {
  if (d.route) {
    const ids = [...new Set(d.route.visits.map(v => v.f).concat(d.route.onLine))].filter(f => !f.ic), has = ctx.hasNeeds(), n = k => ids.filter(f => ctx.needOf(f)[k]).length;
    return num(Math.round(d.route.miles)) + " miles, " + time(d.route.hours) + ", " + plural(ids.length, "county", "counties") + (has.work ? ", " + n("work") + " to work" : "") + (has.xmit ? ", " + n("xmit") + " to transmit" : "");
  }
  const n = d.items.filter(i => i.county).length;
  return isEmpty(d) ? "Nothing added yet" : (n ? plural(n, "county", "counties") : plural(pointsOf(d).length, "point", "points")) + ", not plotted";
}
function row(tag, text, act, i, up) {
  return `<li><span><em>${tag}</em> ${esc(text)}</span>${up ? `<button data-act="up" data-i="${i}" aria-label="Move ${esc(text)} up">&uarr;</button>` : ""}<button data-act="${act}" data-i="${i}" aria-label="Remove ${esc(text)}">&times;</button></li>`;
}
function trip(d) {
  const r = d.route; let h = "";
  if (r.missed.length) h += `<p class="warn">The route does not reach ${esc(r.missed.map(label).join(", "))}. Add a stop there.</p>`;
  const firstC = !d.start && d.items[0] && d.items[0].county, lastC = !d.end && d.items.length && d.items[d.items.length - 1].county;
  const mid = r.onLine.filter(f => f.id !== firstC && f.id !== lastC);
  if (r.onLine.some(f => f.id === firstC)) h += `<p class="hint">Starts on the ${esc(byId.get(firstC).n)} county line. Set a start to begin inside the county.</p>`;
  if (r.onLine.some(f => f.id === lastC)) h += `<p class="hint">Ends on the ${esc(byId.get(lastC).n)} county line. Set an end to finish inside the county.</p>`;
  if (mid.length) h += `<p class="warn">The route only touches the line of ${esc(mid.map(label).join(", "))}. Add a stop inside to go further in.</p>`;
  if (r.rough) h += '<p class="warn">Full-detail county lines did not all load, so crossings may be off by a few hundred feet.</p>';
  h += '<ol class="trip">' + r.visits.map((v, i) => {
    const w = ctx.isWorked(v.f), n = ctx.needOf(v.f), key = ctx.needKey(n), need = !!key;
    const tag = v.f.ic ? " (independent city)" : n.work && n.xmit ? " (work and transmit)" : n.work ? " (to work)" : n.xmit ? " (to transmit)" : "";
    return (i ? `<li class="ln"><button data-act="zoom" data-i="${i}">Line at mile ${num(Math.round(v.from))}${v.road ? ", " + esc(v.road) : ""}</button></li>` : "") +
      `<li class="c"><i class="k ${key || (w ? (w.conf ? "conf" : "work") : ctx.listDone(v.f) && !v.f.ic ? "conf" : "")}"></i><span class="${need ? "needed" : ""}">${esc(label(v.f))}${tag}</span><span class="mi">${v.mi < 1 ? "under 1" : num(Math.round(v.mi))} mi</span></li>`;
  }).join("") + "</ol>";
  return h;
}
function render() {
  $("days").innerHTML = days.map((d, i) => {
    let h = `<section class="day" data-d="${i}"><button class="dayhead" data-act="open" aria-expanded="${i === active}"><i style="background:${colour(d)}"></i><b>${esc(dayName(d, i))}</b><small>${summary(d)}</small></button>`;
    if (i === active) {
      h += `<input class="title" data-act="title" aria-label="Day name" placeholder="Name this day" value="${esc(d.title)}"><ul class="items">`;
      if (d.start) h += row("Start", d.start.name, "nostart", 0);
      d.items.forEach((it, k) => { h += row(k + 1 + ".", it.county ? label(byId.get(it.county)) : it.name, "remove", k, k > 0); });
      if (d.end) h += row("End", d.end.name, "noend", 0);
      h += "</ul>";
      if (d.bad.length) h += `<p class="warn">Not recognized: ${esc(d.bad.join("; "))}</p>`;
      h += `<div class="row"><button class="primary" data-act="plot" ${busy || d.items.length + !!d.start + !!d.end < 2 ? "disabled" : ""}>Plot this day</button>${days.length > 1 || !isEmpty(d) ? '<button data-act="delete">Delete day</button>' : ""}</div>`;
      if (d.route) h += trip(d);
    }
    return h + "</section>";
  }).join("");
  pins();
}
function pins() {
  for (const d of days) { d.marks.forEach(m => m.remove()); d.marks = []; }
  if (!ctx.tabOpen() && days.every(isEmpty)) return;
  days.forEach((d, di) => {
    const add = (p, text, set) => {
      const mk = L.marker([p.lat, p.lng], { draggable: true, keyboard: false, icon: L.divIcon({ className: "pin", html: `<div style="background:${colour(d)};border-radius:50%">${text}</div>`, iconSize: [24, 24] }) }).bindTooltip(esc(dayName(d, di) + ": " + p.name)).addTo(map);
      mk.on("dragend", () => { const q = mk.getLatLng(); working(async () => { set(await pointAt(q.lat, q.lng)); changed(d); }); });
      d.marks.push(mk);
    };
    if (d.start) add(d.start, "S", p => { d.start = p; });
    d.items.forEach((it, k) => { if (!it.county) add(it, k + 1, p => { d.items[k] = p; }); });
    if (d.end) add(d.end, "E", p => { d.end = p; });
  });
}
$("days").onclick = e => {
  const b = e.target.closest("[data-act]"); if (!b || b.dataset.act === "title") return;
  const di = +b.closest(".day").dataset.d, d = days[di], k = +b.dataset.i, act = b.dataset.act;
  if (act === "open") { active = di; render(); ctx.restyle(); if (d.route) map.fitBounds(d.route.bounds, { padding: [30, 30] }); else showCounties(d); return; }
  if (act === "zoom") { const p = d.route.visits[k].at; map.setView([p[1], p[0]], 15); return; }
  if (busy) return;
  if (act === "plot") { working(() => plot(d)); render(); return; }
  if (act === "delete") {
    drop(d); d.marks.forEach(m => m.remove()); days.splice(di, 1); if (!days.length) days.push(newDay());
    active = Math.min(active, days.length - 1);
    for (const x of days) if (x.route) x.route.layers.forEach(l => l.setStyle({ color: colour(x) }));
    say(""); save(); render(); ctx.restyle(); return;
  }
  if (act === "nostart") d.start = null;
  if (act === "noend") d.end = null;
  if (act === "remove") d.items.splice(k, 1);
  if (act === "up") d.items.splice(k - 1, 0, d.items.splice(k, 1)[0]);
  changed(d);
};
$("days").addEventListener("change", e => { if (e.target.dataset.act === "title") { days[active].title = e.target.value.trim(); save(); render(); } });
$("addDay").onclick = () => {
  if (busy) return;
  const d = newDay(); d.start = days[days.length - 1].end; days.push(d); active = days.length - 1;
  $("addAs").value = d.start ? "county" : "start"; save(); render(); ctx.restyle();
};
render();

return {
  refresh: render,
  // Outline colour for a county in the plan: the open day first, then any plotted day.
  mark(f) {
    for (const d of [days[active], ...days]) {
      if (!d) continue;
      if (d.items.some(i => i.county === f.id) || (d.route && d.route.visits.some(v => v.f === f))) return !d.route && d !== days[active] ? null : colour(d);
    }
    return null;
  }
};
};
