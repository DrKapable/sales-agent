import {createHmac,timingSafeEqual} from "node:crypto";
import {neon} from "@neondatabase/serverless";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const TEMPLATE="walima_final_rsvp_dec28", WABA="27665017719858325", SENDER="1260548193811505";
const BODY="Assalamualaikum {{1}}.\n\nOn behalf of Mustafa and Zabibu, I would like to kindly remind you of their Walima on Monday, 28 December 2026, InshaAllah.\n\nTo assist with the final preparations, kindly confirm whether you will be attending by selecting an option below.";
const FOOTER="This message is from the couple’s AI assistant.";
const stop=Date.parse("2026-12-28T15:30:00+02:00");
const reply=(v:object,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"private, no-store"}});
export async function POST(request:Request){
 const key=process.env.WALIMA_CARD_RELAY_SECRET, ts=request.headers.get("x-walima-relay-timestamp")??"",sig=request.headers.get("x-walima-relay-signature")??"";
 if(!key||!/^\d{13}$/.test(ts)||Math.abs(Date.now()-Number(ts))>60000||!/^\w{64}$/.test(sig)||!/^[a-f0-9]{64}$/.test(sig))return reply({error:"Unauthorized"},401);
 const raw=await request.text(); if(raw.length>2048)return reply({error:"Invalid request"},413);
 const expected=createHmac("sha256",key).update("walima-reminder-v1."+ts+"."+raw).digest("hex");
 if(!timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(sig,"hex")))return reply({error:"Unauthorized"},401);
 let input;try{input=JSON.parse(raw)}catch{return reply({error:"Invalid JSON"},400)}
 const token=process.env.WHATSAPP_ACCESS_TOKEN,version=process.env.WHATSAPP_GRAPH_VERSION,url=process.env.DATABASE_URL;
 if(!token||!version||!/^v\d+\.\d+$/.test(version)||!url)return reply({error:"Relay unavailable"},503);
 const auth={Authorization:"Bearer "+token}, root="https://graph.facebook.com/"+version;
 try{
 const search=new URLSearchParams({name:TEMPLATE,fields:"name,status,language,components",limit:"20"});
 const check=await fetch(root+"/"+WABA+"/message_templates?"+search,{headers:auth,signal:AbortSignal.timeout(8000),cache:"no-store"});
 if(!check.ok)return reply({error:"Template lookup unavailable"},503);
 type Component={type:string;text?:string;buttons?:{type:string;text:string}[]};
 const records=await check.json() as {data?:{name:string;status:string;language:string;components?:Component[]}[]};
 const t=records.data?.find(x=>x.name===TEMPLATE&&x.language==="en");
 const buttons=t?.components?.find(c=>c.type==="BUTTONS")?.buttons;
 const approved=t?.status==="APPROVED"&&t.components?.find(c=>c.type==="BODY")?.text?.trim()===BODY&&t.components?.find(c=>c.type==="FOOTER")?.text?.trim()===FOOTER&&buttons?.length===2&&buttons[0].type==="QUICK_REPLY"&&buttons[0].text==="Yes"&&buttons[1].type==="QUICK_REPLY"&&buttons[1].text==="No";
 if(input?.action==="status")return reply({approved:Boolean(approved),status:t?.status??"NOT_FOUND"});
 if(!approved||Date.now()>=stop)return reply({error:"Not approved or event closed",uncertain:false},409);
 if(input?.action!=="send"||typeof input.phone!=="string"||!/^[1-9]\d{7,14}$/.test(input.phone)||typeof input.name!=="string"||input.name.length<2||input.name.length>120||/[\x00-\x1f\x7f]/.test(input.name)||typeof input.requestId!=="string"||!/^[a-f0-9-]{36}$/i.test(input.requestId))return reply({error:"Invalid reminder",uncertain:false},400);
 const sql=neon(url);
 const fingerprint=createHmac("sha256",key).update(raw).digest("hex");
 // The existing relay ledger enforces at-most-once dispatch across retries.
 const claim=await sql`INSERT INTO walima_card_relay_deliveries(id,fingerprint,status) VALUES (${input.requestId},${fingerprint},'sending') ON CONFLICT(id) DO NOTHING RETURNING id`;
 if(!claim.length){const prev=await sql`SELECT fingerprint,status,message_id FROM walima_card_relay_deliveries WHERE id=${input.requestId}`;if(prev[0]?.fingerprint===fingerprint&&prev[0]?.status==="accepted")return reply({messageId:prev[0].message_id});return reply({error:"Already recorded",uncertain:true},409)}
 let attempted=false;
 try{
 attempted=true;
 const sent=await fetch(root+"/"+SENDER+"/messages",{method:"POST",headers:{...auth,"Content-Type":"application/json"},signal:AbortSignal.timeout(15000),body:JSON.stringify({messaging_product:"whatsapp",to:input.phone,type:"template",template:{name:TEMPLATE,language:{code:"en"},components:[{type:"body",parameters:[{type:"text",text:input.name}]},{type:"button",sub_type:"quick_reply",index:"0",parameters:[{type:"payload",payload:"walima_dec28_yes"}]},{type:"button",sub_type:"quick_reply",index:"1",parameters:[{type:"payload",payload:"walima_dec28_no"}]}]}})});
 const response=await sent.json() as {messages?:{id:string}[];error?:unknown};if(!sent.ok){if(sent.status<500&&response.error)attempted=false;throw Error("Rejected")}
 const messageId=response.messages?.[0]?.id;if(!messageId?.startsWith("wamid."))throw Error("Unknown");
 await sql`UPDATE walima_card_relay_deliveries SET status='accepted',message_id=${messageId},updated_at=NOW() WHERE id=${input.requestId}`;return reply({messageId});
 }catch{await sql`UPDATE walima_card_relay_deliveries SET status=${attempted?"unknown":"failed"},updated_at=NOW() WHERE id=${input.requestId} AND status='sending'`.catch(()=>undefined);return reply({error:"Send unavailable",uncertain:attempted},503)}
 }catch{return reply({error:"Relay unavailable",uncertain:true},503)}
}
