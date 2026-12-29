"use strict";
// The Windows service account owns this directory. Keys never appear in the web tree.
const fs = require("node:fs");
const path = require("node:path");
const {randomBytes, createCipheriv, createDecipheriv} = require("node:crypto");
module.exports = function makeVault(base, dir) {
  const keyPath = path.join(base, "photo-v1.key");
  const keyCheck = path.join(dir, "key-check");
  const dbPath = path.join(dir, "cases.sqlite");
  if (!fs.existsSync(keyPath) && !fs.existsSync(dbPath) && !fs.existsSync(keyCheck)) {
    fs.writeFileSync(keyPath, randomBytes(32), {flag:"wx", mode:0o600, flush:true});
  }
  const key = fs.readFileSync(keyPath);
  if (key.length !== 32) throw new Error("Invalid photo key");
  const magic = Buffer.from("LSH1");
  function seal(input, context) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm",key,iv);
    cipher.setAAD(Buffer.from(context));
    const content = Buffer.concat([cipher.update(input),cipher.final()]);
    return Buffer.concat([magic,iv,cipher.getAuthTag(),content]);
  }
  function read(input, context) {
    const blob=Buffer.from(input);
    if (blob.length < 32 || !blob.subarray(0,4).equals(magic)) throw new Error("Invalid photo format");
    const decipher = createDecipheriv("aes-256-gcm",key,blob.subarray(4,16));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(blob.subarray(16,32));
    return Buffer.concat([decipher.update(blob.subarray(32)),decipher.final()]);
  }
  if (!fs.existsSync(keyCheck) && !fs.existsSync(dbPath)) {
    fs.writeFileSync(keyCheck,seal("OK","photo-store-v1"),{flag:"wx",mode:0o600,flush:true});
  }
  if (read(fs.readFileSync(keyCheck),"photo-store-v1").toString()!=="OK") throw new Error("Key mismatch");
  return Object.freeze({
    dbPath,
    image:(id,i,data)=>seal(data,"image/"+id+"/"+i),
    openImage:(id,i,data)=>read(data,"image/"+id+"/"+i),
    patient:(id,value)=>seal(JSON.stringify(value),"patient/"+id),
    openPatient:(id,data)=>JSON.parse(read(data,"patient/"+id).toString("utf8")),
    photoGroups:(id,value)=>seal(JSON.stringify(value),"photo-groups/"+id),
    openPhotoGroups:(id,data)=>JSON.parse(read(data,"photo-groups/"+id).toString("utf8")),
    result:(id,value)=>seal(JSON.stringify(value),"result/"+id).toString("base64"),
    openResult:(item)=>JSON.parse(read(Buffer.from(item.result,"base64"),"result/"+item.id).toString("utf8"))
  });
};
