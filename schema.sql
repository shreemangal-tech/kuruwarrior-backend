-- Kurukshetra: Astra Duel — Production PostgreSQL Schema (1 Lakh+ Players Ready)
-- Auto-executed on startup by backend-server/db.js when DATABASE_URL is configured.

CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  player_name TEXT NOT NULL DEFAULT 'Yoddha',
  coins INTEGER NOT NULL DEFAULT 300,
  gems INTEGER NOT NULL DEFAULT 15,
  xp INTEGER NOT NULL DEFAULT 0,
  yoddha_rank INTEGER NOT NULL DEFAULT 1,
  highest_unlocked_stage INTEGER NOT NULL DEFAULT 1,
  total_stars INTEGER NOT NULL DEFAULT 0,
  profile_json JSONB NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_players_leaderboard
  ON players (total_stars DESC, highest_unlocked_stage DESC, coins DESC);

CREATE INDEX IF NOT EXISTS idx_players_updated_at
  ON players (updated_at DESC);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_player
  ON auth_tokens (player_id, created_at DESC);
