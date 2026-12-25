# `@aivilization/server`

Serves the viewer (`apps/web`) of three towns and what it reads, from one listener on this machine. It
opens their directory only for reading, so it may run beside the run that writes it.

```sh
pnpm --filter @aivilization/server... build
node apps/server/dist/main.js --root DIR/town --port 4321 --models MODELS
# DIR of live-town.mjs --towns 3
```

Open the address it prints and paste the token. `--keyframe-interval N` (50) keeps a state every N
commits: a smaller one lets the replay stop more finely and takes more memory.

The towns are read ahead for a minute or two after the start (`observer-ready` in the output), and answers
wait for that. `observer-asked` is written at most once a minute while somebody is looking.

The token is new at every start. `--token-file FILE` takes the one in the file instead and does not
print it, so that an address keeps working; the file is for its owner alone and never committed.

`--models MODELS` is the directory of the 3D models (`catalog.json`, `models/<id>/near.glb` and `far.glb`,
`textures/materials.json`). They are not in the repository. Without it, and for every model not there
yet, the page draws its own simpler buildings, cars and people.
