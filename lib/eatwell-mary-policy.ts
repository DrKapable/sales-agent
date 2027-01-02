import {createHash} from "node:crypto";
export const PRICE=119;
export const BUYER_INTENT=/^Hello Mary, I have paid K119 for Eat Well, Zambia\. I will forward my Airtel confirmation for review\.?$/i;
export const OWNER_PAYLOAD=/^ew[cr]_[A-Za-z0-9_-]{16,180}$/;
export const MAX_RECEIPT_AGE=30*86400000;
export const PDF_SIZE=3611243;
export const PDF_SHA256="fa4f786ed383a8adfd28eeccff6834648abfb2116bd43daf06ab9f504d0ffb2d";
export const canonicalPhone=(v:string)=>{const n=v.replace(/\D/g,"");return n.startsWith("0")&&n.length===10?"260"+n.slice(1):n};
export const validPhone=(v:string)=>/^260\d{9}$/.test(v);
export const validMessageId=(v:string)=>/^wamid\.[^\s]{1,500}$/.test(v);
export const hash=(v:string|Uint8Array)=>createHash("sha256").update(v).digest("hex");
export function parseClaimedReceipt(text:string,now=Date.now()){
 const t=text.trim();
 if(t.length<30||t.length>2000||!/\bairtel\s+money\b/i.test(t)||!/(?:payment|transfer|sent|transaction)/i.test(t))return null;
 const amounts=[...t.matchAll(/(?:ZMW|\bK)\s*([0-9]{1,7}(?:\.[0-9]{1,2})?)(?!\d|\.\d)/gi)].map(m=>Number(m[1]));
 // Require explicitly labelled amount; balance and fees may otherwise be misread.
 const label=t.match(/\b(?:amount(?:\s+(?:sent|transferred|paid))?|sent|transferred|paid)\s*[:=]?\s*(?:ZMW|K)\s*(\d{1,7}(?:\.\d{1,2})?)(?!\d|\.\d)/i);
 if(!label||!amounts.length||!Number.isFinite(Number(label[1])))return null;
 const tx=t.match(/\b(?:transaction\s*(?:id|reference|ref)|txn\s*(?:id|reference|ref)|reference\s*(?:no\.?|number))\s*[:=#-]?\s*([A-Za-z0-9]{6,40})\b/i);
 const s=t.match(/\b(?:sender(?:\s+(?:number|mobile))?|payer(?:\s+number)?|from)\s*[:=]?\s*(\+?260\d{9}|0\d{9})\b/i);
 const ds=t.match(/\b(?:date(?:\s+and\s+time)?|on)\s*[:=]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})\b/i);
 if(!tx||!s||!ds)return null;
 if([...t.matchAll(/\b(?:transaction\s*(?:id|reference|ref)|txn\s*(?:id|reference|ref)|reference\s*(?:no\.?|number))\s*[:=#-]?\s*([A-Za-z0-9]{6,40})\b/gi)].some(m=>m[1].toUpperCase()!==tx[1].toUpperCase()))return null;
 const sender=canonicalPhone(s[1]);if(!validPhone(sender))return null;
 const raw=ds[1],parts=raw.split(/[/-]/),date=parts[0].length===4?parts.join("-"):[parts[2],parts[1],parts[0]].join("-");
 const ms=Date.parse(date+"T00:00:00Z");if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date||ms>now+2*86400000||ms<now-MAX_RECEIPT_AGE-86400000)return null;
 const amount=Number(label[1]),transaction=tx[1].toUpperCase();
 // Reject ambiguous independent labels instead of guessing a payment or sender.
 const explicit=t.match(/\brecipient(?:\s+number)?\s*[:=]?\s*(\+?260\d{9}|0\d{9})\b/i);if(explicit&&canonicalPhone(explicit[1])!=="260977259132")return null;
 return {amount,transaction,sender,date};
}
export function acceptedPrivatePdf(bytes:Uint8Array){return bytes.length===PDF_SIZE&&hash(bytes)===PDF_SHA256}
export function senderSessionOpen(lastInbound:number,now=Date.now()){return Number.isFinite(lastInbound)&&lastInbound<=now&&now-lastInbound<23*3600000}
