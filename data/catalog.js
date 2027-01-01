/**
 * Authoritative Game Economy & 24-Stage Kurukshetra Campaign Catalog (V47.18)
 * Exact 1-to-1 parity with GameCatalog.kt & EconomyModels.kt in the Android app.
 */

const STARTER_COINS = 350;
const STARTER_GEMS = 15;
const STARTER_ASTRA_QTY = 5;

// V47.16+: Only the 5 starter Astras start with 5 charges each;
// all other 23 Astras start at 0 and must be purchased with Swarna Mudras (Coins).
// Sadharan Baan ("normal") is always unlimited and upgradeable Lv 1 -> Lv 5.
const STARTER_INVENTORY = {
  agni: STARTER_ASTRA_QTY,
  varuna: STARTER_ASTRA_QTY,
  vayu: STARTER_ASTRA_QTY,
  parvata: STARTER_ASTRA_QTY,
  naga: STARTER_ASTRA_QTY
};

const ASTRA_UPGRADE_COSTS = [150, 400, 900, 1800];  // Lv1->2, Lv2->3, Lv3->4, Lv4->5 (28 Astras)
const NORMAL_UPGRADE_COSTS = [100, 260, 600, 1200]; // Lv1->2, Lv2->3, Lv3->4, Lv4->5 (Sadharan Baan)

const campaign = require("./campaign-levels.json");
const CAMPAIGN_LEVELS = campaign.stages;
const MAHASTRA_UNLOCK_STAGE = campaign.mahastraUnlockStage;

// V47.19: Endgame ~50k Swarna Mudra grind curve + Divya Diamond (gemPrice) utility on Supreme Mahastras
const ASTRA_SHOP = [
  { id: "agni",          name: "Agni Astra",        tier: "Starter",   unlockLevel: 1, coinPrice: 75,    bundle3Price: 190,    maxCarry: 20, gemPrice: 0 },
  { id: "varuna",        name: "Varunastra",        tier: "Starter",   unlockLevel: 1, coinPrice: 75,    bundle3Price: 190,    maxCarry: 20, gemPrice: 0 },
  { id: "vayu",          name: "Vayavyastra",       tier: "Starter",   unlockLevel: 1, coinPrice: 110,   bundle3Price: 280,    maxCarry: 20, gemPrice: 0 },
  { id: "parvata",       name: "Parvatastra",       tier: "Starter",   unlockLevel: 1, coinPrice: 140,   bundle3Price: 355,    maxCarry: 20, gemPrice: 0 },
  { id: "parjanya",      name: "Parjanyastra",      tier: "Yoddha",    unlockLevel: 1, coinPrice: 90,    bundle3Price: 230,    maxCarry: 20, gemPrice: 0 },
  { id: "bhauma",        name: "Bhaumastra",        tier: "Yoddha",    unlockLevel: 1, coinPrice: 130,   bundle3Price: 330,    maxCarry: 20, gemPrice: 0 },
  { id: "sammohana",     name: "Sammohanastra",     tier: "Yoddha",    unlockLevel: 1, coinPrice: 220,   bundle3Price: 560,    maxCarry: 20, gemPrice: 0 },
  { id: "tvashtra",      name: "Tvashtrastra",      tier: "Yoddha",    unlockLevel: 1, coinPrice: 260,   bundle3Price: 665,    maxCarry: 20, gemPrice: 0 },
  { id: "indra",         name: "Indrastra",         tier: "Yoddha",    unlockLevel: 1, coinPrice: 340,   bundle3Price: 865,    maxCarry: 20, gemPrice: 0 },
  { id: "naga",          name: "Nagastra",          tier: "Yoddha",    unlockLevel: 1, coinPrice: 380,   bundle3Price: 970,    maxCarry: 20, gemPrice: 0 },
  { id: "pramohana",     name: "Pramohanastra",     tier: "Yoddha",    unlockLevel: 1, coinPrice: 420,   bundle3Price: 1070,   maxCarry: 20, gemPrice: 0 },
  { id: "shabdabhedi",   name: "Shabdabhedi Baan",  tier: "Yoddha",    unlockLevel: 1, coinPrice: 480,   bundle3Price: 1225,   maxCarry: 20, gemPrice: 0 },
  { id: "mohini",        name: "Mohinastra",        tier: "Yoddha",    unlockLevel: 1, coinPrice: 540,   bundle3Price: 1375,   maxCarry: 20, gemPrice: 0 },
  { id: "garuda",        name: "Garudastra",        tier: "Yoddha",    unlockLevel: 1, coinPrice: 620,   bundle3Price: 1580,   maxCarry: 20, gemPrice: 0 },
  { id: "chandra",       name: "Chandrahasastra",   tier: "Maharathi", unlockLevel: 1, coinPrice: 1200,  bundle3Price: 3060,   maxCarry: 15, gemPrice: 0 },
  { id: "anjalika",      name: "Anjalikastra",      tier: "Maharathi", unlockLevel: 1, coinPrice: 1600,  bundle3Price: 4080,   maxCarry: 15, gemPrice: 0 },
  { id: "bhargava",      name: "Bhargavastra",      tier: "Maharathi", unlockLevel: 1, coinPrice: 2200,  bundle3Price: 5610,   maxCarry: 15, gemPrice: 0 },
  { id: "vajra",         name: "Vajrastra",         tier: "Maharathi", unlockLevel: 1, coinPrice: 2800,  bundle3Price: 7140,   maxCarry: 15, gemPrice: 0 },
  { id: "rudra",         name: "Rudrastra",         tier: "Maharathi", unlockLevel: 1, coinPrice: 3500,  bundle3Price: 8925,   maxCarry: 15, gemPrice: 0 },
  { id: "surya",         name: "Suryastra",         tier: "Maharathi", unlockLevel: 1, coinPrice: 4500,  bundle3Price: 11475,  maxCarry: 15, gemPrice: 0 },
  { id: "yama",          name: "Yamadandastra",     tier: "Mahastra",  unlockLevel: 1, coinPrice: 6500,  bundle3Price: 16575,  maxCarry: 10, gemPrice: 15 },
  { id: "narayana",      name: "Narayanastra",      tier: "Mahastra",  unlockLevel: 1, coinPrice: 10000, bundle3Price: 25500,  maxCarry: 10, gemPrice: 22 },
  { id: "sudarshana",    name: "Sudarshana Chakra", tier: "Mahastra",  unlockLevel: 1, coinPrice: 15000, bundle3Price: 38250,  maxCarry: 10, gemPrice: 30 },
  { id: "pashupata",     name: "Pashupatastra",     tier: "Mahastra",  unlockLevel: 170, coinPrice: 22000, bundle3Price: 56100,  maxCarry: 10, gemPrice: 42 },
  { id: "brahma",        name: "Brahmastra",        tier: "Mahastra",  unlockLevel: 190, coinPrice: 30000, bundle3Price: 76500,  maxCarry: 10, gemPrice: 55 },
  { id: "vaishnava",     name: "Vaishnavastra",     tier: "Mahastra",  unlockLevel: 210, coinPrice: 38000, bundle3Price: 96900,  maxCarry: 10, gemPrice: 65 },
  { id: "brahmashirsha", name: "Brahmashirsha",     tier: "Mahastra",  unlockLevel: 230, coinPrice: 44000, bundle3Price: 112200, maxCarry: 10, gemPrice: 72 },
  { id: "brahmanda",     name: "Brahmandastra",     tier: "Mahastra",  unlockLevel: 250, coinPrice: 50000, bundle3Price: 127500, maxCarry: 10, gemPrice: 80 }
];

// V47.18: Unified Armory Bows (Dhanush) mirroring CustomGearCatalog.BOW_LIST
const CUSTOM_GEAR_BOWS = [
  { id: "vansha_bow",   slot: "BOW", name: "Vansha Dhanush",   coinPrice: 0,    requiredLevel: 1,  hpBonus: 0,  aimDotsBonus: 0, mappedDhanushId: "gandiva" },
  { id: "shringa_bow",  slot: "BOW", name: "Shringa Recurve",  coinPrice: 0,    requiredLevel: 1,  hpBonus: 0,  aimDotsBonus: 0, mappedDhanushId: "sharnga" },
  { id: "raudra_bow",   slot: "BOW", name: "Raudra Ironbow",   coinPrice: 300,  requiredLevel: 2,  hpBonus: 5,  aimDotsBonus: 0, mappedDhanushId: "pinaka"  },
  { id: "vayavya_bow",  slot: "BOW", name: "Vayavya Windbow",  coinPrice: 450,  requiredLevel: 4,  hpBonus: 5,  aimDotsBonus: 1, mappedDhanushId: "kodanda" },
  { id: "mahendra_bow", slot: "BOW", name: "Mahendra Goldbow", coinPrice: 650,  requiredLevel: 6,  hpBonus: 10, aimDotsBonus: 1, mappedDhanushId: "sharnga" },
  { id: "kodanda",      slot: "BOW", name: "Kodanda",          coinPrice: 850,  requiredLevel: 8,  hpBonus: 12, aimDotsBonus: 1, mappedDhanushId: "kodanda" },
  { id: "sharnga",      slot: "BOW", name: "Sharnga",          coinPrice: 1100, requiredLevel: 10, hpBonus: 15, aimDotsBonus: 2, mappedDhanushId: "sharnga" },
  { id: "gandiva",      slot: "BOW", name: "Gandiva",          coinPrice: 1400, requiredLevel: 12, hpBonus: 18, aimDotsBonus: 2, mappedDhanushId: "gandiva" },
  { id: "vijaya",       slot: "BOW", name: "Vijaya Dhanush",   coinPrice: 1800, requiredLevel: 15, hpBonus: 20, aimDotsBonus: 2, mappedDhanushId: "vijaya"  },
  { id: "pinaka",       slot: "BOW", name: "Pinaka",           coinPrice: 2400, requiredLevel: 18, hpBonus: 25, aimDotsBonus: 2, mappedDhanushId: "pinaka"  }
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
  { id: "tapas_regen", name: "Energy Flow",     desc: "+8% Starting & Regen Energy/lv",     maxLevel: 5, baseCost: 240, stepCost: 190 }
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
  STARTER_ASTRA_QTY,
  STARTER_INVENTORY,
  ASTRA_UPGRADE_COSTS,
  NORMAL_UPGRADE_COSTS,
  CAMPAIGN_LEVELS,
  MAHASTRA_UNLOCK_STAGE,
  ASTRA_SHOP,
  CUSTOM_GEAR_BOWS,
  HERO_SHOP,
  UPGRADE_SHOP,
  DAILY_REWARDS
};
