import {neon,type NeonQueryFunction} from "@neondatabase/serverless";
import {randomBytes} from "node:crypto";
import {sendWhatsAppText,sendWhatsAppPdfDocument,type IncomingWhatsAppMessage,type WhatsAppDeliveryReceipt} from "@/lib/whatsapp";
import {findTeamMember,canonicalTeamPhone} from "@/lib/internal-team-registry";
import {referralRecipients} from "@/lib/referrals";
import {marySenderReady,sendEatWellTemplate,templateStatus,validTemplate,textParameters} from "@/lib/eatwell-mary-templates";
import {canonicalPhone,validMessageId} from "@/lib/eatwell-mary-policy";
import {TEST_EPISODE,TEST_INTENT,TEST_PROOF,TEST_BUYER,TEST_DECISION,testHash,testEnabled,sampleDocument} from "@/lib/eatwell-mary-test-policy";
let sql:NeonQueryFunction<false,false>|null=null,setup:Promise<void>|null=null;
async function db(){
 if(!process.env.DATABASE_URL)throw Error("Isolated test storage unavailable");
 const conn=sql??=neon(process.env.DATABASE_URL);
 setup??=conn.query(`CREATE TABLE IF NOT EXISTS eatwell_mary_optin_test (
  episode TEXT PRIMARY KEY, buyer_key TEXT NOT NULL,director_key TEXT NOT NULL,
  state TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),proof_at TIMESTAMPTZ,
  start_id TEXT UNIQUE,proof_id TEXT UNIQUE,approve_key TEXT,reject_key TEXT,
  owner_message_id TEXT,sample_message_id TEXT UNIQUE,sample_delivery TEXT
 )`).then(()=>undefined).catch(e=>{setup=null;throw e});await setup;return conn;
}
async function director(){
 const owner=referralRecipients.mustafa.phone;if(!owner||owner===TEST_BUYER)return null;
 const p=await findTeamMember(owner);
 return p?.active&&p.role==="director"&&canonicalTeamPhone(p.phone)===owner?p:null;
}
async function updateState(expected:string,next:string){
 const conn=await db();await conn.query("UPDATE eatwell_mary_optin_test SET state=$1,updated_at=NOW() WHERE episode=$2 AND state=$3",[next,TEST_EPISODE,expected]);
}
export async function handleEatWellMaryTest(message:IncomingWhatsAppMessage){
 const token=message.eatwellTestDecision;const isIntent=message.text.trim()===TEST_INTENT,isProof=message.text.trim()===TEST_PROOF;
 // Only exact opted-in test strings or a genuine test button are intercepted. All normal staff messages are untouched.
 if(!token&&!isIntent&&!isProof)return false;
 if(token&&!TEST_DECISION.test(token))return true;
 if(!testEnabled())return true;
 const senderId=process.env.WHATSAPP_PHONE_NUMBER_ID,phone=canonicalPhone(message.phone);
 if(!senderId||message.phoneNumberId!==senderId||!validMessageId(message.id)||referralRecipients.zabibu.phone!==TEST_BUYER)return true;
 if(!token&&phone!==TEST_BUYER)return true;
 try{
  const owner=await director();if(!owner||token&&phone!==owner.phone)return true;
  const conn=await db(),buyerKey=testHash(TEST_BUYER),ownerKey=testHash(owner.phone);
  if(isIntent){
   if(!await marySenderReady()||!validTemplate("owner",await templateStatus("owner")))return true;
   const expires=new Date(Number(process.env.EATWELL_MARY_TEST_EXPIRES_AT)).toISOString();
   const claim=await conn.query("INSERT INTO eatwell_mary_optin_test(episode,buyer_key,director_key,state,expires_at,start_id) VALUES($1,$2,$3,'start_claimed',$4,$5) ON CONFLICT DO NOTHING RETURNING episode",[TEST_EPISODE,buyerKey,ownerKey,expires,testHash(message.id)]);
   if(!claim.length)return true;
   try{
    const sent=await sendWhatsAppText(TEST_BUYER,"TEST ONLY — Please do NOT send actual money. This is an isolated Eat Well, Zambia checkout rehearsal. Imagine you are paying K119, but make no transfer. Reply with this exact fictional receipt text:\n\n"+TEST_PROOF+"\n\nThe director will review this sample. Only a clearly marked one-page SAMPLE PDF can be delivered, not the real e-book.",senderId);
    await updateState("start_claimed","awaiting_sample_proof");
   }catch{await updateState("start_claimed","start_uncertain").catch(()=>undefined)}
   return true;
  }
  if(isProof){
   const approve="ewtc_"+randomBytes(24).toString("hex"),reject="ewtr_"+randomBytes(24).toString("hex");
   const claimed=await conn.query("UPDATE eatwell_mary_optin_test SET state='review_claimed',proof_at=NOW(),proof_id=$1,approve_key=$2,reject_key=$3,updated_at=NOW() WHERE episode=$4 AND buyer_key=$5 AND director_key=$6 AND state='awaiting_sample_proof' AND expires_at>NOW() RETURNING episode",[testHash(message.id),testHash(approve),testHash(reject),TEST_EPISODE,buyerKey,ownerKey]);
   if(!claimed.length)return true;
   try{
    const alert=await sendEatWellTemplate("owner",owner.phone,senderId,[
     {type:"body",parameters:textParameters(["TEST ONLY: Zabibu's opted-in line "+TEST_BUYER,"TEST ONLY ZMW 0.00; NO MONEY SENT","SAMPLE-7K9Q","TEST ONLY; NO PAYER","TEST ONLY; NO TRANSFER DATE","ISOLATED TEST-7K9Q; NOT AN ORDER","SAMPLE ONLY: press a button to rehearse; no book or real payment release"])},
     {type:"button",sub_type:"quick_reply",index:"0",parameters:[{type:"payload",payload:approve}]},
     {type:"button",sub_type:"quick_reply",index:"1",parameters:[{type:"payload",payload:reject}]}
    ]);
    await conn.query("UPDATE eatwell_mary_optin_test SET owner_message_id=$1,state='review_sent',updated_at=NOW() WHERE episode=$2 AND state='review_claimed'",[alert.messageId,TEST_EPISODE]);
   }catch{await updateState("review_claimed","review_uncertain").catch(()=>undefined)}
   return true;
  }
  if(token){
   const approved=token.startsWith("ewtc_"),target=approved?"sample_claimed":"rejected";
   // Consumes one opaque, signed director button; approval cannot touch any commerce ledger or production bridge.
   const claimed=await conn.query(`UPDATE eatwell_mary_optin_test SET state=$1,updated_at=NOW()
    WHERE episode=$2 AND buyer_key=$3 AND director_key=$4 AND expires_at>NOW() AND proof_at>NOW()-INTERVAL '23 hours'
    AND state IN ('review_claimed','review_sent','review_uncertain')
    AND CASE WHEN $5 THEN approve_key ELSE reject_key END=$6 RETURNING episode`,[target,TEST_EPISODE,buyerKey,ownerKey,approved,testHash(token)]);
   if(!claimed.length)return true;
   if(!approved){
    await sendWhatsAppText(TEST_BUYER,"TEST ONLY — The simulated payment review was not confirmed. No real payment or order exists. No document has been released.",senderId).catch(()=>undefined);
    return true;
   }
   try{
    const sent=await sendWhatsAppPdfDocument({phone:TEST_BUYER,pdf:sampleDocument(),filename:"EAT-WELL-ZAMBIA-SAMPLE-TEST-ONLY.pdf",caption:"SAMPLE ONLY — No payment was made or confirmed. This is not the Eat Well, Zambia e-book.",phoneNumberIdOverride:senderId});
    await conn.query("UPDATE eatwell_mary_optin_test SET state='sample_accepted',sample_message_id=$1,sample_delivery='accepted',updated_at=NOW() WHERE episode=$2 AND state='sample_claimed'",[sent.messageId,TEST_EPISODE]);
   }catch{await updateState("sample_claimed","sample_uncertain").catch(()=>undefined)}
   return true;
  }
 }catch{console.warn("Isolated Eat Well test unavailable");return true}
 return true;
}
export async function recordEatWellMaryTestReceipts(receipts:WhatsAppDeliveryReceipt[]){
 if(process.env.EATWELL_MARY_TEST_ENABLED!=="true"||!receipts.length||!process.env.DATABASE_URL)return;
 try{
  const conn=await db(),key=testHash(TEST_BUYER);
  for(const receipt of receipts)if(canonicalPhone(receipt.recipientId||"")===TEST_BUYER&&["delivered","read","failed"].includes(receipt.status)){
   await conn.query(`UPDATE eatwell_mary_optin_test SET sample_delivery=$1,updated_at=NOW()
    WHERE episode=$2 AND buyer_key=$3 AND sample_message_id=$4
    AND (sample_delivery='accepted' OR (sample_delivery='delivered' AND $1='read'))`,[receipt.status,TEST_EPISODE,key,receipt.id]);
  }
 }catch{console.warn("Isolated Eat Well sample status unavailable")}
}
export async function isolatedTestStatus(){
 const enabled=testEnabled(),expiresAt=Number(process.env.EATWELL_MARY_TEST_EXPIRES_AT)||null;
 if(!process.env.DATABASE_URL)return {enabled,expiresAt,state:"NOT_CONFIGURED",delivery:null};
 try{
  const conn=sql??=neon(process.env.DATABASE_URL),exists=await conn.query("SELECT to_regclass('eatwell_mary_optin_test') AS ledger");
  if(!exists[0]?.ledger)return {enabled,expiresAt,state:"WAITING_FOR_OPT_IN",delivery:null};
  const r=await conn.query("SELECT state,sample_delivery FROM eatwell_mary_optin_test WHERE episode=$1",[TEST_EPISODE]);
  return {enabled,expiresAt,state:String(r[0]?.state||"WAITING_FOR_OPT_IN"),delivery:r[0]?.sample_delivery??null};
 }catch{return {enabled,expiresAt,state:"UNAVAILABLE",delivery:null}}
}
