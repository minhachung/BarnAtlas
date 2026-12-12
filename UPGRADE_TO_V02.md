# Upgrade your existing BarnAtlas V0.1 to the blue V0.2 redesign

1. Stop your running local BarnAtlas server.
2. Make a backup of your existing `data/barnatlas.sqlite3` if you have added ratings, hotels, visits, or player details.
3. Extract the V0.2 ZIP.
4. To keep your previous data, copy your **old** `data/barnatlas.sqlite3` into the new `BarnAtlas/data/` folder before starting the server. Do not replace it with a new empty file.
5. Run `python3 server.py` and open `http://localhost:8000`.

The database schema stays compatible with V0.1. V0.2 changes frontend navigation and styling and adds a read-only, privacy-aware recent-community-activity API route. The existing rink-data importer and API writing flows remain in place.

Note: The nationwide rink importer was **not executed** for this delivery. Starter locations are examples and their coordinates are approximate. Public multiuser authentication, abuse moderation, and protection for minors are still required before deployment.
