"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, scryptSync } = require("node:crypto");
const { parseArgs } = require("node:util");

function issueDoctor(dir, id = "doctor", name = "담당 원장") {
  if (!/^[a-z][a-z0-9_-]{2,31}$/.test(id) || /^staff\d+$/.test(id)) throw Error("원장 아이디 형식을 확인하세요.");
  if (!/^[\p{L}\p{N} ._-]{2,32}$/u.test(name) || !name.trim()) throw Error("원장 표시 이름을 확인하세요.");
  const password = randomBytes(20).toString("base64url");
  const salt = randomBytes(16).toString("hex");
  const passwordHash = scryptSync(password, salt, 64).toString("hex");
  const entry = { id, name, role: "doctor", active: true, version: 1, salt, passwordHash };
  fs.writeFileSync(path.join(dir,"accounts.json"), JSON.stringify([entry], null, 2), { flag: "wx", mode: 0o600 });
  return { id, password };
}

function init() {
  if (process.platform !== "win32") process.umask(0o077);
  const { values } = parseArgs({ options: {
    id: {type:"string", default:"doctor"}, name: {type:"string", default:"담당 원장"},
    staff: {type:"string"}
  }});
  const base=path.join(__dirname,"private");
  const config=path.join(__dirname,"netbird.json");
  fs.mkdirSync(base,{recursive:true,mode:0o700});
  const exists=fs.existsSync(path.join(base,"accounts.json"));
  if(!exists && (fs.existsSync(path.join(base,"photo-v1")) || fs.existsSync(path.join(base,"photo-v1.key")))) {
    throw Error("기존 자료가 있습니다. 기존 원장 계정 파일을 복구하세요.");
  }
  if(!fs.existsSync(config)) {
    if(exists) throw Error("기존 전용망 설정을 복구하세요.");
    const local={localOnly:true,clients:[],staffSlots:[{id:"staff01",device:"local",address:"127.0.0.1"}]};
    fs.writeFileSync(config,JSON.stringify(local,null,2),{flag:"wx",mode:0o600});
  }
  const cfg=JSON.parse(fs.readFileSync(config,"utf8").replace(/^\uFEFF/,""));
  const registered=require("./slots.cjs")(cfg).map(x=>x.id);
  if(!exists) {
    const doctor=issueDoctor(base,values.id,values.name);
    console.log("원장 계정과 비밀번호를 안전하게 보관하세요. 이 창에서 한 번만 표시됩니다.");
    console.log(doctor.id,doctor.password);
  } else console.log("기존 원장 계정과 서버 설정을 유지합니다.");
  const dir=path.join(base,"photo-v1");
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const db=require("./staff.cjs")(dir,registered);
  try {
    if(values.staff) {
      const password=randomBytes(20).toString("base64url");
      db.update({action:"activate",id:"staff01",name:values.staff,password});
      console.log("첫 상담 계정 비밀번호도 별도로 보관하세요.");
      console.log("staff01",password);
    }
  } finally {db.close()}
}
module.exports={issueDoctor};
if(require.main===module) init();
