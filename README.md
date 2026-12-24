# County Map

Open an ADIF log and see which of the 3,077 USA-CA counties you have worked, on a map. Plan a drive and see which counties it crosses and which of those you still need.

The log is read in your browser and is never uploaded.

## What counts

- Counties come from `CNTY` (with `STATE` if the county has no state in front), and from `USACA_COUNTIES` for county-line contacts. Park and summit references are not looked up.
- Confirmed means `LOTW_QSL_RCVD` or `QSL_RCVD` is `Y` or `V`.
- Satellite contacts are left out until you change the Satellite filter.
- Alaska boroughs and census areas are credited to the four judicial districts.
- Independent cities in Virginia, Carson City and DC are listed under "To check", because you choose which bordering county to credit.

## Needed-counties files

Open RoadRunner's `Needed Counties for CALL - ... Award DATE.txt` files, one or several at once. Any award works, because the name comes from the file's first line. Lists with "Xmitted" in the name are for counties to transmit from and all others are for counties to work. You can switch that for each list.

- You can select the whole folder's files at once. The newest copy of each award is kept, and only USA - CA and transmit lists start ticked.
- Opening another file for the same award replaces the one shown. Lists are saved in your browser on that device.
- The map, States tab and routes combine every list that is ticked. A ticked work list decides what you need to work. Without one, your log does.
- Red counties are needed and green ones are already worked. Click a color box to change its color. Your choice is saved in your browser.
- The "To check" tab only looks at US call signs.

## Alaska boundary

`data/alaska-jd.geojson` holds the four districts, drawn by N9EAT, with all of the Bethel Census Area in the Fourth District. To use another boundary, replace that file with GeoJSON in longitude/latitude (WGS 84). Each feature needs a property that names its district, such as `First Judicial District`.

## Trip planner

- Paste a plan such as `Sunday, Dec 27 TX:Robertson, Milam, Bell`. Each line becomes a day. Several states work too: `TX:Bell; OK:Love`.
- Each day can have a start, stops, counties and an end. All but one of them are optional. A new day starts where the last one ended.
- For neighbouring counties the planner looks up the roads that meet each shared line and picks the crossings with the shortest drive, in the order you listed.
- "Snap points" moves a start, stop or end to the nearest road on a county line.
- Plans are saved in your browser on that device only.

## Services and data

- Base county lines: US Census Bureau 2017 cartographic boundaries, 1:500,000, simplified. The 2017 set still has Connecticut's eight counties.
- Full-detail county lines (2020) and roads: Census TIGERweb, fetched when you zoom in or plot a route.
- Streets: OpenStreetMap tiles. Place search: Nominatim. Routes: the public OSRM server. These are free shared services with usage limits and no guarantee, so they suit personal use.
- County lines here, on OpenStreetMap and at the roadside can differ slightly. Check your position before you count a line.
