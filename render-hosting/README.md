# Coffee Management API (Render)

All nine CoffeeManagement services in one container. Only the API gateway is
public (Render's `$PORT`, 10000 by default); the other eight listen on localhost.

- `Dockerfile`: builds the single image. Build from the repository root.
- `start.js`: supervisor that starts every service, prefixes logs and restarts crashes.
- `.env.example`: the secrets to set. Deployment is described by `render.yaml` at the repository root.
