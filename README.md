# Chevy Nova in Paradise

![Chevy Nova in Paradise](public/preview.png)

**[Play it in your browser →](https://bestguy.github.io/chevy-nova/)**

Wayne's low on gas - see how far he can make it around Honolulu in his '75 Nova.

- Grab gas cans for fuel.
- Collect empties for gas money.
- Fill up at gas stations.

Uses a real Honolulu street map and building locations courtesy of [OpenStreetMap](https://www.openstreetmap.org/copyright).

## Controls

| Action | Keyboard | Gamepad | Mobile / Touch |
| --- | --- | --- | --- |
| **Start / Resume** | `Enter` / `Space` / Click | `Start` / `A` | Tap |
| **Gas** | `W` / `↑` | `RT` / `A` | `GAS` pedal |
| **Brake / Reverse** | `S` / `↓` | `LT` / `B` | `BRK` pedal |
| **Steer** | `A` `D` / `←` `→` | Left Stick / D-Pad | Floating left thumbstick |
| **Handbrake / Drift** | `Space` | `X` | `DRIFT` |
| **Horn** | `H` | `LB` / `RB` / `L3` | `HONK` |
| **High Beams** | `F` | `Y` | `HI` |
| **Pause** | `Esc` / `P` | `Start` | `❚❚` |
| **Mute** | `M` | `X` (while paused) | Pause menu |
| **Restart** | `R` *(double-tap or paused)* | `Back` / `Select` *(double-tap or paused)* | Pause menu |
| **Resolution (300 / 450 / 600p)** | `L` | — | — |

## Made with

- **[Three.js](https://threejs.org/)** — PS1-style low-poly 3D engine & custom vertex-snapping shaders
- **[OpenStreetMap](https://www.openstreetmap.org/copyright)** (via Overpass API) — real Honolulu roads, buildings, parks, beaches, and gas stations
- **[ESA WorldCover 10m](https://esa-worldcover.org/)** — satellite tree cover, scrub, and terrain classes
- **AWS Terrain Tiles** — Honolulu elevation (Diamond Head, Punchbowl, Round Top)
- **Web Audio API & HTML5 Canvas** — synthesized engine/horn/SFX, pixel-matched '75 Nova dash, Honolulu street blades, and 3D rear-view mirror
- **Google Gemini** — AI-assisted design, modeling, and development
- **[Vite](https://vite.dev/) & [Bun](https://bun.sh/)** — dev server and static bundle for GitHub Pages
- **[Luckiest Guy](public/fonts/LuckiestGuy-License.txt)** — display typography (Apache 2.0)

## Development

```bash
bun install
bun run dev        # local dev server (add -- --host to test on mobile over Wi-Fi)
bun run build      # production build to dist/
```
