# `@aivilization/server`

Serves one town to the browser, read-only: the built viewer (`apps/web`) and the observer API of
`apps/residents`, from one loopback listener. It opens the town only for reading, so it may run beside
the town's writer.

```sh
pnpm --filter @aivilization/server... build
node apps/server/dist/main.js --root .local/open-residents/my-town --port 4321
```

Open `http://127.0.0.1:4321/ui/society` and paste the token it printed.
