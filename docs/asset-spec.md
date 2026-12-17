# Island asset spec

The island props are placed by `src/world/placement.ts` (data only) and drawn by
`src/world/props.ts` (one `InstancedMesh` per kind and variant). The vegetation
there now is procedural placeholder art (`src/world/foliage.ts`). A real model
replaces a placeholder by swapping that kind's variant geometries in
`props.ts`; placement does not change. Every model must follow this spec so it
drops in without code changes.

## Style

- Hand-painted storybook toy world: it must match the wooden toy tug
  (`public/models/toyboat.glb`) and the turquoise palette.
- Chunky, rounded, slightly uneven shapes; broad leaves, not thin blades.
- Colour lives in one small texture or in vertex colours; no realistic PBR.
  Lighting is done by the game's toon shader, so don't bake strong light or
  shadow into the texture (a soft painted gradient is fine).

## Every model

| | |
|---|---|
| Format | GLB, one mesh (or one mesh per material), no animation |
| Up axis | +Y; metres |
| Pivot | ground point at the root (trunk base, bush centre), y = 0 |
| Texture | 512 px max, shared atlas preferred, WebP after import |
| Material | one material; base colour only |
| Wind | leaves marked so they can sway: either vertex colour alpha (0 rigid, 1 tip) or a separate "leaves" material |

## Per kind

The game scales each instance, so build at the **unit size** below.

| Kind | Built at | Game scale | Triangle budget | Variants | Notes |
|---|---|---|---|---|---|
| `palm` | height 1 | 16–27 m | ≤ 3,000 | 4–6 by lean | Leans towards +Z. Lean = crown offset / height, about 0.08 to 0.48 |
| `tree` | height 1 | 12–23 m | ≤ 2,000 | 4 | Round crown about 0.3 to 0.4 of the height across |
| `bush` | leaf length 1 | 1.5–5 m | ≤ 500 | 4–6 | Hundreds per island: keep it cheap |
| `flowers` | a 2.5 m patch | 1 | ≤ 800 | 3–4 | A cluster of 5 flowers, warm accents (orange-red, pink, yellow) |
| `driftwood` | length 1 along +Z | 8–14 m | ≤ 300 | 3 | Bleached grey-brown log lying on the sand |
| `rock`, `mossy` | about 1 | per placement | ≤ 1,500 | 5–7 | Quaternius rocks for now |

## Workflow

1. Make **one** hero model first (a palm), drop it in, check it in game light
   from the boat's camera.
2. Only when the style holds, make the rest.
3. Source files go in `assets-src/` (gitignored); compressed GLBs in
   `public/models/`.
