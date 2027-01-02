import {NextResponse} from "next/server";
import {authorizedStatusRead,getEatWellReadiness} from "@/lib/eatwell-readiness";
export const dynamic="force-dynamic";
// Optional separate token has exactly one permission: this read-only GET. It is never accepted by setup or payment APIs.
export async function GET(request:Request){
 if(!authorizedStatusRead(request.headers.get("authorization")))return NextResponse.json({error:"Unauthorized"},{status:401});
 return NextResponse.json(await getEatWellReadiness(),{headers:{"Cache-Control":"private, no-store, max-age=0"}});
}
