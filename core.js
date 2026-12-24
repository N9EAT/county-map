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
// Walk the line in ~0.15 mile steps. Returns [{f, mi}] in the order first entered.
function countiesAlong(line, feats) {
  const seen = new Map();
  let cur = null;
  const find = (x, y) => {
    const hit = f => x >= f.bbox[0] && x <= f.bbox[2] && y >= f.bbox[1] && y <= f.bbox[3] && inPolys(f.polys, x, y);
    if (cur && hit(cur)) return cur;
    return (cur = feats.find(hit) || null);
  };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = miles(a, b), n = Math.max(1, Math.ceil(d / 0.15));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, f = find(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      if (f) seen.set(f, (seen.get(f) || 0) + d / n);
    }
  }
  return [...seen].map(([f, mi]) => ({ f, mi }));
}

const api = { parseAdif, STATES, JD_NAME, norm, alaskaDistrict, CITY_COUNTIES, makeMatcher, recCounties, modeGroup, isSat, isConf, wrapWest, polysOf, bboxOf, inPolys, miles, countiesAlong };
if (typeof module !== "undefined") module.exports = api; else root.Core = api;
})(typeof self !== "undefined" ? self : this);
