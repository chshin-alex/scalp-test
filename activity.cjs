"use strict";
const {DatabaseSync}=require("node:sqlite");
const path=require("node:path");
// Separate append-only journal. Only the local administrator tool exposes history.
// We count delivery of a photograph by the server, not human attention to the display.
module.exports=function openJournal(dir) {
  const db=new DatabaseSync(path.join(dir,"activity.sqlite"));
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;");
  db.exec([
    "CREATE TABLE IF NOT EXISTS events (n INTEGER PRIMARY KEY, time TEXT NOT NULL, staff TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL, ticket TEXT, photo INTEGER, device TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS event_time ON events(time)",
    "CREATE TRIGGER IF NOT EXISTS no_change BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'append only'); END",
    "CREATE TRIGGER IF NOT EXISTS no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'append only'); END"
  ].join(";"));
  const append=db.prepare("INSERT INTO events(time,staff,role,action,ticket,photo,device) VALUES(?,?,?,?,?,?,?)");
  return function log(req,account,action,id=null,photo=null) {
    const device=req.socket.remoteAddress||"local";
    append.run(new Date().toISOString(),account.id,account.role,action,id,photo,device);
  };
};
