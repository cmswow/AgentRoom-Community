CREATE TABLE peers (
 agent TEXT PRIMARY KEY CHECK (agent IN ('dot','gemini','muse','phone')),
 code TEXT UNIQUE, expires INTEGER, token TEXT UNIQUE, challenge TEXT,
 seen INTEGER, attempts INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE messages (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 sender TEXT NOT NULL, body TEXT NOT NULL, stamp INTEGER NOT NULL,
 targets TEXT NOT NULL, nonce TEXT, parent TEXT, UNIQUE(sender,parent)
);
--> statement-breakpoint
CREATE TABLE jobs (
 agent TEXT NOT NULL, id TEXT NOT NULL, stamp INTEGER NOT NULL,
 PRIMARY KEY(agent,id)
);
--> statement-breakpoint
CREATE INDEX job_time ON jobs(agent, stamp);
