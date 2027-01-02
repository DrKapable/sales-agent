import {NextResponse} from "next/server";
import {timingSafeEqual} from "node:crypto";
import {isAuthorizedCronRequest} from "@/lib/cron-auth";
import {getEatWellMetaTemplates,marySenderReady} from "@/lib/eatwell-mary-templates";
import {findTeamMember,canonicalTeamPhone} from "@/lib/internal-team-registry";
import {referralRecipients} from "@/lib/referrals";
export const dynamic="force-dynamic";
export const maxDuration=180;
function authorized(request:Request){
 if(isAuthorizedCronRequest(request))return true;
 const secret=process.env.EATWELL_MARY_TEMPLATE_SETUP_TOKEN?.trim();if(!secret)return false;
 const [expiry,random]=secret.split("."),now=Date.now(),expiresAt=Number(expiry);
 if(!/^\d+$/.test(expiry)||!(/^[a-f0-9]{64}$/.test(random||""))||expiresAt<=now||expiresAt>now+3600000)return false;
 const a=Buffer.from(request.headers.get("authorization")||""),b=Buffer.from("Bearer "+secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
async function run(request:Request,ensure:boolean){
 if(!authorized(request))return NextResponse.json({error:"Unauthorized"},{status:401});
 const [templates,senderReady,director]=await Promise.all([getEatWellMetaTemplates(ensure),marySenderReady(),findTeamMember(referralRecipients.mustafa.phone||"").catch(()=>null)]);
 const directorReady=director?.active===true&&director.role==="director"&&canonicalTeamPhone(director.phone)===referralRecipients.mustafa.phone;
 return NextResponse.json({templates,senderReady,directorReady,ready:senderReady&&directorReady&&templates.every(t=>t.ready)},{status:templates.some(t=>t.status==="UNAVAILABLE")?502:200});
}
export async function GET(request:Request){return run(request,false)}
export async function POST(request:Request){return run(request,true)}
