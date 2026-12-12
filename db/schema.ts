import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ledger = sqliteTable("ledger", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  data: text("data").notNull(),
  username: text("username").notNull(),
  password: text("password").notNull(),
  viewKey: text("view_key").notNull(),
});

export const sessions = sqliteTable("admin_sessions", {
  token: text("token").primaryKey().notNull(),
  expires: integer("expires").notNull(),
});

export const loginLimits = sqliteTable("login_limits", {
  subject: text("subject").primaryKey().notNull(),
  block: integer("block").notNull(),
  attempts: integer("attempts").notNull(),
});

export const liveRound = sqliteTable("live_round", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  snapshot: text("snapshot").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const roundActivity = sqliteTable("round_activity", {
  roundId: text("round_id").primaryKey().notNull(),
  moves: text("moves").notNull(),
});

export const pokerTable = sqliteTable("poker_table", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  snapshot: text("snapshot").notNull(),
});

export const gameRooms = sqliteTable("game_rooms", {
  id: text("id").primaryKey().notNull(),
  invite: text("invite").notNull().unique(),
  host: text("host").notNull(),
  ownerAccount: text("owner_account"),
  revision: integer("revision").notNull(),
  snapshot: text("snapshot").notNull(),
  mutation: text("mutation").notNull(),
}, room => [index("game_rooms_owner_account_idx").on(room.ownerAccount)]);

export const gameRoleAudit = sqliteTable("game_role_audit", {
  id: text("id").primaryKey().notNull(),
  roomId: text("room_id").references(() => gameRooms.id),
  event: text("event").notNull(),
  at: integer("at").notNull(),
});

export const gameSystemErrors = sqliteTable("game_system_errors", {
  id: text("id").primaryKey().notNull(),
  kind: text("kind").notNull(),
  at: integer("at").notNull(),
});

export const passkeyCredentials = sqliteTable("passkey_credentials", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull(),
  transports: text("transports").notNull(),
}, table => [index("passkey_credentials_owner").on(table.owner)]);

export const passkeyChallenges = sqliteTable("passkey_challenges", {
  id: text("id").primaryKey(),
  challenge: text("challenge").notNull(),
  ceremony: text("ceremony").notNull(),
  owner: text("owner"),
  actor: text("actor"),
  expires: integer("expires").notNull(),
}, table => [index("passkey_challenges_expires").on(table.expires)]);

export const passkeySessions = sqliteTable("passkey_sessions", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  expires: integer("expires").notNull(),
}, table => [index("passkey_sessions_expires").on(table.expires)]);

export const roomJoinLimits = sqliteTable("room_join_limits", {
  bucket: text("bucket").primaryKey(),
  attempts: integer("attempts").notNull(),
  expires: integer("expires").notNull(),
}, table => [index("room_join_limits_expiry").on(table.expires)]);

export const roomProfiles = sqliteTable("room_profiles", {
  owner: text("owner").primaryKey(),
  settings: text("settings").notNull(),
});
