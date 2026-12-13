# Storm Crossing: Lighthouse Nights

Game Design Document · version 0.1 · 13 December 2026
Status: concept. Nothing in this document has been playtested.
Visual concept: `docs/concept/index.html`

---

## 1. Overview

| | |
|---|---|
| **Working title** | Lighthouse Nights (project: Storm Crossing) |
| **Genre** | Atmospheric open-world boat adventure, with extraction-style night runs |
| **Platform** | Web browser (WebGL 2). Desktop with keyboard and mouse; mobile with touch |
| **Perspective** | Third person, chase camera behind the boat |
| **Session** | One night takes 6 to 8 minutes. A play session is a few days and nights |
| **Players** | Single player |
| **Audience** | Players of atmospheric, decision-driven games (Dredge, Firewatch, Sunless Sea, Outer Wilds) who want tension without twitch skill |

**High concept.** You are the boatkeeper of a lighthouse in a stormy archipelago. By day the home waters are calm. At night the storm comes in from the far sea, and somewhere out there people are drowning. You go out, take who you can, and try to be home before dawn.

**Tagline.** You are not a hero. You are the one who goes out.

**Unique selling points**

- A sea that is the opponent: a high-quality real-time storm ocean, rogue waves and lightning in the browser.
- Lightning as a rule, not decoration: in the dark the world exists only in the instant of a flash.
- Rescue as a moral weight: little room, little time, and you cannot save everyone.
- Difficulty from decisions, never from steering skill.

## 2. Player experience

What the player should feel, in order of importance:

1. **Dread.** The dark, the sound of the sea, the next wave somewhere out there.
2. **The weight of choices.** One more person, or turn now? Go out tonight, or stay?
3. **Relief.** The lee of an island, the beam of the home lighthouse, dawn.
4. **Discovery.** A silhouette in a flash of lightning that was not there before.

The game never tries to make the player feel powerful.

## 3. Identity and tone

**The player is a keeper, not a hero.** You go out because someone has to. You cannot save everyone; the meaning is in trying. The game never calls you a hero, praises you or scores your rescues. If heroism is felt, it comes from the player's own choices.

**Moral weight.** Every night asks what to take (cargo or a person), when to stop, and whether to go out at all. Not every person you rescue is a good one.

**Tone: melancholic.** Fear comes from the sea; sadness comes from what is lost. The game is quiet, not grim: warm cabin light, people talking in the lee of an island, the first grey of dawn.

## 4. Design pillars

1. **Read the wave.** Rogue waves announce themselves early through sound, foam and the horizon. Meeting a wave is easy; what it costs to stop and meet it is the decision.
2. **Lightning reveals.** In the dark, islands, rocks, wrecks and people are visible only when lightning flashes. The player navigates by what they saw a moment ago.
3. **What you carry matters.** People and cargo make the boat heavier and slower to turn. Taking more and getting home safe pull against each other.

## 5. Design rules

These apply to every feature. A feature that breaks one is cut or redesigned.

- **Decision, not skill.** Steering the boat is never the source of difficulty: no station keeping, no precise manoeuvres, no timing minigames. Every mechanic is checked with one question: does it ask for a decision or for skill?
- **Every threat is telegraphed.** The player always has time to react and always knows what the safe action is.
- **Every consequence is visible.** Loss shows on the boat, on deck and in sound. Nothing important happens only inside a number.
- **No instant death, no hit points.** Loss is gradual and comes from a chain of mistakes.
- **Simple rules, grounded presentation.** Few rule states, shown in the world. No arcade lives, no simulator subsystems.
- **Stakes are what the player cares about.** People, cargo, and the time left before dawn.
- **Information the decision needs is always shown.** "Few numbers" never means hiding what a decision depends on. Time is always readable.

## 6. Game loops

**Moment (about 30 seconds).** A flash shows a flare in the east. You turn towards it, the roar of a wave rises on your right, you decide whether to cross open water now or wait in the lee of an island.

**Night (6 to 8 minutes).** Leave the lighthouse at dusk. Find people and wrecks by lightning and flares. Rescue and salvage, hide in shelters, cross open water. Return before dawn with what you have left.

**Day.** Calm home waters. Repair, fish, learn the zones in daylight, talk to the people you brought home. In the evening the storm shows on the horizon: go out tonight or not?

**Meta.** The people you rescue stay at the lighthouse and tell their stories. Each night you can improve one thing. Slowly the archipelago and its mystery open up.

## 7. Controls

| Action | Keyboard | Touch |
|---|---|---|
| Throttle and reverse | W / S | Joystick |
| Steer | A / D | Joystick |
| Stop and hold (rescue, salvage) | One key, to be assigned | One button |
| Camera | Mouse drag, wheel | Drag, pinch |

Controls exist in the current build except stop and hold. The boat responds quickly and predictably; it never fights the player.

## 8. Mechanics

### 8.1 The boat

The boat handles simply and forgivingly. Load is the only factor that changes handling: every person and crate makes it slower to accelerate and slower to turn.

The boat's condition is shown, not counted: a creaking hull, water washing over the deck, cabin lights that flicker. A badly beaten boat is slower and heavier. Sinking requires a chain of bad waves, never a single one.

### 8.2 Rogue waves

- **Telegraph.** A rising roar from one direction, a white foam line on the horizon, then a direction cue on screen. Lead time is long enough to react from a stop (tuned in playtest).
- **Safe action.** Turn the bow or stern into the wave and keep moving. This is always easy.
- **Consequence of being caught side-on or stopped.** The wave washes over the deck: a crate or a person goes overboard, and the boat loses time and speed. The player sees who and what was lost.

### 8.3 Lightning and navigation

- Lightning lights the whole scene for about a second: islands, rocks, wrecks, people in the water, the next wave.
- Flares fired by people in distress keep burning for a while, so a target seen in a flash can be found again.
- **Each flare is a local clock.** It burns for a fixed time and visibly fades before it goes out. When it goes out, those still in the water there are lost. This, not dawn, is what makes the player hurry.
- Each lighthouse has its own beam rhythm. The home lighthouse is always visible and always leads home.
- Little HUD and no minimap during the night.

### 8.4 Rescue: stop and take

1. **Approach.** Getting close to a person is easy.
2. **Stop.** One input stops the boat and holds it in place automatically. While stopped, the boat cannot steer or turn to a wave.
3. **Take.** Each person needs a few seconds to climb aboard. Room on deck is limited (MVP: 4 people).
4. **Decide.** If a wave is telegraphed while you are stopped, you can feel roughly how much time is left. Three in the water and time for two: take two and turn, or gamble on the third.

People left in the water drift. After the wave you may find them again, or you may not.

### 8.5 Salvage

Crates float near wrecks and are taken the same way as people: stop, wait, take. Cargo pays for repairs and improvements. It competes with people for room on deck.

### 8.6 Shelter

The lee side of an island is calm: no rogue waves reach it. Shelters are where the player rests, waits for a wave to pass, and decides on the next crossing. Open water between shelters is where the danger is.

### 8.7 Dawn and failure

- **The clock is dawn.** A small night dial at the top of the screen shows the moon setting and the sun rising, like Dredge's time dial; no numbers. The sky greying is atmosphere, not the clock.
- **The storm is strongest before dawn.** The last part of the night is the most dangerous, not the safest.
- **Caught at sea by dawn.** The storm throws the boat ashore. The boat is damaged and some of the people on deck are lost.
- **Sinking.** The night ends. The keeper survives; the people on deck do not.
- **The game always continues.** There is no restart and no reset of progress.

### 8.8 Storm model

The storm has two axes. **Time of day sets its strength; place sets its character.** Every zone exists day and night: by day it is a weak version of itself, by night the full one.

| Zone | Day | Night |
|---|---|---|
| Home waters | Calm | Storm, with shelters nearby |
| Fog bank | Light haze | No lightning visible; only sound and lighthouse beams |
| Lightning field | Distant thunder | Constant flashes show everything; the biggest waves |
| Wave channel | Long, gentle swell | A corridor of rogue waves between two islands |
| Far waters | Never calm | The strongest storm |
| The eye | A calm spot inside the far waters | Still calm |

Days are for learning the zones safely; nights are for using that knowledge.

### 8.9 Fishing (day)

A short, simple day activity. It is never a minigame and never an economy of its own. It gives money for fuel and repairs, hints about where tonight's storm will be weaker, and odd objects that lead into the mystery.

### 8.10 The lighthouse and harbours

The home lighthouse is the hub: repair, one improvement per night, and the people you rescued live there. Smaller harbours on other islands are added later: bring a rescued person home, buy fuel, hear a new story.

The list of improvements is not designed yet (see Open questions).

## 9. World

**Level design rule: distances are measured in time.** Routes are sized against the length of the night, so that one target is comfortable and two are a gamble. The shelter sits between home and the far water, so the rhythm is: cross, breathe in the lee, go further.


An open archipelago around the home lighthouse, with no fixed routes. Geography carries the rules:

- **Islands are shelter** (8.6).
- **Lighthouses are landmarks** (8.3).
- **Distance means danger and mystery.** The farther from home, the stronger the storm. Wrecks and ruins lie far out.

Below the surface live whales, jellyfish and the ruins of something old. Lightning and the boat's own lights sometimes show them.

## 10. Narrative and mystery

Home waters calm down every day. The far sea never does. Every night its storm comes towards the archipelago. Somewhere inside the far waters is the eye: a place that is always calm.

The story is told through the people you rescue, the objects you find and the places you reach. There are no cutscenes and no quest log. The reward is understanding, not loot.

The story itself is not written yet.

## 11. Art and audio direction

**Visual: painterly toon.** Stylised, not realistic. Direction: between Dredge (dark, foggy, fearful, readable) and Sea of Thieves (stylised storm waves). The current realistic renderer is moved towards this step by step, one element at a time, each behind a switch until it is accepted.

- **Shapes:** simple, strong silhouettes, little surface detail. A person, a crate, a wreck must read at a glance.
- **Shading:** 2 to 3 tones per surface with soft-edged steps, no photographic falloff.
- **Palette:** hand-picked, small. Night is cold (ink blue, slate, teal); everything human is warm (red hull, amber windows, lanterns, flares, the lighthouse beam). Dawn brings grey-violet light and a warm band in the east. Day is pale and quiet in the same family.
- **Atmosphere over detail:** fog, light shafts and silhouettes carry depth and mood.
- **Sea:** the wave simulation stays; its look is simplified into colour bands and drawn foam lines.
- **Lightning** turns the whole scene into a flat, bright silhouette for an instant.
- **Order of migration:** sky, then sea colour and foam, then islands and props, then the boat.

**Audio.** Audio carries the threat. Every wave is heard before it is seen; direction must be readable on headphones and on phone speakers. Thunder follows lightning with a delay that tells distance. People on deck can be heard. Music is sparse and used for relief, not for action.

**UI.** Diegetic first: the state of the boat, the deck and the people is shown in the world. On-screen UI is limited to the night dial, the wave direction cue, interaction prompts, and menus in the lighthouse.

## 12. Scope

### 12.1 MVP: one night (vertical slice)

**In:**

- The existing night storm scene, one zone.
- A home island with a lighthouse and one shelter island, with one open-water crossing between them.
- Two wrecks, each marked by a flare that burns down: a near one on the way to the shelter (fewer people, long flare) and a far one out in open water (more people, short flare). There is not room on deck for everyone; reaching both is possible but tight.
- Stop and take, room for 4 on deck, load affecting handling.
- Telegraphed rogue waves with visible consequences.
- A six-minute night with a night dial; soft failure.

**Out:** day scene, fishing, lighthouse hub and improvements, harbours, other zones, story, menus.

**Success question:** *Was this night tense, and did your decisions feel heavy?* The MVP deliberately has no meta loop, so it is not asked to make players come back; it is asked to make one night matter.

### 12.2 Roadmap

Each step must be playable on its own.

1. **One night (MVP).**
2. **Load and a second zone.**
3. **Lighthouse hub:** people stay, one improvement per night, first story fragments.
4. **Day:** calm sea, day lighting, fishing, the evening decision.
5. **Archipelago:** more islands, harbours, far zones, ruins and the mystery.

### 12.3 Cut

Racing, a separate zen mode, fishing as an economy or minigame, hit-point counters, simulator subsystems (leaks, pumps, rudder damage), wind and drift as a steering challenge, hero fantasy.

## 13. Technical baseline

The game is built on a fork of Storm Passage (upstream: heldeneye/storm-passage): Three.js, WebGL 2, Vite, TypeScript.

| Exists | Location |
|---|---|
| Ocean wave spectrum, wake, rogue waves | `src/ocean/` |
| Boat physics, keyboard and touch controls | `src/simulation/vessel.ts`, `controls.ts`, `touch.ts` |
| Rain, lightning, spray, audio | `src/atmosphere/` |
| Whales, jellyfish, underwater ruins, encounters | `src/depth/`, `src/simulation/encounters.ts` |
| Camera, post-processing, tests | `src/simulation/camera.ts`, `src/render/`, `test/` |

**Main technical risks**

1. **Shelter.** The ocean is the same everywhere; calm water in the lee of an island needs waves that vary by location.
2. **Islands and coastlines.** None exist. Terrain, shoreline foam and lighthouses must be added.
3. **Mobile performance** with islands, people and more lights on top of the current ocean.
4. **Licence.** The upstream repo has no licence file. Terms must be checked before any distribution.

## 14. Open questions

- How long is the day phase: a full playable part, or a short interlude?
- How is the story told in practice: dialogue, objects, places?
- What can be improved at the lighthouse?
- How big is the archipelago at release?
- Key for stop and hold.
- Final title.

## 15. References

Lessons, not copies.

| Game | Lesson |
|---|---|
| Dredge | Narrow focus; safe day and dangerous night; atmospheric dread |
| Firewatch | Diegetic interface; a quiet, human tone |
| This War of Mine, Papers, Please | Moral weight in small, constrained choices |
| Death Stranding | The terrain is the opponent; here, the sea |
| Sunless Sea, Outer Wilds | Exploration rewarded with story and understanding |
| Extraction games (Subnautica, extraction shooters) | Go out, gather, return before you lose it all |
| Souls games, Hades | Every attack is telegraphed |
| Breath of the Wild | If you can see it, you can go there |
