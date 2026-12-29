"use strict";
const net = require("node:net");
module.exports = function slots(cfg) {
  const entries=cfg.staffSlots||[];
  const addresses=new Set();
  const ids=new Set();
  if (!Array.isArray(entries)||entries.length>10) throw Error("Invalid staff slot count");
  for (const {address,id,device} of entries) {
    const local=(address==="127.0.0.1" && device==="review-pc");
    if (!/^staff(0[1-9]|10)$/.test(id) || ids.has(id) || addresses.has(address) ||
        (!local && (!net.isIPv6(address)||address==="fd58:4cf9:2676:50f0:a674:22e1:f370:6480"||address===cfg.ip||
        !cfg.clients.includes(address)|| !/^[a-z0-9.-]+$/i.test(device)))) throw Error("Invalid staff device");
    ids.add(id);addresses.add(address);
  }
  return entries;
};
