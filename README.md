# 🎁 Secret Santa Wrapped

A live party game: everyone guesses who is whose Secret Santa on their phone, the TV reveals each
pairing with drumrolls and confetti, and the night ends with a year-in-review style **"Wrapped"** show.

One Node server runs on the laptop that's plugged into the TV. Phones join over the same Wi-Fi, or from
anywhere (mobile data, another house) with `npm run party`. No accounts, nothing to deploy.

| Screen | Open on | URL |
|---|---|---|
| 📺 TV | the laptop (fullscreen) | `http://localhost:3000/tv` |
| 📱 Players | everyone's phone (scan QR on TV) | `http://<laptop-ip>:3000/play` |
| 🎛️ Host | Host's phone | `http://<laptop-ip>:3000/host` + PIN |

## Setup (once)

1. Install Node.js 22+ (already on this laptop). Older versions run the game but can't render the Wrapped slides.
2. In this folder: `npm install`

## Guests not on the Wi-Fi? `npm run party`

`npm run party` starts the game **plus** a free Cloudflare quick tunnel, which gives the laptop a temporary
public link like `https://some-random-words.trycloudflare.com`. Phones can join on Wi-Fi **or** mobile data.

- Needs `cloudflared` once: `winget install --id Cloudflare.cloudflared` (already installed on this laptop).
- The link prints in the window after a few seconds, and the **TV's QR code switches to it by itself**.
  The host page and the TV can use either link.
- The link is **new every time** the server restarts, so start it once and leave it running. If the laptop loses
  internet, the tunnel drops and the QR goes back to the Wi-Fi link; restart to get a new internet link.
- Anyone with the link can open the game, so:
  - use a longer host PIN: `$env:HOST_PIN="tinsel-2026"; npm run party`. After 5 wrong PINs from one device, that device is locked
    out for 5 minutes.
  - have everyone tap their name early. A claimed name is tied to that phone, and only the host can release it.

## Party day

1. Connect the laptop to the party Wi-Fi (**not** a guest network, which usually blocks phones from
   reaching each other). Run `npm start`. The window prints the TV URL, the join URL and the **host PIN**.
   - If Windows Firewall pops up, allow **Private networks**.
   - Want a fixed PIN? `$env:HOST_PIN="2512"; npm start`
2. Open `http://localhost:3000/tv` on the laptop, then click **⛶ Fullscreen** (top right, appears on mouse move).
   Sound effects are off by default; click **🔇 Sound off** to turn them on.
3. The host opens the host link on their phone and enters the PIN. **Add everyone** in the Players box: type names separated by commas (`Alex, Sam, Priya`) and tap Add. Then **tap each face to add a photo** (it's cropped automatically).
   Rename or remove people from each person's ⋯ menu. If the host is playing too, pick **Mark as host (me)** on their name.
4. Everyone scans the QR code on the TV and then:
   1. taps their own name
   2. **"Who did you draw?"** (secret, and it becomes the answer key)
   3. gets a **Leave a clue** screen: one anonymous hint about themselves ("I own a cat"), with tap-to-use ideas. It rotates on the TV as
      *"Dana's Santa says…"* and shows next to that person on everyone's phone. **Skip, no clue** is fine too.
   4. guesses everyone else's Santa, picks one **🔒 lock of the night**, and votes on the **🏆 superlatives**
   5. taps **Submit**. They can keep editing until the lock.

   The host can remove any clue that gives too much away, and edit the superlative questions, from the host page.
5. The host taps **🔒 Lock predictions**. Anyone who hasn't submitted spectates.
6. **Start the reveal.** For each gift: tap a person (or 🎲 Random). The TV asks *"Who is Dana's Secret Santa?"*
   and shows how the group voted.
   1. **🗳️ Final answers:** that person opens their gift now. Everyone who submitted guesses gets a
      **Final answer** picker on their phone (their first guess is marked). Right = **+1**, wrong = **−1**,
      skip = 0, on top of the normal points. The gift's Santa can't vote on it. The TV only shows how many have
      voted (e.g. "6/10 in"), so nobody can copy the crowd.
   2. The host taps **🗳️ Close voting & show on TV**. The TV shows the final answers next to the first guesses,
      and how many changed their mind. (**Reopen voting** if someone was late.)
   3. Tap **🥁 Reveal!** The TV unwraps the answer, shows how many final answers were right, and updates the
      leaderboard. (**Skip the vote and reveal** is there if you want to go straight to the answer.)

   Use **TV shows → Leaderboard** any time.
   - Phones get a row of **live reaction** emojis (😱 🎯 🤡 🔥 …) that float up on the TV with the sender's face.
   - After each reveal the TV calls out **lock hits/busts, hot streaks (3+ in a row), broken streaks and big climbs**.
   - **⭐ Rate the gift:** after each reveal, every phone shows 10 stars to rate that gift (tap the same star again to
     clear it). The gift's own Santa can't rate it; the person who received it can. The TV shows the live average under
     the Santa's name, and **TV shows → ⭐ Gifts** switches the TV to a live "Best gifts so far" leaderboard. Missed one?
     **Earlier gifts: rate & add photos** on the phone lists every revealed gift. Ratings close when the finale starts.
     Only averages are ever shown, never who gave which score.
   - **📸 Gift photos:** once a gift is revealed, anyone's phone (and the host's) shows **Snap ___ opening it**. The photo
     pops onto the TV as a polaroid, and the finale gets a **📸 The unwrapping** collage. Late photos can be added
     from **Add a photo of another gift**. Up to 4 photos per gift; the host can remove any from the host page.
     The person opening the gift also gets their photo in their personal Wrapped.
7. **✨ Start Secret Santa Wrapped**, then press **Next ▶** on the host phone to step through the slides.
   At the same time, everyone's phone plays their own personal Wrapped story: score, rank, lock result,
   **detective personality**, 😤 their nemesis (closest rival on the leaderboard), 👯 their detective twin
   (most guesses in common), their Santa, how their gift was rated (and its rank), how the gift they got was rated,
   🙈 who suspected them (and for whose gift), superlatives they won, and a scorecard with **📸 Save as image**
   (shares or downloads a 1080×1920 PNG).
8. **💾 Everything is saved automatically.** A few seconds after the finale starts, the laptop saves one folder,
   `exports/<event name> (<date>)/`, containing:
   - `1 Gift openings/`: every gift photo, named like `03 Sam opening (gift from Alex) - 1.jpg`
   - `2 Profile pics/`
   - `3 Wrapped slides (TV)/`: every finale slide as a 1920×1080 PNG
   - `4 Personal Wrapped (phones)/<name>/`: each player's phone story, card by card
   - `5 Scorecards/`: each player's 1080×1920 scorecard
   - `results.csv`: every prediction, clue, rating and result

   The host page shows progress and the folder path. **💾 Save everything again** re-saves after changes
   (for example, after removing a photo). Rendering happens in the background and never moves the real TV.
   It uses Google Chrome or Microsoft Edge if one is installed; without either, only the photos and CSV are saved.
   Set `EXPORT_DIR` to save somewhere else, or `AUTO_EXPORT=0` to only save when the button is pressed.
   **⬇️ Export CSV** on the host page still downloads the CSV to the host phone.

## New group of friends

Host page → Danger zone → **Start fresh with a new group…** removes everyone and starts an empty game. Nothing
is deleted: the old game and its photos move to `data/archive/`. The PIN and the `exports/` folder are kept.
Then add the new names in the Players box.

See [`gallery/2026`](gallery/2026) for what the finale looks like.

## How the answer key works

Everyone tells the game who they drew, so once everyone has answered, the server already knows the
whole draw, and the host only has to press Reveal.

- The host screen **never** shows the draw or anyone's guesses, only counts such as "Answer key: 12/12 known".
  The host can play without being spoiled.
- If two people claim the same recipient (someone mis-tapped), the host sees a ⚠️ warning with no names.
  Ask everyone to re-check "Who did you draw?" before locking.
- If a pairing is unknown at reveal time, the host is asked to tap the real Santa when the gift is opened.
- If a real gift shows the answer key was wrong, tap **Correct** next to that reveal. Scores recalculate,
  and the change is recorded in the activity log.

## Scoring rules

- A prediction maps each recipient → suspected Santa. Nobody can be their own Santa, and each person can be
  guessed as only one Santa (validated on the phone and on the server).
- Your own gift is filled in for you and **never scores**. Max correct = N − 1 (11 in a 12-person game).
- **Lock of the night:** each player may star one guess (not their own gift). Right = 1 bonus point
  (2 for that guess), wrong = −1. Points = correct guesses ± lock. Leaderboards rank by points.
- **Final answers:** +1 if right, −1 if wrong, 0 if skipped, for each gift (not your own). Points = correct
  guesses ± lock ± final answers.
- Locks and superlative votes stay private until the finale; the TV only shows how many people locked a pair.
- Guessing who *your* Santa is counts normally.
- The live leaderboard only counts revealed pairs. Ties share a rank (1, 1, 1, 4…).
- Per-pair stats (vote bars, Hive Mind, Secret Agent…) leave out the real Santa's own vote.
- Non-submitters are listed separately and are excluded from all stats.

## Wrapped slides

Intro → total guesses → group accuracy → ⏱️ Speed Demon & Last-Minute Larry → 🔒 Locks of the night →
🗳️ Final answers (accuracy, mind-changers, best closers) → 🧠 Mind games (🔄 Flip-Flopper, 🗿 Iron Will,
🤦 Talked Yourself Out Of It, 🧠 Best Switch) → 🔎 Master Detective → 🔥 Hottest streak → 📈 Comeback Kid →
🕵️ Usual Suspect → 🐝 Christmas Hive Mind → 🕶️ Secret Agent → 🌀 Plot Twist → ❌ Most common wrong guess
(when different from Plot Twist) → 💬 The anonymous clues (🎯 Dead Giveaway, 🐟 Red Herring) →
🧝 Delusional Elf (host can switch it off) → 🏆 Superlatives →
🧠 Detective personalities → 🔥 heatmap → 🎄 gift network → 🤝 Gift swap (two people who drew each other) →
🎁 Gift of the Year (best-rated gift) → ⭐ gift ratings leaderboard → 🏆 final leaderboard →
🎉 Party stats (📸 Paparazzi, 📣 Most Hyped, reaction of the night) → 📸 The unwrapping
(gift-opening photo collage) → outro.

Slides with nothing to show (no locks, no votes, no 3+ streak, no clues, under 5 reactions…) are skipped automatically.
Reactions are counted from the moment the game starts; older saved games simply skip that award.

**Default superlatives** (a new game starts with these six; edit them on the host page):
most likely to regift · worst at keeping a secret · most likely to show up late to the gift exchange ·
most likely to spend over the limit · best gift wrapper · most competitive about this game.

**Detective personalities** (first match wins): 🔎 Profiler (60%+ right) · 🎯 Sharpshooter (lock hit) ·
🔥 Hot Hand (3+ streak) · 🐝 Hive Mind (mostly picked the group favourite) · 🧶 Conspiracy Theorist
(rarely did) · 🎲 Gambler (lock busted) · 😇 Trusting Soul (0 right) · 🃏 Wildcard.

## Rehearse before the party

```powershell
$env:DATA_DIR="rehearsal"; $env:HOST_PIN="1234"; $env:PORT="3001"; npm start
# in a second terminal: 12 fake phones play a full game
node test/simulate.js http://localhost:3001 1234 finale
# leave seats free for real phones (comma-separated) and stop in the lobby:
node test/simulate.js http://localhost:3001 1234 lobby Alex,Sam
```

Open `http://localhost:3001/tv` to watch. The `stopAt` argument (`lobby`, `locked`, `reveal`, `finale`)
stops the bots part-way through. `npm test` checks the scoring rules.

To rehearse over the internet link, start with `npm run party` and point the bots at the trycloudflare URL instead.
Add `--pin-lockout` at the end to also test the wrong-PIN lockout (it locks *your* device out of the host page for 5 min).

Host → Danger zone → **Reset game** wipes guesses and reveals but keeps names and photos (a backup is saved).

## Files

- `server.js`: web server, realtime sync (Socket.IO), host actions, per-screen privacy filtering, CSV export
- `logic.js`: answer key, validation, scoring, awards (pure functions, tested in `test/logic.test.js`)
- `public/`: `play`, `host`, `tv` pages, plus `js/wrapped.js` (finale slides)
- `data/`: game state (`game.json`) and photos. This folder is not committed to git; delete it to start completely fresh.

Accessibility: honours the OS "reduce motion" setting, and the TV has its own ✨/🧊 toggle.
