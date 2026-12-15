# Relavium mark

[relavium.svg](relavium.svg) is the source for the robot mark. Its background is transparent. The face details use warm ivory on pine green. Use the SVG for scalable UI and the square PNG exports for fixed-size surfaces.

| Use | Assets |
| --- | --- |
| Small UI and toolbars | [16](png/relavium-16.png), [20](png/relavium-20.png), [24](png/relavium-24.png), [32](png/relavium-32.png), [40](png/relavium-40.png), [48](png/relavium-48.png) px |
| Larger UI | [64](png/relavium-64.png), [96](png/relavium-96.png), [128](png/relavium-128.png), [180](png/relavium-180.png), [192](png/relavium-192.png), [256](png/relavium-256.png) px |
| High resolution | [512](png/relavium-512.png), [1024](png/relavium-1024.png) px |
| Application bundles | [Windows ICO](relavium.ico), [macOS ICNS](relavium.icns) |
| Standalone website | [SVG](../../site/assets/favicon.svg), [32 px PNG](../../site/assets/favicon-32.png), [180 px touch icon](../../site/assets/apple-touch-icon.png) |

The touch icon has an ivory background and extra space around the mark. The website keeps local exports so it can be served from its own directory. To regenerate them and the app files after editing the SVG, run this from the repository root on macOS with Node.js 22.18 or newer.

```sh
node assets/brand/export.ts
```

The export uses the built-in macOS utilities `sips` and `iconutil`. It renders into a temporary directory before replacing each output atomically. A failure during replacement can leave a mix of old and new complete files. Check the diff and rerun the export before committing. It does not change any app configuration.

Run `python3 tools/website/test-packaging.py` on macOS to check the export in a temporary
directory with no tools on the search path. The same command checks the website packager.
