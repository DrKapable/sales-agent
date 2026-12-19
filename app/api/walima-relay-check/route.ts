// Isolated preview-only diagnostic: never send messages or expose credentials.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {"Cache-Control":"private, no-store"};
const sender = "1260548193811505";
const waba = "27665017719858325";

export async function GET() {
  if (process.env.VERCEL_ENV !== "preview") return new Response("Not found", {status:404});
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const version = process.env.WHATSAPP_GRAPH_VERSION;
  if (!token || !version || !/^v\d+\.\d+$/.test(version)) return Response.json({configured:false},{headers});
  const options = {headers:{Authorization:`Bearer ${token}`},cache:"no-store" as const,signal:AbortSignal.timeout(12000)};
  try {
    const phoneResponse = await fetch(`https://graph.facebook.com/${version}/${sender}?fields=id`,options);
    const phone = await phoneResponse.json() as {id?:string;error?:{code?:number}};
    if (!phoneResponse.ok || phone.id !== sender) return Response.json({senderAccessible:false,code:phone.error?.code??phoneResponse.status},{headers});
    const templateResponse = await fetch(`https://graph.facebook.com/${version}/${waba}/message_templates?name=walima_date_change_dec28&fields=name,status,language,components`,options);
    const result = await templateResponse.json() as {data?:{name:string;status:string;language:string;components?:{type:string;format?:string;text?:string}[]}[];error?:{code?:number}};
    if(!templateResponse.ok) return Response.json({senderAccessible:true,templateAccessible:false,code:result.error?.code??templateResponse.status},{headers});
    const valid = result.data?.some(t=>t.name==="walima_date_change_dec28" && t.status==="APPROVED" && t.language==="en" && t.components?.some(c=>c.type==="HEADER"&&c.format==="IMAGE") && t.components?.some(c=>c.type==="BODY"&&c.text?.includes("{{1}}")))??false;
    return Response.json({senderAccessible:true,templateAccessible:true,templateApproved:valid},{headers});
  } catch {
    return Response.json({senderAccessible:null,checkFailed:true},{status:503,headers});
  }
}
