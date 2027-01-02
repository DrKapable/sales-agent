"use client";
import {useEffect,useState} from "react";
type Row={kind:string;name:string;status:string;ready:boolean};
type Status={test?:{enabled:boolean;expiresAt:number|null;state:string;delivery:string|null};checkedAt:string;templates:Row[];approvedCount:number;senderReady:boolean;directorReady:boolean;bridge:string;maryEnabled:boolean;activationPrerequisites:boolean;ready:boolean};
const labels:Record<string,string>={owner:"Director payment approval",manual:"Manual payment review",buyer:"Verified PDF delivery",fallback:"Secure download fallback"};
const style={border:"1px solid #dce4e6",borderRadius:12,padding:16,background:"#fff"};
export default function EatWellReadiness(){
 const [data,setData]=useState<Status|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 async function refresh(){setLoading(true);setError("");try{const r=await fetch("/api/admin/eatwell-readiness",{cache:"no-store"});if(!r.ok)throw Error(r.status===401?"Your admin session expired. Sign in again.":"Could not check readiness.");setData(await r.json())}catch(e){setData(null);setError(e instanceof Error?e.message:"Status unavailable.")}finally{setLoading(false)}}
 useEffect(()=>{void refresh()},[]);
 const good=(ok:boolean)=>({fontWeight:700,color:ok?"#176451":"#9b5d12"});
 return <main style={{maxWidth:900,margin:"0 auto",padding:"28px 16px",color:"#17334a",minHeight:"100vh",background:"#f5f8f7"}}>
  <a href="/admin" style={{color:"#285c72"}}>← Sales dashboard</a>
  <header style={{margin:"20px 0",display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
    <div><small style={{letterSpacing:".12em",textTransform:"uppercase",fontWeight:700}}>Eat Well, Zambia</small><h1 style={{margin:"6px 0",fontSize:"clamp(1.5rem,4vw,2.2rem)"}}>WhatsApp readiness</h1><p style={{margin:0}}>Live read-only checks. No payments, messages or template submissions are triggered.</p></div>
    <button type="button" disabled={loading} onClick={()=>void refresh()} style={{minHeight:44,padding:"10px 18px",borderRadius:8,border:"none",background:"#18364d",color:"#fff",fontWeight:700,cursor:"pointer"}}>{loading?"Checking…":"Refresh status"}</button>
  </header>
  {error&&<p role="alert" style={{...style,color:"#a23d22"}}>{error}</p>}
  {data&&<>
   <section style={{...style,marginBottom:12}}><strong style={{fontSize:22,...good(data.approvedCount===4)}}>{data.approvedCount} / 4 templates approved</strong><p style={{margin:"8px 0 0"}}>Checked {new Date(data.checkedAt).toLocaleString("en-ZM",{timeZone:"Africa/Lusaka"})} CAT</p></section>
   <section aria-label="Meta template status" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:10}}>
    {data.templates.map(t=><article key={t.kind} style={style}><h2 style={{fontSize:17,margin:"0 0 7px"}}>{labels[t.kind]||t.kind}</h2><div style={good(t.ready)}>{t.status}{t.status==="APPROVED"&&!t.ready?" · Definition mismatch":""}</div><small style={{display:"block",overflowWrap:"anywhere",marginTop:7}}>{t.name}</small></article>)}
   </section>
   <section style={{...style,marginTop:12}}><h2 style={{fontSize:18,marginTop:0}}>Security and delivery gates</h2><ul style={{lineHeight:1.9,marginBottom:8}}><li>Meta sender identity: <span style={good(data.senderReady)}>{data.senderReady?"Verified":"Unverified"}</span></li><li>Active director identity: <span style={good(data.directorReady)}>{data.directorReady?"Verified":"Unverified"}</span></li><li>Payment bridge: <span style={good(["VERIFIED_PAUSED","READY"].includes(data.bridge))}>{data.bridge==="VERIFIED_PAUSED"?"Authenticated · intentionally paused":data.bridge.replaceAll("_"," ")}</span></li><li>Mary automation flag: <span style={good(data.maryEnabled)}>{data.maryEnabled?"Enabled":"Disabled"}</span></li></ul><p style={{fontWeight:700}}>{data.ready?"Automated workflow ready.":data.activationPrerequisites?"Prerequisites verified; activation is not changed by this page.":"Keep automated sales disabled until all prerequisites are verified."}</p></section>
  {data.test&&<section style={{...style,marginTop:12}}><h2 style={{fontSize:18,marginTop:0}}>Isolated test rehearsal</h2><p>{data.test.enabled?"Test-only rehearsal enabled":"Test-only rehearsal disabled"} · {data.test.state.replaceAll("_"," ")}</p><p>Sample delivery: {data.test.delivery||"Not sent"}. No real payment or book release.</p></section>}
  </>}
 </main>
}
