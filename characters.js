/* =====================================================================
   HERO ARENA (Grok version) - CHARACTER CONFIG
   ---------------------------------------------------------------------
   Everything about the playable hero lives in this one object.
   To swap Blaze for Jayden's character: edit the "blaze" entry below
   (name, colours, stats, ability names/numbers), or add a new hero and
   point `selectedHero` at its key.
   Stats are 1-10. Level 1-10 upgrades, 10 heroes and a cosmetic shop
   will plug into `leveling`, `heroes` and `cosmetics` later.
   ===================================================================== */
window.HERO_CONFIG = {
  selectedHero: "blaze",

  heroes: {
    blaze: {
      name: "Blaze",
      title: "The Fire Striker",
      vibe: "Bold and hot-headed",
      colors: {
        body: "#ff6a1a",      // main body colour
        accent: "#ffd23f",    // flame hair / highlights
        glow: "#ff3d00",      // aura + particles
        projectile: "#ffb02e" // main attack colour
      },
      stats: { speed: 7, power: 6, health: 5, special: 6 }, // base, 1-10
      attack:  { name: "Fireball",    icon: "🔥", cooldown: 0.26, projectileSpeed: 640, range: 540, size: 7 },
      special: { name: "Flame Burst", icon: "💥", cooldown: 8, radius: 175, damageMult: 3, burnDps: 9, burnTime: 3 },
      dash:    { name: "Fire Dash",   icon: "💨", cooldown: 2.2, distance: 200, burnDps: 7 },
      secondAbility: null // unlocks mid-season in a later week
    }
    // titan: { ... }, zippy: { ... }  <- heroes 2-10 go here later
  },

  // The rest of the roster, shown as locked slots on the title screen.
  upcoming: ["Titan", "Zippy", "Frost", "Shadow", "Rocky", "Nova", "Vine", "Pixel", "Echo"],

  // Free stat upgrades (not used yet: every hero plays at level 1 for now).
  leveling: {
    maxLevel: 10,
    currentLevel: 1,
    perLevel: { speed: 0.03, power: 0.06, health: 0.06, special: 0.05 } // +% per level
  },

  // Cosmetic-only shop items will go here later (skins, trails, pets...). Never stats.
  cosmetics: {}
};
