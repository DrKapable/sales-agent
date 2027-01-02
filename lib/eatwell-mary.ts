import {neon,type NeonQueryFunction} from "@neondatabase/serverless";
import {sendWhatsAppText,sendWhatsAppPdfDocument,uploadWhatsAppPdf,type IncomingWhatsAppMessage,type WhatsAppDeliveryReceipt} from "@/lib/whatsapp";
import {parseClientAttachmentChatContent} from "@/lib/client-attachment-content";
import {findTeamMember,canonicalTeamPhone,isRegisteredTeamPhone,recordTeamInbound} from "@/lib/internal-team-registry";
import {referralRecipients} from "@/lib/referrals";
import {templatesReady,sendEatWellTemplate,textParameters} from "@/lib/eatwell-mary-templates";
import {BUYER_INTENT,OWNER_PAYLOAD,PRICE,canonicalPhone,validPhone,validMessageId,hash,parseClaimedReceipt,acceptedPrivatePdf,senderSessionOpen} from "@/lib/eatwell-mary-policy";

const BRIDGE="https://www.medmindslc.online/api/internal/eatwell-mary";
const REVIEW_PAGE="https://www.medmindslc.online/admin/eat-well-orders";
const FILENAME="Eat_Well_Zambia_30_Day_Meal_Plan.pdf";
let sql:NeonQueryFunction<false,false>|null=null,setup:Promise<void>|null=null;
function configured(){return process.env.EATWELL_MARY_ENABLED==="true"&&!!process.env.EATWELL_MARY_BRIDGE_SECRET&&process.env.EATWELL_MARY_BRIDGE_SECRET.length>=32&&!!process.env.WHATSAPP_PHONE_NUMBER_ID&&!!process.env.DATABASE_URL}
async function database(){
 if(!process.env.DATABASE_URL)throw Error("Eat Well ledger unavailable");
 const db=sql??=neon(process.env.DATABASE_URL);
 setup??=(async()=>{
 await db.query("CREATE TABLE IF NOT EXISTS eatwell_mary_session (buyer_key TEXT PRIMARY KEY,last_inbound TIMESTAMPTZ NOT NULL DEFAULT NOW(),opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 await db.query("CREATE TABLE IF NOT EXISTS eatwell_mary_inbound (inbound_key TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 await db.query("CREATE TABLE IF NOT EXISTS eatwell_mary_delivery (provider_id TEXT PRIMARY KEY, buyer_key TEXT NOT NULL, sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 })().catch(e=>{setup=null;throw e});await setup;return db;
}
async function session(phone:string){
 const db=await database(),r=await db.query("SELECT last_inbound FROM eatwell_mary_session WHERE buyer_key=$1 AND opened_at>NOW()-INTERVAL '7 days'",[hash(phone)]);
 return r[0]?new Date(String(r[0].last_inbound)).getTime():null;
}
async function touch(phone:string,start=false){
 const db=await database();
 if(start)await db.query("INSERT INTO eatwell_mary_session(buyer_key) VALUES($1) ON CONFLICT(buyer_key) DO UPDATE SET last_inbound=NOW(),opened_at=NOW()",[hash(phone)]);
 else await db.query("UPDATE eatwell_mary_session SET last_inbound=NOW() WHERE buyer_key=$1",[hash(phone)]);
}
async function claim(key:string){
 const db=await database(),r=await db.query("INSERT INTO eatwell_mary_inbound(inbound_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING inbound_key",[hash(key)]);return r.length===1;
}
async function bridge(body:Record<string,unknown>){
 const key=process.env.EATWELL_MARY_BRIDGE_SECRET;if(!key||key.length<32)throw Error("Eat Well bridge unavailable");
 return fetch(BRIDGE,{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Accept":body.action==="pdf"?"application/pdf":"application/json"},body:JSON.stringify(body)});
}
async function jsonBridge<T>(body:Record<string,unknown>):Promise<T>{const r=await bridge(body);if(!r.ok)throw Error("Eat Well bridge request failed");return r.json() as Promise<T>}
async function activeDirector(){
 const owner=referralRecipients.mustafa.phone;if(!owner||!validPhone(owner))return null;
 const member=await findTeamMember(owner);
 return member?.active&&member.role==="director"&&canonicalTeamPhone(member.phone)===owner?member:null;
}
const ownerNoticeValues=(buyer:string,amount:number,transaction:string,sender:string,date:string,reference:string,evidence:string)=>[buyer,amount.toFixed(2),transaction,sender,date,reference,evidence];
type ProofResponse={status:string;reference?:string;approveToken?:string;rejectToken?:string;created?:boolean};
type DecisionResponse={status:string;reference?:string;buyer?:string;deliveryLink?:string;replayed?:boolean};
type ClaimResponse={status:string;deliveryToken?:string;deliveryLink?:string};
function validPrivateLink(link:string|undefined){if(!link)return false;try{const u=new URL(link);return u.origin==="https://www.medmindslc.online"&&u.pathname==="/eat-well-zambia"&&u.hash.startsWith("#access=")}catch{return false}}
async function acceptedDelivery(reference:string,buyer:string,deliveryToken:string,providerMessageId:string){
 const db=await database();
 // A local accepted-ID registry filters unrelated status webhooks without exposing any raw buyer number at rest.
 await db.query("INSERT INTO eatwell_mary_delivery(provider_id,buyer_key) VALUES($1,$2) ON CONFLICT DO NOTHING",[providerMessageId,hash(buyer)]);
 await jsonBridge({action:"deliveryResult",reference,buyer,deliveryToken,status:"accepted",providerMessageId});
}
async function fallback(reference:string,buyer:string,deliveryToken:string,link:string,sender:string){
 if(!validPrivateLink(link))return "failed" as const;
 // Only used when the document was definitely NOT sent (failure before calling the provider).
 try{
  const sent=await sendEatWellTemplate("fallback",buyer,sender,[{type:"body",parameters:textParameters([link])}]);
  await acceptedDelivery(reference,buyer,deliveryToken,sent.messageId);return "accepted" as const;
 }catch{
  await jsonBridge({action:"deliveryResult",reference,buyer,deliveryToken,status:"uncertain"}).catch(()=>undefined);return "uncertain" as const
 }
}
async function deliver(reference:string,buyer:string,sender:string){
 if(!validPhone(buyer))return "The buyer identity is invalid. Please use manual reconciliation; no document sent.";
 const c=await jsonBridge<ClaimResponse>({action:"claimDelivery",reference,buyer});
 if(c.status!=="claimed"||!c.deliveryToken)return "This delivery is already claimed or not available. No repeat send was attempted.";
 const deliveryToken=c.deliveryToken;
 let bytes:Uint8Array;
 try{
  const r=await bridge({action:"pdf",reference,buyer,deliveryToken});
  if(!r.ok||!r.headers.get("content-type")?.toLowerCase().startsWith("application/pdf"))throw Error("Private PDF unavailable");
  const size=r.headers.get("content-length");if(size&&Number(size)!==3611243)throw Error("Private PDF size mismatch");
  bytes=new Uint8Array(await r.arrayBuffer());if(!acceptedPrivatePdf(bytes))throw Error("Private PDF mismatch");
 }catch{
  const sent=await fallback(reference,buyer,deliveryToken,c.deliveryLink||"",sender);
  if(sent==="failed")await jsonBridge({action:"deliveryResult",reference,buyer,deliveryToken,status:"failed"}).catch(()=>undefined);
  return sent==="accepted"?"Payment verified. Meta accepted the private recovery-link message; delivery is not yet confirmed.":"Payment verified. Document unavailable; use manual recovery. No document retry was attempted.";
 }
 let sent:{messageId:string};
 try{
  const last=await session(buyer);
  if(last!==null&&senderSessionOpen(last)){
   sent=await sendWhatsAppPdfDocument({phone:buyer,pdf:bytes,filename:FILENAME,caption:"Your verified Eat Well, Zambia purchase. Thank you! Please keep your copy private.",phoneNumberIdOverride:sender});
  }else{
   const uploaded=await uploadWhatsAppPdf({pdf:bytes,filename:FILENAME,phoneNumberIdOverride:sender});
   sent=await sendEatWellTemplate("buyer",buyer,sender,[{type:"header",parameters:[{type:"document",document:{id:uploaded.mediaId,filename:FILENAME}}]}]);
  }
 }catch{
  // Provider may have accepted the message despite a timeout. Never retry or send a second link.
  await jsonBridge({action:"deliveryResult",reference,buyer,deliveryToken,status:"uncertain"}).catch(()=>undefined);
  return "Payment verified. WhatsApp document delivery is uncertain. Check the delivery ledger and use manual recovery; no retry was sent.";
 }
 try{await acceptedDelivery(reference,buyer,deliveryToken,sent.messageId)}catch{return "Payment verified. Meta accepted the document, but the ledger update failed. Do not resend."}
 return "Payment verified. Meta accepted the private PDF for the buyer. Actual delivery is not yet confirmed.";
}
async function manualReview(phone:string,attachmentId:string|undefined,senderId:string,detail="Image receipt; not yet matched"){
 const member=await activeDirector();if(!member)return;
 // A single escalation per buyer/day; raw media remains behind the existing authenticated admin route.
 if(!await claim("manual:"+phone+":"+Math.floor(Date.now()/86400000)))return;
 const admin=attachmentId?"https://sales.medmindslc.online/api/admin/whatsapp-media/"+encodeURIComponent(attachmentId):REVIEW_PAGE;
 await sendEatWellTemplate("manual",member.phone,senderId,[{type:"body",parameters:textParameters([phone,detail,admin])}]).catch(()=>undefined);
}
export async function handleEatWellMary(message:IncomingWhatsAppMessage){
 const token=message.eatwellDecision,explicit=BUYER_INTENT.test(message.text.trim());
 if(token&&!OWNER_PAYLOAD.test(token))return true;
 if(!configured())return Boolean(token); // no automated sales until explicit deployment gate and templates are approved.
 const senderId=process.env.WHATSAPP_PHONE_NUMBER_ID!;
 if(message.phoneNumberId!==senderId||!validMessageId(message.id))return Boolean(token);
 const phone=canonicalPhone(message.phone);if(!validPhone(phone))return Boolean(token);
 if(token){
  // Only a real Meta interactive/button payload (never typed message) and active exact Juma director can verify.
  try{
   const owner=await activeDirector();if(!owner||owner.phone!==phone)return true;
   if(!await claim(message.id))return true;
   await recordTeamInbound(owner.id,"Eat Well verified-payment review action",message.id).catch(()=>false);
   const decision=await jsonBridge<DecisionResponse>({action:"decide",token,director:phone});
   if(decision.replayed||decision.status==="duplicate"||decision.status==="expired"){
    await sendWhatsAppText(phone,"That Eat Well review has already been processed or has expired. No document has been resent.",senderId).catch(()=>undefined);return true;
   }
   if(decision.status==="rejected"){
    await sendWhatsAppText(phone,"Recorded as not confirmed. No book was released.",senderId).catch(()=>undefined);
    // Buyer may be outside the conversation window; do not send unsolicited text beyond the window.
    if(decision.buyer&&validPhone(decision.buyer)){const last=await session(decision.buyer);if(last!==null&&senderSessionOpen(last))await sendWhatsAppText(decision.buyer,"We could not match your Eat Well payment in the wallet. Please forward the original Airtel Money confirmation, or contact MedMinds for manual review. Do not pay twice.",senderId).catch(()=>undefined)}
    return true;
   }
   if(decision.status!=="approved"||!decision.reference||!decision.buyer||!validPhone(decision.buyer))return true;
   const result=await deliver(decision.reference,decision.buyer,senderId).catch(()=>"Payment review recorded; delivery could not be safely started. Check the admin ledger. No new send was attempted.");
   await sendWhatsAppText(phone,result,senderId).catch(()=>undefined);
  }catch{console.warn("Eat Well owner action unavailable")}
  return true;
 }
 let handled=explicit;
 try{
  const previous=await session(phone);if(!explicit&&previous===null)return false;
  handled=true;
  if(await isRegisteredTeamPhone(phone))return false;
  if(!await templatesReady()||!await activeDirector()){
   if(await claim(message.id))await sendWhatsAppText(phone,"The automated Eat Well review is temporarily unavailable. Please contact MedMinds payment support at https://wa.me/260977259132 and forward your original Airtel confirmation if you have paid. Do not send another payment.",senderId).catch(()=>undefined);
   return true; // Never launch a partial automated checkout.
  }
  if(!await claim(message.id))return true;
  await touch(phone,explicit);
  if(explicit){await sendWhatsAppText(phone,"Thank you for choosing Eat Well, Zambia. Please forward your original Airtel Money payment confirmation or attach your receipt. No name, email or transaction details to type. We will verify the K119 in our wallet before releasing your book.",senderId).catch(()=>undefined);return true;}
  const attachment=parseClientAttachmentChatContent(message.text),raw=attachment?.caption||(!attachment?message.text:""),parsed=parseClaimedReceipt(raw);
  if(!parsed||parsed.amount!==PRICE){
   await sendWhatsAppText(phone,"Please forward the original Airtel Money confirmation as received from Airtel, without typing details. We need to independently match the K119 transfer before releasing your book. If the confirmation cannot be read, MedMinds will review it manually. Do not pay again.",senderId).catch(()=>undefined);
   if(attachment&&["image","document"].includes(attachment.kind)||parsed)await manualReview(phone,attachment?.mediaId,senderId,parsed?("Amount "+parsed.amount.toFixed(2)+" ZMW; reference "+parsed.transaction+"; payer "+parsed.sender+"; date "+parsed.date):undefined).catch(()=>undefined);
   return true;
  }
  const owner=await activeDirector();if(!owner){await manualReview(phone,attachment?.mediaId,senderId).catch(()=>undefined);return true;}
  const proof=await jsonBridge<ProofResponse>({action:"proof",buyer:phone,messageId:message.id,...(attachment?{mediaId:attachment.mediaId}:{proofText:raw.trim().slice(0,2000)}),...parsed});
  if(proof.status!=="pending"||!proof.created||!proof.reference||!proof.approveToken||!proof.rejectToken||!OWNER_PAYLOAD.test(proof.approveToken)||!OWNER_PAYLOAD.test(proof.rejectToken))return true;
  try{
   await sendEatWellTemplate("owner",owner.phone,senderId,[{type:"body",parameters:textParameters(ownerNoticeValues(phone,parsed.amount,parsed.transaction,parsed.sender,parsed.date,proof.reference,attachment?"https://sales.medmindslc.online/api/admin/whatsapp-media/"+encodeURIComponent(attachment.mediaId):REVIEW_PAGE))},{type:"button",sub_type:"quick_reply",index:"0",parameters:[{type:"payload",payload:proof.approveToken}]},{type:"button",sub_type:"quick_reply",index:"1",parameters:[{type:"payload",payload:proof.rejectToken}]}]);
  }catch{console.warn("Eat Well owner alert acceptance uncertain");return true}
  await sendWhatsAppText(phone,"Your payment proof is awaiting independent wallet verification. We will send the book once MedMinds confirms receipt. Please do not send a second payment.",senderId).catch(()=>undefined);
 }catch{console.warn("Eat Well buyer workflow unavailable");if(handled)await sendWhatsAppText(phone,"We could not safely finish the payment review just now. Contact MedMinds payment support at https://wa.me/260977259132 with your original Airtel receipt; do not pay again.",senderId).catch(()=>undefined);return handled}
 return true;
}
export async function recordEatWellDeliveryReceipts(receipts:WhatsAppDeliveryReceipt[]){
 if(!configured()||!receipts.length)return;
 try{
  const db=await database();for(const r of receipts){
   const phone=canonicalPhone(r.recipientId||"");if(!validPhone(phone)||!["delivered","read","failed"].includes(r.status))continue;
   const row=await db.query("SELECT provider_id FROM eatwell_mary_delivery WHERE provider_id=$1 AND buyer_key=$2",[r.id,hash(phone)]);
   if(row.length)await jsonBridge({action:"deliveryReceipt",providerMessageId:r.id,buyer:phone,status:r.status}).catch(()=>undefined);
  }
 }catch{console.warn("Eat Well delivery receipt ledger unavailable")}
}
