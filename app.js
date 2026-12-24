(async function () {
"use strict";
const $ = id => document.getElementById(id), C = window.Core;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = n => n.toLocaleString("en-US");
const plural = (n, one, many) => num(n) + " " + (n === 1 ? one : many);
const showError = m => { $("error").textContent = m || ""; $("error").hidden = !m; };

/* ---------- Map ---------- */
const HOME = [[24.5, -125], [49.5, -66.5]];
const map = L.map("map", { minZoom: 2, maxZoom: 17, zoomSnap: 0.5, renderer: L.canvas({ padding: 0.4 }) }).fitBounds(HOME);
const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
}).addTo(map);
$("streets").onchange = e => e.target.checked ? tiles.addTo(map) : tiles.remove();
const jump = L.control({ position: "topright" });
jump.onAdd = () => {
  const d = L.DomUtil.create("div", "leaflet-bar");
  L.DomEvent.disableClickPropagation(d);
  for (const [t, name, b] of [["48", "Lower 48", HOME], ["AK", "Alaska", [[51, -188], [71.5, -130]]], ["HI", "Hawaii", [[18.8, -160.4], [22.3, -154.7]]]]) {
    const a = L.DomUtil.create("a", "", d);
    a.href = "#"; a.textContent = t; a.title = name; a.setAttribute("aria-label", name); a.setAttribute("role", "button");
    a.onclick = e => { e.preventDefault(); map.fitBounds(b); };
  }
  return d;
};
jump.addTo(map);

let feats = [], states = null;
try {
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + " (" + r.status + ")"); return r.json(); };
  const [topo, ak] = await Promise.all([get("data/counties.json?v=2"), get("data/alaska-jd.geojson")]);
  feats = topojson.feature(topo, topo.objects.counties).features
    .map(f => ({ id: f.id, s: f.properties.s, n: f.properties.n, ic: f.properties.ic, geometry: C.wrapWest(f.geometry) }));
  feats.push(...alaskaFeatures(ak));
  states = topojson.mesh(topo, topo.objects.states);
} catch (e) {
  console.error(e);
  showError(location.protocol === "file:" ? "This page has to run from a web address. Open it on GitHub Pages instead of double-clicking the file." : "The map data did not load: " + e.message);
  return;
}
for (const f of feats) { f.polys = C.polysOf(f.geometry); f.bbox = C.bboxOf(f.polys); }

// Accepts any GeoJSON whose features name a judicial district (or a borough) in some property.
function alaskaFeatures(gj) {
  const by = {};
  for (const f of gj.features || []) {
    if (!f.geometry) continue;
    const props = Object.entries(f.properties || {});
    let d = 0;
    for (const [, v] of props) if (typeof v === "string" && !/^\s*\d+\s*$/.test(v) && (d = C.alaskaDistrict(v))) break;
    if (!d) for (const [k, v] of props) if (/dist|jd|jud/i.test(k) && /^\s*0?[1-4]\s*$/.test(v)) { d = Number(v); break; }
    if (d) (by[d] = by[d] || []).push(...C.polysOf(C.wrapWest(f.geometry)));
  }
  const missing = [1, 2, 3, 4].filter(d => !by[d]);
  if (missing.length) showError("Alaska boundary file: could not find district " + missing.join(", ") + ". Name each feature, for example \"First Judicial District\".");
  return [1, 2, 3, 4].map(d => ({ id: "AKJD" + d, jd: d, s: "AK", n: C.JD_NAME(d), geometry: { type: "MultiPolygon", coordinates: by[d] || [] } }));
}

const match = C.makeMatcher(feats);
const label = f => f.n + ", " + f.s;
const byState = {};
for (const f of feats) if (!f.ic) (byState[f.s] = byState[f.s] || []).push(f);
for (const s in byState) byState[s].sort((a, b) => a.jd ? a.jd - b.jd : a.n.localeCompare(b.n));
const TOTAL = feats.filter(f => !f.ic).length;

/* ---------- Colours ---------- */
let col;
const readColours = () => { const s = getComputedStyle(document.documentElement); col = {}; for (const k of ["conf", "work", "route", "muted", "ink", "nw", "nx", "nb"]) col[k] = s.getPropertyValue("--" + k).trim(); };
// Colours picked by the user, saved on this device. They apply in light and dark.
const COLOURS = "county-map-colours";
let picked = {};
try { picked = JSON.parse(localStorage.getItem(COLOURS)) || {}; } catch (e) { picked = {}; }
function applyColours() {
  for (const k of ["conf", "work", "nw", "nx", "nb"]) {
    if (/^#[0-9a-f]{6}$/i.test(picked[k] || "")) document.documentElement.style.setProperty("--" + k, picked[k]);
    else document.documentElement.style.removeProperty("--" + k);
  }
  readColours();
  for (const i of document.querySelectorAll(".sw")) i.value = col[i.dataset.k];
  $("resetColors").hidden = !Object.keys(picked).length;
}
applyColours();

let qsos = [], loaded = false, worked = new Map(), cities = new Map(), planner = null, tab = "states", openState = "";
const layerOf = new Map(), CLOSE = 10;

/* ---------- Needed-counties lists ---------- */
// lists: [{call, award, date, kind: "work" | "xmit", ids, bad, on}]
let lists = [], view = "log";
const LISTS = "county-map-lists", byId = new Map(feats.map(f => [f.id, f]));
try { lists = (JSON.parse(localStorage.getItem(LISTS)) || []).map(l => ({ ...l, ids: l.ids.filter(i => byId.has(i)) })); } catch (e) { lists = []; }
if (lists.length) view = "need";
let workIds = null, xmitIds = null; // null means no list of that kind is switched on
function readLists() {
  const of = kind => { const a = lists.filter(l => l.on && l.kind === kind); return a.length && (kind === "work" || a.some(l => l.ids.length)) ? new Set(a.flatMap(l => l.ids)) : null; };
  workIds = of("work"); xmitIds = of("xmit");
}
readLists();
const saveLists = () => { try { localStorage.setItem(LISTS, JSON.stringify(lists)); } catch (e) { /* private window */ } };
// What is still needed in a county. A work list wins over the log, because it is the award's own record.
function needOf(f) {
  if (f.ic) return { work: false, xmit: false };
  return { work: workIds ? workIds.has(f.id) : loaded && !worked.has(f.id), xmit: !!xmitIds && xmitIds.has(f.id) };
}
const listNeed = f => ({ work: !!workIds && workIds.has(f.id), xmit: !!xmitIds && xmitIds.has(f.id) });
const needKey = n => n.work && n.xmit ? "nb" : n.work ? "nw" : n.xmit ? "nx" : "";
function styleOf(f) {
  const w = worked.get(f.id), close = map.getZoom() >= CLOSE, mark = planner && planner.mark(f);
  const s = { color: col.muted, weight: close ? 1.6 : 0.6, opacity: close ? 0.95 : 0.7, fillColor: col.muted, fillOpacity: 0.03, dashArray: null };
  if (f.ic) { s.fillOpacity = cities.has(f.id) ? 0.45 : 0.15; s.dashArray = "2 2"; }
  else if (view === "need") { const k = needKey(listNeed(f)); if (k || workIds) { s.fillColor = k ? col[k] : col.conf; s.fillOpacity = close ? 0.3 : 0.55; } }
  else if (loaded) { s.fillColor = w ? (w.conf ? col.conf : col.work) : col.nw; s.fillOpacity = close ? 0.3 : 0.55; }
  if (mark) {
    s.color = mark; s.weight = 2.5; s.opacity = 1; s.dashArray = null;
    if (s.fillOpacity < 0.05) { s.fillColor = mark; s.fillOpacity = 0.14; }
  }
  return s;
}
const ringsOf = f => f.polys.map(p => p.map(r => r.map(c => [c[1], c[0]])));
for (const f of feats) {
  const l = L.polygon(ringsOf(f), { ...styleOf(f), smoothFactor: 0.6 }).addTo(map);
  l.bindTooltip(label(f), { sticky: true });
  l.on("click", e => { if (tab !== "route") L.popup().setLatLng(e.latlng).setContent(popup(f)).openOn(map); });
  layerOf.set(f.id, l);
}
const stateLayer = L.geoJSON(C_mesh(states), { interactive: false, style: () => ({ color: col.ink, weight: 1.3, opacity: 0.6 }) }).addTo(map);
function C_mesh(m) { return { type: "MultiLineString", coordinates: m.coordinates.map(l => l.map(([x, y]) => [x > 0 ? x - 360 : x, y])) }; }
const restyle = () => { for (const f of feats) layerOf.get(f.id).setStyle(styleOf(f)); for (const f of feats) if (planner && planner.mark(f)) layerOf.get(f.id).bringToFront(); };
matchMedia("(prefers-color-scheme:dark)").addEventListener("change", () => { applyColours(); restyle(); stateLayer.resetStyle(); });

/* ---------- Full-detail county lines, fetched from the Census Bureau when needed ---------- */
const TIGER = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/82/query";
const pending = new Map();
async function needDetail(list) {
  const want = list.filter(f => !f.jd && !f.fine && !pending.has(f.id)), jobs = [];
  for (let i = 0; i < want.length; i += 20) {
    const part = want.slice(i, i + 20);
    const job = (async () => {
      const r = await fetch(TIGER, { method: "POST", signal: AbortSignal.timeout(45000), body: new URLSearchParams({
        where: "GEOID IN (" + part.map(f => "'" + f.id + "'").join(",") + ")", outFields: "GEOID", outSR: "4326",
        geometryPrecision: "6", maxAllowableOffset: "0.00003", returnGeometry: "true", f: "geojson" }) });
      const j = await r.json();
      if (!j.features) throw new Error("Census county lines did not load");
      for (const g of j.features) {
        const f = part.find(x => x.id === g.properties.GEOID); if (!f || !g.geometry) continue;
        f.polys = C.polysOf(C.wrapWest(g.geometry)); f.bbox = C.bboxOf(f.polys); f.fine = true;
        layerOf.get(f.id).setLatLngs(ringsOf(f));
      }
    })();
    for (const f of part) pending.set(f.id, job);
    job.catch(() => {}).then(() => { for (const f of part) pending.delete(f.id); });
    jobs.push(job);
  }
  await Promise.all([...jobs, ...new Set(list.map(f => pending.get(f.id)).filter(Boolean))]);
}
let wasClose = false;
function viewChanged() {
  const close = map.getZoom() >= CLOSE;
  if (close !== wasClose) { wasClose = close; restyle(); if (close) stateLayer.remove(); else stateLayer.addTo(map); }
  if (!close) return;
  const b = map.getBounds(), w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth();
  needDetail(feats.filter(f => f.bbox[0] < e && f.bbox[2] > w && f.bbox[1] < n && f.bbox[3] > s)).catch(err => console.warn(err));
}
let viewTimer; map.on("moveend zoomend", () => { clearTimeout(viewTimer); viewTimer = setTimeout(viewChanged, 250); });

const date = d => /^\d{8}$/.test(d || "") ? d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6) : "";
function popup(f) {
  const w = f.ic ? cities.get(f.id) : worked.get(f.id);
  let h = "<b>" + esc(label(f)) + "</b><br>";
  if (f.ic) h += "Independent city. CQ lets it count once for: " + esc(C.CITY_COUNTIES[f.s + "|" + f.n] || "a bordering county");
  else {
    if (!loaded && !lists.length) return h + "Open a log or a needed-counties file to see its status";
    for (const [kind, text] of [["work", "Need to work"], ["xmit", "Need to transmit from"]]) {
      const a = lists.filter(l => l.on && l.kind === kind && l.ids.includes(f.id)).map(l => l.award);
      if (a.length) h += text + ": " + esc(a.join(", ")) + "<br>";
    }
    if (lists.some(l => l.on) && !needKey(listNeed(f))) h += workIds ? "Already worked, by your lists<br>" : "Not on the lists switched on<br>";
    if (loaded) h += "In your log: " + (w ? (w.conf ? "confirmed" : "worked, not confirmed") : "not worked");
  }
  if (w) {
    h += "<ul>" + w.q.slice(0, 8).map(r => "<li>" + esc([r.CALL || "?", date(r.QSO_DATE), r.BAND || "", r.SUBMODE || r.MODE || ""].filter(Boolean).join("  ")) + "</li>").join("") + "</ul>";
    if (w.q.length > 8) h += "and " + num(w.q.length - 8) + " more";
  }
  return h;
}

/* ---------- Log ---------- */
async function openFiles(files) {
  files = [...files]; if (!files.length) return;
  showError("");
  $("fileMsg").textContent = "Reading…";
  const recs = [], logs = [], unread = [], added = [];
  try {
    for (const file of files) {
      const buf = await file.arrayBuffer(), b = new Uint8Array(buf);
      const text = new TextDecoder(b[0] === 0xFF && b[1] === 0xFE ? "utf-16le" : "windows-1252").decode(buf);
      const list = /<(?:eor|eoh|call:\d+)/i.test(text) ? null : C.parseNeeded(text, file.name, match);
      if (list) { added.push(list); continue; }
      const r = C.parseAdif(text);
      if (r.length) { logs.push(file); for (const x of r) recs.push(x); } else unread.push(file.name);
    }
  } catch (e) { showError("Could not read that file: " + e.message); $("fileMsg").textContent = logName; return; }
  const problems = [];
  if (unread.length) problems.push("Nothing readable in " + unread.join(", ") + ". Use an ADIF log (.adi) or a RoadRunner needed-counties file (.txt).");
  // With several copies of one award, keep the newest.
  const newest = new Map();
  for (const l of added) { const k = l.call + "|" + l.award, o = newest.get(k); if (!o || l.date >= o.date) newest.set(k, l); }
  const fresh = [...newest.values()], firstWork = !lists.some(l => l.on && l.kind === "work");
  const works = fresh.filter(l => l.kind === "work"), main = works.find(l => /^USA\s*-\s*CA$/i.test(l.award)) || works[0];
  for (const l of fresh) {
    if (!l.ids.length) problems.push("The " + l.award + " file has no counties in it.");
    // Opening many awards at once ticks only the main one, or nearly every county would show as needed.
    l.on = l.kind === "xmit" || works.length === 1 || (firstWork && l === main);
    const old = lists.findIndex(x => x.award === l.award && x.call === l.call);
    if (old >= 0) { l.kind = lists[old].kind; l.on = lists[old].on; lists[old] = l; } else lists.push(l);
  }
  lists.sort((x, y) => (x.kind < y.kind ? 1 : x.kind > y.kind ? -1 : 0) || /^USA/i.test(y.award) - /^USA/i.test(x.award) || x.award.localeCompare(y.award, "en", { numeric: true }));
  showError(problems.join(" "));
  $("fileMsg").textContent = logName;
  if (added.length) { view = "need"; saveLists(); listsChanged(); }
  if (!recs.length) return;
  if (!added.length) view = "log";
  files = logs;
  qsos = recs.map(r => ({ r, c: C.recCounties(r), band: (r.BAND || "").toLowerCase(), mode: C.modeGroup(r), sat: C.isSat(r), conf: C.isConf(r) }));
  loaded = true;
  $("fileBtn").textContent = "Open another log or list";
  $("fileMsg").textContent = logName = files.map(f => f.name).join(", ") + ": " + plural(recs.length, "contact", "contacts");
  const bands = [...new Set(qsos.map(q => q.band).filter(Boolean))].sort((a, b) => metres(b) - metres(a));
  $("fBand").innerHTML = '<option value="">All</option>' + bands.map(b => "<option>" + esc(b) + "</option>").join("");
  $("fMode").value = ""; $("fSat").value = "no";
  $("satWrap").hidden = !qsos.some(q => q.sat);
  tally();
}
let logName = $("fileMsg").textContent;

function showView() {
  if (view === "need" && !lists.length) view = "log";
  if (view === "log" && !loaded && lists.length) view = "need";
  $("view").value = view;
  $("viewWrap").hidden = !(loaded && lists.length);
  $("score").hidden = view !== "log" || !loaded;
  $("needScore").hidden = view !== "need";
  let w = 0, x = 0, both = 0;
  for (const f of feats) if (!f.ic) { const n = listNeed(f); if (n.work) w++; if (n.xmit) x++; if (n.work && n.xmit) both++; }
  $("lNeed").textContent = num(w + x - both); $("lWork").textContent = num(w); $("lXmit").textContent = num(x); $("lBoth").textContent = num(both);
  $("lDone").textContent = num(TOTAL - w); $("doneKey").hidden = !workIds;
}
function renderLists() {
  $("lists").hidden = !lists.length;
  $("lists").innerHTML = lists.map((l, i) => `<div class="list"><label><input type="checkbox" data-i="${i}" ${l.on ? "checked" : ""}> <b>${esc(l.award)}</b><small>${l.ids.length ? num(l.ids.length) : "none"}${l.date ? " as of " + esc(l.date) : ""}</small></label>` +
    `<select data-i="${i}" aria-label="Use ${esc(l.award)} for"><option value="work" ${l.kind === "work" ? "selected" : ""}>To work</option><option value="xmit" ${l.kind === "xmit" ? "selected" : ""}>To transmit</option></select><button data-i="${i}" aria-label="Remove ${esc(l.award)}">&times;</button></div>`).join("");
}
function listsChanged() { readLists(); renderLists(); showView(); map.closePopup(); renderStates(); renderCheck(); planner.refresh(); restyle(); }
$("lists").onchange = e => {
  const l = lists[e.target.dataset.i]; if (!l) return;
  if (e.target.type === "checkbox") l.on = e.target.checked; else l.kind = e.target.value;
  view = "need"; saveLists(); listsChanged();
};
$("lists").onclick = e => { const b = e.target.closest("button"); if (!b) return; lists.splice(+b.dataset.i, 1); saveLists(); listsChanged(); };
$("view").onchange = e => { view = e.target.value; showView(); renderStates(); restyle(); };
const metres = b => { const n = parseFloat(b) || 0; return /mm$/.test(b) ? n / 1000 : /cm$/.test(b) ? n / 100 : n; };

let bad = new Map(), noCounty = 0;
function tally() {
  worked = new Map(); cities = new Map(); bad = new Map(); noCounty = 0;
  const band = $("fBand").value, mode = $("fMode").value, sat = $("fSat").value;
  for (const q of qsos) {
    if (band && q.band !== band || mode && q.mode !== mode || sat === "no" && q.sat || sat === "only" && !q.sat) continue;
    const us = C.isUSCall(q.r.CALL);
    if (us && !q.c.length && [6, 110, 291].includes(Number(q.r.DXCC))) noCounty++;
    for (const [s, name] of q.c) {
      const f = s ? match(s, name) : null;
      if (!us && (!f || f.ic)) continue; // only US call signs go to the "To check" tab
      if (!f) { const k = (s || "?") + ", " + name; (bad.get(k) || bad.set(k, []).get(k)).push(q.r.CALL || "?"); continue; }
      const m = f.ic ? cities : worked;
      const w = m.get(f.id) || m.set(f.id, { f, q: [], conf: false }).get(f.id);
      w.q.push(q.r); w.conf = w.conf || q.conf;
    }
  }
  const conf = [...worked.values()].filter(w => w.conf).length;
  $("nWorked").textContent = num(worked.size); $("nConf").textContent = num(conf);
  $("nUnconf").textContent = num(worked.size - conf); $("nNeed").textContent = num(TOTAL - worked.size);
  $("barConf").style.width = 100 * conf / TOTAL + "%"; $("barWork").style.width = 100 * (worked.size - conf) / TOTAL + "%";
  $("checkN").textContent = bad.size + cities.size || "";
  map.closePopup();
  showView(); renderStates(); renderCheck(); planner.refresh(); restyle();
}
let paint = 0;
document.addEventListener("input", e => {
  if (!e.target.matches(".sw")) return;
  picked[e.target.dataset.k] = e.target.value;
  applyColours(); cancelAnimationFrame(paint); paint = requestAnimationFrame(restyle);
  try { localStorage.setItem(COLOURS, JSON.stringify(picked)); } catch (err) { /* private window */ }
});
$("resetColors").onclick = () => { picked = {}; try { localStorage.removeItem(COLOURS); } catch (e) { /* private window */ } applyColours(); restyle(); };
for (const id of ["fBand", "fMode", "fSat"]) $(id).onchange = tally;
$("file").onchange = e => { openFiles(e.target.files).then(() => { e.target.value = ""; }); };
addEventListener("dragover", e => { e.preventDefault(); document.body.classList.add("drag"); });
addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("drag"); });
addEventListener("drop", e => { e.preventDefault(); document.body.classList.remove("drag"); openFiles(e.dataTransfer.files); });

/* ---------- States tab ---------- */
function renderStates() {
  $("states").innerHTML = Object.keys(byState).sort((a, b) => C.STATES[a].localeCompare(C.STATES[b])).map(s => {
    const all = byState[s];
    if (view === "need") {
      const by = { nw: [], nb: [], nx: [] };
      for (const f of all) { const k = needKey(listNeed(f)); if (k) by[k].push(f); }
      const n = by.nw.length + by.nb.length + by.nx.length, bar = k => `<i class="${k}" style="width:${100 * by[k].length / all.length}%"></i>`;
      let h = `<button class="st" data-s="${s}" aria-expanded="${s === openState}"><span>${C.STATES[s]}</span><span class="bar">${bar("nw")}${bar("nb")}${bar("nx")}${workIds ? '<i class="c rest"></i>' : ""}</span><span>${n} of ${all.length}</span></button>`;
      if (s === openState) {
        const names = kind => all.filter(f => listNeed(f)[kind]).map(f => esc(f.n)).join(", ");
        h += '<p class="needlist">' + (n ? [["work", "To work"], ["xmit", "To transmit from"]].filter(([k]) => names(k)).map(([k, t]) => "<b>" + t + ":</b> " + names(k)).join("<br>") : "Nothing needed") + "</p>";
      }
      return h;
    }
    const w = all.filter(f => worked.has(f.id)), c = w.filter(f => worked.get(f.id).conf).length;
    let h = `<button class="st" data-s="${s}" aria-expanded="${s === openState}"><span>${C.STATES[s]}</span><span class="bar"><i class="c" style="width:${100 * c / all.length}%"></i><i class="w" style="width:${100 * (w.length - c) / all.length}%"></i>${loaded ? '<i class="nw rest"></i>' : ""}</span><span>${w.length} / ${all.length}</span></button>`;
    if (s === openState) {
      const need = all.filter(f => !worked.has(f.id));
      h += '<p class="needlist">' + (need.length ? (loaded ? "Needed: " : "") + need.map(f => esc(f.n)).join(", ") : "All worked") + "</p>";
    }
    return h;
  }).join("");
}
$("states").onclick = e => {
  const b = e.target.closest(".st"); if (!b) return;
  const s = b.dataset.s;
  openState = openState === s ? "" : s;
  renderStates();
  $("states").querySelector(`[data-s="${s}"]`).focus();
  if (openState) {
    const g = L.latLngBounds([]);
    for (const f of byState[s]) if (f.polys.length) g.extend([[f.bbox[1], f.bbox[0]], [f.bbox[3], f.bbox[2]]]);
    if (g.isValid()) map.fitBounds(g, { padding: [20, 20] });
  }
};

/* ---------- To check tab ---------- */
function renderCheck() {
  const box = $("check");
  const badLists = lists.filter(l => l.bad.length).map(l => `<h2>${esc(l.award)} list</h2><p class="hint">These names in the file were not recognized: ${esc(l.bad.join("; "))}</p>`).join("");
  if (!loaded) { box.innerHTML = badLists || '<p class="hint">Open a log first. Entries that could not be placed on the map will be listed here.</p>'; return; }
  const calls = a => { const u = [...new Set(a)]; return esc(u.slice(0, 5).join(", ")) + (u.length > 5 ? " and " + (u.length - 5) + " more" : ""); };
  let h = badLists;
  if (bad.size) h += "<h2>County not recognized</h2><p class=\"hint\">Fix these in your log. They are not counted.</p><table>" +
    [...bad].sort().map(([k, v]) => `<tr><td>${esc(k)}</td><td>${calls(v)}</td></tr>`).join("") + "</table>";
  if (cities.size) h += "<h2>Independent cities</h2><p class=\"hint\">Not counted above. CQ lets each city count once, for one listed county. Bold counties are ones you still need.</p><table>" +
    [...cities.values()].sort((a, b) => a.f.n.localeCompare(b.f.n)).map(w => {
      const list = (C.CITY_COUNTIES[w.f.s + "|" + w.f.n] || "").split(", ").filter(Boolean).map(t => {
        const m = / (MD)$/.exec(t), f = match(m ? m[1] : w.f.s, t.replace(/ MD$/, ""));
        return f && needOf(f).work ? "<b>" + esc(t) + "</b>" : esc(t);
      }).join(", ");
      return `<tr><td>${esc(label(w.f))}<br><small>${calls(w.q.map(r => r.CALL || "?"))}</small></td><td>${list}</td></tr>`;
    }).join("") + "</table>";
  if (noCounty) h += `<h2>No county logged</h2><p class="hint">${plural(noCounty, "US contact has", "US contacts have")} no county in the log, so ${noCounty === 1 ? "it is" : "they are"} not counted.</p>`;
  box.innerHTML = h || '<p class="hint">Nothing to check. Every county logged for a US call sign was recognized.</p>';
}

/* ---------- Tabs ---------- */
document.querySelector("nav").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  tab = b.dataset.tab;
  for (const t of ["states", "route", "check"]) { $(t).hidden = t !== tab; $("t-" + t).setAttribute("aria-selected", t === tab); }
  map.getContainer().style.cursor = tab === "route" ? "crosshair" : "";
  map.closePopup();
};

/* ---------- Trip planner (planner.js) ---------- */
planner = window.Planner({
  map, feats, match, label, esc, num, plural, needDetail, restyle,
  isWorked: f => worked.get(f.id), needOf, needKey, listDone: f => !!workIds && !workIds.has(f.id), hasNeeds: () => ({ work: loaded || !!workIds, xmit: !!xmitIds }), tabOpen: () => tab === "route"
});

renderLists(); showView(); renderStates(); renderCheck(); restyle();
})();
