import {createHash,createHmac} from "node:crypto";
export const WRAPPED_LINK="https://www.medmindslc.online/wrapped/my";
export const WRAPPED_REPLY="🎉 Your MedMinds Wrapped 2026 is ready!\n\nOpen your private year in review: "+WRAPPED_LINK+"\n\nSign in with your verified MedMinds account. Use the same verified email on MedMinds Prep and Exam Prep to combine available learning records.\n\nNo scores or personal details are shared in this chat.";
export type WrappedInbound={id:string;phone:string;text:string;phoneNumberId:string|null};
export function isWrappedKeyword(text:string){
  return /^(?:MEDMINDS\s+)?WRAPPED(?:\s+2026)?[.!]?$/.test(text.trim().toUpperCase());
}
export function wrappedDeliveryKey(message:WrappedInbound,secret:string,now:number){
  return {requestKey:createHash("sha256").update(message.id).digest("hex"),recipientBucket:createHmac("sha256",secret).update(message.phone+":"+Math.floor(now/600000)).digest("hex")};
}
export async function dispatchWrappedRequest(message:WrappedInbound,options:{
  enabled:boolean;senderId:string|undefined;secret:string|undefined;now:number;
  claim:(keys:ReturnType<typeof wrappedDeliveryKey>)=>Promise<boolean>;
  send:(phone:string,text:string,senderId:string)=>Promise<{messageId:string}>;
  record:(key:string,status:"accepted"|"unknown",outgoingId?:string)=>Promise<void>;
}):Promise<boolean>{
  if(!options.enabled||!isWrappedKeyword(message.text)||!options.senderId||message.phoneNumberId!==options.senderId)return false;
  // Consume recognised commands even when prerequisites are unavailable; never route these through the AI.
  if(!options.secret||!/^\d{8,15}$/.test(message.phone)||!/^wamid\.[^\s]{1,500}$/.test(message.id))return true;
  const keys=wrappedDeliveryKey(message,options.secret,options.now);
  if(!await options.claim(keys))return true;
  let sent:{messageId:string};
  try{
    sent=await options.send(message.phone,WRAPPED_REPLY,options.senderId);
  }catch{
    await options.record(keys.requestKey,"unknown").catch(()=>undefined);
    return true; // Never retry an uncertain Meta acknowledgement.
  }
  await options.record(keys.requestKey,"accepted",sent.messageId).catch(()=>undefined);
  return true;
}
