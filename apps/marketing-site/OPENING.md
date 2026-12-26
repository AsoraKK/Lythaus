# Homepage opening

The homepage opens with a single amber light sweep. The full Lythaus wordmark is visible at low intensity from the first frame. An angled reflection follows the letter contours and leaves the letters off-white. Navigation, copy and controls stay visible throughout.

## Artwork and palette

`OpeningWordmark.astro` inlines `web/wordmark-scene.svg` and `web/wordmark-light.js` during the Astro build. The scene references the approved `lythaus-wordmark-white.5ba0451347e2.svg`. Its contours occupy the central 598 units of a 1000-by-166 viewport. The moving light spends most of its time on those contours, with a faster entrance and exit through the margins.

`palette.css` shares the four-colour contract with Flutter and `design/tokens.json`: canvas `#242321`, surface `#302E2B`, reading text `#F5F3EE`, accent `#EFC58D`. There are no brightness/saturation filters creating additional source colours. The static wordmark and LH symbol inline the exact approved SVG geometry with `currentColor` fill, inheriting the reading-text token. Their source asset bytes remain immutable. The static representation does not require JavaScript, masks or filters.

`home-opening.css` sizes the scene inside the wordmark slot. The homepage uses native Web Animations with one start time for the beam, reflection and exposure mask.

## Timing and interruption

The homepage waits up to 300 ms for fonts. The timeline starts as soon as the scene is ready.

| Time | Behaviour |
| --- | --- |
| 0–120 ms | Full wordmark at 40% opacity |
| 120–1200 ms | One left-to-right light passage; the compact source stays central |
| 1200–1320 ms | Warm spill decays beyond the final letter |
| After completion | Only the original static artwork remains visible |

The scene box and content positions remain fixed. There are no copy entrances or hidden navigation. Pointer, key, touch, scroll, focus, resize, history restoration, page visibility and reduced-motion changes resolve immediately without preventing the interaction. Resolution is idempotent. The 2500 ms bootstrap watchdog handles missing initialization.

The complete static fallback works with no JavaScript, reduced motion, unavailable Web Animations or SVG masks, failed initialization, hidden documents and fragment/history navigation. An eligible full refresh may play once again. The wordmark does not depend on font delivery, and there is no replay during scrolling or normal interaction.

## Release boundary

Astro embeds the two wordmark files from `web/` in the marketing build. The app startup overlay has its own release process. Publishing this site leaves the app, Workers and native launch screens unchanged.

## Validation

Run from the repository root with the pinned dependencies and available browsers:

```sh
npm run marketing:test
npm run build --prefix apps/marketing-site
npm run marketing:validate
npm run marketing:test:browser
```

The browser suite serves the local production build and checks desktop, tablet and mobile completion, static fallbacks, always-visible copy, interruptions, central-source geometry, beam exit, history/refresh behaviour, mobile keyboard navigation, supporting pages, form states and overflow. Report unavailable engines explicitly; do not treat Chromium results as native Safari or Samsung Internet validation.

Keep review screenshots and runtime experiments outside the repository. No deployment or release permission follows from these presentation changes.

## Reading section credits

The two historical plates use local copies of Wikimedia Commons thumbnails. Each SVG wraps an unaltered JPEG and records its source. The homepage gives visible credit and links to the catalogue entry. No third-party requests are needed to render the plates.

- [East side of Eddystone Lighthouse](https://commons.wikimedia.org/?curid=198954208) appeared in *The Penny Magazine* in 1832. The public-domain woodcut uses the 500-pixel thumbnail.
- [Stormy Petrel](https://commons.wikimedia.org/?curid=81558381) is an 1835 engraving by Robert Havell after John James Audubon. The National Gallery of Art released the reproduction under CC0. The example uses the 960-pixel thumbnail. Its radio groups are local illustrations and belong to no form.
