# REVIEW

## Creative calls

Six 8.4s vertical sample reels from the existing landing clips. Each one keeps the footage, adds a punch-in, SAMPLE REEL chip, kicker, hook, lime crop marks, magenta progress bar, three designed caption lines, and a lime end card. Captions are written lines because the source clips have no speech. No music or voiceover: the landing player is muted, and the films stay under 15s.

Storylines not built: talking-head captions, beat-synced music cuts, and a product UI demo.

## Measured

- `check --json`: ok, 0 errors. Layout, contrast, motion assertions, and craft passed.
- Snapshots at 0, 0.3, 1.2, 2.3, 4.2, 5.9, 6.05, 6.3, 7.9, 8.15s on the default night-street row. Frame 0 now holds SAMPLE REEL and the hook at full opacity.
- Decoded frames from all six batch renders, including the bright phone-skate and room-projector rows after dark title plates.
- Phone-width review sheet from the earlier `--review` pass; type stayed readable.

## Inspected

- Hook and first caption are on screen in the first beat.
- Caption chips sit over the lower third with a dark plate and magenta bar.
- Cut to the end card at 5.96s; the lime card is fully up by 6.05s and holds through 8.15s.

## Weakest shot

The end card is a still hold after a hard cut. With more time I would keep a last footage frame under a smaller card so the street does not drop away.

## Warnings kept on purpose

- `nested_structure_needs_subcomposition` on chrome, captions, and end: kept on the root so batch `--strict-variables` can swap footage and copy per row.
- `audio_none`: source clips are silent and the landing reels autoplay muted.

## Audio

Measured with `hyperframes audio` on `renders/night-street.mp4`: no audio stream. I measured that without hearing it. The landing copies are also silent.
