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
  const [topo, ak] = await Promise.all([get("data/counties.json"), get("data/alaska-jd.geojson")]);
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
const readColours = () => { const s = getComputedStyle(document.documentElement); col = {}; for (const k of ["conf", "work", "route", "muted", "ink"]) col[k] = s.getPropertyValue("--" + k).trim(); };
readColours();

let qsos = [], loaded = false, worked = new Map(), cities = new Map(), route = null, tab = "states", openState = "";
const layerOf = new Map();
function styleOf(f) {
  const w = worked.get(f.id), onRoute = route && route.ids.has(f.id);
  const s = { color: col.muted, weight: 0.6, opacity: 0.7, fillColor: col.muted, fillOpacity: 0.03, dashArray: null };
  if (f.ic) { s.fillOpacity = cities.has(f.id) ? 0.45 : 0.15; s.dashArray = "2 2"; }
  else if (w) { s.fillColor = w.conf ? col.conf : col.work; s.fillOpacity = 0.55; }
  if (onRoute && !w && !f.ic) { s.color = col.route; s.weight = 2.5; s.opacity = 1; s.fillColor = col.route; s.fillOpacity = 0.15; }
  return s;
}
for (const f of feats) {
  const l = L.geoJSON({ type: "Feature", geometry: f.geometry }, { style: () => styleOf(f), smoothFactor: 0.6 }).addTo(map);
  l.bindTooltip(label(f), { sticky: true });
  l.on("click", e => { if (tab !== "route") L.popup().setLatLng(e.latlng).setContent(popup(f)).openOn(map); });
  layerOf.set(f.id, l);
}
const stateLayer = L.geoJSON(C_mesh(states), { interactive: false, style: () => ({ color: col.ink, weight: 1.3, opacity: 0.6 }) }).addTo(map);
function C_mesh(m) { return { type: "MultiLineString", coordinates: m.coordinates.map(l => l.map(([x, y]) => [x > 0 ? x - 360 : x, y])) }; }
const restyle = () => { for (const f of feats) layerOf.get(f.id).setStyle(styleOf(f)); if (route) for (const f of route.need) layerOf.get(f.id).bringToFront(); };
matchMedia("(prefers-color-scheme:dark)").addEventListener("change", () => { readColours(); restyle(); stateLayer.resetStyle(); if (route) route.line.setStyle({ color: col.route }); });

const date = d => /^\d{8}$/.test(d || "") ? d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6) : "";
function popup(f) {
  const w = f.ic ? cities.get(f.id) : worked.get(f.id);
  let h = "<b>" + esc(label(f)) + "</b><br>";
  if (f.ic) h += "Independent city. CQ lets it count once for: " + esc(C.CITY_COUNTIES[f.s + "|" + f.n] || "a bordering county");
  else if (!loaded) return h + "Open a log to see its status";
  else h += w ? (w.conf ? "Confirmed" : "Worked, not confirmed") : "Needed";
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
  let recs = [];
  try {
    for (const file of files)
      for (const r of C.parseAdif(new TextDecoder("windows-1252").decode(await file.arrayBuffer()))) recs.push(r);
  } catch (e) { showError("Could not read that file: " + e.message); $("fileMsg").textContent = ""; return; }
  if (!recs.length) {
    showError("No contacts found in " + files.map(f => f.name).join(", ") + ". Export your log as ADIF (.adi) and try again.");
    $("fileMsg").textContent = loaded ? "Still showing your earlier log." : "Your log stays on this computer.";
    return;
  }
  qsos = recs.map(r => ({ r, c: C.recCounties(r), band: (r.BAND || "").toLowerCase(), mode: C.modeGroup(r), sat: C.isSat(r), conf: C.isConf(r) }));
  loaded = true;
  $("fileBtn").textContent = "Open a different log";
  $("fileMsg").textContent = files.map(f => f.name).join(", ") + ": " + plural(recs.length, "contact", "contacts");
  const bands = [...new Set(qsos.map(q => q.band).filter(Boolean))].sort((a, b) => metres(b) - metres(a));
  $("fBand").innerHTML = '<option value="">All</option>' + bands.map(b => "<option>" + esc(b) + "</option>").join("");
  $("fMode").value = ""; $("fSat").value = "no";
  $("satWrap").hidden = !qsos.some(q => q.sat);
  $("score").hidden = false;
  tally();
}
const metres = b => { const n = parseFloat(b) || 0; return /mm$/.test(b) ? n / 1000 : /cm$/.test(b) ? n / 100 : n; };

let bad = new Map(), noCounty = 0;
function tally() {
  worked = new Map(); cities = new Map(); bad = new Map(); noCounty = 0;
  const band = $("fBand").value, mode = $("fMode").value, sat = $("fSat").value;
  for (const q of qsos) {
    if (band && q.band !== band || mode && q.mode !== mode || sat === "no" && q.sat || sat === "only" && !q.sat) continue;
    if (!q.c.length && [6, 110, 291].includes(Number(q.r.DXCC))) noCounty++;
    for (const [s, name] of q.c) {
      const f = s ? match(s, name) : null;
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
  renderStates(); renderCheck(); if (route) finishRoute(); restyle();
}
for (const id of ["fBand", "fMode", "fSat"]) $(id).onchange = tally;
$("file").onchange = e => { openFiles(e.target.files).then(() => { e.target.value = ""; }); };
addEventListener("dragover", e => { e.preventDefault(); document.body.classList.add("drag"); });
addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("drag"); });
addEventListener("drop", e => { e.preventDefault(); document.body.classList.remove("drag"); openFiles(e.dataTransfer.files); });

/* ---------- States tab ---------- */
function renderStates() {
  $("states").innerHTML = Object.keys(byState).sort((a, b) => C.STATES[a].localeCompare(C.STATES[b])).map(s => {
    const all = byState[s], w = all.filter(f => worked.has(f.id)), c = w.filter(f => worked.get(f.id).conf).length;
    let h = `<button class="st" data-s="${s}" aria-expanded="${s === openState}"><span>${C.STATES[s]}</span><span class="bar"><i class="c" style="width:${100 * c / all.length}%"></i><i class="w" style="width:${100 * (w.length - c) / all.length}%"></i></span><span>${w.length} / ${all.length}</span></button>`;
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
  if (!loaded) { box.innerHTML = '<p class="hint">Open a log first. Entries that could not be placed on the map will be listed here.</p>'; return; }
  const calls = a => { const u = [...new Set(a)]; return esc(u.slice(0, 5).join(", ")) + (u.length > 5 ? " and " + (u.length - 5) + " more" : ""); };
  let h = "";
  if (bad.size) h += "<h2>County not recognized</h2><p class=\"hint\">Fix these in your log. They are not counted.</p><table>" +
    [...bad].sort().map(([k, v]) => `<tr><td>${esc(k)}</td><td>${calls(v)}</td></tr>`).join("") + "</table>";
  if (cities.size) h += "<h2>Independent cities</h2><p class=\"hint\">Not counted above. CQ lets each city count once, for one listed county. Bold counties are ones you still need.</p><table>" +
    [...cities.values()].sort((a, b) => a.f.n.localeCompare(b.f.n)).map(w => {
      const list = (C.CITY_COUNTIES[w.f.s + "|" + w.f.n] || "").split(", ").filter(Boolean).map(t => {
        const m = / (MD)$/.exec(t), f = match(m ? m[1] : w.f.s, t.replace(/ MD$/, ""));
        return f && !f.ic && !worked.has(f.id) ? "<b>" + esc(t) + "</b>" : esc(t);
      }).join(", ");
      return `<tr><td>${esc(label(w.f))}<br><small>${calls(w.q.map(r => r.CALL || "?"))}</small></td><td>${list}</td></tr>`;
    }).join("") + "</table>";
  if (noCounty) h += `<h2>No county logged</h2><p class="hint">${plural(noCounty, "US contact has", "US contacts have")} no county in the log, so ${noCounty === 1 ? "it is" : "they are"} not counted.</p>`;
  box.innerHTML = h || '<p class="hint">Nothing to check. Every county in this log was recognized.</p>';
}

/* ---------- Tabs ---------- */
document.querySelector("nav").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  tab = b.dataset.tab;
  for (const t of ["states", "route", "check"]) { $(t).hidden = t !== tab; $("t-" + t).setAttribute("aria-selected", t === tab); }
  map.getContainer().style.cursor = tab === "route" ? "crosshair" : "";
  map.closePopup();
};

/* ---------- Route ---------- */
let stops = [], busy = false;
const say = m => { $("routeMsg").textContent = m || ""; };
function addStop(lat, lng, name) {
  const mk = L.marker([lat, lng], { draggable: true, keyboard: false }).addTo(map);
  const s = { mk, name };
  mk.on("dragend", () => { s.name = nameAt(mk.getLatLng()); dropRoute(); renderStops(); });
  stops.push(s); dropRoute(); renderStops();
}
function nameAt(p) {
  const f = feats.find(f => p.lng >= f.bbox[0] && p.lng <= f.bbox[2] && p.lat >= f.bbox[1] && p.lat <= f.bbox[3] && C.inPolys(f.polys, p.lng, p.lat));
  return f ? "Point in " + label(f) : "Point " + p.lat.toFixed(3) + ", " + p.lng.toFixed(3);
}
function renderStops() {
  stops.forEach((s, i) => s.mk.setIcon(L.divIcon({ className: "pin", html: String(i + 1), iconSize: [24, 24] })));
  $("stops").innerHTML = stops.map((s, i) => `<li>${esc(s.name)}<button data-i="${i}" aria-label="Remove stop ${i + 1}">&times;</button></li>`).join("");
  $("go").disabled = busy || stops.length < 2; $("clear").hidden = !stops.length;
}
function dropRoute() { if (route) { route.line.remove(); route = null; restyle(); } $("routeList").innerHTML = ""; say(""); }
$("stops").onclick = e => { const b = e.target.closest("button"); if (!b) return; stops.splice(+b.dataset.i, 1)[0].mk.remove(); dropRoute(); renderStops(); };
$("clear").onclick = () => { for (const s of stops) s.mk.remove(); stops = []; dropRoute(); renderStops(); };
map.on("click", e => { if (tab === "route" && !busy) { const p = e.latlng; addStop(p.lat, p.lng, nameAt(p)); } });

let lastSearch = 0;
$("stopForm").onsubmit = async e => {
  e.preventDefault();
  const q = $("stopQ").value.trim(); if (!q || busy) return;
  if (Date.now() - lastSearch < 1100) await new Promise(r => setTimeout(r, 1100)); // place search allows 1 request a second
  if (busy) return;
  lastSearch = Date.now(); busy = true; renderStops(); say("Looking up " + q + "…");
  try {
    const r = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=us&q=" + encodeURIComponent(q));
    if (!r.ok) throw new Error(r.status);
    const [hit] = await r.json();
    if (!hit) say("No match for \"" + q + "\". Try adding the state, or click the map.");
    else {
      const p = L.latLng(+hit.lat, +hit.lon);
      addStop(p.lat, p.lng, hit.display_name.split(", ").slice(0, 3).join(", "));
      $("stopQ").value = ""; if (!map.getBounds().contains(p)) map.panTo(p);
    }
  } catch (err) { say("Place search is not answering. Click the map to add the stop instead."); }
  busy = false; renderStops();
};
$("go").onclick = async () => {
  if (busy) return;
  dropRoute(); busy = true; renderStops(); say("Finding the route…");
  try {
    const pts = stops.map(s => { const p = s.mk.getLatLng().wrap(); return p.lng.toFixed(5) + "," + p.lat.toFixed(5); }).join(";");
    const r = await fetch("https://router.project-osrm.org/route/v1/driving/" + pts + "?overview=full&geometries=geojson");
    const j = await r.json().catch(() => ({}));
    if (j.code === "NoRoute" || j.code === "NoSegment") say("No driving route connects those stops.");
    else if (j.code !== "Ok") throw new Error(j.code || r.status);
    else {
      const R = j.routes[0], line = R.geometry.coordinates.map(([x, y]) => [x > 0 ? x - 360 : x, y]);
      route = { line: L.geoJSON({ type: "LineString", coordinates: line }, { renderer: L.svg(), interactive: false, style: { color: col.route, weight: 4, opacity: 0.9 } }).addTo(map), along: C.countiesAlong(line, feats), miles: R.distance / 1609.344, hours: R.duration / 3600 };
      finishRoute(); restyle(); map.fitBounds(route.line.getBounds(), { padding: [30, 30] });
    }
  } catch (err) { console.error(err); say("The free route server is not answering. Wait a minute and try again."); }
  busy = false; renderStops();
};
function finishRoute() {
  const real = route.along.filter(a => !a.f.ic);
  route.ids = new Set(real.map(a => a.f.id));
  route.need = real.map(a => a.f).filter(f => !worked.has(f.id));
  const h = Math.floor(route.hours), m = Math.round((route.hours - h) * 60);
  say(`${num(Math.round(route.miles))} miles, about ${h} h ${m} min. ${plural(real.length, "county", "counties")}` + (loaded ? `, ${num(route.need.length)} needed.` : ". Open a log to see which you need."));
  $("routeList").innerHTML = route.along.map(({ f, mi }) => {
    const w = worked.get(f.id), needed = loaded && !w && !f.ic;
    return `<li><i class="k ${w ? (w.conf ? "conf" : "work") : ""}"></i><span class="${needed ? "needed" : ""}">${esc(label(f))}${needed ? " (needed)" : f.ic ? " (independent city)" : ""}</span><span class="mi">${mi < 1 ? "under 1" : num(Math.round(mi))} mi</span></li>`;
  }).join("");
}
renderStates(); renderCheck(); renderStops();
})();
