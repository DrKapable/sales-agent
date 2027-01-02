import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {BUYER_INTENT,parseClaimedReceipt,OWNER_PAYLOAD,acceptedPrivatePdf} from "@/lib/eatwell-mary-policy";
import {parseIncomingMessages,verifyWhatsAppSignature} from "@/lib/whatsapp";
import {createHmac} from "node:crypto";

const fixture=vi.hoisted(()=>({sessions:new Map<string,number>(),seen:new Set<string>(),delivery:new Map<string,string>(),calls:[] as Array<Record<string,unknown>>,text:vi.fn(),pdf:vi.fn(),upload:vi.fn(),template:vi.fn(),ready:vi.fn(),director:vi.fn(),registered:vi.fn(),inbound:vi.fn()}));
vi.mock("@neondatabase/serverless",()=>({neon:()=>({query:async(q:string,args:unknown[]=[])=>{
 if(q.startsWith("CREATE TABLE"))return [];
 const key=String(args[0]||"");
 if(q.startsWith("SELECT last_inbound"))return fixture.sessions.has(key)?[{last_inbound:new Date(fixture.sessions.get(key)!).toISOString()}]:[];
 if(q.startsWith("INSERT INTO eatwell_mary_session")||q.startsWith("UPDATE eatwell_mary_session")){fixture.sessions.set(key,Date.now());return []}
 if(q.startsWith("INSERT INTO eatwell_mary_inbound")){if(fixture.seen.has(key))return [];fixture.seen.add(key);return [{inbound_key:key}]}
 if(q.startsWith("INSERT INTO eatwell_mary_delivery")){fixture.delivery.set(key,String(args[1]));return []}
 if(q.startsWith("SELECT provider_id"))return fixture.delivery.get(key)===args[1]?[{provider_id:key}]:[];
 throw Error("unexpected test DB call");
}})}));
vi.mock("@/lib/internal-team-registry",()=>({findTeamMember:fixture.director,isRegisteredTeamPhone:fixture.registered,recordTeamInbound:fixture.inbound,canonicalTeamPhone:(s:string)=>s.replace(/\D/g,"")}));
vi.mock("@/lib/eatwell-mary-templates",()=>({templatesReady:fixture.ready,sendEatWellTemplate:fixture.template,textParameters:(values:string[])=>values.map(text=>({type:"text",text}))}));
vi.mock("@/lib/whatsapp",async original=>{const actual=await original<typeof import("@/lib/whatsapp")>();return {...actual,sendWhatsAppText:fixture.text,sendWhatsAppPdfDocument:fixture.pdf,uploadWhatsAppPdf:fixture.upload}});
vi.mock("@/lib/eatwell-mary-policy",async original=>{const actual=await original<typeof import("@/lib/eatwell-mary-policy")>();return {...actual,acceptedPrivatePdf:(b:Uint8Array)=>b[0]===37}});
import {handleEatWellMary,recordEatWellDeliveryReceipts} from "@/lib/eatwell-mary";

const buyer="260970000000",owner="260977259132",sender="12345";
const yes="ewc_12345678901234567890123456789012",no="ewr_12345678901234567890123456789012";
const intent="Hello Mary, I have paid K119 for Eat Well, Zambia. I will forward my Airtel confirmation for review.";
const date="2027-01-02",proof="Airtel Money transfer successful. Amount sent: ZMW 119.00. Sender: 0970000000. Transaction ID: SAMPLE12345. Date: "+date+". Recipient: 0977259132.";
function msg(id:string,text:string,phone=buyer,token?:string){return {id:"wamid."+id,phone,name:null,text,phoneNumberId:sender,displayPhoneNumber:null,...(token?{eatwellDecision:token}:{})}}
function payload(item:Record<string,unknown>){return {entry:[{changes:[{value:{metadata:{phone_number_id:sender},messages:[item]}}]}]}}
let decision="approved",claimed=true;
beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date("2027-01-03T10:00:00Z"));
 vi.stubEnv("EATWELL_MARY_ENABLED","true");vi.stubEnv("EATWELL_MARY_BRIDGE_SECRET","fixture-only-bridge-secret-at-least-32");vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID",sender);vi.stubEnv("DATABASE_URL","postgresql://fixture.invalid/test");
 fixture.sessions.clear();fixture.seen.clear();fixture.delivery.clear();fixture.calls.length=0;vi.clearAllMocks();
 fixture.ready.mockResolvedValue(true);fixture.registered.mockImplementation(async(p:string)=>p===owner);fixture.director.mockResolvedValue({active:true,role:"director",phone:owner,id:"fixture-director"});fixture.inbound.mockResolvedValue(true);
 fixture.text.mockResolvedValue({messageId:"wamid.text"});fixture.pdf.mockResolvedValue({messageId:"wamid.book"});fixture.upload.mockResolvedValue({mediaId:"pdf-fixture"});fixture.template.mockResolvedValue({messageId:"wamid.template"});decision="approved";claimed=true;
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:RequestInit)=>{
  const body=JSON.parse(String(init.body));fixture.calls.push(body);
  if(body.action==="proof")return Response.json({status:"pending",created:true,reference:"EW-fixture",approveToken:yes,rejectToken:no});
  if(body.action==="decide")return Response.json({status:decision,reference:"EW-fixture",buyer,deliveryLink:"https://www.medmindslc.online/eat-well-zambia#access=fixture"});
  if(body.action==="claimDelivery")return Response.json(claimed?{status:"claimed",deliveryToken:"fixture",deliveryLink:"https://www.medmindslc.online/eat-well-zambia#access=fixture"}:{status:"already_claimed"});
  if(body.action==="pdf")return new Response(Uint8Array.from([37,80,68,70]),{headers:{"Content-Type":"application/pdf"}});
  return Response.json({ok:true});
 }));
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe("Eat Well deterministic webhook",()=>{
 it("requires exact intent, strict original Airtel evidence, actual signed Meta button payload",()=>{
  expect(BUYER_INTENT.test(intent)).toBe(true);expect(parseClaimedReceipt(proof,Date.now())).toEqual({amount:119,transaction:"SAMPLE12345",sender:buyer,date});
  expect(parseClaimedReceipt("I paid K119",Date.now())).toBeNull();expect(parseClaimedReceipt(proof.replace("Sender: 0970000000.",""),Date.now())).toBeNull();
  const typed=parseIncomingMessages(payload({type:"text",from:owner,id:"wamid.a",text:{body:yes}}))[0];expect(typed.eatwellDecision).toBeUndefined();
  const button=parseIncomingMessages(payload({type:"interactive",from:owner,id:"wamid.b",interactive:{button_reply:{id:yes,title:"Payment confirmed"}}}))[0];expect(button.eatwellDecision).toBe(yes);
  const body=JSON.stringify(payload({type:"interactive",from:owner,id:"wamid.b",interactive:{button_reply:{id:yes}}})),sig="sha256="+createHmac("sha256","fixture").update(body).digest("hex");expect(verifyWhatsAppSignature(body,sig,"fixture")).toBe(true);expect(verifyWhatsAppSignature(body,sig,"wrong")).toBe(false);
 });
 it("no sends when disabled or wrong sender, preserves unrelated chat",async()=>{
  vi.stubEnv("EATWELL_MARY_ENABLED","false");expect(await handleEatWellMary(msg("intent",intent))).toBe(false);expect(await handleEatWellMary(msg("btn","approval",owner,yes))).toBe(true);expect(fixture.calls).toHaveLength(0);expect(fixture.text).not.toHaveBeenCalled();
  vi.stubEnv("EATWELL_MARY_ENABLED","true");expect(await handleEatWellMary({...msg("wrong",intent),phoneNumberId:"999"})).toBe(false);expect(await handleEatWellMary(msg("unrelated","How much is QBank?"))).toBe(false);
 });
 it("prompts for proof, records claimed amount once, alerts only owner with opaque buttons; no PDF",async()=>{
  expect(await handleEatWellMary(msg("intent",intent))).toBe(true);expect(fixture.text).toHaveBeenCalledTimes(1);
  expect(await handleEatWellMary(msg("proof",proof))).toBe(true);await handleEatWellMary(msg("proof",proof));expect(fixture.calls.filter(x=>x.action==="proof")).toHaveLength(1);expect(fixture.template).toHaveBeenCalledTimes(1);
  expect(fixture.template.mock.calls[0][1]).toBe(owner);expect(fixture.template.mock.calls[0][3][1].parameters[0].payload).toBe(yes);expect(fixture.pdf).not.toHaveBeenCalled();
 });
 it("rejects unauthorized buyer button, explicit owner confirmation sends exact-origin buyer and status receipts",async()=>{
  await handleEatWellMary(msg("intent",intent));await handleEatWellMary(msg("proof",proof));
  await handleEatWellMary(msg("forged","approval",buyer,yes));expect(fixture.calls.filter(x=>x.action==="decide")).toHaveLength(0);
  await handleEatWellMary(msg("btn","approval",owner,yes));await handleEatWellMary(msg("btn","approval",owner,yes));
  expect(fixture.calls.filter(x=>x.action==="decide")).toHaveLength(1);expect(fixture.pdf).toHaveBeenCalledTimes(1);expect(fixture.pdf.mock.calls[0][0].phone).toBe(buyer);
  expect(fixture.calls.some(x=>x.action==="deliveryResult"&&x.status==="accepted"&&x.providerMessageId==="wamid.book")).toBe(true);
  await recordEatWellDeliveryReceipts([{id:"wamid.book",status:"delivered",recipientId:buyer,timestamp:null,error:null},{id:"wamid.book",status:"read",recipientId:owner,timestamp:null,error:null}]);
  expect(fixture.calls.filter(x=>x.action==="deliveryReceipt")).toHaveLength(1);
 });
 it("negative decision, duplicate delivery and uncertain provider send do not release or retry",async()=>{
  decision="rejected";await handleEatWellMary(msg("reject","no",owner,no));expect(fixture.pdf).not.toHaveBeenCalled();
  decision="approved";claimed=false;await handleEatWellMary(msg("duplicate","yes",owner,yes));expect(fixture.pdf).not.toHaveBeenCalled();
  claimed=true;await handleEatWellMary(msg("intent",intent));fixture.pdf.mockRejectedValueOnce(Error("timeout"));await handleEatWellMary(msg("timeout","yes",owner,yes));await handleEatWellMary(msg("timeout","yes",owner,yes));
  expect(fixture.pdf).toHaveBeenCalledTimes(1);expect(fixture.calls.some(x=>x.action==="deliveryResult"&&x.status==="uncertain")).toBe(true);
 });
});
