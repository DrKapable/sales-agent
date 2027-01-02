import {createHash} from "node:crypto";
// One isolated, explicitly authorized opt-in exercise. Never reused as a sales or wallet identifier.
export const TEST_EPISODE="eatwell-opt-in-20270102-7K9Q";
export const TEST_INTENT="EATWELL TEST 7K9Q";
export const TEST_PROOF="EATWELL SAMPLE RECEIPT 7K9Q NO PAYMENT";
export const TEST_BUYER="260975352801";
export const TEST_DECISION=/^ewt[cr]_[a-f0-9]{48}$/;
export const testHash=(s:string)=>createHash("sha256").update(s).digest("hex");
export function testEnabled(now=Date.now()){
 const expires=Number(process.env.EATWELL_MARY_TEST_EXPIRES_AT);
 return process.env.EATWELL_MARY_TEST_ENABLED==="true"&&Number.isSafeInteger(expires)&&expires>now&&expires-now<=2*3600000;
}
export function sampleDocument(){
 const lines=[
  "EAT WELL, ZAMBIA",
  "SAMPLE ONLY - WHATSAPP TEST",
  "No payment was made or confirmed.",
  "No real sale or paid order was created.",
  "This single page is NOT the Eat Well, Zambia e-book.",
  "This confirms the test document delivery path only."
 ];
 const body="BT /F1 18 Tf 48 740 Td ("+lines[0]+") Tj /F1 14 Tf "+lines.slice(1).map((line)=>"0 -32 Td ("+line+") Tj").join(" ")+" ET";
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>","<< /Length "+Buffer.byteLength(body)+" >>\nstream\n"+body+"\nendstream"];
 let s="%PDF-1.4\n";const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(s));s+=(i+1)+" 0 obj\n"+objects[i]+"\nendobj\n"}const x=Buffer.byteLength(s);s+="xref\n0 6\n0000000000 65535 f \n"+offsets.slice(1).map(i=>String(i).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+x+"\n%%EOF\n";return Buffer.from(s);
}
