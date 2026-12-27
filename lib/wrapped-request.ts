import {neon,type NeonQueryFunction} from "@neondatabase/serverless";
import {sendWhatsAppText,type IncomingWhatsAppMessage,type WhatsAppDeliveryReceipt} from "@/lib/whatsapp";
import {dispatchWrappedRequest,isWrappedKeyword} from "@/lib/wrapped-request-policy";
let sql:NeonQueryFunction<false,false>|null=null;
let initialized:Promise<void>|null=null;
async function database(){
  if(!process.env.DATABASE_URL)throw new Error("Wrapped delivery ledger unavailable");
  sql??=neon(process.env.DATABASE_URL);
  const db=sql;
  initialized??=db.query(`CREATE TABLE IF NOT EXISTS medminds_wrapped_request_deliveries (
    request_key TEXT PRIMARY KEY, recipient_bucket TEXT UNIQUE NOT NULL, status TEXT NOT NULL,
    outgoing_id TEXT UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`).then(()=>undefined).catch(error=>{initialized=null;throw error});
  await initialized;return db;
}
export async function handleWrappedRequest(message:IncomingWhatsAppMessage){
  if(process.env.MEDMINDS_WRAPPED_WHATSAPP_ENABLED!=="true"||!isWrappedKeyword(message.text)||!process.env.WHATSAPP_PHONE_NUMBER_ID||message.phoneNumberId!==process.env.WHATSAPP_PHONE_NUMBER_ID)return false;
  try{
    return await dispatchWrappedRequest(message,{
      enabled:true,senderId:process.env.WHATSAPP_PHONE_NUMBER_ID,secret:process.env.WHATSAPP_APP_SECRET,now:Date.now(),
      claim:async keys=>{const db=await database();const rows=await db`INSERT INTO medminds_wrapped_request_deliveries(request_key,recipient_bucket,status) VALUES(${keys.requestKey},${keys.recipientBucket},'sending') ON CONFLICT DO NOTHING RETURNING request_key`;return rows.length===1},
      send:(phone,text,senderId)=>sendWhatsAppText(phone,text,senderId),
      record:async(key,status,outgoingId)=>{const db=await database();await db`UPDATE medminds_wrapped_request_deliveries SET status=${status},outgoing_id=${outgoingId??null},updated_at=NOW() WHERE request_key=${key} AND status='sending'`}
    });
  }catch{
    console.warn("Wrapped request delivery unavailable");return true;
  }
}
// Meta already verified the upstream webhook signature. Update only the matching outbound receipt.
export async function recordWrappedReceipts(receipts:WhatsAppDeliveryReceipt[]){
  if(process.env.MEDMINDS_WRAPPED_WHATSAPP_ENABLED!=="true"||!receipts.length)return;
  try{
    if(!process.env.DATABASE_URL)return;
    const db=sql??=neon(process.env.DATABASE_URL);
    const ready=await db`SELECT to_regclass(\'medminds_wrapped_request_deliveries\') AS ledger`;
    if(!ready[0]?.ledger)return; // No schema writes from unrelated delivery receipts.
    for(const r of receipts){
      if(!["sent","delivered","read","failed"].includes(r.status))continue;
      await db`UPDATE medminds_wrapped_request_deliveries SET status=${r.status},updated_at=NOW()
        WHERE outgoing_id=${r.id} AND (
        (status='accepted' AND ${r.status} IN ('sent','delivered','read','failed')) OR
        (status='sent' AND ${r.status} IN ('delivered','read','failed')) OR
        (status='delivered' AND ${r.status}='read'))`;
    }
  }catch{console.warn("Wrapped receipt ledger unavailable")}
}
