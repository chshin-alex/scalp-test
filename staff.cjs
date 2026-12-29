"use strict";
const {randomBytes,scryptSync}=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const path=require("node:path");
function staffStore(dir,registered=[]) {
  const slots=new Set(registered);
  if (registered.length!==slots.size || slots.size>10 || registered.some(x=>!/^staff(0[1-9]|10)$/.test(x))) throw Error("기기 등록 정보를 확인하세요.");
  const db=new DatabaseSync(path.join(dir,"staff.sqlite"));
  db.exec("PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT UNIQUE, active INTEGER DEFAULT 0, salt TEXT, passwordHash TEXT, version INTEGER DEFAULT 0);");
  for(const id of slots) db.prepare("INSERT OR IGNORE INTO staff (id) VALUES (?)").run(id);
  const get=id=>db.prepare("SELECT * FROM staff WHERE id=?").get(id);
  return {
    lookup(id) {
      if (!slots.has(id)) return;
      const user=get(id);
      if (user?.active && user.passwordHash) return {...user,role:"counselor",active:true};
    },
    list:()=>db.prepare("SELECT id,name,active FROM staff ORDER BY id").all().filter(x=>slots.has(x.id)),
    update({id,action,name,password}) {
      const row=get(id);
      if(!row || !slots.has(id)) throw Error("등록할 계정을 확인하세요.");
      if(action==="disable" && row.active) {
        db.prepare("UPDATE staff SET active=0,salt=NULL,passwordHash=NULL, version=version+1 WHERE id=?").run(id);
        return;
      }
      if(action!=="activate" && action!=="reset") throw Error("작업을 확인하세요.");
      if((action==="activate")!==!row.name) throw Error("배정된 계정은 다른 사람에게 넘길 수 없습니다. 기존 직원은 비밀번호 재설정을 사용하세요.");
      const title=row.name || String(name||"").trim().normalize("NFC");
      if(!/^[\p{L}\p{N} ._-]{2,32}$/u.test(title) || !title.trim())
        throw Error("직원 이름은 2~32자로 입력하세요. 문자와 숫자, 공백, 마침표, 밑줄, 붙임표를 사용할 수 있습니다.");
      if(db.prepare("SELECT id FROM staff WHERE name=? AND id<>?").get(title,id))
        throw Error("직원 이름이 이미 등록되어 있습니다. 같은 직원은 기존 아이디를 사용하세요.");
      if(typeof password!=="string" || Array.from(password).length<6 || password.length>100 || !/\S/.test(password) || password.toLowerCase().includes(id)) throw Error("아이디를 포함하지 않는 6~100자 비밀번호를 입력하세요.");
      const salt=randomBytes(16).toString("hex");
      const hash=scryptSync(password,salt,64).toString("hex");
      const result=db.prepare("UPDATE staff SET name=?,active=1,salt=?,passwordHash=?,version=version+1 WHERE id=? AND version=?").run(title,salt,hash,id,row.version);
      if(result.changes!==1) throw Error("계정이 변경되었습니다. 다시 확인하세요.");
    },
    close:()=>db.close()
  };
}
module.exports=staffStore;
