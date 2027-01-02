import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
const fixture=vi.hoisted(()=>({templates:vi.fn(),sender:vi.fn(),director:vi.fn()}));
vi.mock("@/lib/eatwell-mary-templates",()=>({getEatWellMetaTemplates:fixture.templates,marySenderReady:fixture.sender}));
vi.mock("@/lib/internal-team-registry",()=>({findTeamMember:fixture.director,canonicalTeamPhone:(s:string)=>s}));
import {authorizedStatusRead,getEatWellReadiness,bridgeReadiness} from "@/lib/eatwell-readiness";
import {GET as tokenGet} from "@/app/api/cron/eatwell-readiness/route";
import {GET as adminGet} from "@/app/api/admin/eatwell-readiness/route";
import {NextRequest} from "next/server";
import {createSessionToken,sessionCookieName} from "@/lib/session";
const statusToken="status-read-fixture-only-long-string-123456";
const bridgeToken="bridge-fixture-only-long-string-123456";
beforeEach(()=>{
 vi.clearAllMocks();
 vi.stubEnv("EATWELL_MARY_STATUS_READ_TOKEN",statusToken);vi.stubEnv("EATWELL_MARY_BRIDGE_SECRET",bridgeToken);vi.stubEnv("EATWELL_MARY_ENABLED","false");vi.stubEnv("SESSION_SECRET","admin-session-fixture-only");
 fixture.templates.mockResolvedValue([{kind:"owner",name:"owner",status:"APPROVED",ready:true},{kind:"manual",name:"manual",status:"PENDING",ready:false},{kind:"buyer",name:"buyer",status:"APPROVED",ready:true},{kind:"fallback",name:"fallback",status:"APPROVED",ready:true}]);
 fixture.sender.mockResolvedValue(true);fixture.director.mockResolvedValue({active:true,role:"director",phone:"260977259132"});
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json({message:"Mary book workflow is not enabled"},{status:503})));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe("read-only Eat Well readiness",()=>{
 it("keeps all statuses and distinguishes intentional authenticated pause from failure",async()=>{
  const r=await getEatWellReadiness();expect(r.approvedCount).toBe(3);expect(r.templates[1].status).toBe("PENDING");expect(r.directorReady).toBe(true);expect(r.senderReady).toBe(true);expect(r.bridge).toBe("VERIFIED_PAUSED");expect(r.ready).toBe(false);
  expect(fixture.templates).toHaveBeenCalledWith(false);
  expect(JSON.parse(String((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body))).toEqual({action:"health"});
  expect(JSON.stringify(r)).not.toContain(bridgeToken);
 });
 it("requires an admin session or separate dedicated token; bridge token cannot unlock this endpoint",async()=>{
  expect(authorizedStatusRead("Bearer "+bridgeToken)).toBe(false);expect(authorizedStatusRead("Bearer "+statusToken)).toBe(true);
  expect((await tokenGet(new Request("https://example.invalid",{headers:{Authorization:"Bearer "+bridgeToken}}))).status).toBe(401);
  expect((await adminGet(new NextRequest("https://example.invalid"))).status).toBe(401);
  expect((await tokenGet(new Request("https://example.invalid",{headers:{Authorization:"Bearer "+statusToken}}))).status).toBe(200);
  expect((await adminGet(new NextRequest("https://example.invalid",{headers:{Cookie:sessionCookieName+"="+createSessionToken()}}))).status).toBe(200);
 });
 it("marks an auth failure as unavailable for activation",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json({message:"Unauthorized"},{status:403})));expect(await bridgeReadiness()).toBe("AUTHORIZATION_FAILED");
 });
});
