# Changelog

## 1.1.0
- Added persistent profile backup in `DATA_DIR/profiles.json` with graceful shutdown flush.
- Added reconnect/rejoin flow and cached world snapshot for host migration.
- Expanded snapshots to include map obstacles, safe houses, portals, traps, ice, vault, beacon and turrets.
- Added shared loot claim validation by the host.
- Added basic teammate damage relay and nearest-player enemy targeting.
- Added rate limits for player updates, snapshots and profile saves.
- Updated deployment and persistence caveats in README.

This remains a host-authoritative prototype; see README for limitations.


## 2.0.0 – Expansion Hub
- Added a persistent local expansion hub with base center and four upgradeable buildings.
- Added crafting recipes with workshop cost reductions.
- Added selectable companion roster and companion progression.
- Added claimable expedition/defense/research quest board.
- Added local clan profile, seasonal cycle display and exploration journal.
- Added import/export backup for expansion data; reset is isolated from original game progress.
- Preserved the existing game client, multiplayer lobby and server source.
- Important: expansion hub data is local to each browser and is not authoritative or shared in online co-op yet.
