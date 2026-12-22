"use strict";
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const https=require('node:https'), net=require('node:net'), crypto=require('node:crypto');
const root=__dirname, state=path.join(root,'private'), site=path.join(root,'netbird.json');
const filename=base=>path.join(state,base);
function report(value) {
  try{fs.writeFileSync(filename('network-state.txt'),new Date().toISOString()+' '+String(value).replace(/[^a-z0-9 ._-]/gi,'').slice(0,90));}catch{}
}
process.on('uncaughtExceptionMonitor', e=>report(e.code || e.name || 'error'));
for(const k of Object.keys(process.env)) if(/^(?:SCALP_|LESHINE_|NODE_PATH|NODE_OPTIONS)/i.test(k)) delete process.env[k];
if (!fs.existsSync(site) || !fs.existsSync(filename('accounts.json'))) throw Error('Run npm run init first.');
if(process.argv[2]==='service'){
  const settings=JSON.parse(fs.readFileSync(site,'utf8').replace(/^\uFEFF/,''));
  const config=settings.localOnly===true ? null : settings;
  const remote=config ? 'https://'+config.name+':8443' : '';
  if(config && !(net.isIPv6(config.ip) && /^fd/i.test(config.ip) && /^[a-z0-9-]+\.lancert\.dev$/.test(config.name))) throw Error('Invalid VPN configuration');
  if(config && (!Array.isArray(config.clients)||config.clients.some(ip=>!net.isIPv6(ip)||!/^fd/i.test(ip)||ip===config.ip))) throw Error("Invalid VPN clients");
  Object.assign(process.env,{SCALP_MODE:'clinic',SCALP_HOST:'127.0.0.1',SCALP_PORT:'19482',SCALP_ORIGIN:'http://127.0.0.1:19482',
    SCALP_DATA_DIR:state,SCALP_PUSH_CONTACT:remote,LESHINE_MANAGED:'1'});
  const {handle}=require('./server.cjs');
  if(config){
    const additional=ipv4Config(config);
    connect(config,remote,handle);
    if(additional)connect(additional,remote,handle);
  }else report('local only');
}else throw Error('Specify service');

// IPv4 is only an alias for an already approved IPv6 device. Never accept a network range.
function ipv4Config(c){
  if(!c.ipv4)return null;
  const valid=s=>net.isIPv4(s)&&/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(s);
  if(!valid(c.ipv4)||!net.isIPv6(c.ip)||!Array.isArray(c.aliases4))throw Error('Invalid VPN IPv4');
  const clients=[],used=new Set();
  for(const {ip,ip4} of c.aliases4){
    if(!net.isIPv6(ip)||ip===c.ip||!valid(ip4)||ip4===c.ipv4||clients.includes(ip4)||used.has(ip))
      throw Error('Invalid device mapping');
    used.add(ip);
    if(c.clients.includes(ip))clients.push(ip4);
  }
  return {...c,ip:c.ipv4,clients};
}

function connect(config,remote,handle){
  const addr=config.ip;
  const report=value=>{try{fs.writeFileSync(filename(net.isIPv4(addr)?'network-state-v4.txt':'network-state.txt'),new Date().toISOString()+' '+String(value).replace(/[^a-z0-9 ._-]/gi,'').slice(0,90));}catch{}};
  const alternate='go.'+config.name+':8443';
  const peers=new Set([addr,...config.clients.filter(ip=>net.isIP(ip)===net.isIP(addr))]);
  const present=()=>(os.networkInterfaces().wt0||[]).some(i=>i.address===addr&&!i.internal);
  const directory=path.join(root,'certs','lancert','certs',config.name);
  function credentials(){
    const cert=fs.readFileSync(path.join(directory,'fullchain.pem'));
    const key=fs.readFileSync(path.join(directory,'privkey.pem'));
    const x=new crypto.X509Certificate(cert);
    if(!(net.isIPv4(config.name)?x.checkIP(addr):x.checkHost(config.name)) || Date.parse(x.validTo)<=Date.now() ||
       Date.parse(x.validFrom)>Date.now() || !x.checkPrivateKey(crypto.createPrivateKey(key))) throw Error('Invalid certificate');
    return {cert,key,minVersion:'TLSv1.2',fingerprint:x.fingerprint256};
  }
  let active=null, fingerprint='', sockets=new Set(),tick=0;
  function detach(){
    if(active)active.close();
    active=null;
    for(const s of sockets)s.destroy();
    sockets.clear();
  }
  function sync(){
    try{
      if(!present()){detach();report('waiting for NetBird');return}
      if(active && ++tick%60!==0)return;
      const tls=credentials();
      if(active){
        if(fingerprint!==tls.fingerprint){active.setSecureContext(tls);fingerprint=tls.fingerprint;report('certificate reloaded');}
        return;
      }
      fingerprint=tls.fingerprint;
      const accept=s=>s.localAddress===addr && peers.has(s.remoteAddress);
      const s=https.createServer(tls,(req,res)=>{
        if(!accept(req.socket)||!present()){req.socket.destroy();return}
        // The application also checks Host and matches the exact same Origin for every POST.
        const origin=req.headers.host===alternate?'https://'+alternate:remote;
        handle(req,res,origin);
      });
      active=s;
      s.prependListener('connection',socket=>{
        if(!accept(socket)){socket.destroy();return}
        sockets.add(socket);
        socket.once('close',()=>sockets.delete(socket));
      });
      s.on('error',err=>{report(err.code || 'TLS error');if(active===s)detach()});
      s.listen({host:addr,port:8443,ipv6Only:net.isIPv6(addr)},()=>report('NetBird HTTPS ready'));
    }catch(e){detach();report(e.code||'TLS not ready')}
  }
  sync();setInterval(sync,5000).unref();
}
