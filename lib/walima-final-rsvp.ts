import {createHmac} from "node:crypto";
import {sendWhatsAppText,type IncomingWhatsAppMessage} from "@/lib/whatsapp";
import {addMessage} from "@/lib/store";
export async function handleFinalWeddingRsvp(message:IncomingWhatsAppMessage):Promise<boolean>{
 const answer=message.walimaAnswer??(message.replyToMessageId&&/^(yes|no)[.!]?$/i.test(message.text.trim())?message.text.trim().toLowerCase().replace(/[.!]$/,""):undefined);
 if(!answer||!message.replyToMessageId)return Boolean(message.walimaAnswer);
 const key=process.env.WALIMA_CARD_RELAY_SECRET;if(!key)return Boolean(message.walimaAnswer);
 // Do not route any message from a different sender account into the wedding workflow.
 if(message.phoneNumberId!=="1260548193811505")return Boolean(message.walimaAnswer);
 const raw=JSON.stringify({phone:message.phone,messageId:message.id,contextId:message.replyToMessageId,answer}),stamp=String(Date.now());
 const signature=createHmac("sha256",key).update("walima-rsvp-v1."+stamp+"."+raw).digest("hex");
 try{
 const response=await fetch("https://juma-zabibu.medmindslc.online/api/whatsapp/reminder-reply",{method:"POST",headers:{"Content-Type":"application/json","x-walima-relay-timestamp":stamp,"x-walima-relay-signature":signature},body:raw,signal:AbortSignal.timeout(10000),redirect:"error",cache:"no-store"});
 const result=await response.json() as {handled?:boolean;reply?:string};
 if(!response.ok){console.warn("Walima RSVP recording unavailable");return Boolean(message.walimaAnswer||result.handled)}
 if(!result.handled)return Boolean(message.walimaAnswer);
 if(result.reply){
 await addMessage(message.phone,"user",message.text,message.id).catch(()=>undefined);
 const sent=await sendWhatsAppText(message.phone,result.reply,message.phoneNumberId??undefined);
 await addMessage(message.phone,"assistant",result.reply,sent.messageId).catch(()=>undefined);
 }
 return true;
 }catch{console.warn("Walima RSVP handoff unavailable; do not resend automatically");return Boolean(message.walimaAnswer)}
}
