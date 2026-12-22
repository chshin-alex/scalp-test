"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),events=require("node:events");
const src=fs.readFileSync(path.join(__dirname,'..','start-network.cjs'),'utf8');
const ip='fd00:1234::1',ipv4='100.64.0.1',name='example.lancert.dev';
const phone='fd00:1234::2',phone4='100.64.0.2';
const cfg={ip,ipv4,name,clients:[phone],aliases4:[{ip:phone,ip4:phone4}]};
function trial(config){
  let wt0=[{address:ip},{address:ipv4}],servers=[],clocks=[],got=[],version=1;
  const mock={'./server.cjs':{handle(req,res,origin){got.push(origin)}},
    'node:os':{networkInterfaces:()=>({wt0})},'node:fs':{readFileSync:file=>file.endsWith('netbird.json')?JSON.stringify(config):'mock',
    existsSync:()=>true,writeFileSync:()=>{}},'node:crypto':{X509Certificate:class{constructor(){this.fingerprint256=version;this.validFrom='2020-01-01';this.validTo='2040-01-01'}checkHost(d){return d===name}checkPrivateKey(){return true}},createPrivateKey(){}},
    'node:https':{createServer(opts,callback){
      assert.equal(opts.minVersion,'TLSv1.2');
      const s=Object.assign(new events.EventEmitter(),{callback,close(){s.stopped=true},listen(a,on){s.binding=a;servers.push(s);on()},setSecureContext(o){s.reloaded=o.fingerprint}});
      return s;
    }}};
  vm.runInNewContext(src,{__dirname:'isolated',require:m=>mock[m]||require(m),process:{env:{},argv:['','','service'],on(){}},setInterval:cb=>{clocks.push(cb);return {unref(){}}}});
  function check(server,from,permit,host=name,local=server.binding.host){
    const socket=Object.assign(new events.EventEmitter(),{localAddress:local,remoteAddress:from,destroy(){socket.destroyed=true}});
    server.emit('connection',socket);
    if(!socket.destroyed)server.callback({socket,headers:{host:host+':8443'}},{});
    assert.equal(!socket.destroyed,permit);
    if(permit)assert.equal(got.pop(),'https://'+(host==='go.'+name?host:name)+':8443');
  }
  return {servers,check,renew(){version++; for(let i=0;i<60;i++)clocks.forEach(f=>f())},drop(){wt0=[];clocks.forEach(f=>f())}};
}
const t=trial(cfg),[six,four]=t.servers;
assert.deepEqual(t.servers.map(s=>s.binding.host),[ip,ipv4]);
for(const s of t.servers)assert.equal(s.binding.port,8443);
t.check(four,phone4,true);t.check(six,phone,true);t.check(four,phone4,true,'go.'+name);t.check(six,phone,true,'go.'+name);
t.check(four,phone4,true,'invalid.example');
t.check(four,'100.64.0.3',false);t.check(six,'fd00::2',false);t.check(four,phone4,false,name,'192.168.1.1');
t.renew();assert.ok(t.servers.every(s=>s.reloaded===2));t.drop();assert.ok(t.servers.every(s=>s.stopped));
const revoked=trial({...cfg,clients:[]});revoked.check(revoked.servers[1],phone4,false);
assert.throws(()=>trial({...cfg,ipv4:'0.0.0.0'}));assert.throws(()=>trial({...cfg,aliases4:[{ip:phone,ip4:'8.8.8.8'}]}));
assert.equal(trial({...cfg,ipv4:undefined}).servers.length,1);
console.log('PASS isolated v4/v6 listeners, approved iPhone, alternate origin, unregistered and removed device rejected, cert reload, interface loss, old config');
