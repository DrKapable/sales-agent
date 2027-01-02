import {sanitizeWhatsAppApiError} from "@/lib/whatsapp";
export const LANGUAGE="en_US";
export const TEMPLATE_NAMES={owner:"medminds_eatwell_payment_review_v1",manual:"medminds_eatwell_manual_review_v1",buyer:"medminds_eatwell_verified_book_v1",fallback:"medminds_eatwell_download_access_v1"} as const;
type Kind=keyof typeof TEMPLATE_NAMES;
type Component={type:string;format?:string;text?:string;buttons?:Array<{type:string;text?:string}>;example?:object};
type Template={id?:string;name:string;language:string;status:string;category?:string;components?:Component[]};
const defs={
 owner:{text:"Eat Well, Zambia payment proof requires review. Buyer: {{1}}. Expected ZMW 119; claimed amount: {{2}}. Claimed reference: {{3}}. Payer: {{4}}. Date: {{5}}. Review reference: {{6}}. Secure evidence: {{7}}. These details are not verified. Check the actual Airtel wallet and recipient before selecting an action.",example:["260970000000","119.00","SAMPLE123","260970000001","2027-01-02","EW-SAMPLE","https://www.medmindslc.online/admin/eat-well-orders"]},
 manual:{text:"Eat Well, Zambia proof needs manual review. Buyer: {{1}}. Claimed details: {{2}}. No verified payment decision can be made from the submitted evidence. Open the secure staff review: {{3}}. Check the actual Airtel wallet, then use the MedMinds admin payment reconciliation.",example:["260970000000","Image receipt; not yet matched","https://www.medmindslc.online/admin/eat-well-orders"]},
 buyer:{text:"Your Eat Well, Zambia e-book is attached. MedMinds has verified your payment. Thank you for your purchase. Please keep your copy private.",example:[]},
 fallback:{text:"Your Eat Well, Zambia payment has been verified. Your private e-book download is ready at {{1}}. This personal link expires after 30 days. Please keep it private.",example:["https://www.medmindslc.online/eat-well-zambia#access=sample"]}
} as const;
function config(){
 const token=process.env.WHATSAPP_ACCESS_TOKEN,version=process.env.WHATSAPP_GRAPH_VERSION,business=process.env.WHATSAPP_BUSINESS_ACCOUNT_ID||process.env.WHATSAPP_WABA_ID,phone=process.env.WHATSAPP_PHONE_NUMBER_ID;
 if(!token||!version||!business||!phone||!/^v\d+\.\d+$/.test(version)||!/^\d+$/.test(business)||!/^\d+$/.test(phone))throw Error("Eat Well template configuration unavailable");
 return {token,version,business,phone};
}
async function graph<T>(path:string|URL,init:RequestInit={}){
 const {token}=config(),r=await fetch(path,{...init,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+token,...init.headers}});
 const raw=await r.text();if(!r.ok)throw Error("Eat Well Meta operation failed: "+r.status+" "+JSON.stringify(sanitizeWhatsAppApiError(raw)));return JSON.parse(raw) as T;
}
export async function templateStatus(kind:Kind){
 const {version,business}=config();const u=new URL("https://graph.facebook.com/"+version+"/"+business+"/message_templates");u.searchParams.set("name",TEMPLATE_NAMES[kind]);u.searchParams.set("fields","name,id,status,language,category,components");
 const result=await graph<{data?:Template[]}>(u);return result.data?.find(t=>t.name===TEMPLATE_NAMES[kind]&&t.language===LANGUAGE)||null;
}
export function validTemplate(kind:Kind,t:Template|null){
 if(!t||t.status!=="APPROVED"||t.category!=="UTILITY")return false;
 const body=t.components?.find(c=>c.type==="BODY");
 if(body?.text!==defs[kind].text)return false;
 if(kind==="owner"){const b=t.components?.find(c=>c.type==="BUTTONS")?.buttons;return b?.length===2&&b[0].type==="QUICK_REPLY"&&b[0].text==="Payment confirmed"&&b[1].type==="QUICK_REPLY"&&b[1].text==="Not confirmed"}
 if(kind==="buyer")return t.components?.some(c=>c.type==="HEADER"&&c.format==="DOCUMENT")===true;
 return true;
}
let readyUntil=0;
export async function templatesReady(now=Date.now()){
 if(readyUntil>now)return true;
 const checks=await Promise.all((Object.keys(TEMPLATE_NAMES) as Kind[]).map(async kind=>validTemplate(kind,await templateStatus(kind)))).catch(()=>[]);
 if(checks.length===4&&checks.every(Boolean)&&await marySenderReady()){readyUntil=now+300000;return true}return false;
}
function samplePdf(){
 const body="BT /F1 16 Tf 60 740 Td (Eat Well, Zambia - SAMPLE ONLY) Tj 0 -25 Td (Fictional template approval sample; not the book.) Tj ET";
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","<< /Length "+Buffer.byteLength(body)+" >>\nstream\n"+body+"\nendstream"];
 let s="%PDF-1.4\n";const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(s));s+=(i+1)+" 0 obj\n"+objects[i]+"\nendobj\n"}const x=Buffer.byteLength(s);s+="xref\n0 6\n0000000000 65535 f \n"+offsets.slice(1).map(i=>String(i).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+x+"\n%%EOF\n";return Buffer.from(s);
}
async function sampleHandle(){
 const {token,version}=config(),pdf=samplePdf(),u=new URL("https://graph.facebook.com/"+version+"/app/uploads");
 u.searchParams.set("file_length",String(pdf.byteLength));u.searchParams.set("file_type","application/pdf");u.searchParams.set("file_name","Eat-Well-Zambia-SAMPLE-ONLY.pdf");
 const session=await graph<{id?:string}>(u,{method:"POST"});if(!session.id?.startsWith("upload:"))throw Error("Approval upload session unavailable");
 const result=await graph<{h?:string}>("https://graph.facebook.com/"+version+"/"+session.id,{method:"POST",headers:{Authorization:"OAuth "+token,"file_offset":"0","Content-Type":"application/pdf"},body:pdf.buffer.slice(pdf.byteOffset,pdf.byteOffset+pdf.byteLength) as ArrayBuffer});
 if(!result.h)throw Error("Approval sample unavailable");return result.h;
}
export async function ensureTemplate(kind:Kind){
 const old=await templateStatus(kind);if(old)return {name:old.name,status:old.status,ready:validTemplate(kind,old)};
 const {version,business}=config(),definition=defs[kind],components:Component[]=[];
 if(kind==="buyer")components.push({type:"HEADER",format:"DOCUMENT",example:{header_handle:[await sampleHandle()]}});
 components.push({type:"BODY",text:definition.text,...(definition.example.length?{example:{body_text:[definition.example]}}:{})});
 if(kind==="owner")components.push({type:"BUTTONS",buttons:[{type:"QUICK_REPLY",text:"Payment confirmed"},{type:"QUICK_REPLY",text:"Not confirmed"}]});
 const result=await graph<{id?:string;status?:string}>("https://graph.facebook.com/"+version+"/"+business+"/message_templates",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:TEMPLATE_NAMES[kind],language:LANGUAGE,category:"UTILITY",components})});
 return {name:TEMPLATE_NAMES[kind],status:result.status||"PENDING",ready:false};
}
export async function getEatWellMetaTemplates(ensure=false){
 return Promise.all((Object.keys(TEMPLATE_NAMES) as Kind[]).map(async kind=>{
  try{if(ensure)return {kind,...await ensureTemplate(kind)};const t=await templateStatus(kind);return {kind,name:TEMPLATE_NAMES[kind],status:t?.status||"NOT_SUBMITTED",ready:validTemplate(kind,t)}}
  catch{return {kind,name:TEMPLATE_NAMES[kind],status:"UNAVAILABLE",ready:false}}
 }));
}
type Parameter={type:"text";text:string}|{type:"document";document:{id:string;filename:string}}|{type:"payload";payload:string};
export async function sendEatWellTemplate(kind:Kind,recipient:string,senderId:string,components:Array<{type:"body"|"header"|"button";sub_type?:"quick_reply";index?:string;parameters:Parameter[]}>){
 const t=await templateStatus(kind);if(!validTemplate(kind,t))throw Error("Eat Well template is not approved");
 const {version}=config();
 const result=await graph<{messages?:Array<{id?:string}>}>("https://graph.facebook.com/"+version+"/"+senderId+"/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:recipient,type:"template",template:{name:TEMPLATE_NAMES[kind],language:{code:LANGUAGE},...(components.length?{components}:{})}})});
 const messageId=result.messages?.[0]?.id;if(!messageId)throw Error("Meta acceptance uncertain");return {messageId};
}
export const textParameters=(values:string[])=>values.map(text=>({type:"text" as const,text:text.replace(/[\r\n\t]/g," ").slice(0,500)}));

export async function marySenderReady(){
 try{const {version,phone}=config();const u=new URL("https://graph.facebook.com/"+version+"/"+phone);u.searchParams.set("fields","display_phone_number");const r=await graph<{display_phone_number?:string}>(u);return r.display_phone_number?.replace(/\D/g,"")==="260762402042"}catch{return false}
}
