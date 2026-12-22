"use strict";
// Uses ephemeral test accounts, a loopback certificate and a fresh local SQLite store.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const https = require("node:https");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { fork } = require("node:child_process");

const host = "127.0.0.1";
const pc = "http://127.0.0.1:19983";
const mobile = "https://127.0.0.1:19984";

async function test({ data, args: [root, certPath, keyPath, caPath] }) {
  const app = root;
  const ids=Array.from({length:10},(_,i)=>"staff"+String(i+1).padStart(2,"0"));
  const staffSlots=ids.map((id,i)=>({id,address:i?"fd00::"+i:"127.0.0.1",device:i?"consult-"+i:"local"}));
  fs.writeFileSync(path.join(data,"netbird.json"),JSON.stringify({clients:staffSlots.slice(1).map(x=>x.address),staffSlots}));
  data=path.join(data,"private");fs.mkdirSync(data);
  const ca = fs.readFileSync(caPath);
  for (const key of Object.keys(process.env)) {
    if (/^(SCALP_|LESHINE_)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    SCALP_MODE: "clinic", SCALP_HOST: host, SCALP_PORT: "19983", SCALP_DATA_DIR: data,
    SCALP_ORIGIN: pc, SCALP_PUSH_CONTACT: mobile, LESHINE_MANAGED: "1"
  });
  const {password}=require("../init.cjs").issueDoctor(data);
  const logins = ["test · doctor · "+password];
  const { handle, server } = require(path.join(app, "server.cjs"));
  const dir=path.join(data,"photo-v1");
  const auth=require(path.join(app,"staff.cjs"))(dir,ids);
  assert.equal(auth.list().filter(x=>x.active).length,0);
  assert.equal(auth.list().length,10);
  const active=require(path.join(app,"staff.cjs"))(dir,["staff01"]);
  assert.equal(active.list().length,1);
  assert.throws(()=>active.update({action:"activate",id:"staff02",name:"미등록",password:randomUUID()}));
  active.close();
  const all=auth.list().map((x,i)=>{
    const password=randomUUID();
    auth.update({id:x.id,name:"직원"+(i+1),password,action:"activate"});
    logins.push("상담 · "+x.id+" · "+password);
    return x.id;
  });
  if (!server.listening) await once(server, "listening");
  const tls = https.createServer({
    cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath)
  }, (req, res) => handle(req, res, mobile));
  tls.listen(19984, host);
  await once(tls, "listening");

  async function api(base, route, { role = "counselor", cookie, body, status = 200,
                                    origin = base, bytes = false, headers = {} } = {}) {
    const url = new URL(route, base);
    url.searchParams.set("role", role);
    const post = body !== undefined;
    const client = base === mobile ? https : http;
    const response = await new Promise((resolve, reject) => {
      const request = client.request(url, {
        agent: false, ca, rejectUnauthorized: true, servername: "", method: post ? "POST" : "GET",
        headers: { ...(post ? { Origin: origin, "Content-Type": "application/json" } : {}),
                   ...(cookie ? { Cookie: cookie } : {}), ...headers }
      }, res => {
        const chunks = [];
        res.on("data", part => chunks.push(part));
        res.once("error", reject);
        res.once("end", () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
      });
      request.once("error", reject);
      request.setTimeout(5000, () => request.destroy(new Error("Local test timed out")));
      request.end(post ? JSON.stringify(body) : undefined);
    });
    assert.equal(response.status, status, base + route + " expected " + status + ", got " + response.status);
    assert.equal(response.headers["cache-control"],"no-store");
    assert.equal(response.headers["x-leshine-workflow"],"photo-v1");
    return { value: bytes ? response.raw : JSON.parse(response.raw.toString("utf8")),
             setCookie: response.headers["set-cookie"]?.[0] };
  }

  async function login(base, id, role) {
    const password = logins.find(line => line.includes(" · " + id + " · ")).split(" · ")[2];
    const result = await api(base, "/api/session", { role, body: { id, password } });
    assert.equal(result.value.role, role);
    const name = (base === mobile ? "__Host-leshine-" : "leshine_local-") + role;
    const fields = result.setCookie.split("; ");
    assert.ok(fields[0].startsWith(name + "="), "Unexpected session cookie name");
    for (const attr of ["HttpOnly", "SameSite=Strict", "Path=/"]) assert.ok(fields.includes(attr), attr);
    assert.equal(fields.includes("Secure"), base === mobile);
    assert.ok(!fields.some(field => /^Domain=/i.test(field)));
    return { role, cookie: fields[0] };
  }

  for (const base of [pc, mobile]) {
    assert.deepEqual((await api(base, "/healthz")).value, { service: "leshine-crm", ready: true });
    await api(base, "/healthz", { headers: { Host: "invalid.example" }, status: 403 });
    await api(base, "/api/session", { body: {}, origin: base === pc ? mobile : pc, status: 403 });
    await api(base, "/api/cases", { status: 401 });
  }
  await api(pc,"/api/session",{body:{id:"leshine",password:randomUUID()},status:401});
  const counselor=await login(pc,all[0],"counselor");
  const users=await Promise.all(all.map(id=>login(mobile,id,"counselor")));
  assert.equal(new Set(users.map(x=>x.cookie)).size,10);
  for(const url of ["/","/doctor","/app.js","/review/client.js","/review/doctor.js"]){
    const page=await api(pc,url,{bytes:true});
    assert.doesNotMatch(page.value.toString(),/loadSampleButton|합성 검수 사진|previewBadge|loadSamplePhotos/);
  }
  for(const url of ["/assets/preview/stage-2.jpg","/assets/stage-0-plus.jpg","/assets/stage-5.jpg","/staff.sqlite","/activity.sqlite","/photo-v1.key"]) await api(pc,url,{status:404});
  console.log("PASS 10 personal staff accounts, legacy shared account disabled, no sample routes");
  const doctor = await login(mobile, "doctor", "doctor");
  for(const stage of ["0","1","1-plus","2","2-plus","3","3-plus","4","4-plus"]){
    const url="/assets/stage-"+stage+".jpg";
    await api(pc,url,{status:401});
    await api(mobile,url,{...doctor,status:401});
    const response=await api(pc,url,{...counselor,bytes:true});
    assert.ok(response.value.equals(fs.readFileSync(path.join(app,url))),"stage file mismatch");
  }
  console.log("PASS 9 original stage photographs, protected route, sample upload unavailable");
  const localDoctor = await login(pc, "doctor", "doctor");
  await api(pc, "/api/session", { ...doctor, status: 401 });
  await api(mobile, "/api/session", { ...localDoctor, status: 401 });
  await api(pc, "/api/cases", { ...counselor, role: "doctor", status: 401 });
  await api(pc, "/api/mobile-setup", { ...counselor, status: 403 });
  await api(pc, "/api/push", { ...localDoctor, body: {}, status: 403 });
  for (const [base, account] of [[pc, localDoctor], [mobile, doctor]]) {
    const session = (await api(base, "/api/session", account)).value;
    assert.equal(Boolean(session.pushKey), base === mobile);
    const setup = (await api(base, "/api/mobile-setup", account)).value;
    assert.equal(setup.https, base === mobile);
    assert.equal(setup.mobileUrl, mobile + "/doctor/mobile-settings");
    assert.equal(setup.pushConfigured, true);
    assert.equal(setup.linked, false);
  }
  console.log("PASS HTTP/HTTPS sessions, origin, roles, cookies and mobile setup");

  const photos = [2, 3, 4].map(n => fs.readFileSync(path.join(app, "assets", "stage-" + n + ".jpg"), "base64"));
  const id = randomUUID();
  const route = "/api/cases/" + id;
  const created = await api(pc, "/api/cases", { ...counselor, status: 201,
    body: { id, source:"file-v1", suggestedStage: "3", primaryIndex: 1, photos, assignedDoctor: "doctor" } });
  assert.equal(created.value.status, "requested");
  assert.equal(created.value.ticket,id.slice(0,8).toUpperCase());
  await api(pc,"/api/cases",{...counselor,status:400,body:{id:randomUUID(),sample:true,suggestedStage:"2",primaryIndex:0,photos}});
  await api(mobile,route+"/photos/0",{...users[1],status:404});
  await api(mobile,route+"/photos/0",{status:401});
  const jobs=await Promise.all(users.map((user,i)=>api(mobile,"/api/cases",{...user,status:201,body:{id:randomUUID(),photos,primaryIndex:i%3,suggestedStage:"3",source:"file-v1"}})));
  for(const [i,user] of users.entries()){
    const list=(await api(mobile,"/api/cases",user)).value;
    assert.equal(list.length,i===0?2:1);
    assert.ok(list.some(x=>x.id===jobs[i].value.id));
    await api(mobile,"/api/cases/"+jobs[i].value.id+"/photos/1",{...user,bytes:true});
  }
  await api(mobile,route+"/photos/1",{...users[0],bytes:true});
  console.log("PASS concurrent 10 uploads of 3 images, original uploader access, isolation");
  await api(pc, route + "/open", { ...counselor, body: {}, status: 403 });
  const opened = (await api(mobile, route + "/open", { ...doctor, body: {} })).value;
  assert.equal(opened.status, "reviewing");
  const {defaultChartNote}=require(path.join(app,"review/shared.js"));
  assert.equal(opened.chartDraft,defaultChartNote);
  assert.equal(opened.hasOfficialOpinion,false);
  assert.equal(opened.primaryIndex, 1);
  assert.equal(opened.photoCount, 3);
  for (const [index, photo] of photos.entries()) {
    const image = await api(mobile, route + "/photos/" + index, { ...doctor, bytes: true });
    assert.ok(image.value.equals(Buffer.from(photo, "base64")), "Photo mismatch " + index);
  }
  const decision = { route: "diagnosis", stage: "3", chart: "Synthetic test only",
    scores: { sensitivity: 10, scale: 40, oil: 80 }, photoIndices: { sensitivity: 0, scale: 1, oil: 2 } };
  await api(pc, route + "/confirm", { ...counselor, body: decision, status: 403 });
  await api(mobile,route+"/confirm",{...doctor,status:400,body:{...decision,chart:defaultChartNote}});
  console.log("PASS restored default draft and server-side check of doctor's confirmation");
  const confirmed = (await api(mobile, route + "/confirm", { ...doctor, body: decision })).value;
  const returned = (await api(pc, route, counselor)).value;
  assert.equal(returned.status, "complete");
  assert.equal(returned.result.doctorId, "doctor");
  assert.deepEqual(returned.result, confirmed.result);
  for (const [key, value] of Object.entries(decision)) assert.deepEqual(returned.result[key], value);
  for (const [base, account] of [[pc, counselor], [mobile, doctor], [pc, localDoctor]]) {
    const loggedOut = await api(base, "/api/logout", { ...account, body: {} });
    assert.ok(loggedOut.setCookie.includes("Max-Age=0"));
    await api(base, "/api/session", { ...account, status: 401 });
  }
  const {DatabaseSync}=require("node:sqlite");
  const openedDb=new DatabaseSync(path.join(dir,"cases.sqlite"),{readOnly:true});
  const ciphertext=openedDb.prepare("SELECT image FROM photos WHERE case_id=? AND photo_index=0").get(id).image;
  assert.equal(Buffer.from(ciphertext).subarray(0,4).toString(),"LSH1");
  assert.ok(!Buffer.from(ciphertext).includes(Buffer.from(photos[0],"base64").subarray(0,120)));
  assert.ok(!openedDb.prepare("SELECT result FROM cases WHERE id=?").get(id).result.includes(decision.chart));
  openedDb.close();
  const audit=new DatabaseSync(path.join(dir,"activity.sqlite"),{readOnly:true});
  const rows=audit.prepare("SELECT * FROM events WHERE ticket=? AND action='photo' ORDER BY n").all(id);
  assert.deepEqual(rows.map(x=>[x.staff,x.photo]),[["staff01",2],["doctor",1],["doctor",2],["doctor",3]]);
  assert.equal(audit.prepare("SELECT count(*) n FROM events WHERE action='confirm' AND staff='doctor' AND ticket=?").get(id).n,1);
  audit.close();
  auth.update({id:all[2],action:'disable'});
  await api(mobile,"/api/session",{...users[2],status:401});
  auth.update({id:all[2],action:'reset',password:randomUUID()});
  await api(mobile,"/api/session",{...users[2],status:401});
  await api(mobile,"/api/session",users[0]);
  auth.close();
  console.log("PASS photo & chart encryption, role separation, individual delivery log, account revocation, logout");
  await Promise.all([server, tls].map(listener => new Promise(resolve => listener.close(resolve))));
}

// Run the server in a child so SQLite releases file handles before Windows cleanup.
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "leshine-dual-test-"));
  try {
    const {execFileSync} = require("node:child_process");
    if(process.platform==="win32"){
      execFileSync("pwsh",["-NoProfile","-File",path.join(__dirname,"test-cert.ps1"),data],{windowsHide:true});
    }else{
      execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1","-keyout","key.pem","-out","cert.pem"],{cwd:data,stdio:"ignore"});
      fs.copyFileSync(path.join(data,"cert.pem"),path.join(data,"ca.pem"));
    }
    const args=[path.resolve(__dirname,".."),...["cert.pem","key.pem","ca.pem"].map(f=>path.join(data,f))];
    const worker = fork(__filename, [], {execPath: process.execPath, windowsHide: true, execArgv: [], timeout: 30000 });
    const finished = once(worker, "close");
    worker.send({ data, args });
    const [code, signal] = await finished;
    if (code !== 0) throw new Error("Dual-listener check failed: " + (signal || code));
  } finally {
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.send) {
  process.once("message", params => test(params).then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
  }));
} else {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
