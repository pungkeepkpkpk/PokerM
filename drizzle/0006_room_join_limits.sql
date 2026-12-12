CREATE TABLE room_join_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX room_join_limits_expiry ON room_join_limits(expires);
