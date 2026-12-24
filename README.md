# Arena

A multiplayer first-person shooter that runs in the browser. The game server is written in Go and
the client in TypeScript with Three.js. They talk over WebTransport (QUIC), and the server decides
everything that matters: movement, hits, damage and score.

![A 1v1 duel: the Trooper's view, facing an Assassin](docs/screenshot.png)

## The game

- **Free-for-all:** six-minute matches for up to 8 players on a large map.
- **1v1 duel:** the same match rules on a small, mirrored map.
- **Practice range:** a movement course, targets that don't shoot back, and accuracy stats.

Friends join with a link; there are no accounts. There are two heroes:

| | Trooper | Assassin |
|---|---|---|
| Weapons (`1` `2` `3`) | Rifle, sniper, fists | Sniper, spears, blades |
| `Shift` | Dash | Slash |
| `Q` | Grenade | Grapple |
| `E` | Barrier | Dive (in the air) |
| `F` (ultimate) | Bombardment | Overdrive |

Move with `WASD`, jump with `Space`, and slide with `C`. Run beside a wall at speed to wall-run.
Left mouse fires, right mouse aims, `R` reloads and `Tab` shows the scoreboard.

## How it works

```text
Browser (TypeScript, Three.js)              Go server
  predicts your own movement   ── inputs ──>  simulates each room at 60 Hz
  corrects from snapshots      <─ snapshots─  sends the state at 30 Hz
                     WebTransport (QUIC over UDP)
```

- **Movement feels instant.** The client predicts your movement straight away, then corrects itself
  when the server's answer arrives.
- **Two languages, one set of rules.** Movement and weapon logic exist in both Go and TypeScript.
  Both must reproduce the same recorded cases in [`testvectors/`](testvectors/), so they can't
  drift apart unnoticed.
- **Lag compensation.** A shot is checked against where the other players were on the shooter's
  screen, up to a third of a second back.
- **Lost packets are expected.** Inputs are sent more than once, and snapshots carry changes until
  the client confirms them.
- **One goroutine per room.** Network code talks to it only through channels, so the simulation
  needs no locks. A test fails if the main loop allocates memory.

More detail is in [architecture.md](spec/docs/architecture.md), and the reasons behind the
decisions are in [spec/brainstorm/](spec/brainstorm/README.md).

## Run it locally

You need Node 22+, pnpm 10, Go 1.26+ and [air](https://github.com/air-verse/air)
(`go install github.com/air-verse/air@latest`).

```sh
pnpm install
pnpm dev
```

Open <http://localhost:5173>. For a match, open the invite link in a second window.

| Command | What it does |
|---|---|
| `pnpm test` | Client and server tests |
| `pnpm lint` | Linting, formatting and type checks |
| `pnpm dev:lag` | Play with a simulated bad connection: 80 ms each way and 3% loss |
| `pnpm netcheck` | Two automated players against a real server |

## Deployment

- **Linux server:** a script installs the game server as a systemd service with its own user, and
  Caddy renews the TLS certificate. The client is published to Cloudflare Workers. See
  [deploy.md](spec/docs/deploy.md).
- **Local Kubernetes:** `deploy/k8s/up.sh` creates a [kind](https://kind.sigs.k8s.io/) cluster.
  Argo CD installs the server from its Helm chart, along with Prometheus and a Grafana dashboard.

## Project layout

| Folder | Contents |
|---|---|
| `client/` | The browser game |
| `server/` | The Go game server |
| `shared/`, `protocol/` | Tuning numbers and message formats, used to generate code |
| `testvectors/` | Recorded cases that both languages must match |
| `levels/` | Maps |
| `deploy/` | Server scripts, Helm chart and Argo CD setup |
| `spec/` | Design notes and documentation |

To work on the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

Built by [Tom Everson](https://github.com/TomEverson), with character models, animations and art by
Itz Luke.
