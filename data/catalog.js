/**
 * Authoritative Game Economy & 30-Stage Kurukshetra Campaign Catalog
 * Mirrors GameCatalog.kt & EconomyModels.kt in the Android app.
 */

const STARTER_COINS = 300;
const STARTER_GEMS = 15;
const STARTER_INVENTORY = {
  agni: 1 // 1 starter Agni Astra charge; Sadharan Baan (normal) is always unlimited
};

const CAMPAIGN_LEVELS = [
  // ACT I: PRATIJNA & EARLY SKIRMISHES (Levels 1-6)
  { level: 1,  act: 1, dayLabel: "Day 1 · Dawn",       title: "Shankhanad at Kurukshetra",     subtitle: "First skirmish against Kaurava vanguard",         enemyHeroId: "ashwatthama", difficulty: "EASY",   enemyHpScale: 0.72, enemyArmorScale: 0.60, weather: "clear", isBoss: false, firstClearCoins: 140, replayCoins: 55,  firstClearGems: 2, xpReward: 60,  bonusAstraId: "agni",       bonusAstraQty: 1 },
  { level: 2,  act: 1, dayLabel: "Day 2 · Morning",    title: "Vanguard of Hastinapura",       subtitle: "Test your aim in shifting morning winds",         enemyHeroId: "ashwatthama", difficulty: "EASY",   enemyHpScale: 0.78, enemyArmorScale: 0.70, weather: "clear", isBoss: false, firstClearCoins: 160, replayCoins: 65,  firstClearGems: 2, xpReward: 75,  bonusAstraId: "varuna",     bonusAstraQty: 1 },
  { level: 3,  act: 1, dayLabel: "Day 3 · Noon",       title: "Garuda Vyuha Formation",        subtitle: "Break through Bhishma's outer line",              enemyHeroId: "bhishma",     difficulty: "EASY",   enemyHpScale: 0.82, enemyArmorScale: 0.75, weather: "clear", isBoss: false, firstClearCoins: 185, replayCoins: 75,  firstClearGems: 2, xpReward: 90,  bonusAstraId: "parjanya",   bonusAstraQty: 1 },
  { level: 4,  act: 1, dayLabel: "Day 4 · Dusk",       title: "Wrath of Drona's Son",          subtitle: "Ashwatthama unleashes fiery volleys",             enemyHeroId: "ashwatthama", difficulty: "EASY",   enemyHpScale: 0.88, enemyArmorScale: 0.82, weather: "dusk",  isBoss: false, firstClearCoins: 210, replayCoins: 85,  firstClearGems: 3, xpReward: 105, bonusAstraId: "vayu",       bonusAstraQty: 1 },
  { level: 5,  act: 1, dayLabel: "Day 5 · Storm",      title: "Makara Vyuha Tempest",          subtitle: "Hold your chariot steady in storm gusts",         enemyHeroId: "bhishma",     difficulty: "EASY",   enemyHpScale: 0.92, enemyArmorScale: 0.88, weather: "storm", isBoss: false, firstClearCoins: 240, replayCoins: 95,  firstClearGems: 3, xpReward: 120, bonusAstraId: "bhauma",     bonusAstraQty: 1 },
  { level: 6,  act: 1, dayLabel: "Day 6 · BOSS",       title: "Boss: Ashwatthama's Fury",      subtitle: "Defeat the Rudra-blessed warrior of Act I",       enemyHeroId: "ashwatthama", difficulty: "NORMAL", enemyHpScale: 1.00, enemyArmorScale: 0.95, weather: "dusk",  isBoss: true,  firstClearCoins: 350, replayCoins: 130, firstClearGems: 6, xpReward: 180, bonusAstraId: "parvata",    bonusAstraQty: 2 },

  // ACT II: BHISHMA PARVA & CHAKRAVYUHA (Levels 7-12)
  { level: 7,  act: 2, dayLabel: "Day 7 · Dawn",       title: "Mandala Vyuha Duel",            subtitle: "Precision archery against Pitamaha's guard",      enemyHeroId: "bhishma",     difficulty: "NORMAL", enemyHpScale: 1.00, enemyArmorScale: 0.95, weather: "clear", isBoss: false, firstClearCoins: 270, replayCoins: 105, firstClearGems: 3, xpReward: 150, bonusAstraId: "sammohana",  bonusAstraQty: 1 },
  { level: 8,  act: 2, dayLabel: "Day 8 · Dusk",       title: "Serpent Ambush",                subtitle: "Counter incoming Nagastra strikes",               enemyHeroId: "ashwatthama", difficulty: "NORMAL", enemyHpScale: 1.04, enemyArmorScale: 1.00, weather: "dusk",  isBoss: false, firstClearCoins: 295, replayCoins: 115, firstClearGems: 3, xpReward: 170, bonusAstraId: "indra",      bonusAstraQty: 1 },
  { level: 9,  act: 2, dayLabel: "Day 9 · Storm",      title: "Pitamaha's Vow",                subtitle: "Bhishma's Varunastra floods the plains",          enemyHeroId: "bhishma",     difficulty: "NORMAL", enemyHpScale: 1.08, enemyArmorScale: 1.05, weather: "storm", isBoss: false, firstClearCoins: 325, replayCoins: 125, firstClearGems: 4, xpReward: 190, bonusAstraId: "naga",       bonusAstraQty: 1 },
  { level: 10, act: 2, dayLabel: "Day 10 · BOSS",      title: "Boss: Pitamaha Bhishma",        subtitle: "Shatter the Grand Patriarch's Sharnga defense",   enemyHeroId: "bhishma",     difficulty: "NORMAL", enemyHpScale: 1.16, enemyArmorScale: 1.15, weather: "dusk",  isBoss: true,  firstClearCoins: 460, replayCoins: 165, firstClearGems: 8, xpReward: 250, bonusAstraId: "shabdabhedi",bonusAstraQty: 2 },
  { level: 11, act: 2, dayLabel: "Day 11 · Dawn",      title: "Karna Enters the Field",        subtitle: "Suryaputra takes up the Vijaya Dhanush",          enemyHeroId: "karna",       difficulty: "NORMAL", enemyHpScale: 1.10, enemyArmorScale: 1.10, weather: "clear", isBoss: false, firstClearCoins: 360, replayCoins: 140, firstClearGems: 4, xpReward: 220, bonusAstraId: "mohini",     bonusAstraQty: 1 },
  { level: 12, act: 2, dayLabel: "Day 12 · Dusk",      title: "Samsaptaka Gauntlet",           subtitle: "Survive relentless tactical volleys",             enemyHeroId: "karna",       difficulty: "NORMAL", enemyHpScale: 1.14, enemyArmorScale: 1.12, weather: "dusk",  isBoss: false, firstClearCoins: 390, replayCoins: 150, firstClearGems: 4, xpReward: 240, bonusAstraId: "garuda",     bonusAstraQty: 1 },

  // ACT III: DRONA & KARNA PARVA (Levels 13-18)
  { level: 13, act: 3, dayLabel: "Day 13 · Storm",     title: "The Chakravyuha Ring",          subtitle: "Break the spiral formation under thunder",        enemyHeroId: "ashwatthama", difficulty: "NORMAL", enemyHpScale: 1.18, enemyArmorScale: 1.15, weather: "storm", isBoss: false, firstClearCoins: 420, replayCoins: 165, firstClearGems: 5, xpReward: 270, bonusAstraId: "chandra",    bonusAstraQty: 1 },
  { level: 14, act: 3, dayLabel: "Day 14 · BOSS",      title: "Boss: Night of Ghatotkacha",    subtitle: "Karna unleashes blazing Agni & Vasavi fury",      enemyHeroId: "karna",       difficulty: "NORMAL", enemyHpScale: 1.24, enemyArmorScale: 1.22, weather: "dusk",  isBoss: true,  firstClearCoins: 560, replayCoins: 200, firstClearGems: 10,xpReward: 330, bonusAstraId: "anjalika",   bonusAstraQty: 2 },
  { level: 15, act: 3, dayLabel: "Day 15 · Dawn",      title: "Narayanastra Trial",            subtitle: "Ashwatthama invokes celestial vengeance",         enemyHeroId: "ashwatthama", difficulty: "HARD",   enemyHpScale: 1.18, enemyArmorScale: 1.15, weather: "clear", isBoss: false, firstClearCoins: 470, replayCoins: 185, firstClearGems: 5, xpReward: 310, bonusAstraId: "bhargava",   bonusAstraQty: 1 },
  { level: 16, act: 3, dayLabel: "Day 16 · Dusk",      title: "Commander Karna",               subtitle: "Surya Kavacha glows against twilight skies",      enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.22, enemyArmorScale: 1.20, weather: "dusk",  isBoss: false, firstClearCoins: 510, replayCoins: 200, firstClearGems: 5, xpReward: 340, bonusAstraId: "vajra",      bonusAstraQty: 1 },
  { level: 17, act: 3, dayLabel: "Day 17 · BOSS",      title: "Boss: Karna vs Arjuna",         subtitle: "The legendary clash of Gandiva and Vijaya",       enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.32, enemyArmorScale: 1.30, weather: "storm", isBoss: true,  firstClearCoins: 700, replayCoins: 250, firstClearGems: 12,xpReward: 420, bonusAstraId: "surya",      bonusAstraQty: 2 },
  { level: 18, act: 3, dayLabel: "Day 18 · Dawn",      title: "Fall of the Kaurava Standard",  subtitle: "Break the final chariot line at Kurukshetra",     enemyHeroId: "bhishma",     difficulty: "HARD",   enemyHpScale: 1.26, enemyArmorScale: 1.25, weather: "clear", isBoss: false, firstClearCoins: 560, replayCoins: 220, firstClearGems: 6, xpReward: 380, bonusAstraId: "yama",       bonusAstraQty: 1 },

  // ACT IV: MAHASTRA PRALAYA & ATIRATHI TRIALS (Levels 19-24)
  { level: 19, act: 4, dayLabel: "Trial I · Dusk",     title: "Trial of Narayana",             subtitle: "Face homing chakras and heavy wind shear",        enemyHeroId: "bhishma",     difficulty: "HARD",   enemyHpScale: 1.30, enemyArmorScale: 1.28, weather: "dusk",  isBoss: false, firstClearCoins: 620, replayCoins: 240, firstClearGems: 6, xpReward: 420, bonusAstraId: "narayana",   bonusAstraQty: 1 },
  { level: 20, act: 4, dayLabel: "Trial II · BOSS",    title: "Boss: Immortal Pitamaha",       subtitle: "Grand Patriarch at full Atirathi power",          enemyHeroId: "bhishma",     difficulty: "HARD",   enemyHpScale: 1.40, enemyArmorScale: 1.35, weather: "storm", isBoss: true,  firstClearCoins: 820, replayCoins: 290, firstClearGems: 14,xpReward: 500, bonusAstraId: "sudarshana", bonusAstraQty: 1 },
  { level: 21, act: 4, dayLabel: "Trial III · Storm",  title: "Shiva's Trident Trial",         subtitle: "Ashwatthama channels Rudra's wrath",              enemyHeroId: "ashwatthama", difficulty: "HARD",   enemyHpScale: 1.35, enemyArmorScale: 1.30, weather: "storm", isBoss: false, firstClearCoins: 680, replayCoins: 265, firstClearGems: 7, xpReward: 480, bonusAstraId: "pashupata",  bonusAstraQty: 1 },
  { level: 22, act: 4, dayLabel: "Trial IV · Dusk",    title: "Suryaputra Unbound",            subtitle: "Karna at peak Solar Kavacha mastery",             enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.42, enemyArmorScale: 1.38, weather: "dusk",  isBoss: false, firstClearCoins: 750, replayCoins: 290, firstClearGems: 8, xpReward: 540, bonusAstraId: "brahma",     bonusAstraQty: 1 },
  { level: 23, act: 4, dayLabel: "Trial V · Storm",    title: "Brahmashirsha Convergence",     subtitle: "Two divine weapons threaten the cosmos",          enemyHeroId: "ashwatthama", difficulty: "HARD",   enemyHpScale: 1.48, enemyArmorScale: 1.40, weather: "storm", isBoss: false, firstClearCoins: 850, replayCoins: 320, firstClearGems: 10,xpReward: 600, bonusAstraId: "vaishnava",  bonusAstraQty: 1 },
  { level: 24, act: 4, dayLabel: "Trial VI · BOSS",    title: "Boss: Kurukshetra Pralaya",     subtitle: "Atirathi showdown under cosmic thunder",          enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.54, enemyArmorScale: 1.46, weather: "storm", isBoss: true,  firstClearCoins: 1150,replayCoins: 380, firstClearGems: 18,xpReward: 720, bonusAstraId: "brahmashirsha", bonusAstraQty: 1 },

  // ACT V: DIVYA PRALAYA & DHARMA YUDDHA FINALE (Levels 25-30)
  { level: 25, act: 5, dayLabel: "Finale I · Dusk",    title: "Night of the Sauptika",         subtitle: "Ashwatthama's ruthless nocturnal ambush",         enemyHeroId: "ashwatthama", difficulty: "HARD",   enemyHpScale: 1.56, enemyArmorScale: 1.48, weather: "dusk",  isBoss: false, firstClearCoins: 980, replayCoins: 350, firstClearGems: 10,xpReward: 760, bonusAstraId: "rudra",      bonusAstraQty: 2 },
  { level: 26, act: 5, dayLabel: "Finale II · Storm",  title: "Ganga Putra's Awakening",       subtitle: "Pitamaha commands icy Varuna volleys",            enemyHeroId: "bhishma",     difficulty: "HARD",   enemyHpScale: 1.60, enemyArmorScale: 1.52, weather: "storm", isBoss: false, firstClearCoins: 1060,replayCoins: 375, firstClearGems: 11,xpReward: 800, bonusAstraId: "tvashtra",   bonusAstraQty: 2 },
  { level: 27, act: 5, dayLabel: "Finale III · BOSS",  title: "Boss: Kavacha & Kundala Zenith",subtitle: "Shatter Karna's unyielding solar barrier",        enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.65, enemyArmorScale: 1.58, weather: "dusk",  isBoss: true,  firstClearCoins: 1350,replayCoins: 430, firstClearGems: 18,xpReward: 880, bonusAstraId: "pramohana",  bonusAstraQty: 2 },
  { level: 28, act: 5, dayLabel: "Finale IV · Storm",  title: "Narayana & Rudra Convergence",  subtitle: "Survive twin celestial Mahastra barrages",        enemyHeroId: "ashwatthama", difficulty: "HARD",   enemyHpScale: 1.68, enemyArmorScale: 1.58, weather: "storm", isBoss: false, firstClearCoins: 1180,replayCoins: 410, firstClearGems: 12,xpReward: 940, bonusAstraId: "pashupata",  bonusAstraQty: 2 },
  { level: 29, act: 5, dayLabel: "Finale V · Storm",   title: "Atirathi Sovereign Trial",      subtitle: "Master every Astra against Pitamaha",             enemyHeroId: "bhishma",     difficulty: "HARD",   enemyHpScale: 1.72, enemyArmorScale: 1.64, weather: "storm", isBoss: false, firstClearCoins: 1300,replayCoins: 450, firstClearGems: 15,xpReward: 1020,bonusAstraId: "vaishnava",  bonusAstraQty: 2 },
  { level: 30, act: 5, dayLabel: "FINAL · MAHABOSS",   title: "Mahaboss: Dharma Yuddha Finale",subtitle: "Supreme Kurukshetra finale for eternal glory",    enemyHeroId: "karna",       difficulty: "HARD",   enemyHpScale: 1.82, enemyArmorScale: 1.72, weather: "storm", isBoss: true,  firstClearCoins: 2400,replayCoins: 650, firstClearGems: 35,xpReward: 1400,bonusAstraId: "brahmanda",  bonusAstraQty: 2 }
];

// Consumable Astra Shop Catalog (all 28 non-normal Astras; "normal" is always free & unlimited)
const ASTRA_SHOP = [
  {
    "id": "agni",
    "name": "Agni Astra",
    "tier": "Starter",
    "unlockLevel": 1,
    "coinPrice": 150,
    "bundle3Price": 380,
    "maxCarry": 8
  },
  {
    "id": "varuna",
    "name": "Varunastra",
    "tier": "Starter",
    "unlockLevel": 1,
    "coinPrice": 150,
    "bundle3Price": 380,
    "maxCarry": 8
  },
  {
    "id": "vayu",
    "name": "Vayavyastra",
    "tier": "Starter",
    "unlockLevel": 1,
    "coinPrice": 220,
    "bundle3Price": 560,
    "maxCarry": 6
  },
  {
    "id": "parvata",
    "name": "Parvatastra",
    "tier": "Starter",
    "unlockLevel": 1,
    "coinPrice": 260,
    "bundle3Price": 660,
    "maxCarry": 6
  },
  {
    "id": "parjanya",
    "name": "Parjanyastra",
    "tier": "Yoddha",
    "unlockLevel": 2,
    "coinPrice": 100,
    "bundle3Price": 255,
    "maxCarry": 8
  },
  {
    "id": "bhauma",
    "name": "Bhaumastra",
    "tier": "Yoddha",
    "unlockLevel": 2,
    "coinPrice": 180,
    "bundle3Price": 460,
    "maxCarry": 8
  },
  {
    "id": "sammohana",
    "name": "Sammohanastra",
    "tier": "Yoddha",
    "unlockLevel": 5,
    "coinPrice": 280,
    "bundle3Price": 715,
    "maxCarry": 6
  },
  {
    "id": "tvashtra",
    "name": "Tvashtrastra",
    "tier": "Yoddha",
    "unlockLevel": 6,
    "coinPrice": 300,
    "bundle3Price": 765,
    "maxCarry": 6
  },
  {
    "id": "indra",
    "name": "Indrastra",
    "tier": "Yoddha",
    "unlockLevel": 7,
    "coinPrice": 340,
    "bundle3Price": 865,
    "maxCarry": 5
  },
  {
    "id": "naga",
    "name": "Nagastra",
    "tier": "Yoddha",
    "unlockLevel": 4,
    "coinPrice": 360,
    "bundle3Price": 920,
    "maxCarry": 5
  },
  {
    "id": "pramohana",
    "name": "Pramohanastra",
    "tier": "Yoddha",
    "unlockLevel": 9,
    "coinPrice": 380,
    "bundle3Price": 970,
    "maxCarry": 5
  },
  {
    "id": "shabdabhedi",
    "name": "Shabdabhedi Baan",
    "tier": "Yoddha",
    "unlockLevel": 10,
    "coinPrice": 420,
    "bundle3Price": 1070,
    "maxCarry": 5
  },
  {
    "id": "mohini",
    "name": "Mohinastra",
    "tier": "Yoddha",
    "unlockLevel": 6,
    "coinPrice": 440,
    "bundle3Price": 1120,
    "maxCarry": 5
  },
  {
    "id": "garuda",
    "name": "Garudastra",
    "tier": "Yoddha",
    "unlockLevel": 5,
    "coinPrice": 480,
    "bundle3Price": 1225,
    "maxCarry": 5
  },
  {
    "id": "chandra",
    "name": "Chandrahasastra",
    "tier": "Maharathi",
    "unlockLevel": 6,
    "coinPrice": 520,
    "bundle3Price": 1325,
    "maxCarry": 4
  },
  {
    "id": "anjalika",
    "name": "Anjalikastra",
    "tier": "Maharathi",
    "unlockLevel": 14,
    "coinPrice": 560,
    "bundle3Price": 1430,
    "maxCarry": 4
  },
  {
    "id": "bhargava",
    "name": "Bhargavastra",
    "tier": "Maharathi",
    "unlockLevel": 15,
    "coinPrice": 620,
    "bundle3Price": 1580,
    "maxCarry": 4
  },
  {
    "id": "vajra",
    "name": "Vajrastra",
    "tier": "Maharathi",
    "unlockLevel": 16,
    "coinPrice": 680,
    "bundle3Price": 1735,
    "maxCarry": 4
  },
  {
    "id": "rudra",
    "name": "Rudrastra",
    "tier": "Maharathi",
    "unlockLevel": 16,
    "coinPrice": 700,
    "bundle3Price": 1785,
    "maxCarry": 4
  },
  {
    "id": "surya",
    "name": "Suryastra",
    "tier": "Maharathi",
    "unlockLevel": 17,
    "coinPrice": 750,
    "bundle3Price": 1910,
    "maxCarry": 4
  },
  {
    "id": "yama",
    "name": "Yamadandastra",
    "tier": "Mahastra",
    "unlockLevel": 18,
    "coinPrice": 950,
    "bundle3Price": 2420,
    "maxCarry": 3
  },
  {
    "id": "narayana",
    "name": "Narayanastra",
    "tier": "Mahastra",
    "unlockLevel": 19,
    "coinPrice": 1200,
    "bundle3Price": 3060,
    "maxCarry": 3
  },
  {
    "id": "sudarshana",
    "name": "Sudarshana Chakra",
    "tier": "Mahastra",
    "unlockLevel": 20,
    "coinPrice": 1400,
    "bundle3Price": 3570,
    "maxCarry": 2
  },
  {
    "id": "pashupata",
    "name": "Pashupatastra",
    "tier": "Mahastra",
    "unlockLevel": 21,
    "coinPrice": 1600,
    "bundle3Price": 4080,
    "maxCarry": 2
  },
  {
    "id": "brahma",
    "name": "Brahmastra",
    "tier": "Mahastra",
    "unlockLevel": 22,
    "coinPrice": 1800,
    "bundle3Price": 4590,
    "maxCarry": 2
  },
  {
    "id": "vaishnava",
    "name": "Vaishnavastra",
    "tier": "Mahastra",
    "unlockLevel": 23,
    "coinPrice": 2100,
    "bundle3Price": 5350,
    "maxCarry": 1
  },
  {
    "id": "brahmashirsha",
    "name": "Brahmashirsha",
    "tier": "Mahastra",
    "unlockLevel": 23,
    "coinPrice": 2200,
    "bundle3Price": 5610,
    "maxCarry": 1
  },
  {
    "id": "brahmanda",
    "name": "Brahmandastra",
    "tier": "Mahastra",
    "unlockLevel": 24,
    "coinPrice": 2500,
    "bundle3Price": 6375,
    "maxCarry": 1
  }
];

const HERO_SHOP = [
  { id: "arjuna",      name: "Arjuna",      unlockLevel: 1,  coinPrice: 0,    gemPrice: 0  },
  { id: "bhishma",     name: "Bhishma",     unlockLevel: 6,  coinPrice: 900,  gemPrice: 15 },
  { id: "karna",       name: "Karna",       unlockLevel: 12, coinPrice: 1500, gemPrice: 25 },
  { id: "ashwatthama", name: "Ashwatthama", unlockLevel: 18, coinPrice: 2000, gemPrice: 35 }
];

const UPGRADE_SHOP = [
  { id: "bow_power",   name: "Dhanush Tension", desc: "+4% Arrow & Astra Damage per level", maxLevel: 5, baseCost: 220, stepCost: 180 },
  { id: "ratha_armor", name: "Ratha Kavacha",   desc: "+12 Max Armor per level",            maxLevel: 5, baseCost: 200, stepCost: 160 },
  { id: "tapas_regen", name: "Tapas Flow",      desc: "+8% Starting & Passive Tapas/lv",    maxLevel: 5, baseCost: 240, stepCost: 190 }
];

const DAILY_REWARDS = [
  { day: 1, coins: 120, gems: 2,  astraId: "agni",     qty: 1 },
  { day: 2, coins: 160, gems: 2,  astraId: "varuna",   qty: 1 },
  { day: 3, coins: 220, gems: 3,  astraId: "vayu",     qty: 1 },
  { day: 4, coins: 280, gems: 4,  astraId: "indra",    qty: 1 },
  { day: 5, coins: 350, gems: 5,  astraId: "naga",     qty: 1 },
  { day: 6, coins: 450, gems: 6,  astraId: "garuda",   qty: 1 },
  { day: 7, coins: 700, gems: 12, astraId: "surya",    qty: 1 }
];

module.exports = {
  STARTER_COINS,
  STARTER_GEMS,
  STARTER_INVENTORY,
  CAMPAIGN_LEVELS,
  ASTRA_SHOP,
  HERO_SHOP,
  UPGRADE_SHOP,
  DAILY_REWARDS
};
