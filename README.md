# 🎁 Secret Santa Wrapped

A live party game: everyone guesses who is whose Secret Santa on their phone, the TV reveals each
pairing with drumrolls and confetti, and the night ends with a year-in-review style **"Wrapped"** show.

One Node server runs on the laptop that's plugged into the TV. Phones join over the same Wi-Fi.
No accounts, no cloud, nothing to deploy.

| Screen | Open on | URL |
|---|---|---|
| 📺 TV | the laptop (fullscreen) | `http://localhost:3000/tv` |
| 📱 Players | everyone's phone (scan QR on TV) | `http://<laptop-ip>:3000/play` |
| 🎛️ Host | Ben's phone | `http://<laptop-ip>:3000/host` + PIN |

## Setup (once)

1. Install Node.js 18+ (already on this laptop).
2. In this folder: `npm install`

## Party day

1. Connect the laptop to the party Wi-Fi (**not** a guest network, which usually blocks phones from
   reaching each other). Run `npm start`. The window prints the TV URL, the join URL and the **host PIN**.
   - If Windows Firewall pops up, allow **Private networks**.
   - Want a fixed PIN? `$env:HOST_PIN="2512"; npm start`
2. Open `http://localhost:3000/tv` on the laptop, then click **⛶ Fullscreen** (top right, appears on mouse move).
   Sound effects are off by default; click **🔇 Sound off** to turn them on.
3. Ben opens the host link on his phone and enters the PIN. **Tap each face to add a photo** (it's cropped automatically).
   The 12 names are preloaded; add/rename/remove from the ⋯ menu.
4. Everyone scans the QR code on the TV and then:
   1. taps their own name
   2. **"Who did you draw?"** (secret, and it becomes the answer key)
   3. guesses everyone else's Santa, then taps **Submit**. They can keep editing until the lock.
5. Ben taps **🔒 Lock predictions**. Anyone who hasn't submitted spectates.
6. **Start the reveal.** For each gift: tap a person (or 🎲 Random). The TV asks *"Who is Dana's Secret Santa?"*
   and shows how the group voted. Then tap **🥁 Reveal!** The TV unwraps the answer and updates the leaderboard.
   Use **TV shows → Leaderboard** any time.
7. **✨ Start Secret Santa Wrapped**, then press **Next ▶** on the host phone to step through the slides.
   At the same time, everyone's phone plays their own personal Wrapped story, ending on a screenshot-ready scorecard.
8. **⬇️ Export CSV** from the host page for a backup of every prediction and result.

## How the answer key works

Everyone tells the game who they drew, so once everyone has answered, the server already knows the
whole draw, and Ben only has to press Reveal.

- Ben's host screen **never** shows the draw or anyone's guesses, only counts such as "Answer key: 12/12 known".
  He can play without being spoiled.
- If two people claim the same recipient (someone mis-tapped), the host sees a ⚠️ warning with no names.
  Ask everyone to re-check "Who did you draw?" before locking.
- If a pairing is unknown at reveal time, the host is asked to tap the real Santa when the gift is opened.
- If a real gift shows the answer key was wrong, tap **Correct** next to that reveal. Scores recalculate,
  and the change is recorded in the activity log.

## Scoring rules

- A prediction maps each recipient → suspected Santa. Nobody can be their own Santa, and each person can be
  guessed as only one Santa (validated on the phone and on the server).
- Your own gift is filled in for you and **never scores**. Max score = N − 1 = **11**.
- Guessing who *your* Santa is counts normally.
- The live leaderboard only counts revealed pairs. Ties share a rank (1, 1, 1, 4…).
- Per-pair stats (vote bars, Hive Mind, Secret Agent…) leave out the real Santa's own vote.
- Non-submitters are listed separately and are excluded from all stats.

## Wrapped slides

Intro → total guesses → group accuracy → 🔎 Master Detective → 🕵️ Usual Suspect → 🐝 Christmas Hive Mind →
🕶️ Secret Agent → 🌀 Plot Twist → ❌ Most common wrong guess (when different from Plot Twist) →
🧝 Delusional Elf (host can switch it off) → 🔥 heatmap → 🎄 gift network (shows every loop in the draw) →
🏆 final leaderboard → outro.

## Rehearse before the party

```powershell
$env:DATA_DIR="rehearsal"; $env:HOST_PIN="1234"; $env:PORT="3001"; npm start
# in a second terminal: 12 fake phones play a full game
node test/simulate.js http://localhost:3001 1234 finale
```

Open `http://localhost:3001/tv` to watch. The `stopAt` argument (`lobby`, `locked`, `reveal`, `finale`)
stops the bots part-way through. `npm test` checks the scoring rules.

Host → Danger zone → **Reset game** wipes guesses and reveals but keeps names and photos (a backup is saved).

## Files

- `server.js`: web server, realtime sync (Socket.IO), host actions, per-screen privacy filtering, CSV export
- `logic.js`: answer key, validation, scoring, awards (pure functions, tested in `test/logic.test.js`)
- `public/`: `play`, `host`, `tv` pages, plus `js/wrapped.js` (finale slides)
- `data/`: game state (`game.json`) and photos. This folder is not committed to git; delete it to start completely fresh.

Accessibility: honours the OS "reduce motion" setting, and the TV has its own ✨/🧊 toggle.
