"use strict";
// Local Windows administrator only. No web route or server-side API for these operations.
const fs=require("node:fs"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const root=path.resolve(__dirname,"../..");
const cfg=JSON.parse(fs.readFileSync(path.join(root,"netbird.json"),"utf8").replace(/^\uFEFF/,""));
const slots=require("./slots.cjs")(cfg);
const dir=path.join(root,"private","photo-v1");
const op=process.argv[2];
function report(value){console.log(JSON.stringify(value));}
function run(){
  if(op==="events"){
    const when=process.argv[3] || new Date(Date.now()+9*3600000).toISOString().slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(when)) throw Error("날짜 형식을 확인하세요.");
    const start=new Date(when+"T00:00:00+09:00");
    if(!Number.isFinite(+start)) throw Error("날짜 형식을 확인하세요.");
    const db=new DatabaseSync(path.join(dir,"activity.sqlite"),{readOnly:true});
    const query=db.prepare("SELECT * FROM events WHERE time>=? AND time<? ORDER BY n DESC");
    const rows=query.all(start.toISOString(),new Date(+start+86400000).toISOString());
    db.close();
    return report(rows.map(x=>({...x, time:new Date(Date.parse(x.time)+9*3600000).toISOString().slice(11,19)})));
  }
  const db=require("./staff.cjs")(dir,slots.map(x=>x.id));
  try {
    if(op==="list") return report(db.list().map(x=>({...x,device:slots.find(y=>x.id===y.id).device})));
    if(op!=="update")throw Error("지원되지 않는 작업입니다.");
    const payload=JSON.parse(fs.readFileSync(0,"utf8").replace(/^\uFEFF/,""));
    db.update(payload);
    report({success:true});
  } finally {db.close()}
}
try {run()} catch (e) {report({error:/^[가-힣]/.test(e.message)?e.message:"설정 파일 또는 서버 실행 상태를 확인하세요."});process.exitCode=1}
