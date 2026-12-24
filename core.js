/* ADIF parsing, county matching and geometry helpers. No page access here, so it can be tested in Node. */
(function (root) {
"use strict";

/* ---------- ADIF ---------- */
// Text should be decoded as latin1/windows-1252 so that ADIF byte lengths line up.
function parseAdif(text) {
  const eoh = /<eoh>/i.exec(text);
  const re = /<([A-Za-z0-9_]+)(?::(\d+))?(?::[^>]*)?>/g;
  re.lastIndex = eoh ? eoh.index + 5 : 0;
  const recs = [];
  let rec = {}, m, any = false;
  while ((m = re.exec(text))) {
    const tag = m[1].toUpperCase();
    if (tag === "EOR") { if (any) recs.push(rec); rec = {}; any = false; continue; }
    if (m[2] === undefined) continue;
    const end = re.lastIndex + Number(m[2]);
    rec[tag] = text.slice(re.lastIndex, end).trim();
    any = true;
    re.lastIndex = end;
  }
  if (any && rec.CALL) recs.push(rec);
  return recs;
}

/* ---------- Names ---------- */
const STATES = {AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
const ORD = ["", "First", "Second", "Third", "Fourth"];
const JD_NAME = d => ORD[d] + " Judicial District";

function norm(s) {
  return String(s || "").normalize("NFD").toUpperCase().replace(/\(.*?\)/g, "")
    .replace(/\bSAINTE\b/g, "STE").replace(/\bSAINT\b/g, "ST").replace(/[^A-Z0-9]/g, "");
}

const JD_BOROUGHS = {
  1: ["Haines","Hoonah-Angoon","Juneau","Ketchikan Gateway","Ketchikan","Petersburg","Prince of Wales-Hyder","Prince of Wales-Outer Ketchikan","Prince of Wales","Outer Ketchikan","Sitka","Skagway","Skagway-Hoonah-Angoon","Skagway-Yakutat-Angoon","Wrangell","Wrangell-Petersburg","Yakutat"],
  2: ["Nome","North Slope","Northwest Arctic"],
  3: ["Aleutians East","Aleutians West","Aleutian Islands","Anchorage","Bristol Bay","Chugach","Valdez-Cordova","Copper River","Dillingham","Kenai Peninsula","Kenai","Kodiak Island","Kodiak","Lake and Peninsula","Lake & Peninsula","Matanuska-Susitna","Mat-Su"],
  4: ["Bethel","Denali","Fairbanks North Star","Fairbanks","Kusilvak","Wade Hampton","Southeast Fairbanks","Yukon-Koyukuk"]
};
const JD_MAP = new Map();
for (const d in JD_BOROUGHS) for (const b of JD_BOROUGHS[d]) JD_MAP.set(norm(b), Number(d));

const SUFFIX = /(CITYANDBOROUGH|CENSUSAREA|MUNICIPALITY|BOROUGH|COUNTY|PARISH|CNTY|CTY|CO)$/;

// District number from any label: "First J. D. S E", "3rd JD", "Judicial District 4", "Juneau Borough"
function alaskaDistrict(name) {
  const n = norm(name);
  const words = [/FIRST|1ST/, /SECOND|2ND/, /THIRD|3RD/, /FOURTH|4TH/];
  for (let i = 0; i < 4; i++) if (words[i].test(n)) return i + 1;
  const num = /(?:JD|DISTRICT|DIST)0?([1-4])$/.exec(n) || /^0?([1-4])(?:JD|JUDICIAL.*)?$/.exec(n);
  if (num) return Number(num[1]);
  return JD_MAP.get(n) || JD_MAP.get(n.replace(SUFFIX, "")) || 0;
}

const ALIAS = {
  "LA|STJOHNTHEBTS":"STJOHNTHEBAPTIST", "LA|STJOHNBAPTIST":"STJOHNTHEBAPTIST", "FL|DADE":"MIAMIDADE",
  "SD|SHANNON":"OGLALALAKOTA", "NV|ORMSBY":"CARSONCITY", "NV|CARSON":"CARSONCITY", "DC|DC":"DISTRICTOFCOLUMBIA",
  "DC|WASHINGTON":"DISTRICTOFCOLUMBIA", "DC|WASHINGTONDC":"DISTRICTOFCOLUMBIA", "DC|":"DISTRICTOFCOLUMBIA"
};
// Independent cities and the counties CQ's list lets you credit (one county, one time).
const CITY_COUNTIES = {
  "NV|Carson City":"Douglas, Lyon, Storey, Washoe", "DC|District of Columbia":"Montgomery MD, Prince George's MD",
  "VA|Alexandria":"Arlington, Fairfax","VA|Bristol":"Washington","VA|Buena Vista":"Rockbridge","VA|Charlottesville":"Albemarle",
  "VA|Chesapeake":"Isle of Wight","VA|Clifton Forge":"Alleghany","VA|Colonial Heights":"Chesterfield, Prince George","VA|Covington":"Alleghany",
  "VA|Danville":"Pittsylvania","VA|Emporia":"Greensville","VA|Fairfax":"Fairfax","VA|Falls Church":"Fairfax","VA|Franklin":"Southampton",
  "VA|Fredericksburg":"Spotsylvania","VA|Galax":"Carroll, Grayson","VA|Hampton":"York","VA|Harrisonburg":"Rockingham","VA|Hopewell":"Prince George",
  "VA|Lexington":"Rockbridge","VA|Lynchburg":"Amherst, Bedford, Campbell","VA|Manassas":"Prince William","VA|Manassas Park":"Prince William",
  "VA|Martinsville":"Henry","VA|Newport News":"York","VA|Norfolk":"Isle of Wight","VA|Norton":"Wise","VA|Petersburg":"Chesterfield, Dinwiddie, Prince George",
  "VA|Poquoson":"York","VA|Portsmouth":"Isle of Wight","VA|Radford":"Montgomery","VA|Richmond":"Chesterfield, Henrico","VA|Roanoke":"Roanoke",
  "VA|Salem":"Roanoke","VA|South Boston":"Halifax","VA|Staunton":"Augusta","VA|Suffolk":"Isle of Wight, Southampton","VA|Virginia Beach":"Isle of Wight",
  "VA|Waynesboro":"Augusta","VA|Williamsburg":"James City","VA|Winchester":"Frederick"
};

// features: [{id, s, n, ic}] from the map. Returns match(state, name) -> feature or null.
function makeMatcher(features) {
  const county = new Map(), city = new Map(), jd = {};
  for (const f of features) {
    if (f.jd) jd[f.jd] = f;
    else (f.ic ? city : county).set(f.s + "|" + norm(f.n), f);
  }
  for (const k of ["Clifton Forge", "South Boston"])
    if (!city.has("VA|" + norm(k))) city.set("VA|" + norm(k), { id: "x" + norm(k), s: "VA", n: k, ic: 1 });
  return function (st, name) {
    if (st === "AK") return jd[alaskaDistrict(name)] || null;
    let n = norm(name);
    n = ALIAS[st + "|" + n] || n;
    const bare = n.replace(SUFFIX, ""), noCity = n.replace(/CITY$/, "").replace(/^CITYOF/, "");
    // "James City" and "Baltimore City" are found as counties first; "Richmond City" falls to the city list.
    return county.get(st + "|" + n) || (bare !== n && county.get(st + "|" + bare)) ||
      (ALIAS[st + "|" + bare] && county.get(st + "|" + ALIAS[st + "|" + bare])) ||
      city.get(st + "|" + n) || city.get(st + "|" + noCity) || null;
  };
}

/* ---------- One QSO -> list of [state, county] ---------- */
function recCounties(r) {
  const dx = r.DXCC ? Number(r.DXCC) : 0;
  if (dx && dx !== 291 && dx !== 6 && dx !== 110) return [];
  let st = (r.STATE || "").toUpperCase();
  if (!STATES[st]) st = dx === 6 ? "AK" : dx === 110 ? "HI" : "";
  // County-line contacts: "MA,Franklin:MA,Hampshire"
  const raw = r.USACA_COUNTIES ? r.USACA_COUNTIES.split(":") : r.CNTY ? [r.CNTY] : [];
  const out = [];
  for (const part of raw) {
    let s = st, c = part.trim();
    const i = c.indexOf(",");
    if (i >= 0) {
      const a = c.slice(0, i).trim(), b = c.slice(i + 1).trim();
      if (STATES[a.toUpperCase()]) { s = a.toUpperCase(); c = b; }
      else if (STATES[b.toUpperCase()]) { s = b.toUpperCase(); c = a; }
      else { if (!dx) continue; c = part.trim(); }
    } else if (!dx && !s) continue;
    if (c) out.push([s, c]);
  }
  return out;
}

const PHONE = new Set("SSB USB LSB AM FM PHONE DIGITALVOICE C4FM DSTAR DMR FREEDV".split(" "));
function modeGroup(r) {
  const m = (r.MODE || "").toUpperCase(), s = (r.SUBMODE || "").toUpperCase();
  if (m === "CW") return "CW";
  if (PHONE.has(m) || PHONE.has(s)) return "Phone";
  return m ? "Digital" : "";
}
const isSat = r => (r.PROP_MODE || "").toUpperCase() === "SAT" || !!r.SAT_NAME || !!r.SAT_MODE;
const isConf = r => /^[YV]$/i.test(r.LOTW_QSL_RCVD || "") || /^[YV]$/i.test(r.QSL_RCVD || "");

/* ---------- Geometry ---------- */
// Move everything east of the date line to -180..-190 so the Aleutians stay in one piece.
function wrapWest(geom) {
  const w = c => typeof c[0] === "number" ? [c[0] > 0 ? c[0] - 360 : c[0], c[1]] : c.map(w);
  return { type: geom.type, coordinates: w(geom.coordinates) };
}
const polysOf = g => g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates :
  g.type === "GeometryCollection" ? g.geometries.flatMap(polysOf) : [];
function bboxOf(polys) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a, b, c, d];
}
function inPolys(polys, x, y) {
  for (const p of polys) {
    let inside = false;
    for (const ring of p)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      }
    if (inside) return true;
  }
  return false;
}
function miles(a, b) {
  const R = 3958.8, r = Math.PI / 180, dy = (b[1] - a[1]) * r, dx = (b[0] - a[0]) * r;
  const h = Math.sin(dy / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dx / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const hits = (f, x, y) => x >= f.bbox[0] && x <= f.bbox[2] && y >= f.bbox[1] && y <= f.bbox[3] && inPolys(f.polys, x, y);
const at = (feats, x, y) => feats.find(f => hits(f, x, y)) || null;
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
// True when the point is inside the county or within about r degrees of it.
function near(f, x, y, r) {
  if (x < f.bbox[0] - r || x > f.bbox[2] + r || y < f.bbox[1] - r || y > f.bbox[3] + r) return false;
  if (inPolys(f.polys, x, y)) return true;
  for (let k = 0; k < 8; k++) if (inPolys(f.polys, x + r * Math.cos(k * Math.PI / 4), y + r * Math.sin(k * Math.PI / 4))) return true;
  return false;
}
// Counties along a route, in driving order: [{f, mi, from, at}] where from is the mile and at is the point of entry.
function visits(line, feats, keep) {
  const out = [];
  let cur = null, mile = 0, prev = line[0];
  const find = p => cur && hits(cur, p[0], p[1]) ? cur : at(feats, p[0], p[1]);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = miles(a, b), n = Math.max(1, Math.ceil(d / 0.1));
    for (let k = 1; k <= n; k++) {
      const p = lerp(a, b, k / n), f = find(p);
      if (f && f !== cur) {
        let lo = prev, hi = p;
        if (cur) for (let q = 0; q < 12; q++) { const m = lerp(lo, hi, 0.5); if (hits(f, m[0], m[1])) hi = m; else lo = m; }
        out.push({ f, mi: 0, from: mile, at: hi });
        cur = f;
      }
      if (cur) out[out.length - 1].mi += d / n;
      mile += d / n; prev = p;
    }
  }
  // A road that runs along a line flips back and forth. Fold tiny side trips into the county around them.
  for (let i = 1; i < out.length - 1; i++)
    if (out[i].mi < 0.2 && out[i - 1].f === out[i + 1].f && !(keep && keep.has(out[i].f.id) && out.filter(v => v.f === out[i].f).length === 1)) {
      out[i - 1].mi += out[i].mi + out[i + 1].mi; out.splice(i, 2); i = Math.max(0, i - 2);
    }
  return out;
}

/* ---------- County lines and the roads that meet them ---------- */
// Boundary of county a as runs of points about 0.05 mile apart, kept where test(point) is true.
function borderRuns(a, test) {
  const runs = [];
  for (const poly of a.polys) for (const ring of poly) {
    let run = [], last = null;
    const push = p => {
      if (last && miles(last, p) < 0.05) return;
      last = p;
      if (test(p)) run.push(p); else { if (run.length > 1) runs.push(run); run = []; }
    };
    for (let i = 1; i < ring.length; i++) {
      const d = miles(ring[i - 1], ring[i]), n = Math.max(1, Math.ceil(d / 0.1));
      for (let k = 0; k < n; k++) push(lerp(ring[i - 1], ring[i], k / n));
    }
    if (run.length > 1) runs.push(run);
  }
  return runs;
}
const sharedBorder = (a, b) => borderRuns(a, p => near(b, p[0], p[1], 0.0008));

// roads: [{name, rank, paths}]. Returns points where a road meets the border runs: [{p, name, rank}].
function roadsAtLine(runs, roads, tol = 0.03) {
  const cell = 0.01, grid = new Map(), key = (x, y) => Math.floor(x / cell) + "," + Math.floor(y / cell);
  for (const run of runs) for (let i = 1; i < run.length; i++) {
    const a = run[i - 1], b = run[i];
    for (let x = Math.floor(Math.min(a[0], b[0]) / cell); x <= Math.floor(Math.max(a[0], b[0]) / cell); x++)
      for (let y = Math.floor(Math.min(a[1], b[1]) / cell); y <= Math.floor(Math.max(a[1], b[1]) / cell); y++) {
        const k = x + "," + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([a, b]);
      }
  }
  const out = [];
  const add = (p, r) => { if (!out.some(o => miles(o.p, p) < (o.name === r.name ? 0.012 : 0.004))) out.push({ p, name: r.name, rank: r.rank }); };
  const around = p => { const s = new Set(); for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const g of grid.get(key(p[0] + dx * cell, p[1] + dy * cell)) || []) s.add(g); return s; };
  for (const r of roads) for (const path of r.paths) {
    let lastHit = null;
    const hit = p => { if (lastHit && miles(lastHit, p) < 0.5) return; lastHit = p; add(p, r); };
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], n = Math.max(1, Math.ceil(miles(a, b) / 0.5));
      for (let k = 0; k < n; k++) {
        const u = lerp(a, b, k / n), v = lerp(a, b, (k + 1) / n);
        for (const [c, d] of around(u)) {
          const D = (v[0] - u[0]) * (d[1] - c[1]) - (v[1] - u[1]) * (d[0] - c[0]); if (!D) continue;
          const t = ((c[0] - u[0]) * (d[1] - c[1]) - (c[1] - u[1]) * (d[0] - c[0])) / D, w = ((c[0] - u[0]) * (v[1] - u[1]) - (c[1] - u[1]) * (v[0] - u[0])) / D;
          if (t >= 0 && t <= 1 && w >= 0 && w <= 1) hit(lerp(u, v, t));
        }
      }
    }
    // Census roads are cut at the county line, so also accept a road that ends on it.
    for (const p of [path[0], path[path.length - 1]]) if (!lastHit || miles(lastHit, p) >= 0.5) {
      for (const [c, d] of around(p)) if (miles(nearestOn(p, c, d), p) < tol) { add(p, r); break; }
    }
  }
  return out;
}
function nearestOn(p, a, b) {
  const s = Math.cos(p[1] * Math.PI / 180), dx = (b[0] - a[0]) * s, dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * s * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return lerp(a, b, t);
}

/* ---------- Choosing where to cross ---------- */
// layers: arrays of candidates; one is picked from each. cost(a, b) is hours. Returns {pick, score[layer][i]}.
function bestPath(layers, cost) {
  const pen = c => (c.rank || 0) * 0.05, F = [], B = [], from = [];
  layers.forEach((L, i) => {
    F[i] = []; from[i] = [];
    L.forEach((c, j) => {
      let best = i ? Infinity : 0, k0 = -1;
      if (i) layers[i - 1].forEach((p, k) => { const v = F[i - 1][k] + cost(p, c); if (v < best) { best = v; k0 = k; } });
      F[i][j] = best + pen(c); from[i][j] = k0;
    });
  });
  for (let i = layers.length - 1; i >= 0; i--)
    B[i] = layers[i].map(c => i === layers.length - 1 ? 0 : Math.min(...layers[i + 1].map((n, k) => B[i + 1][k] + pen(n) + cost(c, n))));
  const end = F[F.length - 1]; let j = end.indexOf(Math.min(...end));
  if (!isFinite(end[j])) return null;
  const pick = [];
  for (let i = layers.length - 1; i >= 0; i--) { pick[i] = layers[i][j]; j = from[i][j]; }
  return { pick, score: F.map((r, i) => r.map((v, k) => v + B[i][k])) };
}
// Hours added when two line crossings in a row are so close that the county between them is barely entered.
const clip = (a, b) => a.line && b.line ? Math.max(0, 4 - miles(a.p, b.p)) * 0.08 : 0;
// Keep the k most promising candidates in each layer, spread out along the line.
function shortlist(layers, k) {
  const cost = (a, b) => miles(a.p, b.p) * 1.25 / 48 + clip(a, b), r = bestPath(layers, cost);
  return layers.map((L, i) => {
    const order = L.map((c, j) => [r.score[i][j], c]).sort((a, b) => a[0] - b[0]).map(x => x[1]), out = [];
    for (const c of order) {
      if (out.length >= k) break;
      if (out.every(o => { const d = miles(o.p, c.p); return d > 0.4 || (o.name === c.name && d > 0.012 && d < 0.1); })) out.push(c);
    }
    return out;
  });
}

/* ---------- "Sunday, Dec 27 TX:Robertson, Milam, Bell" ---------- */
// Returns [{title, counties: [feature], bad: [text]}], one entry per line that names counties.
function parsePlan(text, match) {
  const days = []; let title = "", lastState = "";
  const names = Object.entries(STATES).map(([k, v]) => v).join("|");
  const re = new RegExp("(?:^|[^A-Za-z])((?:" + Object.keys(STATES).join("|") + ")|(?:" + names + "))\\s*:\\s*", "g");
  const read = (st, list, day) => {
    for (let t of list.split(/[,;\/|\u2022\u2192>]+|\s+-\s+/)) {
      t = t.trim().replace(/\.$/, ""); if (!t) continue;
      const f = match(st, t);
      if (f) { day.counties.push(f); continue; }
      const parts = t.split(/\s+and\s+|\s*&\s*|^and\s+/i).filter(Boolean).map(x => [x, match(st, x)]);
      for (const [x, g] of parts) if (g) day.counties.push(g); else day.bad.push(x + ", " + st);
    }
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const marks = [...line.matchAll(re)];
    if (!marks.length) {
      const toks = line.split(",").map(x => x.trim()).filter(Boolean);
      if (days.length && lastState && !title && toks.length && toks.every(x => match(lastState, x.replace(/^and\s+/i, "")))) read(lastState, line, days[days.length - 1]);
      else title = line;
      continue;
    }
    const start = marks[0].index + marks[0][0].search(/[A-Za-z]/);
    const day = { title: (line.slice(0, start).replace(/[\s:,\-\u2013]+$/, "") || title).slice(0, 60), counties: [], bad: [] };
    title = "";
    marks.forEach((m, i) => {
      const st = STATES[m[1]] ? m[1] : Object.keys(STATES).find(k => STATES[k] === m[1]);
      lastState = st;
      read(st, line.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index + 1 : undefined), day);
    });
    days.push(day);
  }
  return days;
}

/* ---------- RoadRunner "Needed Counties" files ---------- */
// Any award works. Returns null when the text is not such a file.
function parseNeeded(text, fileName, match) {
  text = text.replace(/^\uFEFF|^\u00EF\u00BB\u00BF/, "");
  const file = String(fileName || "").replace(/\.[a-z]+$/i, "").replace(/_/g, " ");
  const h = /Needed Counties for (\S+) for the (.+?)(?: Award)?\s*-\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(text);
  const n = /Needed Counties for (\S+)\s*-\s*(.+?)(?: Award)?\s+(\d{4}-\d\d-\d\d)/i.exec(file);
  const pad = x => x.padStart(2, "0");
  const out = { call: "", award: "", date: "", ids: [], bad: [] };
  if (h) Object.assign(out, { call: h[1], award: h[2], date: h[5] + "-" + pad(h[3]) + "-" + pad(h[4]) });
  else if (n) Object.assign(out, { call: n[1], award: n[2], date: n[3] });
  const blocks = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z][A-Za-z. ]*?)\s*:\s*(.*)$/.exec(raw);
    const st = m && (STATES[m[1].toUpperCase()] ? m[1].toUpperCase() : Object.keys(STATES).find(k => STATES[k].toUpperCase() === m[1].toUpperCase()));
    if (st) { cur = { st, text: m[2] }; blocks.push(cur); }
    else if (!raw.trim()) cur = null;
    else if (cur) cur.text += " " + raw.trim();
  }
  if (!h && !n && !blocks.length) return null;
  const ids = new Set();
  for (const b of blocks) for (const name of b.text.split(",").map(x => x.trim()).filter(Boolean)) {
    const f = match(b.st, name);
    if (f && !f.ic) ids.add(f.id); else out.bad.push(name + ", " + b.st);
  }
  out.ids = [...ids];
  out.award = out.award.trim() || file || "Needed counties";
  out.kind = /xmit|transmit/i.test(out.award) ? "xmit" : "work";
  return out;
}

/* ---------- US call signs ---------- */
// W9/MM9SQL and MM9SQL/W9 are in the US. NJ7H/VE3 and anything /MM or /AM are not.
function isUSCall(call) {
  const us = /^(?:[KNW]|A[A-L])[A-Z]?\d/, parts = String(call || "").toUpperCase().trim().split("/").filter(Boolean);
  if (!parts.length || parts.includes("MM") || parts.includes("AM")) return false;
  const base = parts.reduce((a, b) => b.length > a.length ? b : a);
  for (const [i, p] of parts.entries()) {
    // After the call, one letter means portable, mobile and so on. In front of it, it is a country.
    if (p === base || /^(?:\d+|QRP|QRPP|AE|AG|KT)$/.test(p) || i > 0 && /^[A-JL-MO-VX-Z]$/.test(p)) continue;
    if (/^(?:[KNW][A-Z]?|A[A-L])\d*$/.test(p)) return true;
    if (/^(?:[A-Z]{1,2}\d*|\d[A-Z]\d*)$/.test(p)) return false;
  }
  return us.test(base);
}

const api = { parseAdif, parseNeeded, isUSCall, STATES, JD_NAME, norm, alaskaDistrict, CITY_COUNTIES, makeMatcher, recCounties, modeGroup, isSat, isConf, wrapWest, polysOf, bboxOf, inPolys, miles, hits, at, near, visits, borderRuns, sharedBorder, roadsAtLine, nearestOn, bestPath, clip, shortlist, parsePlan };
if (typeof module !== "undefined") module.exports = api; else root.Core = api;
})(typeof self !== "undefined" ? self : this);
