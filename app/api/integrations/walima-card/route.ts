import {createHmac,timingSafeEqual} from "node:crypto";
import {neon} from "@neondatabase/serverless";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const SENDER = "1260548193811505";
const CURRENT_TEMPLATE = "walima_date_change_dec28";
const CONFIRMATION_TEMPLATE = "walima_rsvp_card_venue";
const WABA = "27665017719858325";
const CONFIRMATION_BODY = `Dear {{1}},

Thank you for responding to our Walima invitation. Your personalised invitation card is attached.

Date: Monday, 28 December 2026
Time: 15:30 hrs
Venue: Lota Lodge, Lusaka, Zambia

Directions: https://maps.app.goo.gl/B5ZgV11QnihX44og7
Invitation details: https://juma-zabibu.medmindslc.online/

We look forward to celebrating with you, in shaa Allah.`;
type TemplateRecord = {name?:string;status?:string;language?:string;components?:{type?:string;format?:string;text?:string}[]};
function normalized(text:string) { return text.replace(/\r\n/g,"\n").trim(); }
async function chooseTemplate(version:string,auth:Record<string,string>):Promise<string>{
  // Preserve the already working template until Meta approves the exact revised copy.
  // Never select the old 4 December version of the RSVP card, even if it was approved.
  try {
    const query = new URLSearchParams({name:CONFIRMATION_TEMPLATE,fields:"name,status,language,components",limit:"20"});
    const result=await fetch(`https://graph.facebook.com/${version}/${WABA}/message_templates?${query}`,{headers:auth,signal:AbortSignal.timeout(5000),redirect:"error",cache:"no-store"});
    if(!result.ok) {console.warn("Walima template approval check unavailable",result.status);return CURRENT_TEMPLATE;}
    const data=await result.json() as {data?:TemplateRecord[]};
    const approved=data.data?.find(t=>t.name===CONFIRMATION_TEMPLATE && t.status==="APPROVED" && t.language==="en" &&
      t.components?.some(c=>c.type==="HEADER" && c.format==="IMAGE") &&
      t.components?.some(c=>c.type==="BODY" && typeof c.text==="string" && normalized(c.text)===normalized(CONFIRMATION_BODY)));
    if(approved) return CONFIRMATION_TEMPLATE;
  } catch {console.warn("Walima template approval check unavailable");}
  return CURRENT_TEMPLATE;
}
const CARD_URL = "https://juma-zabibu.medmindslc.online/api/invitation-card";
const headers = {"Cache-Control":"private, no-store"};
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
type Result = {messageId?:string; uncertain?:boolean; error?:string};
const reply = (body:Result,status=200) => Response.json(body,{status,headers});

export async function POST(request:Request) {
  const secret = process.env.WALIMA_CARD_RELAY_SECRET;
  const stamp = request.headers.get("x-walima-relay-timestamp") ?? "";
  const signature = request.headers.get("x-walima-relay-signature") ?? "";
  if (!secret || !/^[0-9a-f]{64}$/.test(secret) || !/^\d{13}$/.test(stamp) || Math.abs(Date.now()-Number(stamp))>60000 || !/^[0-9a-f]{64}$/.test(signature)) return reply({error:"unauthorized",uncertain:false},401);
  if (Number(request.headers.get("content-length") || 0)>2048) return reply({error:"payload too large",uncertain:false},413);
  const raw = await request.text();
  if (Buffer.byteLength(raw)>2048) return reply({error:"payload too large",uncertain:false},413);
  const expected = createHmac("sha256",secret).update("walima-card-v1."+stamp+"."+raw).digest("hex");
  if(!timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(signature,"hex"))) return reply({error:"unauthorized",uncertain:false},401);
  let input: {requestId:string; phone:string; name:string; attendance:string; side:string; count:number};
  try { input = JSON.parse(raw); } catch { return reply({error:"invalid payload",uncertain:false},400); }
  if(!input || typeof input!=="object" || typeof input.requestId!=="string" || !idPattern.test(input.requestId) ||
    typeof input.phone!=="string" || !/^[1-9]\d{7,14}$/.test(input.phone) ||
    typeof input.name!=="string" || input.name.trim().length<2 || input.name.length>120 || /[\x00-\x1f\x7f]/.test(input.name) ||
    !["attending","declined"].includes(input.attendance) || !["groom","bride","neither"].includes(input.side) ||
    !Number.isInteger(input.count) || (input.attendance==="declined" ? input.count!==0 : input.count<1 || input.count>6))
      return reply({error:"invalid invitation",uncertain:false},400);
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const version = process.env.WHATSAPP_GRAPH_VERSION;
  const dbUrl = process.env.DATABASE_URL;
  if(!token || !version || !/^v\d+\.\d+$/.test(version) || !dbUrl) return reply({error:"relay unavailable",uncertain:false},503);
  const root = `https://graph.facebook.com/${version}/${SENDER}`;
  const auth = {Authorization:`Bearer ${token}`};
  const sql=neon(dbUrl);
  const id=input.requestId;
  const fingerprint=createHmac("sha256",secret).update(raw).digest("hex");
  let claimed=false, attempted=false;
  let messageId:string|undefined;
  try {
    await sql`CREATE TABLE IF NOT EXISTS walima_card_relay_deliveries (id UUID PRIMARY KEY, fingerprint TEXT NOT NULL, status TEXT NOT NULL, message_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    const claim=await sql`INSERT INTO walima_card_relay_deliveries(id,fingerprint,status) VALUES (${id},${fingerprint},'sending') ON CONFLICT (id) DO NOTHING RETURNING id`;
    if (!claim.length) {
      const prior=await sql`SELECT fingerprint,status,message_id FROM walima_card_relay_deliveries WHERE id=${id}`;
      if (prior[0]?.fingerprint!==fingerprint) return reply({error:"receipt conflict",uncertain:true},409);
      if (prior[0]?.status==="accepted" && typeof prior[0].message_id==="string") return reply({messageId:prior[0].message_id});
      return reply({error:"receipt already recorded",uncertain:prior[0]?.status!=="failed"},409);
    }
    claimed=true;
    const image=await fetch(CARD_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:input.name,attendance:input.attendance,side:input.side,count:input.count}),signal:AbortSignal.timeout(12000),redirect:"error",cache:"no-store"});
    if(!image.ok || !image.headers.get("content-type")?.startsWith("image/png")) throw new Error("card render failed");
    const png=await image.arrayBuffer();
    if(png.byteLength<8 || png.byteLength>5*1024*1024 || Buffer.from(png).subarray(0,8).toString("hex")!=="89504e470d0a1a0a") throw new Error("invalid card PNG");
    const form=new FormData();
    form.set("messaging_product","whatsapp");form.set("type","image/png");form.set("file",new Blob([png],{type:"image/png"}),"walima-invitation.png");
    const upload=await fetch(root+"/media",{method:"POST",headers:auth,body:form,signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store"});
    const uploaded=await upload.json() as {id?:string;error?:{code?:number}};
    if(!upload.ok || !uploaded.id) {console.warn("Walima relay media rejected",uploaded.error?.code??upload.status);throw new Error("media rejected");}
    const template=await chooseTemplate(version,auth);
    attempted=true;
    const response=await fetch(root+"/messages",{method:"POST",headers:{...auth,"Content-Type":"application/json"},signal:AbortSignal.timeout(15000),redirect:"error",cache:"no-store",body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:input.phone,type:"template",template:{name:template,language:{code:"en"},components:[{type:"header",parameters:[{type:"image",image:{id:uploaded.id}}]},{type:"body",parameters:[{type:"text",text:input.name}]}]}})});
    const sent=await response.json() as {messages?:{id:string}[];error?:{code?:number}};
    if(!response.ok) {
      if(response.status>=400 && response.status<500 && sent.error) attempted=false;
      console.warn("Walima relay message rejected",sent.error?.code??response.status);
      throw new Error("message rejected");
    }
    messageId=sent.messages?.[0]?.id;
    if(!messageId || !messageId.startsWith("wamid.")) throw new Error("message acknowledgement unavailable");
    try { await sql`UPDATE walima_card_relay_deliveries SET status='accepted',message_id=${messageId},updated_at=NOW() WHERE id=${id}`; }
    catch { console.error("Walima relay acknowledgement storage failed"); }
    return reply({messageId});
  } catch {
    if(claimed) { try { await sql`UPDATE walima_card_relay_deliveries SET status=${attempted?"unknown":"failed"},updated_at=NOW() WHERE id=${id} AND status='sending'`; } catch { console.error("Walima relay status storage failed"); } }
    return reply({error:"card delivery unsuccessful",uncertain:attempted},503);
  }
}

