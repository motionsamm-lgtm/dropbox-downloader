# GOB — "Tired of Downloading?" 80s infomercial: video brief

> **Superseded on 4 Dec 2026 by VIDEO-BRIEF-v2.md.** Kept for reference only.

Source of truth for the edit. Script approved by Sam on 3 Dec 2026 (live doc: https://claude.ai/artifact/Uwjmz84R1NEYP6EiDZKAze).

## The idea

A 90-second fake 80s TV infomercial. Dave, a hopeless video editor, suffers every Dropbox download disaster in grainy, faded vintage colour, until GOB bursts in, in crisp new-retro colour, and fixes them all. The joke is the format (booming announcer, overacted struggle, "There HAS to be a better way!", "But wait, there's more!", a price countdown ending at FREE). The product half is not a parody: real GOB screens, real GOB style.

- Format: one 16:9 main cut, 1920×1080, about 1:30. No reel cut.
- Audience: video editors and creatives who download big client folders from Dropbox links.
- Why it stops the scroll: the first words are "downloading from DROPBOX?". IDM and FDM get their own disaster. A Google Drive gag near the end tells Drive users honestly it isn't for them yet.

## Look and motion

Two worlds that collide at the switch (shot 10, 0:42).

| | Before (the problem) | After (GOB) |
| --- | --- | --- |
| Frame | 4:3 inside black pillarbox bars | Snaps to full 16:9 |
| Colour | Faded vintage colour: warm, washed-out, lifted blacks, slight orange-and-teal tint, colour bleed, heavy grain | Retro Pink #FF8AD8, 80s Coral #FF5A4E, Night Matte #2A2629, teal #5BBFBA, lavender #D9B8FF, cream #FFF8F2, ink #1E1A1D |
| Texture | VHS tracking lines, tape noise, chroma smear, "PLAY ▶" and a timestamp in the corner | Light film grain (same as the GOB icon), nothing else |
| Graphics | Cheap 80s infomercial chyrons: chrome gradients, starbursts, drop shadows, in washed-out VHS colour | GOB style: 2.5 px ink outlines, hard offset shadows, pill buttons, cards that bounce in, moving progress stripes |
| Type | Chunky italic chrome titles, typewriter captions | Bricolage Grotesque 800 headlines, Silkscreen pixel readouts, DM Sans body |
| Music | Cheesy mall-synth jingle, slightly warped like a stretched tape | The same jingle "fixed": clean, punchy, chiptune lead |
| SFX | VHS hiss, sad trombone, record scratch, dial-up screech, studio "awww" | 8-bit coin on every VERIFIED, ka-ching on FREE, applause |

**Motion rule (both halves):** retro is only the surface. Every move follows the SaaS explainer skill: smooth eased camera pushes and pans, kinetic type building in word by word, UI zoom-ins on the exact button or number, masked and match-cut transitions, overshoot-and-settle on cards. No tape wobble, no stop-motion stutter, no cheap 80s zoom-and-spin. Grain, VHS lines and colour bleed are a texture layer on top and never drive the movement. On the GOB side also match the app: buttons press in 3 px with the shadow collapsing, cards bounce in with cubic-bezier(.2,1.4,.4,1), progress stripes slide.

**The switch:** the TV channel clicks, the picture squeezes to a thin white line like an old CRT switching off (a fast, eased mask), then opens out in clean, saturated GOB colour with a pixel wipe.

## Cast

- **The Announcer:** booming, overexcited 80s baritone who treats a stuck progress bar like a national tragedy. Fast, leans on CAPITAL words.
- **Dave, the editor:** an illustrated creative stuck in his bedroom studio, in the spirit of the "Discord mod" meme setting (affectionate, never mocking his body): dark room lit by RGB LED strips and two glowing monitors, gaming chair, headset round his neck, hoodie, messy hair, energy-drink cans, pizza boxes, sticky notes, a ring light, posters on the wall, a mug that says "FINAL_final_v3". Overacts everything. In the GOB half the same room is tidy, the blinds are open, and he's calm and smug.
  - **Built as a rigged puppet, not one flat image.** Every part is its own layer and animates on its own: head, eyes (blinks, darts), eyebrows, mouth (lip-sync to his VO lines), torso, each arm, hands, headset, chair (swivels), and every prop (cans topple, pizza boxes stack, monitors flicker, RGB strips cycle, calendar pages fly). No "one image plus camera zoom" shortcuts: the camera can move, but the character and props must act.
- **GOB, the monitor:** the GOB app icon (`assets/gob-2-icon/coral/icon-1024.png`, source monitor `assets/gob-2-icon/monitor-source.png` on branch gob-2-icon) as a character. Never speaks; its screen talks. Enters like a superhero, hops on every VERIFIED.

## Script (19 shots, ~1:30)

| # | Time | Picture | Voice | On screen | Sound | Screen source |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0:00–0:03 | **Hook.** Extreme close-up of Dave's eye, a progress bar reflected in it. Pull back fast: Dave, 3 a.m., face lit by a download stuck at 99%. | ANNOUNCER: "Are YOU a video editor… downloading GIANT client files from DROPBOX?" | DOWNLOADING FROM DROPBOX? | Heartbeat, VHS hiss, synth sting on "DROPBOX" | disasters `stuck99` |
| 2 | 0:03–0:06 | **Title card.** Chrome italic title builds in word by word over a starburst. | ANNOUNCER: "Then you know… THE STRUGGLE." | THE DROPBOX DOWNLOAD STRUGGLE | Audience "ooooh" | — |
| 3 | 0:06–0:12 | **It just stops.** Dave pastes a Dropbox link, clicks Download on a 48 GB folder, thumbs-up, leaves for lunch. Back with a sandwich: "Failed – Network error." Sandwich drops in slow motion. | ANNOUNCER: "You start a big Dropbox download, leave for ONE sandwich…" DAVE: "Nooooo!" | IT JUST… STOPS. | Fast ticking, record scratch, slowed "noooo" | disasters `link`, `downloading`, `failed` |
| 4 | 0:12–0:17 | **Resume? Back to zero.** Dave clicks Resume. Bar slides back to 0 B. Push in on his face. | ANNOUNCER: "Hit resume? Back. To. ZERO." DAVE (whisper): "Forty-eight gigs… gone." | 0 B OF 48.2 GB | Sad trombone | disasters `zero` |
| 5 | 0:17–0:26 | **The "pro" tools.** Dave in safety goggles installing two boxes labelled IDM and FDM. Montage: one stops at 99%, one says the link expired, one says resume isn't supported. | ANNOUNCER: "So Dave tried the PRO download managers. IDM! FDM! And they STILL…" AUDIENCE (game-show shout): "NINETY-NINE PERCENT!" | IDM? FDM? STILL STUCK. | Power-up jingle, buzzer, crowd shout | disasters `manager` |
| 6 | 0:26–0:31 | **The 99% curse.** Bar frozen at 99%. Calendar pages fly, pizza boxes stack, beard hits the floor. Last beat: a skeleton in Dave's hoodie, headphones on. | ANNOUNCER: "Ninety-nine percent… for DAYS." | 99% · 99% · 99% | Spinner loop, crickets | disasters `stuck99` |
| 7 | 0:31–0:35 | **The crawl.** A pixel snail carrying a folder overtakes the progress bar. Speedometer: 4.8 MB/s. | ANNOUNCER: "Crawling along at four-point-eight megabytes a second!" | 4.8 MB/s | Snail whoosh, "awww" | disasters `crawl` |
| 8 | 0:35–0:40 | **One by one.** "File 1 of 47." Sun sets behind Dave clicking file after file; his mouse hand is in a cast. "File 2 of 47." | ANNOUNCER: "And forty-seven files… ONE. BY. ONE?" | FILE 2 OF 47 | Knuckle crack, sad clock chime | disasters `onebyone` |
| 9 | 0:40–0:42 | **Rock bottom.** Dave on his knees in the rain (a sprinkler), fists to the sky. | DAVE: "There's GOT to be a better way!" | | Thunder | — |
| 10 | 0:42–0:46 | **The switch.** CRT squeeze to a white line, opens out into Retro Pink. GOB monitor lands with a bounce, screen grins. | ANNOUNCER: "There IS! Introducing… GOB! The downloader built for DROPBOX links!" | GOB · MADE FOR DROPBOX LINKS | Channel click, power-on thump, choir "aaah", jingle as chiptune | — |
| 11 | 0:46–0:52 | **One link, whole folder.** Paste a Dropbox folder link, "DROPBOX FOLDER" chip pops, Start, card bounces in, files download together. | ANNOUNCER: "Paste ONE Dropbox link. The WHOLE folder comes down together. Not one by one. ALL of it!" | ONE LINK · WHOLE FOLDER | A pop per card | GOB demo `paste`, `start` |
| 12 | 0:52–0:57 | **Brutal speed.** Flip Brutal on, TOTAL SPEED climbs. Cut to Dave, hair blown back like a wind tunnel. | ANNOUNCER: "Flip on BRUTAL SPEED and watch it GO!" | BRUTAL SPEED | Engine rev, whoosh | GOB demo `brutal` |
| 13 | 0:57–1:03 | **Real resume.** Dave yanks the router plug (cartoon spark). PAUSED · PROGRESS SAVED. Plug back: carries on from 63%. | ANNOUNCER: "Wi-Fi died? Laptop fell asleep? GOB carries on RIGHT where it stopped!" | CARRIES ON FROM 63% | Plug pop, 8-bit coin | GOB demo `offline` |
| 14 | 1:03–1:08 | **Bye-bye 99%.** 99%… gasp… 100%. VERIFIED stamp slams on (motion-graphics overlay), confetti, monitor hops. | ANNOUNCER: "And 99% forever? NOT ANYMORE! Every file finishes, and every file gets CHECKED!" | 100% · VERIFIED | Drumroll, gasp, coin, applause | GOB demo `verified` |
| 15 | 1:08–1:12 | **Life back.** Dave on a deck chair with the sandwich and a ukulele; picture-in-picture shows GOB still going. | DAVE (smug): "I started it… and went and lived my life." | START IT. LEAVE IT. DONE. | Lazy ukulele jingle | GOB demo `brutal` (PiP) |
| 16 | 1:12–1:17 | **But wait.** Starburst in GOB colours; feature cards bounce in. | ANNOUNCER: "But wait, there's MORE! It checks every file, updates itself, and works on Windows AND Mac!" | BUT WAIT, THERE'S MORE! · CHECKS EVERY FILE · UPDATES ITSELF · WINDOWS + MAC | Whoosh per card | GOB demo `history`, `themes` |
| 17 | 1:17–1:22 | **The price.** $199.99, $99.99, $49.99 slam in and get crossed out. Giant tag: FREE. | ANNOUNCER: "How much would YOU pay? Two hundred? Ninety-nine? Forty-nine?! …It's FREE!" | FREE | Ka-ching per tag, audience roar | — |
| 18 | 1:22–1:25 | **The Google Drive guy.** A hand shoots up from the audience. | AUDIENCE MEMBER: "Does it work with Google Drive?" DAVE: "Not yet, buddy." ANNOUNCER (fast): "Dropbox links only! Google Drive coming soon!" | GOOGLE DRIVE: COMING SOON | Record scratch, one laugh | — |
| 19 | 1:25–1:30 | **Call now.** Night Matte end card, GOB icon, big landing-page link, "Operators are standing by*", fine print crawl. | ANNOUNCER: "Download GOB today! Operators are standing by!" DAVE (whisper): "There are no operators." | motionsamm-lgtm.github.io/dropbox-downloader · *There are no operators. Just click Download. · GRAB EVERY BYTE. | Final sting, VHS eject clunk | — |

**Fine print (shot 19, scrolls fast):** Dave is a fictional character. Disasters are dramatized from real editors' complaints; your results with other apps may vary. Dropbox, Internet Download Manager (IDM) and Free Download Manager (FDM) are trademarks of their owners; GOB isn't affiliated with any of them. Works with Dropbox share links; Google Drive isn't supported yet. GOB cannot fix your client's feedback.

## Screen sources

- **Brutal speed on screen: 10 MB/s.** This is Sam's real number, measured on an 87 Mbps line (87 Mbps ≈ 10.9 MB/s), so GOB is using almost the whole connection. Use `&speed=10`. Never show a higher number.
- **GOB shots (11–16): the real GOB 2.0 UI** in demo mode, branch `gob-demo-mode`: `cd app; npm run demo`, open `http://127.0.0.1:4321/?demo=<scene>` at 1920×1080, 100% zoom, full screen. Scenes: empty, paste, start, brutal, offline, verified, history, themes. `&autoplay=1`, `&cursor=0`, `&speed=<real MB/s Sam has seen>`. Stills: `app/demo/capture.mjs` (see `app/demo/README.md`). The real UI has no VERIFIED stamp, confetti or Wi-Fi toasts: add those as motion-graphics overlays.
- **Disaster shots (1, 3–8):** `marketing/infomercial/download-disasters.html` on this branch. `?scene=link|downloading|failed|zero|manager|stuck99|crawl|onebyone`, `?autoplay=1`, `?vhs=0` to turn off the built-in vintage grade. Generic on purpose: no real Dropbox, IDM or FDM interfaces or logos. Sam may swap in his own screenshots of the real apps if he chooses.
- **Fallback GOB mock:** `marketing/infomercial/gob-screens.html` (same scene names) if demo mode can't run.

## Claims (must stay true)

- Safe to say about GOB: resumes after a drop or a restart; whole Dropbox folders in one go, several files at once; Brutal speed; every file checked before it gets its real name; queue and history; updates itself; Windows and Mac; free; no account or sign-in.
- Not allowed: "Dropbox caps you at 5 MB/s" as fact (the 4.8 MB/s scene is a labelled dramatization); GOB speed numbers that aren't real (the only tested figure: a 20-file Dropbox folder went from 114 s in 1.2.4 to 33 s in 2.0, about 3× faster; use only with that context); Google Drive support; real logos or copied app interfaces; real people as Dave; anything styled as a real customer review. Name Dropbox, IDM and FDM in voice and captions as words; frame IDM/FDM as Dave's experience.

## Notes for the build

- The announcer reads fast and loud; leave ~0.3 s gaps after the big words for SFX.
- End-card link must be readable on a phone; hold it at least 3 s.
- Icon assets: branch `gob-2-icon`, folder `assets/gob-2-icon/` (coral is the official colour).
