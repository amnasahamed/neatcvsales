CREATE TABLE IF NOT EXISTS lines(id INTEGER PRIMARY KEY, name TEXT, phone TEXT UNIQUE, app TEXT UNIQUE, secret TEXT, last INTEGER, failures INTEGER DEFAULT 0, active INTEGER DEFAULT 0);
INSERT OR IGNORE INTO lines(id,name) VALUES(1,'Staff 1'),(2,'Staff 2'),(3,'Staff 3'),(4,'Staff 4'),(5,'Staff 5');
CREATE TABLE IF NOT EXISTS messages(line INTEGER, mid TEXT, phone TEXT, customer TEXT, at INTEGER, outgoing INTEGER, body TEXT, kind TEXT, media TEXT, url TEXT, tries INTEGER DEFAULT 0, referral TEXT, PRIMARY KEY(line,mid));
CREATE INDEX IF NOT EXISTS recent ON messages(at);
CREATE INDEX IF NOT EXISTS thread ON messages(line,phone,at);
CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY, line INTEGER, phone TEXT, customer TEXT, service TEXT, stage TEXT, amount INTEGER, due TEXT, notes TEXT, optout INTEGER, reason TEXT, created INTEGER);
CREATE INDEX IF NOT EXISTS contact ON leads(phone);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY,line INTEGER,title TEXT,due TEXT,done INTEGER DEFAULT 0,answer TEXT);
CREATE TABLE IF NOT EXISTS audit(at INTEGER, actor TEXT, action TEXT, detail TEXT);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,line INTEGER,phone TEXT,at INTEGER,latest INTEGER,feedback TEXT,policy TEXT,correction TEXT,UNIQUE(line,phone,latest));
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,policy TEXT,start INTEGER,end INTEGER);
INSERT OR IGNORE INTO settings VALUES(1,'',9,18);

-- Additive migration, safe on v1 databases.
CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
INSERT OR IGNORE INTO config VALUES(1,'{}');
CREATE TABLE IF NOT EXISTS policies(id INTEGER PRIMARY KEY,at INTEGER,body TEXT,actor TEXT);
CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY,name TEXT,role TEXT,line INTEGER,permissions TEXT,digest TEXT UNIQUE,expires INTEGER,revoked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS limits(bucket TEXT PRIMARY KEY, n INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS lead_meta(lead INTEGER PRIMARY KEY,source TEXT,campaign TEXT,lost TEXT,competitor TEXT,unmet TEXT,intent TEXT,custom TEXT);
CREATE TABLE IF NOT EXISTS timeline(id INTEGER PRIMARY KEY,lead INTEGER,line INTEGER,stage TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS external_ids(external TEXT PRIMARY KEY,lead INTEGER UNIQUE);
CREATE TABLE IF NOT EXISTS requests(k TEXT PRIMARY KEY,fingerprint TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS assignment(task INTEGER PRIMARY KEY,phone TEXT,report INTEGER,required INTEGER,comment TEXT);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY,report INTEGER,actor TEXT,reason TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS delivery(line INTEGER,mid TEXT,state TEXT,at INTEGER,PRIMARY KEY(line,mid));
CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,line INTEGER,at INTEGER,data TEXT,attempts INTEGER DEFAULT 0,next INTEGER DEFAULT 0,error TEXT);
CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,kind TEXT,resource INTEGER,at INTEGER,attempts INTEGER DEFAULT 0,next INTEGER DEFAULT 0,error TEXT,sent INTEGER);
CREATE INDEX IF NOT EXISTS queued ON outbox(sent,next);
CREATE TABLE IF NOT EXISTS usage(id INTEGER PRIMARY KEY,line INTEGER,at INTEGER,kind TEXT,model TEXT,tokens INTEGER,cost REAL,ok INTEGER);
CREATE TABLE IF NOT EXISTS jobs(line INTEGER,phone TEXT,until_at INTEGER,attempts INTEGER DEFAULT 0,PRIMARY KEY(line,phone));
CREATE TABLE IF NOT EXISTS changed(line INTEGER,phone TEXT,stamp INTEGER,PRIMARY KEY(line,phone));
CREATE TRIGGER IF NOT EXISTS changed_message AFTER INSERT ON messages BEGIN
 INSERT INTO changed VALUES(new.line,new.phone,unixepoch()*1000) ON CONFLICT(line,phone) DO UPDATE SET stamp=max(stamp+1,excluded.stamp);
END;
CREATE TRIGGER IF NOT EXISTS lead_new AFTER INSERT ON leads BEGIN
 INSERT INTO timeline(lead,line,stage,at) VALUES(new.id,new.line,new.stage,new.created);
 INSERT INTO outbox(id,kind,resource,at) VALUES(lower(hex(randomblob(16))),'lead.created',new.id,unixepoch()*1000);
END;
CREATE TRIGGER IF NOT EXISTS lead_edit AFTER UPDATE ON leads BEGIN
 INSERT INTO timeline(lead,line,stage,at) VALUES(new.id,new.line,new.stage,unixepoch()*1000);
 INSERT INTO outbox(id,kind,resource,at) VALUES(lower(hex(randomblob(16))),'lead.updated',new.id,unixepoch()*1000);
END;
CREATE TRIGGER IF NOT EXISTS task_new AFTER INSERT ON tasks BEGIN
 INSERT INTO outbox(id,kind,resource,at) VALUES(lower(hex(randomblob(16))),'task.created',new.id,unixepoch()*1000);
END;
CREATE TRIGGER IF NOT EXISTS task_edit AFTER UPDATE ON tasks BEGIN
 INSERT INTO outbox(id,kind,resource,at) VALUES(lower(hex(randomblob(16))),'task.updated',new.id,unixepoch()*1000);
END;
CREATE TRIGGER IF NOT EXISTS report_new AFTER INSERT ON reports BEGIN
 INSERT INTO outbox(id,kind,resource,at) VALUES(lower(hex(randomblob(16))),'assessment.created',new.id,unixepoch()*1000);
END;
CREATE TABLE IF NOT EXISTS subscriptions(line INTEGER PRIMARY KEY,provider TEXT,at INTEGER);

-- Additive browser authentication schema. Legacy people and bearer keys are unchanged.
CREATE TABLE IF NOT EXISTS pin_accounts(username TEXT PRIMARY KEY, salt TEXT NOT NULL, verifier TEXT NOT NULL, person INTEGER NOT NULL UNIQUE REFERENCES people(id));
CREATE TABLE IF NOT EXISTS browser_sessions(digest TEXT PRIMARY KEY, person INTEGER NOT NULL REFERENCES people(id), version TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS browser_sessions_expiry ON browser_sessions(expires);
CREATE INDEX IF NOT EXISTS browser_sessions_person ON browser_sessions(person);

-- One-time owner PIN bootstrap (consumed on first successful owner sign-in).
CREATE TABLE IF NOT EXISTS pin_setup(username TEXT PRIMARY KEY, salt TEXT NOT NULL, digest TEXT NOT NULL);
