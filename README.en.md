# 声声入画 Stemscape

[中文说明](README.md)

A stem-driven music visualizer. The Chinese name, 声声入画, means "every sound goes into the picture". Turn the stems of a song into one moving picture. Each stem drives one thing in the scene: the kick pumps the ring in the middle, the bass runs along the floor, the melody falls as stars, guitars strike as lightning. Lyrics and your own image and video blocks go on top, and the result is exported frame by frame as 1080p video. Everything on screen is computed frame by frame by code from the audio; none of it is an image made by generative AI.

The interface comes in English and Chinese. Until you switch it, it starts in Chinese when the Windows regional format or the top language in the Windows language list is Chinese (even with an English display language), and otherwise follows the browser's language; the "中文" / "English" button next to the colour button at the top right (also on the home page and in the new-song steps) switches it. The button names below are quoted as they appear in the English interface.

![The editor: one card per stem on the left, the picture in the middle, the things in the picture on the right. The song is the built-in demo, Jingle Bells.](截图/编辑器.jpg)

## Download and run (Windows)

Needs Windows 10 or 11 (64-bit) with Edge or Chrome installed (Edge ships with Windows). The editor opens in an app window of that browser, and exports are rendered by a hidden, muted instance of it.

1. Download `Stemscape_Windows_<version>.zip` from Releases and extract the whole folder. (The "Source code" archives and the `ffmpeg-…-source` file next to it are source code; you do not need them to use the program.)
2. Double-click `声声入画.exe`. Python, numpy and ffmpeg are bundled; there is nothing else to install.
3. To see what it does first, click "Try the demo: Jingle Bells" on the home page. A few seconds later a finished demo opens (Jingle Bells, the picture above): eight synthesized stems, a score, lyrics and a ready-made scene that you can play, change and export.
4. For your own song, click "＋ New song" and follow the three steps: the full mix, the stems, the lyrics. Then add effects one at a time on the "Guide" page, or all at once with "Add all as suggested", and export with "Export".

No stems? In step 2 click "No stems, just the mix". The mix is split into low, mid and high bands that stand in for stems.

Windows may stop the first launch:

- "Windows protected your PC" (SmartScreen): click "More info", then "Run anyway". The launcher is not code-signed, so Windows does not know it yet. Its source is `启动器.cs`; all it does is start the bundled Python. To avoid the prompt, right-click the zip before extracting, open Properties and tick "Unblock".
- With Smart App Control turned on (Windows 11), unsigned programs are blocked with no "Run anyway". Turn Smart App Control off in Windows Security > App & browser control, or run from source.

The picture flashes and shakes with the drums. If you are sensitive to flashing lights, be careful; the screen pump ("Overall" page) and the whitening of "Impact" ("Screen whitening") can be turned down.

To remove it, delete the extracted folder and `%LOCALAPPDATA%\声声入画\`.

## What it reads

- **Audio** (mix and stems): wav, flac, mp3, m4a, ogg, aiff.
- **Scores** (optional): MIDI, format 0 or 1. A stem with a score knows the pitch and length of every note; without one, onsets and pitches are estimated from the audio. A score that starts earlier or later than the audio is aligned automatically and can be nudged by hand.
- **Lyrics**: .lrc, .srt, .vtt, .ass / .ssa, or plain text that you time by tapping Enter while the song plays. The text encoding is detected (UTF-8, UTF-16, GB18030, Big5, Shift-JIS). Two lines at the same time are read as original and translation.
- **Your own blocks**: images (png, webp, jpg) and videos (mp4, mov, mkv, webm). Either can show up for just part of the song, fading in and out.

Every file you add is copied into the song's own project folder, by default under `Documents\Stemscape\` (`Documents\声声入画\` if that folder is already there).

## Two looks

Every effect can be drawn in either of two looks, picked for the whole picture on the "Overall" page and per effect in its own settings.

- **Neon**, what older projects without a look get: everything is a neon tube on a dark, tinted background. A tube has four layers from the bottom up: a dark gap that lifts it off the glow behind it, a coloured halo, the body, and a core that burns towards white. Tubes come in three weights (at 1080p the core is about 5–6 px for the main things, 2.5 for the supporting ones, 1 for details). The ring, the beams, the falling stars and the sun are reflected in the floor. The punch of a beat goes into the shape, not the brightness: on a hit the core thickens and burns white, the ring springs out and sends a wave across the floor, and the frame as a whole hardly brightens. Things switch on and off like neon signs, with a flicker. Measured on the demo with everything else off, a kick lifts the average brightness of the frame (320×180 grey, 0–255) by 5–6 levels for the ring and by at most 3 for anything else, and a whole song has no more than 3 big flashes (a jump of 18 levels in one frame) in any 10 seconds.
- **Comic**, what a new song starts with: solid flat shapes with dark edges; a beat springs the shapes and pushes the picture with ripples and the camera.

How far the bloom spreads ("Bloom spread", `post.tail`) follows the look unless you set it: 0.5 for neon, so the light stays close to the tubes and the black stays black; 1 for comic. So does the screen pump on the kick ("Screen pump", `pump.amount`): 0.03 for neon, 0.09 for comic. Neon tubes already burn close to white, so lifting the whole frame on every kick turns into flashing.

A song can also change looks part-way, so one look does not wear thin: each section can pick neon or comic ("Look" in the section table, `sections[i].look`) and keeps it until the next section that picks one. With a wipe, the change rides the seam: outside it the old look, inside it the new one, the edge drawn in the new look. Without a wipe the look changes on the section's first frame. The section's look only applies to effects without their own `hit`, and the finish (bloom, chroma, vignette, grain, bloom spread) and the screen pump switch to that look's own set. A lyric line, and the title card, keeps one look from the moment it appears until it leaves: the look of the section it is in 0.3 s after it appears, since a section usually starts on a line and the line, snapped to its note, often comes a few milliseconds early.

A section can also change styles ("Style" in the section table, `sections[i].style`): from that section on, every effect of a kind is drawn in the style picked for it, for example `{"sky": "aurora", "ring": "halo"}`, until the next section that picks one for that kind; `"own"` goes back to each effect's own style. A style change rides the section's wipe just like a look change does, and leaves the finish, the screen pump and the colour fade alone.

## Crayon effects

The "Crayon" group in the "+ Add" panel is drawn entirely in code with a hand-drawn crayon feel (rough outlines, a faint weave), and works in both looks: backdrop, rays, halftone, paper texture, string of lights, snow, party popper, confetti, hopping stars, hand-drawn burst, torch, eyes in the dark, big shadow. The backdrop needs a picture of yours; the rest show up as soon as you add them, already placed, coloured from your palette and set to a fitting stem. Move and size them with the sliders on the right; ↺ next to a slider goes back to how it was when you added it. The torch, the burst and the shadow also have a box you can drag on the picture. The party popper and the confetti can follow a stem or "Start of each section" (`"track": "@sections"` in the project file).

## Privacy

- The program never connects to the internet. Its local server listens on `127.0.0.1` only and refuses requests from any page that is not its own.
- Recent projects, settings, the window's browser profile and a log are kept in `%LOCALAPPDATA%\声声入画\`.
- Exported videos contain picture and sound only. Tags in your audio files are not copied into them.

## Run from source, build

- Python 3 with numpy (Pillow for screenshots), ffmpeg on PATH, Edge or Chrome. Then `python server.py --open`.
- `python 打包.py` builds the standalone folder; `python 自查.py` holds the regression checks.
- The full manual is [README.md](README.md) and the design notes are [设计.md](设计.md), both in Chinese.

## License

Copyright © 2026 肉肉皮. Released under GPL-3.0-or-later, see `LICENSE`. Videos you make with the program are yours: under section 2 of GPLv3 the output of a covered program is covered only if the output itself constitutes a covered work.

The packaged build also carries FFmpeg, Python, NumPy, Pillow and two fonts, each under its own license. See `第三方许可.md`.

The demo song is Jingle Bells. Its tune and English words were published by J. L. Pierpont in 1857 and are in the public domain. The arrangement is written and synthesized by the program itself (no recording is used), and the Chinese lines were written for this demo; the English interface opens its own copy of the demo, sung in the original English words. The script that makes the song (`示例\铃儿响叮当.py`) is part of the program and under the GPL. The demo song itself (the arrangement, the synthesized audio, the score and the Chinese lines) is additionally dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): use it, change it and post videos of it freely, with no credit and no license notice.
