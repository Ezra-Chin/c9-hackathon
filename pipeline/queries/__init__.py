"""Recon's numbers, worked out live from the DuckDB database (one implementation, used by the API in api.py).

    teams.py     team list + overview / match history (+ per-patch slices)
    stats.py     players, first contact, Weapons tab (+ per-patch slices), per-kill pinpoints
    utility.py   utility spots per map + agent (every agent), raw cast points
    match.py     Match Viewer: the game list and one game round by round

Each module only reads the database (connection passed in) and returns plain dicts / lists, in exactly the
shapes the website reads (web/src/lib/data.ts).
"""
