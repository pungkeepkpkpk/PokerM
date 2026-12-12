CREATE TABLE passkey_credentials (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX passkey_credentials_owner ON passkey_credentials(owner);
--> statement-breakpoint
CREATE TABLE passkey_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  ceremony TEXT NOT NULL,
  owner TEXT,
  actor TEXT,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX passkey_challenges_expires ON passkey_challenges(expires);
--> statement-breakpoint
CREATE TABLE passkey_sessions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX passkey_sessions_expires ON passkey_sessions(expires);
