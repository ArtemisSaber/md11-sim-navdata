# md11-sim-navdata

Builds an MD-11 navigation database from Microsoft Flight Simulator 2024's own navigation data, in the format described in [docs/FORMAT.md](docs/FORMAT.md). The sim's flight planner and the MD-11's FMC then use the same waypoints, airways, procedures and ILS courses.

It reads the sim's data over SimConnect and uses no other source. Where the sim has no data for a field, the field gets a fixed default:
- ILS category is 3 with a glideslope and 0 without, since the sim's beams are ideal.
- Threshold crossing height is 50 ft.
- Airways are listed in both directions, because the sim doesn't record one-way airways.
- Airports with idents longer than 4 characters are left out, because the FMC can't take them.

## Use

You need Node.js 20 or newer, with MSFS 2024 running (the main menu is enough):

```
npm install
node bin/fetch.mjs --airports all   # sim → cache/sim/: lists, navaids, airways (about 7 min),
                                    # then every airport with a 3-4 character ident (about 15 min)
node bin/build.mjs                  # cache/sim/ → cache/out/Nav, every fetched airport
node bin/install.mjs                # moves cache/out/Nav to the aircraft's work/Nav-Primary (--copy keeps the build)
node bin/install.mjs --status       # what is installed
node bin/install.mjs --remove       # remove it: the aircraft uses its own database again
```

The aircraft reads the database when it loads, so run `install.mjs` at the sim's main menu, not in a flight.

A full build writes about 95,000 small files. On Linux that takes about 15 seconds. On Windows, the virus scanner checks every new file, so the build and install write many files at once and print their progress.

`fetch.mjs` records each airport it asked in `cache/sim/airport-index.json` and skips those next time, so an interrupted fetch resumes:
- `--skip lists,navaids,routes` reuses the fetched lists and airways.
- `--refresh` asks every airport again, for example after a sim update.
- `--airports EFHK,EGLL` fetches or builds just those airports.

### Windows

**The .exe** is `md11-sim-navdata.exe`: one 80 MB file with Node.js inside, for people without Node.js.
- Build it on any OS: run `npm install`, then `npm run exe`. The result is `dist/md11-sim-navdata.exe`.
- Double-click it for a menu:
  - **1** fetches what is missing from the sim, builds, and installs. The first run takes about 25 minutes, with MSFS at the main menu. If it's interrupted, choose 1 again to carry on.
  - **2** fetches everything again (after a sim update), then builds and installs.
  - **3** removes the database.
- Before installing or removing, it asks the sim whether you're at the main menu. If you're in a flight, it waits for you to go back.
- Its data goes in `%LOCALAPPDATA%\md11-sim-navdata`. `MD11_NAVDATA_CACHE` overrides that.
- From a terminal: `md11-sim-navdata.exe fetch|build|install [options]`.
- The .exe isn't signed, so Windows SmartScreen may warn the first time. Choose *More info*, then *Run anyway*.

**With Node.js**, the commands above work in PowerShell or cmd, and you don't need to edit SimConnect.xml. If install stops with EBUSY or EPERM, the sim still has the database open. Go to the main menu, or quit the sim, and run it again.

### Where it looks

| | Linux (Steam, Proton) | Windows, Steam | Windows, Microsoft Store |
|---|---|---|---|
| Sim data (`MSFS_DATA_DIR`) | `<Steam library>/steamapps/compatdata/2537590/pfx/drive_c/users/steamuser/AppData/Roaming/Microsoft Flight Simulator 2024` | `%APPDATA%\Microsoft Flight Simulator 2024` | `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalState` |
| SimConnect (`MSFS_SIMCONNECT=host:port`) | the static IPv4 port in the sim's `SimConnect.xml` | the sim's named pipe, found by node-simconnect | same |
| The MD-11's work folder (`MD11_WORK_DIR`) | `<sim data>/WASM/MSFS2024/<aircraft package>/work` | same | same |

## Status

- **Linux (Proton):** tested in the sim. A full build has 39,700 airports, 93,004 runways, 4,193 ILS and 95,730 procedures. Flights have used it end to end: SID, STAR, approach and autoland.
- **Windows:** tested with Windows Node.js under Wine. Builds match the Linux build byte for byte. Install and remove work, and so does a fetch from a running sim over TCP. The named-pipe connection and the Microsoft Store paths are not yet tested on a real Windows PC.
- **Next:** update incrementally when the sim's data changes, instead of fetching everything again.
