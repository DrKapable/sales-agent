import assert from "node:assert/strict";
import {dispatchWrappedRequest,isWrappedKeyword,WRAPPED_LINK,WRAPPED_REPLY} from "../lib/wrapped-request-policy.ts";
const inbound={id:"wamid.synthetic-001",phone:"260970000000",text:"Wrapped",phoneNumberId:"sender1"};
assert.ok(isWrappedKeyword("MedMinds Wrapped 2026!"));
for(const s of ["what is wrapped","wrapped gift","STOP","YES","please send wrapped to everyone"])assert.equal(isWrappedKeyword(s),false);
const requests=new Set(),buckets=new Set(),sends=[],records=[];
const opts={enabled:true,senderId:"sender1",secret:"test-only-secret",now:1798400000000,
 claim:async keys=>{if(requests.has(keys.requestKey)||buckets.has(keys.recipientBucket))return false;requests.add(keys.requestKey);buckets.add(keys.recipientBucket);return true},
 send:async(...args)=>{sends.push(args);return {messageId:"wamid.outgoing"}},record:async(...args)=>{records.push(args)}};
assert.equal(await dispatchWrappedRequest({...inbound,text:"YES"},opts),false);
assert.equal(await dispatchWrappedRequest({...inbound,phoneNumberId:"wedding-number"},opts),false);
assert.equal(await dispatchWrappedRequest(inbound,{...opts,enabled:false}),false);
assert.equal(await dispatchWrappedRequest(inbound,opts),true);
assert.equal(await dispatchWrappedRequest(inbound,opts),true);
assert.equal(await dispatchWrappedRequest({...inbound,id:"wamid.synthetic-002"},opts),true);
assert.equal(sends.length,1);
assert.equal(sends[0][0],inbound.phone);assert.equal(sends[0][2],"sender1");
assert.equal(sends[0][1],WRAPPED_REPLY);assert.ok(WRAPPED_REPLY.includes(WRAPPED_LINK));assert.ok(!WRAPPED_REPLY.includes(inbound.phone));
assert.equal(records[0][1],"accepted");
const failure={...opts,now:opts.now+600000,send:async()=>{throw Error("timeout")}};
const second={...inbound,id:"wamid.synthetic-003"};
await dispatchWrappedRequest(second,failure);await dispatchWrappedRequest(second,opts);
assert.equal(records.at(-1)[1],"unknown");assert.equal(sends.length,1);
assert.ok([...buckets].every(x=>x.length===64&&!x.includes(inbound.phone)));
console.log("PASS: inbound keyword, sender isolation, feature gate, exact-once claim, rate control, privacy and no uncertain retry.");

import {readFileSync} from "node:fs";
const webhook=readFileSync(new URL("../app/api/webhooks/whatsapp/route.ts",import.meta.url),"utf8");
assert.ok(webhook.indexOf("if(await handleWrappedRequest(message)) continue;")>webhook.indexOf("verifyWhatsAppSignature(rawBody"));
assert.ok(webhook.indexOf("if(await handleWrappedRequest(message)) continue;")<webhook.indexOf("await rememberWhatsAppSender"));
assert.ok(webhook.includes("recordWrappedReceipts(deliveryReceipts)"));
