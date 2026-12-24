# County Map

Open an ADIF log and see which of the 3,077 USA-CA counties you have worked, on a map. Plan a drive and see which counties it crosses and which of those you still need.

The log is read in your browser and is never uploaded.

## What counts

- Counties come from `CNTY` (with `STATE` if the county has no state in front), and from `USACA_COUNTIES` for county-line contacts. Park and summit references are not looked up.
- Confirmed means `LOTW_QSL_RCVD` or `QSL_RCVD` is `Y` or `V`.
- Satellite contacts are left out until you change the Satellite filter.
- Alaska boroughs and census areas are credited to the four judicial districts.
- Independent cities in Virginia, Carson City and DC are listed under "To check", because you choose which bordering county to credit.

## Alaska boundary

`data/alaska-jd.geojson` holds the four districts, drawn by N9EAT, with all of the Bethel Census Area in the Fourth District. To use another boundary, replace that file with GeoJSON in longitude/latitude (WGS 84). Each feature needs a property that names its district, such as `First Judicial District`.

## Services and data

- County lines: US Census Bureau 2017 cartographic boundaries, through [us-atlas](https://github.com/topojson/us-atlas). The 2017 set still has Connecticut's eight counties.
- Streets: OpenStreetMap tiles. Place search: Nominatim. Routes: the public OSRM server. These are free shared services with usage limits and no guarantee, so they suit personal use.
- County lines are simplified, so check the exact line locally when a route only clips a county.
