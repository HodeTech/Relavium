# MVP-12 · A softer terminal palette

> [Development results](results.md#entry-decisions-and-shell) · Plan · 2026-12-14 · [Visual system](visual-system.md) · [Terminal settings](access.md)

Keep the page calm. Most cells use the terminal foreground. A small mint word marks completion, a warm amber word holds attention, and a rose verb marks an irreversible choice. Use the same soft cyan for the prompt mark and current step. Leave typed text, paragraphs, targets and code bodies in normal foreground. Reserve lavender for a few syntax tokens. A line containing a failure needs one short coloured phrase. It never needs a red background.

## Reference colours and contrast

The two compositions use the same semantic roles. The dark profile uses light pastel accents. The light profile keeps the pale blue surface and uses deeper versions of the same hues for lettering. A pale yellow word on ivory would be difficult to read. These are **design samples** for an explicitly chosen truecolour profile. The backgrounds below describe the terminal fixture. Never change the user's terminal palette, clear scrollback to recolour it or probe the terminal for a background reply.

| Role | Pastel dark | Contrast on base / soft selection | Pastel light | Contrast on base / soft selection |
|---|---|---:|---|---:|
| Emulator background | `#171B24` | — | `#FCFBF8` | — |
| Sample selection surround | `#293747` | — | `#E0EEF2` | — |
| Foreground reference | `#E4E8EF` | 14.02 / 9.87 | `#283446` | 12.15 / 10.59 |
| Accent · cyan | `#99D8E4` | 10.91 / 7.68 | `#216579` | 6.34 / 5.52 |
| Success · mint | `#A8DEBC` | 11.36 / 7.99 | `#32664D` | 6.46 / 5.63 |
| Failure or denial · rose | `#FFB2B7` | 10.10 / 7.10 | `#963F50` | 6.50 / 5.66 |
| Attention · amber | `#F2D299` | 11.86 / 8.35 | `#77541B` | 6.61 / 5.76 |
| Syntax · lavender | `#C7B9ED` | 9.51 / 6.69 | `#65528F` | 6.43 / 5.60 |
| Secondary · slate | `#ADB9CA` | 8.67 / 6.10 | `#51637A` | 5.94 / 5.18 |

Ratios were calculated on 2026-12-14 from these exact sRGB pairs. Normalize each channel to 0–1, divide by 12.92 through 0.04045, otherwise raise `((c + 0.055) / 1.055)` to 2.4. Weight linear channels by 0.2126, 0.7152 and 0.0722. Divide the lighter luminance plus 0.05 by the darker plus 0.05. Check thresholds before rounding. Use [W3C's contrast method](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) as a design check. Terminal fonts, transparency, dim, bold brightening and user overrides can change the result. The soft surround alone has only 1.42 or 1.15 contrast against the base. Always retain a distinct marker, readable state word and inverse selection treatment. Never rely on fill.

## Planned resolution and fallback

Use the [unit 1 colour precedence](visual-system.md) first. When colour is off, emit no palette colours regardless of saved profile. When enabled, the proposed operator values are `terminal`, `pastel-dark` and `pastel-light`. Treat absent and unknown strings, including the historical `dark`, as Terminal and leave them unchanged until an explicit save. These are planning values only. Do not interpret an existing unversioned string as consent to change colours.

Truecolour support establishes colour depth only. Never infer background brightness from it. On explicit preview, explain which background the profile assumes and show **Use Terminal colours** in the default foreground. Apply a matching choice only after confirmation. When the operator reports a mismatch, the background is unknown to them or they cancel, offer Terminal without changing the previous saved choice. An explicitly confirmed profile can be wrong after a terminal change. Keep a visible text reset action in normal foreground. Never query the terminal for its background.

For mismatched and custom samples record actual cell styles, selected profile, available depth, fallback reason and ability to read and reset the control without accent colours. A mismatch is an unverified contrast case. Only the two specified fixture pairs support the numeric claims.

## How to offer the choice

1. In `/settings terminal` add **Colours** with **Terminal**, **Pastel dark** and **Pastel light**. Default to the terminal's own ANSI palette when background or colour depth is unknown. Offer the appropriate soft samples side by side or in sequence on first explicit visit. Show one small preview with ordinary text, a selected row, a hint, running, waiting, success, failure and a code fragment. Do not interrupt startup. Escape restores the previous choice without a write.
2. Use the shared colour decision in unit 1. Apply the pastel roles only with explicit selection and confirmed truecolour support. The normal terminal foreground remains the body colour. Never approximate RGB via an untested ANSI index. A limited terminal uses its native semantic colours and states **Saved · using terminal colours here**. With colour disabled, suppress all colour attributes, preserve the saved choice and spell out outcomes. Inverse and bold follow the existing emphasis policy. Plain and machine output do not receive a theme chooser.
3. Retain previously unrecognized `preferences.theme` strings without silently activating them or overwriting unrelated settings. Establish the exact stable values and fallback in the [configuration reference](../../../reference/contracts/config-spec.md) and typed operator writer before activation. Scope to the operator, save one choice, preview using local sample data, apply at the next safe render boundary without disturbing cursor, scroll, history or approval guards. Support returning to Terminal. Keep **Reduce motion** independent. No new package, RGB parsing field, public slash command or environment change.
4. Test the real painter at full colour and limited depth, light/dark emulator fixtures, nonempty and empty [NO_COLOR](https://no-color.org/), explicit flags and a terminal that ignores dim. Test no accidental colouring of redirects, keys, untrusted content or inactive backdrop. Include an emulator with altered cyan and a mismatched saved choice. Show how to return to Terminal using words alone. Capture the exact profile with each as-built frame. Broader user themes, translated strings and the high-contrast and colour-vision presets stay in Phase 2.6.L.
