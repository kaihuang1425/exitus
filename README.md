# EXITUS

In Blackthorn Manor, all 144 guests got out when the simulated fire started in the kitchen. Move the fire to the entrance hall and 29 of the same guests fail to escape. EXITUS lets you replay that run, follow an individual guest, or try a change to the building and run it again.

[Open the simulator](https://exitus-ochre.vercel.app/app.html). Pick a sample building or open **Your plan** to import a PNG, JPEG or PDF. The editor lets you correct the rooms, doors, exits and scale before you start. The browser processes the drawing locally.

Built for Kiroween 2026 in the Frankenstein category. EXITUS uses fictional sample plans and illustrative parameters for drill discussion and teaching.

## Run locally

Use Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

Open `http://localhost:5199` for the landing page or `/app.html` for the simulator. Use `npm test` for the test suite, `npm run lint` for type checking, or `npm run build` for the static build in `apps/web/dist`.

## Source

| Path | Contents |
| --- | --- |
| `apps/web` | Landing page, React and three.js viewer, and plan editor |
| `packages/imaging` | Floor-plan detection and editor operations |
| `packages/model` | Shared building format and validation |
| `packages/sim` | Fire, smoke, crowd movement, and scenario comparisons |
| `.kiro` | Specs, steering, and hook configuration |

The [importer spec](.kiro/specs/universal-import/design.md) defines what a drawing should yield. Its [fast-check suite](packages/imaging/src/autodetect.prop.test.ts) generates layouts, draws them, and checks the rooms, doors, exits and scale the detector reports. Separate cases add page frames and title blocks to test whether they affect the counts.

## Credits

The landing page reuses visual elements and `touch-press.js` from Trial Match. The landing page footer credits Unsplash photography, Quaternius character models, and Mixkit fire footage. See [LICENSE](LICENSE) for the project code.
