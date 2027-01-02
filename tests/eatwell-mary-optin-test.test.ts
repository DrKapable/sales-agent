import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {TEST_INTENT,TEST_PROOF,TEST_BUYER,TEST_EPISODE,testHash,sampleDocument} from "@/lib/eatwell-mary-test-policy";
import {parseIncomingMessages} from "@/lib/whatsapp";
const f=vi.hoisted(()=>({state:null as null|string,keys:[] as string[],text:vi.fn(),pdf:vi.fn(),template:vi.fn(),director:vi.fn(),metaReady:vi.fn(),status:vi.fn(),valid:vi.fn(),delivery:null as string|null,sampleId:null as string|null,query:vi.fn()}));
vi.mock("@neondatabase/serverless",()=>({neon:()=>({query:f.query})}));
vi.mock("@/lib/internal-team-registry",()=>({findTeamMember:f.director,canonicalTeamPhone:(s:string)=>s}));
vi.mock("@/lib/eatwell-mary-templates",()=>({marySenderReady:f.metaReady,templateStatus:f.status,validTemplate:f.valid,sendEatWellTemplate:f.template,textParameters:(values:string[])=>values.map(text=>({type:"text",text}))}));
vi.mock("@/lib/whatsapp",async original=>{const a=await original<typeof import("@/lib/whatsapp")>();return {...a,sendWhatsAppText:f.text,sendWhatsAppPdfDocument:f.pdf}});
import {handleEatWellMaryTest,recordEatWellMaryTestReceipts,isolatedTestStatus} from "@/lib/eatwell-mary-test";
const owner="260977259132",sender="12345";
function msg(id:string,text:string,phone=TEST_BUYER,token?:string){return {id:"wamid."+id,text,phone,name:null,phoneNumberId:sender,displayPhoneNumber:null,...(token?{eatwellTestDecision:token}:{})}}
beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date("2027-01-02T14:00:00Z"));
 vi.stubEnv("EATWELL_MARY_TEST_ENABLED","true");vi.stubEnv("EATWELL_MARY_TEST_EXPIRES_AT",String(Date.now()+90*60000));vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID",sender);vi.stubEnv("DATABASE_URL","postgresql://test.invalid/test");
 vi.clearAllMocks();f.state=null;f.keys=[];f.delivery=null;f.sampleId=null;
 f.text.mockResolvedValue({messageId:"wamid.test-text"});f.pdf.mockResolvedValue({messageId:"wamid.sample-pdf"});f.template.mockResolvedValue({messageId:"wamid.test-owner"});f.director.mockResolvedValue({active:true,role:"director",phone:owner});f.metaReady.mockResolvedValue(true);f.status.mockResolvedValue({status:"APPROVED"});f.valid.mockReturnValue(true);
 f.query.mockImplementation(async(q:string,args:unknown[]=[])=>{
  if(q.startsWith("CREATE TABLE"))return [];
  if(q.startsWith("SELECT to_regclass"))return [{ledger:"eatwell_mary_optin_test"}];
  if(q.startsWith("SELECT state,sample_delivery"))return f.state?[{state:f.state,sample_delivery:f.delivery}]:[];
  if(q.startsWith("INSERT INTO eatwell_mary_optin_test")){if(f.state)return [];f.state="start_claimed";return [{episode:TEST_EPISODE}]}
  if(q.includes("SET state='review_claimed'")){if(f.state!=="awaiting_sample_proof")return [];f.state="review_claimed";f.keys=[String(args[1]),String(args[2])];return [{episode:TEST_EPISODE}]}
  if(q.includes("SET owner_message_id")){if(f.state==="review_claimed")f.state="review_sent";return []}
  if(q.includes("AND CASE WHEN")){if(!["review_claimed","review_sent","review_uncertain"].includes(f.state||"")||f.keys[args[4]?0:1]!==args[5])return [];f.state=String(args[0]);return [{episode:TEST_EPISODE}]}
  if(q.includes("SET state='sample_accepted'")){if(f.state==="sample_claimed"){f.state="sample_accepted";f.delivery="accepted";f.sampleId=String(args[0])}return []}
  if(q.includes("SET sample_delivery")){if(f.sampleId===args[3])f.delivery=String(args[0]);return []}
  if(q.includes("SET state=$1")){if(f.state===args[2])f.state=String(args[0]);return []}
  throw Error("unexpected isolated test query");
 });
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs()});
describe("isolated Eat Well real-number rehearsal",()=>{
 it("only accepts exact opt-in and keeps unrelated staff messages in their normal flow",async()=>{
  expect(await handleEatWellMaryTest(msg("normal","Hello Mary"))).toBe(false);
  expect(await handleEatWellMaryTest(msg("wrong-client",TEST_INTENT,"260970000000"))).toBe(true);
  await handleEatWellMaryTest({...msg("wrong-meta",TEST_INTENT),phoneNumberId:"different"});
  expect(f.text).not.toHaveBeenCalled();expect(f.query).not.toHaveBeenCalled();
  vi.stubEnv("EATWELL_MARY_TEST_EXPIRES_AT",String(Date.now()-1));await handleEatWellMaryTest(msg("expired",TEST_INTENT));expect(f.text).not.toHaveBeenCalled();
 });
 it("cannot start without buyer opt in; prompts once, exact dummy proof only, sends one TEST owner alert",async()=>{
  await handleEatWellMaryTest(msg("proof-before",TEST_PROOF));expect(f.template).not.toHaveBeenCalled();
  await handleEatWellMaryTest(msg("intent",TEST_INTENT));await handleEatWellMaryTest(msg("intent-repeat",TEST_INTENT));expect(f.text).toHaveBeenCalledTimes(1);expect(f.text.mock.calls[0][0]).toBe(TEST_BUYER);expect(f.text.mock.calls[0][1]).toContain("do NOT send actual money");expect(f.text.mock.calls[0][1]).toContain(TEST_PROOF);
  expect(await handleEatWellMaryTest(msg("other-text","Airtel Money real receipt"))).toBe(false);
  await handleEatWellMaryTest(msg("proof",TEST_PROOF));await handleEatWellMaryTest(msg("proof-repeat",TEST_PROOF));expect(f.template).toHaveBeenCalledTimes(1);expect(f.template.mock.calls[0][1]).toBe(owner);
  expect(JSON.stringify(f.template.mock.calls[0])).toContain("NO MONEY SENT");expect(f.pdf).not.toHaveBeenCalled();
 });
 it("only verified director's real quick-reply can send one sample; no replay",async()=>{
  await handleEatWellMaryTest(msg("intent",TEST_INTENT));await handleEatWellMaryTest(msg("proof",TEST_PROOF));
  const token=f.template.mock.calls[0][3][1].parameters[0].payload as string;
  expect(token).toMatch(/^ewtc_[a-f0-9]{48}$/);expect(f.keys[0]).toBe(testHash(token));
  const payload=(item:Record<string,unknown>)=>({entry:[{changes:[{value:{metadata:{phone_number_id:sender},messages:[item]}}]}]});
  expect(parseIncomingMessages(payload({type:"text",from:owner,id:"wamid.typed",text:{body:token}}))[0].eatwellTestDecision).toBeUndefined();
  expect(parseIncomingMessages(payload({type:"interactive",from:owner,id:"wamid.real",interactive:{button_reply:{id:token,title:"Payment confirmed"}}}))[0].eatwellTestDecision).toBe(token);
  await handleEatWellMaryTest(msg("forged","confirm",TEST_BUYER,token));expect(f.pdf).not.toHaveBeenCalled();
  await handleEatWellMaryTest(msg("director","confirm",owner,token));await handleEatWellMaryTest(msg("replayed","confirm",owner,token));expect(f.pdf).toHaveBeenCalledTimes(1);
  const doc=f.pdf.mock.calls[0][0];expect(doc.phone).toBe(TEST_BUYER);expect(doc.filename).toContain("SAMPLE-TEST-ONLY");expect(doc.pdf.toString()).toContain("NOT the Eat Well, Zambia e-book");expect(doc.pdf.byteLength).toBeLessThan(10000);
  await recordEatWellMaryTestReceipts([{id:"wamid.sample-pdf",status:"delivered",recipientId:TEST_BUYER,timestamp:null,error:null}]);expect((await isolatedTestStatus()).delivery).toBe("delivered");
 });
 it("negative decision does not send the sample, and sample itself is a valid clearly labelled one-page PDF",async()=>{
  await handleEatWellMaryTest(msg("intent",TEST_INTENT));await handleEatWellMaryTest(msg("proof",TEST_PROOF));
  const token=f.template.mock.calls[0][3][2].parameters[0].payload as string;
  await handleEatWellMaryTest(msg("negative","not confirmed",owner,token));expect(f.pdf).not.toHaveBeenCalled();expect(f.state).toBe("rejected");
  const bytes=sampleDocument();expect(bytes.subarray(0,5).toString()).toBe("%PDF-");expect(bytes.toString()).toContain("No payment was made or confirmed.");expect(bytes.toString()).toContain("/Count 1");
 });
});
