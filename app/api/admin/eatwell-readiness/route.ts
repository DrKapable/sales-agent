import {NextRequest,NextResponse} from "next/server";
import {sessionCookieName,verifySessionToken} from "@/lib/session";
import {getEatWellReadiness} from "@/lib/eatwell-readiness";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 if(!verifySessionToken(request.cookies.get(sessionCookieName)?.value))return NextResponse.json({error:"Unauthorized"},{status:401});
 return NextResponse.json(await getEatWellReadiness(),{headers:{"Cache-Control":"private, no-store, max-age=0"}});
}
