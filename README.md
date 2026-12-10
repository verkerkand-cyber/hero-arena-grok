# Hero Arena (Grok version)

Top-down arena battle: survive 2½ minutes of smarter and smarter waves plus AI rival heroes.
Plain HTML/CSS/JS, no build step. Play: https://verkerkand-cyber.github.io/hero-arena-grok/

- **Change the character:** edit `HERO_CONFIG` in `characters.js` (name, colours, stats 1-10, abilities).
- **Code layout (`game.js`):** 1. Simulation (`createState`, `step(state, inputs, dt)` - no DOM), 2. Input, 3. Render, 4. UI/loop.
  Every fighter (human or AI) is an entity in `state.fighters` driven by an input object `{mx, my, aim, attack, special, dash}`, ready for online multiplayer later.
- **Controls:** PC: WASD/arrows, mouse aim, J/Space/click attack, K/E special, L/Shift dash, P pause. Phone: left-thumb joystick, hold 🔥 to fire (auto-aim), 💥 special, 💨 dash.

Grok version · App Stream Print
