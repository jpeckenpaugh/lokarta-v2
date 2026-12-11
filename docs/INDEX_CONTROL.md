# INDEX control surface (browser edition)

The static browser edition exposes a small control seam on the existing app
object. It does not change normal play, and the game remains fully playable
without INDEX.

```js
window.lokarta = {
  version: 1,
  control: {
    getState(),   // snapshot of the live run
    startDemo(),  // async: start a new run if needed, then autoplay
    stopDemo(),   // returns whether the demo was running
    restart(),    // async: start a fresh run
  },
};
```

## Demo

`startDemo()` waits for the one-time bootstrap to settle, starts a new run when
the title/game-over state is active, and auto-accepts Fate Grant drafts. The
existing 10 Hz tick then drives a scripted loop:

- pathfind (BFS) to the floor stairs;
- face and attack the nearest visible monster with the first weapon/spell slot;
- continue descending floors until death or the campaign victory modal.

Any real keyboard, pointer-down, canvas click, or touch input stops the demo
immediately (`demoStopReason === "user-input"`). The demo never dispatches DOM
input events, so it cannot stop itself. It stops explicitly on win/lose.

## State

`getState()` returns: `v`, `running`, `gameOver`, `floorCleared`, `demo`,
`demoStopReason`, `vocation`, `level`, `hp`/`maxHp`, `mp`/`maxMp`, `xp`,
`xpToNext`, `score` (XP), `floor`, `floorName`, `x`, `y`, `facing`,
`monstersAlive`, `actionSlots`, `forgeRun`.

## Events

`window` receives `CustomEvent("lokarta:event")` with
`detail = { v: 1, type, ... }`:

| type | meaning |
|---|---|
| `score` | XP or level changed (`score`, `xp`, `level`) |
| `turn` | descended/cleared a floor (`floor`, `floorName`) |
| `state` | demo started/stopped, restart, floor change |
| `win` | campaign victory |
| `lose` / `gameover` | player death |

## Notes

- The demo is a scripted quest loop, not a strategic solver; it can die,
  especially on later floors.
- No haptics are exposed. Audio stays controlled by the normal mute button.
- `AudioSystem` now has `enabled`/`setEnabled` aliases used by the existing UI,
  fixing a bootstrap-time `TypeError` that previously left the app on the title
  screen after startup.
