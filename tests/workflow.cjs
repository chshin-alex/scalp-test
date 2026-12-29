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
  const sixDigits = () => String(require("node:crypto").randomInt(100000, 1000000));
  const staffUpdate = {action:"activate", id:"staff01", name:"직원1"};
  for (const password of [sixDigits().slice(1), "      ", "Staff01", "가".repeat(101)]) {
    assert.throws(()=>auth.update({...staffUpdate,password}),/6~100자/);
  }
  const all=auth.list().map((x,i)=>{
    const password=i < 2 ? sixDigits() : randomUUID();
    if (i===1) assert.throws(()=>auth.update({...staffUpdate,id:x.id,password}),/이미 등록/);
    auth.update({id:x.id,name:"직원"+(i+1),password,action:"activate"});
    if (i===1) {
      assert.throws(()=>auth.update({action:"reset",id:x.id,password:password.slice(1)}),/6~100자/);
      auth.update({action:"reset",id:x.id,password:sixDigits()});
      auth.update({action:"reset",id:x.id,password});
    }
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
    return { headers: response.headers, value: bytes ? response.raw : JSON.parse(response.raw.toString("utf8")),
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

  const release = (await api(pc, "/healthz")).headers["x-leshine-version"];
  assert.match(release, /^[a-f0-9]{24}$/);
  for (const base of [pc, mobile]) {
    const health = await api(base, "/healthz");
    assert.deepEqual(health.value, { service: "leshine-crm", ready: true });
    assert.equal(health.headers["x-leshine-version"], release);
    for (const route of ["/", "/doctor", "/doctor/completed"]) {
      const page = await api(base, route, { bytes: true });
      assert.equal(page.headers["server-timing"], 'leshine;desc="' + release + '"');
    }
    await api(base, "/healthz", { headers: { Host: "invalid.example" }, status: 403 });
    await api(base, "/api/session", { body: {}, origin: base === pc ? mobile : pc, status: 403 });
    await api(base, "/api/cases", { status: 401 });
  }
  await api(pc,"/api/session",{body:{id:"leshine",password:randomUUID()},status:401});
  const counselor=await login(pc,all[0],"counselor");
  const users=await Promise.all(all.map(id=>login(mobile,id,"counselor")));
  console.log("PASS 6-digit staff password creation, reset, 5-digit rejection, duplicate name, same staff login on PC and HTTPS");
  assert.equal(new Set(users.map(x=>x.cookie)).size,10);
  for(const url of ["/","/doctor","/app.js","/review/client.js","/review/doctor.js"]){
    const page=await api(pc,url,{bytes:true});
    assert.doesNotMatch(page.value.toString(),/loadSampleButton|합성 검수 사진|previewBadge|loadSamplePhotos/);
  }
  for(const url of ["/assets/preview/stage-2.jpg","/assets/stage-0-plus.jpg","/assets/stage-5.jpg","/staff.sqlite","/activity.sqlite","/photo-v1.key"]) await api(pc,url,{status:404});
  console.log("PASS 10 personal staff accounts, legacy shared account disabled, no sample routes");
  const doctor = await login(mobile, "doctor", "doctor");
  const stages = ["0","1","1-plus","2","2-plus","3","3-plus","4","4-plus"];
  const stageFiles = stages.flatMap(stage => ["stage-"+stage+".jpg","reference-"+stage+".jpg"]);
  for(const url of ["/assets/reference-0-plus.jpg","/assets/reference-5.jpg"]) await api(pc,url,{status:404});
  for(const filename of [...stageFiles,"healthy-comparison.jpg","severe-comparison.jpg"]){
    const url="/assets/"+filename;
    await api(pc,url,{status:401});
    await api(mobile,url,{...doctor,status:401});
    const response=await api(pc,url,{...counselor,bytes:true});
    assert.ok(response.value.equals(fs.readFileSync(path.join(app,url))),filename+" mismatch");
  }
  console.log("PASS 9 stage references, 9 progression assets and 2 comparison photos, protected routes");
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
  const photoGroups = { sensitivity:[0], scale:[1], oil:[2] };
  const upload = { id, source:"file-v2", suggestedStage: "3", primaryIndex: 1, photos, photoGroups, assignedDoctor: "doctor" };
  const ninePhotos = stages.map(stage => fs.readFileSync(path.join(app, "assets", "stage-" + stage + ".jpg"), "base64"));
  for (const invalid of [
    { source:"file-v1" }, { sample:true }, { photoGroups:undefined }, { photoGroups:null },
    { photoGroups:[ [0], [1], [2] ] }, { photoGroups:{ ...photoGroups, other:[] } },
    { photoGroups:{ sensitivity:[0,1], scale:[2] } },
    { photoGroups:{ sensitivity:[], scale:[0,1], oil:[2] } },
    { photoGroups:{ ...photoGroups, oil:[0] } }, { photoGroups:{ ...photoGroups, oil:[3] } },
    { photoGroups:{ ...photoGroups, oil:[-1] } }, { photoGroups:{ ...photoGroups, oil:["2"] } },
    { photoGroups:{ ...photoGroups, oil:[1.5] } }, { photoGroups:{ ...photoGroups, oil:2 } },
    { photos:photos.slice(0,2), photoGroups:{ sensitivity:[0], scale:[1], oil:[] } },
    { photos:ninePhotos.slice(0,4) },
    { photos:ninePhotos.slice(0,6), photoGroups:{ sensitivity:[0,1,2,3], scale:[4], oil:[5] } },
    { photos:[...ninePhotos,photos[0]], photoGroups:{ sensitivity:[0,1,2], scale:[3,4,5], oil:[6,7,8,9] } }
  ]) {
    await api(pc,"/api/cases",{...counselor, status:400, body:{...upload,id:randomUUID(),...invalid}});
  }
  assert.deepEqual((await api(pc,"/api/cases",counselor)).value,[]);
  const patient = { name: "김지원", phone: "010-0000-1234" };
  const normalizedPhone = "01000001234";
  function checkPatientExposure(value, preview = false) {
    const text = JSON.stringify(value).normalize("NFC");
    assert.ok(!text.includes(patient.name) && !text.includes(normalizedPhone) && !text.includes(patient.phone),
      "Unmasked patient data in response or journal");
    assert.ok(!/"(?:patient|patientName|patientPhone|identity)"\s*:/.test(text), "Patient identity field exposed");
    if (preview) {
      assert.ok(value.patientPreview === "김*원 · 1234", "Missing masked owner preview");
    } else {
      assert.ok(!text.includes('"patientPreview"'), "Patient preview outside owner detail");
    }
  }
  for (const invalid of [{name:patient.name}, {phone:patient.phone}, {name:"<b>test</b>",phone:patient.phone},
                         {name:patient.name,phone:"010-ABCD-1234"}, {name:patient.name,phone:"   "}]) {
    const rejected = await api(pc,"/api/cases",{...counselor,status:400,body:{...upload,id:randomUUID(),patient:invalid}});
    checkPatientExposure(rejected.value);
  }
  const created = await api(pc, "/api/cases", { ...counselor, status: 201, body: {...upload,patient} });
  assert.equal(created.value.status, "requested");
  assert.deepEqual(created.value.photoGroups,photoGroups);
  assert.equal(created.value.ticket,id.slice(0,8).toUpperCase());
  checkPatientExposure(created.value,true);
  const retry = await api(pc,"/api/cases",{...counselor,body:{...upload,
    patient:{name:"  "+patient.name.normalize("NFD")+"  ",phone:"+82 10-0000-1234"}}});
  assert.equal(retry.value.id,id);
  assert.deepEqual(retry.value.photoGroups,photoGroups);
  checkPatientExposure(retry.value,true);
  for (const change of [{ primaryIndex:2 }, { photoGroups:{ sensitivity:[2], scale:[1], oil:[0] } },
                        { photos:[...photos].reverse() }, { suggestedStage:"3+" }]) {
    const conflict=await api(pc,"/api/cases",{...counselor,status:409,body:{...upload,patient,...change}});
    checkPatientExposure(conflict.value);
  }
  for (const changed of [{...patient,name:"다른사람"},{...patient,phone:"010-0000-4321"}]) {
    const conflict = await api(pc,"/api/cases",{...counselor,status:409,body:{...upload,patient:changed}});
    checkPatientExposure(conflict.value);
  }
  checkPatientExposure((await api(pc,"/api/cases",{...counselor,status:409,body:upload})).value);
  await api(mobile,route,{...users[1],status:404});
  checkPatientExposure((await api(mobile,route,users[0])).value,true);
  checkPatientExposure((await api(mobile,route,doctor)).value);
  checkPatientExposure((await api(mobile,"/api/cases?view=pending",doctor)).value);
  await api(pc,"/api/cases",{...counselor,status:400,body:{id:randomUUID(),sample:true,suggestedStage:"2",primaryIndex:0,photos}});
  await api(mobile,route+"/photos/0",{...users[1],status:404});
  await api(mobile,route+"/photos/0",{status:401});
  const jobs=await Promise.all(users.map((user,i)=>api(mobile,"/api/cases",{...user,status:201,
    body:{...upload,id:randomUUID(),primaryIndex:i%3,assignedDoctor:undefined}})));
  for(const [i,user] of users.entries()){
    const list=(await api(mobile,"/api/cases",user)).value;
    checkPatientExposure(list);
    assert.ok(list.every(entry=>!Object.hasOwn(entry,"photoGroups")));
    assert.equal(list.length,i===0?2:1);
    assert.ok(list.some(x=>x.id===jobs[i].value.id));
    await api(mobile,"/api/cases/"+jobs[i].value.id+"/photos/1",{...user,bytes:true});
  }
  // Earlier cases have no patient row. Both those and explicitly blank fields remain readable.
  const blankId = randomUUID();
  await api(pc,"/api/cases",{...counselor,status:201,body:{...upload,id:blankId,patient:{name:" ",phone:""}}});
  for (const oldId of [jobs[0].value.id,blankId]) {
    const detail=(await api(pc,"/api/cases/"+oldId,counselor)).value;
    assert.equal(detail.photoCount,3);
    checkPatientExposure(detail);
  }
  const spacedId = randomUUID();
  const mixedGroups = { sensitivity:[1], scale:[5,0], oil:[2,3,4] };
  const mixed = await api(pc,"/api/cases",{...counselor,status:201,body:{...upload,id:spacedId,
    photos:ninePhotos.slice(0,6),photoGroups:mixedGroups,patient:{name:"  가상   환자  ".normalize("NFD"),phone:"+82 10-0000-0000"}}});
  assert.deepEqual(mixed.value.photoGroups,mixedGroups);
  await api(mobile,route+"/photos/1",{...users[0],bytes:true});
  console.log("PASS concurrent 10 uploads of 3 images, original uploader access, isolation");
  await api(pc, route + "/open", { ...counselor, body: {}, status: 403 });
  const opened = (await api(mobile, route + "/open", { ...doctor, body: {} })).value;
  checkPatientExposure(opened);
  assert.equal(opened.status, "reviewing");
  const {defaultChartNote}=require(path.join(app,"review/shared.js"));
  assert.equal(opened.chartDraft,defaultChartNote);
  assert.equal(opened.hasOfficialOpinion,false);
  assert.equal(opened.primaryIndex, 1);
  assert.equal(opened.photoCount, 3);
  assert.deepEqual(opened.photoGroups,photoGroups);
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
  checkPatientExposure(confirmed);
  checkPatientExposure(returned,true);
  checkPatientExposure((await api(mobile,"/api/cases?view=completed",doctor)).value);
  checkPatientExposure((await api(mobile,"/api/cases",doctor)).value);
  assert.equal(returned.status, "complete");
  assert.equal(returned.result.doctorId, "doctor");
  assert.deepEqual(returned.photoGroups,photoGroups);
  assert.deepEqual(returned.result, confirmed.result);
  for (const [key, value] of Object.entries(decision)) assert.deepEqual(returned.result[key], value);

  // Representatives are the first entries in their own groups, not the first three photos.
  const groups = { sensitivity:[5,0,3], scale:[2,1,8], oil:[7,4,6] };
  const full = { ...upload,id:randomUUID(),photos:ninePhotos,photoGroups:groups };
  const fullRoute = "/api/cases/"+full.id;
  const nine = (await api(pc,"/api/cases",{...counselor,status:201,body:full})).value;
  assert.equal(nine.photoCount,9);
  assert.deepEqual(nine.photoGroups,groups);
  await api(pc,"/api/cases",{...counselor,status:409,body:{...full,photoGroups:{...groups,oil:[4,7,6]}}});
  const fullReview = (await api(mobile,fullRoute+"/open",{...doctor,body:{}})).value;
  assert.deepEqual(fullReview.photoGroups,groups);
  assert.equal(fullReview.primaryIndex,full.primaryIndex);
  const lastPhoto = await api(mobile,fullRoute+"/photos/8",{...doctor,bytes:true});
  assert.ok(lastPhoto.value.equals(Buffer.from(ninePhotos[8],"base64")));
  await api(mobile,fullRoute+"/photos/8",{...users[1],status:404});
  const representatives = { sensitivity:5, scale:2, oil:7 };
  for (const wrong of [{ sensitivity:0 }, { scale:7 }, { oil:4 }, { extra:1 }]) {
    await api(mobile,fullRoute+"/confirm",{...doctor,status:400,
      body:{...decision,photoIndices:{...representatives,...wrong}}});
  }
  await api(mobile,fullRoute+"/confirm",{...doctor,body:{...decision,photoIndices:representatives}});
  const reopened = (await api(pc,fullRoute,counselor)).value;
  assert.deepEqual(reopened.photoGroups,groups);
  assert.deepEqual(reopened.result.photoIndices,representatives);
  const completed = (await api(mobile,"/api/cases?view=completed",doctor)).value.cases;
  assert.ok(completed.some(entry=>entry.id===full.id));
  assert.ok(completed.every(entry=>!Object.hasOwn(entry,"photoGroups")));
  console.log("PASS 3–9 photos, complete groups, representative validation, retry protection and detail-only grouping");

  // A pre-upgrade single-photo request has no group row and must stay reviewable.
  const {DatabaseSync}=require("node:sqlite");
  const vault=require(path.join(app,"photo-store.cjs"))(data,dir);
  const legacyId=randomUUID(), legacyRoute="/api/cases/"+legacyId;
  const seed = new DatabaseSync(vault.dbPath);
  try {
    seed.prepare(`INSERT INTO cases
      (id,counselor,doctor,suggested,chart_draft,primary_index,status,push_status,created)
      VALUES (?,?, 'doctor','3','',0,'requested','unavailable',?)`).run(legacyId,all[0],new Date().toISOString());
    seed.prepare("INSERT INTO photos VALUES (?,0,?)").run(legacyId,vault.image(legacyId,0,Buffer.from(photos[0],"base64")));
  } finally { seed.close(); }
  const legacy=(await api(mobile,legacyRoute+"/open",{...doctor,body:{}})).value;
  assert.equal(legacy.photoCount,1);
  assert.equal(legacy.photoGroups,undefined);
  const legacyDecision={...decision,photoIndices:{sensitivity:0,scale:0,oil:0}};
  await api(mobile,legacyRoute+"/confirm",{...doctor,body:legacyDecision});
  const legacySaved=(await api(pc,legacyRoute,counselor)).value;
  assert.equal(legacySaved.photoGroups,undefined);
  assert.deepEqual(legacySaved.result.photoIndices,legacyDecision.photoIndices);
  assert.ok((await api(pc,legacyRoute+"/photos/0",{...counselor,bytes:true})).value.equals(Buffer.from(photos[0],"base64")));
  console.log("PASS pre-upgrade ungrouped single-photo case review, confirmation and reopen");
  for (const [base, account] of [[pc, counselor], [mobile, doctor], [pc, localDoctor]]) {
    const loggedOut = await api(base, "/api/logout", { ...account, body: {} });
    assert.ok(loggedOut.setCookie.includes("Max-Age=0"));
    await api(base, "/api/session", { ...account, status: 401 });
  }
  const openedDb=new DatabaseSync(path.join(dir,"cases.sqlite"),{readOnly:true});
  const findGroups=openedDb.prepare("SELECT grouping FROM case_photo_groups WHERE case_id=?");
  assert.equal(findGroups.get(legacyId),undefined);
  const grouping=Buffer.from(findGroups.get(full.id).grouping);
  assert.ok(grouping.subarray(0,4).toString()==="LSH1" && !grouping.includes(Buffer.from("sensitivity")));
  assert.deepEqual(vault.openPhotoGroups(full.id,grouping),groups);
  assert.throws(()=>vault.openPhotoGroups(id,grouping));
  const findPatient=openedDb.prepare("SELECT identity FROM case_patients WHERE case_id=?");
  assert.equal(findPatient.get(jobs[0].value.id),undefined);
  assert.equal(findPatient.get(blankId),undefined);
  const blob=Buffer.from(findPatient.get(id).identity);
  assert.ok(blob.subarray(0,4).toString()==="LSH1" && !blob.includes(Buffer.from(patient.name)) &&
    !blob.includes(Buffer.from(normalizedPhone)), "Expected encrypted identity");
  const decoded=vault.openPatient(id,blob);
  assert.ok(decoded.name===patient.name && decoded.phone===normalizedPhone, "Patient was altered on retry");
  const spaced=vault.openPatient(spacedId,findPatient.get(spacedId).identity);
  assert.ok(spaced.name==="가상 환자" && spaced.phone==="01000000000","Unexpected patient normalization");
  assert.throws(()=>vault.openPatient(spacedId,blob));
  const ciphertext=openedDb.prepare("SELECT image FROM photos WHERE case_id=? AND photo_index=0").get(id).image;
  assert.equal(Buffer.from(ciphertext).subarray(0,4).toString(),"LSH1");
  assert.ok(!Buffer.from(ciphertext).includes(Buffer.from(photos[0],"base64").subarray(0,120)));
  assert.ok(!openedDb.prepare("SELECT result FROM cases WHERE id=?").get(id).result.includes(decision.chart));
  openedDb.close();
  const audit=new DatabaseSync(path.join(dir,"activity.sqlite"),{readOnly:true});
  checkPatientExposure(audit.prepare("SELECT * FROM events WHERE ticket=?").all(id));
  console.log("PASS optional encrypted patient identity, owner-only preview, retries and legacy cases");
  const rows=audit.prepare("SELECT * FROM events WHERE ticket=? AND action='photo' ORDER BY n").all(id);
  assert.deepEqual(rows.map(x=>[x.staff,x.photo]),[["staff01",2],["doctor",1],["doctor",2],["doctor",3]]);
  assert.equal(audit.prepare("SELECT photo FROM events WHERE ticket=? AND action='photo' AND staff='doctor'").get(full.id).photo,9);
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
