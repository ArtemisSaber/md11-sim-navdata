# MD-11 navigation database format

These notes describe the database format the MD-11 reads (aircraft package version 1.1.38), as `src/format.mjs` writes it.

Each file is one table, stored as a JSON array of records. Integer `ID`s link the tables. Coordinates are decimal degrees, and elevations, lengths and altitudes are in feet.

## Cycle

| File | Contents |
| --- | --- |
| `config.json` | `[{"key":"CycleEndDate","val":"23DEC26"},{"key":"CycleName","val":"2612"},{"key":"CycleStartDate","val":"26NOV26"}]` |
| `cycle.json` | `{"cycle":"2612","revision":"1","name":"MSFS sim navdata"}` |
| `cycle_info.txt` | free text: what the database was built from, and when |

## Airports

**`airports.json`**

| Field | Meaning |
| --- | --- |
| `ID` | record ID |
| `Name` | airport name, uppercase |
| `ICAO` | ICAO code |
| `PrimaryID` | always `null` |
| `Latitude`, `Longitude` | position |
| `Elevation` | ft |
| `TransAlt` | transition altitude in ft; 18000 when unknown (US) |

**`airportlookup.json`**: `{ extID, ID }`, where `extID` is the ICAO region followed by the ICAO code, for example `EFEFHK`.

**`runways.json`**: `{ ID, AirportID, Ident, TrueHeading, Length, Width, Surface, Latitude, Longitude, Elevation }`
- `Ident` is written like `03`, `04L` or `33`.
- `Length` and `Width` are in ft.
- `Surface` is a code from `surfacetypes.json`, for example `ASP` or `GRE`.
- The position is the threshold.

**`ilses.json`**: `{ ID, RunwayID, Freq, GsAngle, Latitude, Longitude, Category, Ident, LocCourse, CrossingHeight, Elevation, HasDme }`
- `LocCourse` is the magnetic course as a whole degree.
- `Category` is 1, 2 or 3.
- `GsAngle` is a whole number, usually 3.

## Navaids and waypoints

**`navaids.json`**: `{ ID, Ident, Type, Name, Freq, Channel, Usage, Latitude, Longitude, Elevation, SlavedVar }`

| Field | Values |
| --- | --- |
| `Type` | 1 VOR, 2 VORTAC, 3 TACAN, 4 VOR-DME, 5 NDB, 7 NDB-DME, 8 ILS-DME, 9 DME (see `navaidtypes.json`) |
| `Freq` | BCD of (frequency × 100), shifted left by 8 bits |
| `Usage` | H high, L low, B both, T terminal |
| `Channel` | `""` in every record |
| `SlavedVar` | 0 in every record |

Frequency examples:
- 114.20 MHz is BCD `11420`, so `0x1142000` = 18096128.
- 346 kHz is BCD `34600`, so `0x3460000`.

**`navaidlookup.json`**: `{ Ident, Type, Country, NavKeyCode, ID }`
- `Country` is the ICAO region.
- `NavKeyCode` numbers navaids that share the same Ident, Type and Country (1, 2, …).

**`waypoints.json`**: `{ ID, Ident, Name, Latitude, Longitude, NavaidID, Collocated }`
- Every navaid also appears as a waypoint, with `NavaidID` set to the navaid's `ID` and `Collocated` = 1. All other waypoints have `NavaidID` null and `Collocated` 0.
- Terminal waypoints are included, for example `HK928` in region `EF`.

**`waypointlookup.json`**: `{ Ident, Country, ID }`
- `Country` is the ICAO region.
- `XX` marks generated lat/lon grid points in the ARINC 424 five-character form:
  - `LLOOQ` for longitudes below 100, `LLQOO` for 100 and above (`OO` = longitude − 100).
  - The quadrant letter Q is N (north/west), E (north/east), S (south/east) or W (south/west).
  - Examples: `0001N` is lat 0, lon −1; `0255S` is 2 S, 55 E; `89N80` is 89 N, 180 W.

## Airways

**`airways.json`**: `{ ID, Ident }`

**`airwaylegs.json`**: `{ ID, AirwayID, Level, Waypoint1ID, Waypoint2ID, IsStart, IsEnd, Waypoint1, Waypoint2 }`
- `Level` is B (both), H (high) or L (low).
- The waypoint IDs point into `waypoints.json`; `Waypoint1` and `Waypoint2` are their idents.
- Legs run in chains, from a record with `IsStart` = 1 to one with `IsEnd` = 1. There is one `airways.json` record per ident; disjoint parts of an airway with the same ident are separate chains under it.
- A two-way airway is listed in both directions, each as its own chain (A1: KEC → … and … → KEC). One-way airways (e.g. UL610) are listed in one direction only.

## Procedures

**`terminals.json`**: `{ ID, AirportID, Proc, ICAO, FullName, Name, Rwy, RwyID }`
- `Proc`: 1 STAR, 2 SID, 3 approach.
- `Name` is the procedure name, such as `NUNT4P`, or for an approach the type letter plus runway, such as `I09L` or `R27R`.
- `FullName` for an approach adds the description, such as `I09 ILS 09` or `R18-M RNAV 18`.
- `Rwy` is a runway ident, or `""` for a SID or STAR that serves every runway.

**`procedurelegs/termid_<terminal ID>.json`** holds one array of legs per procedure:

`{ ID, TerminalID, Type, Transition, TrackCode, WptID, WptLat, WptLon, TurnDir, NavID, NavLat, NavLon, NavBear, NavDist, Course, Distance, Alt, Vnav, CenterID, CenterLat, CenterLon, IsFlyOver, SpeedLimit, IsFAF, IsMAP }`

| Field | Meaning |
| --- | --- |
| `Type` | ARINC 424 route type, listed below |
| `Transition` | `ALL` for the common part, `RWxx` for a runway transition, or a fix name for an enroute or approach transition |
| `TrackCode` | ARINC 424 path terminator: IF TF CF DF CA FA FC FD FM CD CI CR AF RF HA HF HM VA VD VI VM VR PI (`trmlegtypes.json`) |
| `WptID`, `WptLat`, `WptLon` | the leg's fix, as a `waypoints.json` ID |
| `TurnDir` | L, R or `""` |
| `NavID`, `NavLat`, `NavLon`, `NavBear`, `NavDist` | the recommended navaid (`navaids.json` ID), with the fix's bearing and distance from it |
| `Course` | magnetic course in degrees. EFHK RW33 has true heading 333.1, and NUNT4P's CA leg reads 323. |
| `Distance` | nm, or minutes on hold legs |
| `Alt` | altitude limit, decoded below |
| `Vnav` | vertical path angle in degrees, or null |
| `CenterID`, `CenterLat`, `CenterLon` | arc centre for RF and AF legs |
| `SpeedLimit` | kt, or null |
| `IsFlyOver`, `IsFAF`, `IsMAP` | 0, or -1 for true |

Route types by procedure:
- **STAR and SID:** 1–6, the ARINC 424 SID/STAR route types. These cover runway transitions, the common route and enroute transitions, each in a conventional and an RNAV version.
- **Approach:** a letter.
  - `A`: approach transition
  - `I` ILS, `L` LOC, `R` RNAV, `D` VOR/DME, `V` VOR, `N` NDB, `Q` NDB/DME
  - `S`, `T` (TACAN), `B` (back course), `J` (GLS), `X` (LDA), `P` (GPS)

Runway fixes are not waypoints: a leg to a runway threshold has `WptID` null and the threshold's position in `WptLat`/`WptLon`. Approach legs that use an ILS as reference have `NavID` null but still give `NavBear`/`NavDist`.

SIDs and STARs that serve one runway name it in `Rwy`:
- A SID's legs are then `ALL` (for example EFHK NUNT4P).
- A STAR's legs keep `RWxx` as their transition (for example EFHK DIVA4M, which is `RW15` with route type 5).

With several runways, `Rwy` is `""` and each runway transition is labelled `RWxx`.

`Alt` values:

| Value | Meaning |
| --- | --- |
| `""` | no limit |
| `03000` | at 3,000 ft |
| `04570A` | at or above 4,570 ft |
| `03000B` | at or below 3,000 ft |
| `15000B14000A` | between 14,000 and 15,000 ft |
| `MAP` | on every missed approach point leg (`IsMAP` = -1), with or without a fix |

## Load location and timing

- The MD-11 reads a database from `WASM/MSFS2024/<aircraft package>/work/Nav-Primary` (it replaces the package database) and `Nav-Secondary` (the second database). The A/C STATUS page (REF → L5) shows `config.json`'s dates and `NAV` + `CycleName`.
- At aircraft load it reads every table whole. Procedure leg files are read only when a procedure is selected.
