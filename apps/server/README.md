# `@aivilization/server`

Serves the viewer (`apps/web`) of three towns and what it reads, from one listener on this machine. It
opens their directory only for reading, so it may run beside the run that writes it.

```sh
pnpm --filter @aivilization/server... build
node apps/server/dist/main.js --root DIR/town --port 4321 --models MODELS
# DIR of live-town.mjs --towns 3
```

Open the address it prints and paste the token.

The page answers at once. Each town is read from its first record by a thread of its own, in short
turns, and what is read so far can be looked at meanwhile; the page says how far it is
(`GET /api/civ/reading`), and `observer-ready` in the output says when all of it is read. Three towns of a
week take about half a minute, longer when the browser draws the towns on the same machine.

The records stay on the disk. A thread holds where each of them lies, a fixed number of states to go
back from, the last days as they are and the earlier ones packed, so a longer run takes little more
memory. `observer-asked` is written at most once a minute while somebody is looking.

The token is new at every start. `--token-file FILE` takes the one in the file instead and does not
print it, so that an address keeps working; the file is for its owner alone and never committed.

`--models MODELS` is the directory of the 3D models (`catalog.json`, `models/<id>/near.glb` and `far.glb`,
`textures/materials.json`). They are not in the repository. What
is not there is not drawn; without the directory the page shows only land, water, streets and names.
