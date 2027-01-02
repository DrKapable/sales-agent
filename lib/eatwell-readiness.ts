import {timingSafeEqual} from "node:crypto";
import {getEatWellMetaTemplates,marySenderReady} from "@/lib/eatwell-mary-templates";
import {findTeamMember,canonicalTeamPhone} from "@/lib/internal-team-registry";
import {referralRecipients} from "@/lib/referrals";
import {isolatedTestStatus} from "@/lib/eatwell-mary-test";
export function authorizedStatusRead(header:string|null,secret=process.env.EATWELL_MARY_STATUS_READ_TOKEN){
 if(!secret||secret.length<32||!header)return false;
 const a=Buffer.from(header),b=Buffer.from("Bearer "+secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
export async function bridgeReadiness(){
 const token=process.env.EATWELL_MARY_BRIDGE_SECRET;
 if(!token||token.length<32)return "NOT_CONFIGURED";
 try{
  // The authenticated action is explicitly (and solely) health; it cannot register, approve, send or mutate an order.
  const r=await fetch("https://www.medmindslc.online/api/internal/eatwell-mary",{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({action:"health"})});
  if(r.status===403)return "AUTHORIZATION_FAILED";
  const b=await r.json().catch(()=>null);
  if(r.ok&&b?.ready===true&&b.version===1)return "READY";
  if(r.status===503&&b?.message==="Mary book workflow is not enabled")return "VERIFIED_PAUSED";
  return "UNAVAILABLE";
 }catch{return "UNAVAILABLE"}
}
export async function getEatWellReadiness(){
 const [templates,senderReady,director,bridge,test]=await Promise.all([
  getEatWellMetaTemplates(false),marySenderReady(),findTeamMember(referralRecipients.mustafa.phone||"").catch(()=>null),bridgeReadiness(),isolatedTestStatus()
 ]);
 const directorReady=director?.active===true&&director.role==="director"&&canonicalTeamPhone(director.phone)===referralRecipients.mustafa.phone;
 const maryEnabled=process.env.EATWELL_MARY_ENABLED==="true",templateReady=templates.length===4&&templates.every(t=>t.ready);
 return {checkedAt:new Date().toISOString(),test,templates,approvedCount:templates.filter(t=>t.ready).length,senderReady,directorReady,bridge,maryEnabled,activationPrerequisites:templateReady&&senderReady&&directorReady&&["READY","VERIFIED_PAUSED"].includes(bridge),ready:maryEnabled&&templateReady&&senderReady&&directorReady&&bridge==="READY"};
}
