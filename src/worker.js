import { encryptWebPush, vapidAuthorization } from "./webpush.js";
import { motivationDue } from "./motivation.js";

const TIKTOK_AUTH = "https://www.tiktok.com/v2/auth/authorize/";
const TIKTOK_TOKEN = "https://open.tiktokapis.com/v2/oauth/token/";
const TIKTOK_USER = "https://open.tiktokapis.com/v2/user/info/";
const TIKTOK_VIDEO = "https://open.tiktokapis.com/v2/video/list/";
const SCOPES = "user.info.basic,user.info.profile,user.info.stats,video.list";
const HEADER = { "content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff" };
function json(obj,status=200){return new Response(JSON.stringify(obj),{status,headers:HEADER});}
function redirect(url){return new Response(null,{status:302,headers:{"location":url,"cache-control":"no-store"}});}
function secureCookie(name,value,maxAge){return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+maxAge;}
function b64(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
function nonce(){const a=new Uint8Array(32);crypto.getRandomValues(a);return b64(a);}
function equal(a,b){if(typeof a!=="string"||typeof b!=="string")return false;let diff=a.length^b.length;const len=Math.max(a.length,b.length);for(let i=0;i<len;i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;}
async function signature(secret,message){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return b64(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(message))));}
function getCookie(req,name){const match=(req.headers.get("cookie")||"").split("; ").find(x=>x.startsWith(name+"="));return match?match.slice(name.length+1):"";}
async function isOwner(req,env){if(!env.DASHBOARD_PASSWORD||env.DASHBOARD_PASSWORD.length<12)return false;const parts=getCookie(req,"iky_owner").split(".");if(parts.length!==3)return false;const [expiry,randomPart,mac]=parts;if(!expiry||!randomPart||!mac||!Number.isFinite(Number(expiry))||Number(expiry)<Date.now())return false;return equal(mac,await signature(env.DASHBOARD_PASSWORD,expiry+"."+randomPart));}
function originAllowed(req){const o=req.headers.get("origin");return !o||o===new URL(req.url).origin;}
function store(env){return env.TIKTOK_STORE.get(env.TIKTOK_STORE.idFromName("personal-iky"));}
function proxy(env,path,init){return store(env).fetch("https://internal"+path,init);}
function errURL(req,message){const base=new URL("/",req.url);base.searchParams.set("tiktok_status",message);return base.toString();}
async function readBody(req){try{return await req.json();}catch{return {};}}
async function tokengrant(env,details){
  const form=new URLSearchParams({client_key:(env.TIKTOK_CLIENT_KEY||"").trim(),client_secret:(env.TIKTOK_CLIENT_SECRET||"").trim(),...details});
  const r=await fetch(TIKTOK_TOKEN,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","cache-control":"no-store"},body:form});
  let j;
  try{j=await r.json();}catch{j={error:"invalid_response"};}
  if(!r.ok||!j?.access_token){
    const allowed=new Set(["invalid_client","invalid_grant","invalid_request","invalid_scope","unauthorized_client","unsupported_grant_type","server_error","temporarily_unavailable"]);
    const code=allowed.has(j?.error)?j.error:"unknown_error";
    const logId=typeof j?.log_id==="string"?j.log_id.replace(/[^A-Za-z0-9_-]/g,"").slice(0,100):"";
    // Do not log secrets, access tokens, authorization codes, or arbitrary error descriptions.
    console.error("TikTok token exchange error",code,"HTTP",r.status,"log_id",logId);
    const err=new Error("TikTok token exchange failed");
    err.oauthCategory=code;
    err.oauthLogId=logId;
    throw err;
  }
  return j;
}
async function getUser(token){const fields="open_id,display_name,avatar_url,username,follower_count,following_count,likes_count,video_count";const r=await fetch(TIKTOK_USER+"?fields="+fields,{headers:{authorization:"Bearer "+token,"cache-control":"no-store"}});const j=await r.json();if(!r.ok||j.error?.code!=="ok"||!j.data?.user)throw Error("TikTok user info: "+(j.error?.code||r.status));return j.data.user;}
async function recentVideos(token){const fields="id,title,create_time,cover_image_url,share_url,view_count,like_count,comment_count,share_count";const r=await fetch(TIKTOK_VIDEO+"?fields="+fields,{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token},body:JSON.stringify({max_count:20})});const j=await r.json();if(!r.ok||j.error?.code!=="ok")throw Error("TikTok video list: "+(j.error?.code||r.status));return (j.data?.videos||[]).map(v=>({id:v.id,title:v.title||"",view_count:v.view_count??null,like_count:v.like_count??null,comment_count:v.comment_count??null,share_count:v.share_count??null,create_time:v.create_time??null,share_url:v.share_url||""}));}

const WORKSPACE_FIELDS={
 wcc:["id","name","category","date","standby","start","end","location","contact","request","status","nominal","paid","deadline","references","outputs","shootList","trendShots","updated_at"],
 ideas:["id","title","hook","pillar","platform","stage","notes","date","content_type","goal","shoot_date","shoot_time","post_time","brand_id","campaign","script","shots","checklist","references","caption","hashtags","published_url","folder_url","workspace_kind","deadline_checks","updated_at"],
 assets:["id","title","url","kind","updated_at"],
 brands:["id","name","contact","value","deadline","status","deliverables","notes","industry","website","social","pic","phone","email","campaign","goal","collaboration_type","compensation_type","barter","rate_card","rate_notes","dp","paid","post_date","brief_must","brief_avoid","brief_text","brief_pdf_id","brief_pdf_name","brief_pdf_size","brief_pdf_cloud","brief_pdf_date","references","files","final_links","deliverables_checklist","deadline_checks","updated_at"]
};
const WORKSPACE_NESTED={
 outputs:{id:90,label:350,quantity:"number",format:200,text:6000,duration:80,url:2000,checked:"boolean"},
 shootList:{id:90,text:1600,checked:"boolean"},
 trendShots:{id:90,object:350,shot:1600,checked:"boolean"},
 script:{id:90,type:40,delivery:2,text:6000},
 shots:{id:90,text:1600,angle:350,scriptId:90,checked:"boolean",media:"media"},
 checklist:{id:90,text:1600,checked:"boolean",phase:80,description:4000,deadline:10,media:"media"},
 deadline_checks:{id:90,text:1600,checked:"boolean"},
 deliverables_checklist:{id:90,text:1600,checked:"boolean"},
 references:{id:90,label:350,url:2000},
 files:{id:90,label:350,url:2000},
 final_links:{id:90,label:350,url:2000}
};
const REF_TYPES=new Set(["image/jpeg","image/png","image/webp","image/gif","image/heic","image/heif","video/mp4","video/quicktime","video/webm"]);
function referenceExpiry(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date||""))return 0;const n=Date.parse(date+"T00:00:00+07:00");return Number.isFinite(n)?n+3*86400000:0;}
function normalizeReferenceList(raw){return (Array.isArray(raw)?raw:[]).slice(0,5).filter(m=>m&&/^ref_[A-Za-z0-9-]{8,80}$/.test(m.id||"")&&REF_TYPES.has(m.type)&&referenceExpiry(m.deadline)).map(m=>({id:m.id,name:String(m.name||"Referensi").slice(0,180),type:m.type,size:Math.min(12*1024*1024,Math.max(0,Number(m.size)||0)),deadline:m.deadline,expires:referenceExpiry(m.deadline),storage:m.storage==="cloud"?"cloud":"local"}));}
function refExpiryKey(expires,id){return "prod-ref-exp:"+String(expires).padStart(13,"0")+":"+id;}
async function deleteProductionReference(s,id,meta){if(!meta)return;const keys=Array.from({length:meta.chunks},(_,i)=>"prod-ref-part:"+id+":"+i);keys.push("prod-ref-meta:"+id,refExpiryKey(meta.expires,id));await s.delete(keys);}
function workspaceRows(raw,kind){
 const shape=WORKSPACE_NESTED[kind],rows=Array.isArray(raw)?raw.slice(0,200):[],out=[],seen=new Set();
 for(const r of rows){
   if(!r||typeof r!=="object"||Array.isArray(r))continue;
   const id=typeof r.id==="string"?r.id.slice(0,90):"";
   if(!id||seen.has(id))continue;
   seen.add(id);const item={id};
   for(const [key,max] of Object.entries(shape)){
     if(key==="id")continue;
     if(kind==="script"&&key==="delivery")item[key]=["VO","TH"].includes(r[key])?r[key]:"";
     else if(max==="media")item[key]=normalizeReferenceList(r[key]);
     else if(max==="boolean")item[key]=r[key]===true;
     else if(max==="number")item[key]=Math.min(999,Math.max(1,Math.trunc(Number(r[key])||1)));
     else item[key]=typeof r[key]==="string"?r[key].slice(0,max):"";
   }
   out.push(item);
 }
 return out;
}
function blankWorkspace(){return {profile:{handle:"@ikyhdyat",updated_at:0},ideas:[],assets:[],brands:[],wcc:[],deleted:{ideas:{},assets:{},brands:{},wcc:{}}};}
function normalizedWorkspace(input){
 const src=input&&typeof input==="object"&&!Array.isArray(input)?input:{},out=blankWorkspace();
 if(src.profile&&typeof src.profile==="object"&&!Array.isArray(src.profile)){
   const keys=["handle","followers","views","likes","videos","updated_at"];
   for(const k of keys){const v=src.profile[k];if((typeof v==="string"||typeof v==="number")&&String(v).length<250)out.profile[k]=v;}
 }
 for(const group of ["ideas","assets","brands","wcc"]){
   const entries=Array.isArray(src[group])?src[group].slice(0,3000):[];
   const seen=new Set();
   for(const ent of entries){
     if(!ent||typeof ent!=="object"||typeof ent.id!=="string"||!ent.id||ent.id.length>96||seen.has(ent.id))continue;
     seen.add(ent.id);
     const row={id:ent.id};
     for(const field of WORKSPACE_FIELDS[group]){
       if(field==="id")continue;
       const val=ent[field];
       if(field==="updated_at"){row.updated_at=Number.isFinite(Number(val))?Math.max(0,Number(val)):0;continue;}
       if(WORKSPACE_NESTED[field]){row[field]=workspaceRows(val,field);continue;}
       if(field==="shoot_time"||field==="post_time"){row[field]=typeof val==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(val)?val:"";continue;}
       if(typeof val==="string")row[field]=val.slice(0,["notes","deliverables","caption","brief_must","brief_avoid","brief_text"].includes(field)?12000:2000);
       if(typeof val==="number"&&Number.isFinite(val))row[field]=val;
     }
     out[group].push(row);
   }
   if(src.deleted&&typeof src.deleted[group]==="object"&&src.deleted[group]){
     for(const [id,at] of Object.entries(src.deleted[group]).slice(0,5000)){
       if(id.length<=96&&Number.isFinite(Number(at)))out.deleted[group][id]=Math.max(0,Number(at));
     }
   }
 }
 return out;
}
function mergeWorkspace(base,incoming){
 const a=normalizedWorkspace(base),b=normalizedWorkspace(incoming),merged=blankWorkspace();
 merged.profile=(Number(b.profile.updated_at)||0)>=(Number(a.profile.updated_at)||0)?b.profile:a.profile;
 for(const group of ["ideas","assets","brands","wcc"]){
   const deletions={...a.deleted[group]};
   for(const [id,at] of Object.entries(b.deleted[group]))deletions[id]=Math.max(Number(deletions[id])||0,Number(at)||0);
   const rows=new Map();
   for(const row of a[group])rows.set(row.id,row);
   for(const row of b[group]){
     const prev=rows.get(row.id);
     if(!prev||(Number(row.updated_at)||0)>(Number(prev.updated_at)||0))rows.set(row.id,row);
   }
   merged[group]=[...rows.values()].filter(r=>!Object.prototype.hasOwnProperty.call(deletions,r.id)||(Number(r.updated_at)||0)>(Number(deletions[r.id])||0)).slice(0,3000);
   merged.deleted[group]=deletions;
 }
 return merged;
}


function rhScheduleTime(date,time,end=false){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||""))return NaN;
 return Date.parse(date+"T"+(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time||"")?time+":00":end?"23:59:59.999":"00:00:00")+"+07:00");
}
function rhScheduleDone(item,kind){
 const label=item.brand_id?"Collaboration":"Content",date=kind==="Shooting"?item.shoot_date:item.date;
 const saved=(item.deadline_checks||[]).find(x=>x.id===label+" · "+kind+"|"+date);
 if(kind==="Posting")return !!item.published_url||saved?.checked===true;
 return !!(item.shots?.length&&item.shots.every(x=>x.checked===true))||saved?.checked===true||rhScheduleDone(item,"Posting");
}
function rhScheduleArchived(item,kind,now=Date.now()){
 if(item.workspace_kind==="idea"&&!item.brand_id)return false;
 const shooting=kind==="Shooting";
 const at=rhScheduleTime(shooting?item.shoot_date:item.date,shooting?item.shoot_time:item.post_time,true);
 return Number.isFinite(at)&&now>at;
}
function rhArchiveEntries(item,now=Date.now()){
 return ["Shooting","Posting"].filter(kind=>rhScheduleArchived(item,kind,now));
}
function rhArchiveReason(item,now=Date.now()){
 if(item.workspace_kind==="idea"&&!item.brand_id)return "";
 const post=rhScheduleTime(item.date,item.post_time,true);
 const shoot=rhScheduleTime(item.shoot_date,item.shoot_time,true);
 // Archive a complete content record only when every scheduled phase has passed.
 if((Number.isFinite(post)&&now<=post)||(Number.isFinite(shoot)&&now<=shoot))return "";
 if(Number.isFinite(post))return rhScheduleDone(item,"Posting")?"Posting selesai":"Jadwal posting lewat";
 if(Number.isFinite(shoot))return rhScheduleDone(item,"Shooting")?"Shooting selesai":"Jadwal shooting lewat";
 return "";
}


function pushDue(workspace,now=Date.now()){
 const out=[];
 for(const item of workspace.ideas||[]){
  if(item.workspace_kind==="idea"&&!item.brand_id)continue;
  if(!item.brand_id&&item.workspace_kind!=="content"&&!item.content_type&&!item.shoot_date&&!item.script?.length)continue;
  for(const [kind,date,time] of [["Shooting",item.shoot_date,item.shoot_time],["Posting",item.date,item.post_time]]){
   if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time||"")||rhScheduleDone(item,kind))continue;
   const at=rhScheduleTime(date,time);if(!Number.isFinite(at))continue;
   const reminders=kind==="Shooting"?[[900,"15 jam"]]:[[300,"5 jam"],[10,"10 menit"]];
   for(const [minutes,interval] of reminders){
    const reminderAt=at-minutes*60000;
    if(now>=reminderAt&&now-reminderAt<Math.min(30,minutes)*60000&&now<at){
     out.push({key:item.id+"|"+kind+"|"+date+"|"+time+"|before-"+minutes,at,reminderAt,title:String(item.title||"Konten").slice(0,90),kind,time,interval});
    }
   }
  }
 }
 for(const booking of workspace.wcc||[]){
  if(!booking.id||!booking.date||booking.status==="Selesai")continue;
  const time=/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(booking.standby||"")?booking.standby:booking.start;
  if(!/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(time||""))continue;
  const at=rhScheduleTime(booking.date,time);if(!Number.isFinite(at))continue;
  for(const [minutes,interval] of [[1440,"1 hari"],[720,"12 jam"],[360,"6 jam"],[180,"3 jam"]]){
   const reminderAt=at-minutes*60000;
   if(now>=reminderAt&&now-reminderAt<30*60000&&now<at)
    out.push({key:booking.id+"|WCC|"+booking.date+"|"+time+"|before-"+minutes,at,reminderAt,title:String(booking.name||"Booking WCC").slice(0,90),kind:"WCC",time,interval});
  }
 }
 return out.sort((a,b)=>a.at-b.at);
}


const pushText=new TextEncoder();
function pushDecode(s){return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));}
function pushConcat(...parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}
function pushEndpoint(endpoint){try{const u=new URL(endpoint),h=u.hostname;return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&(h==="fcm.googleapis.com"||h==="web.push.apple.com"||h.endsWith(".push.apple.com")||h==="updates.push.services.mozilla.com"||h.endsWith(".push.services.mozilla.com")||h==="wns.windows.com"||h.endsWith(".notify.windows.com"))&&endpoint.length<3000;}catch{return false;}}
async function pushKey(storage){
 let key=await storage.get("schedule-push-vapid");if(key)return key;
 const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
 const generated={privateJwk:await crypto.subtle.exportKey("jwk",pair.privateKey),publicKey:b64(new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey)))};
 return storage.transaction(async tx=>{const old=await tx.get("schedule-push-vapid");if(old)return old;await tx.put("schedule-push-vapid",generated);return generated;});
}
async function pushHash(value){return b64(new Uint8Array(await crypto.subtle.digest("SHA-256",pushText.encode(value))));}
function pushValidSub(sub){if(!sub||typeof sub.endpoint!=="string"||!pushEndpoint(sub.endpoint))return false;try{return pushDecode(sub.keys.p256dh).length===65&&pushDecode(sub.keys.auth).length===16;}catch{return false;}}
function pushStageError(stage,error){
 const name=String(error?.name||"Error").replace(/[^A-Za-z0-9_]/g,"").slice(0,30);
 const raw=String(error?.message||"");
 let detail="";
 if(/network connection lost|fetch failed|connection reset|socket hang up/i.test(raw))detail="network_connection_lost";
 else if(/timeout|timed out|abort/i.test(raw))detail="timeout";
 else if(/not supported|not implemented|unsupported/i.test(raw))detail="unsupported_operation";
 else if(/public and private key mismatch/i.test(raw))detail="stored_key_mismatch";
 else if(/stored key has invalid length/i.test(raw))detail="stored_key_invalid_length";
 else if(/key|curve|point|signature/i.test(raw))detail="invalid_key_or_signature";
 else if(/redirect/i.test(raw))detail="unexpected_redirect";
 else if(/limit|quota|too many/i.test(raw))detail="runtime_limit";
 return {status:0,reason:stage+"_"+(detail||name)};
}
async function sendSchedulePush(key,subscription,payload,subject){
 let encrypted,authorization;
 try{encrypted=encryptWebPush(subscription,{title:payload.title,body:payload.body,tag:payload.tag});}
 catch(e){const result=pushStageError("encryption",e);console.warn("push_stage",result.reason);return result;}
 try{authorization=await vapidAuthorization(key,subscription.endpoint,subject);}
 catch(e){const result=pushStageError("vapid",e);console.warn("push_stage",result.reason);return result;}
 let response;
 try{
  response=await fetch(subscription.endpoint,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(15000),headers:{Authorization:authorization,"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",TTL:String(Math.max(60,Math.min(3600,Number(payload.ttl)||3600))),Urgency:"high"},body:new Uint8Array(encrypted)});
 }catch(e){const result=pushStageError("connection",e);console.warn("push_stage",result.reason);return result;}
 let reason="";
 if(!response.ok){
  try{const err=await response.json();const code=err.reason||err.error?.status||err.error?.code||err.code||"";if(typeof code==="string"&&/^[A-Za-z0-9_. -]{1,100}$/.test(code))reason=code;}catch{}
 }
 if(response.status>=300&&response.status<400&&!reason)reason="unexpected_redirect";
 return {status:response.status,reason};
}
function safePushResult(result){return {status:Number(result?.status)||0,reason:String(result?.reason||"").slice(0,100),at:new Date().toISOString()};}
async function runSchedulePush(storage){
 const now=Date.now(),motivation=motivationDue(now),due=pushDue(normalizedWorkspace(await storage.get("workspace")),now);
 if(!due.length&&!motivation.length)return;
 const rows=await storage.list({prefix:"schedule-push-sub:",limit:8});if(!rows.size)return;
 const key=await pushKey(storage);
 for(const [id,row] of rows){
  const sent=Object.fromEntries(Object.entries(row.sent||{}).filter(([,at])=>now-at<2*86400000));
  const attempts=Object.fromEntries(Object.entries(row.attempts||{}).filter(([,v])=>now-Number(v.at)<2*86400000));
  let invalid=false;
  const available=k=>!sent[k]&&(!attempts[k]||now-attempts[k].at>=60000);
  async function deliver(payload,keys){
   if(invalid)return;
   let result;
   try{result=await sendSchedulePush(key,row.subscription,payload,row.subject);}
   catch(e){result={status:0,reason:"transport_or_encryption_error"};console.warn("schedule_push_failed",String(e.message||e).slice(0,80));}
   if(result.status===404||result.status===410){invalid=true;await storage.delete(id);return;}
   for(const k of keys){attempts[k]={at:now,status:result.status};if(result.status>=200&&result.status<300)sent[k]=now;}
   const current=await storage.get(id);
   if(current)await storage.put(id,{...current,sent,attempts,lastDelivery:safePushResult(result)});
  }
  const pending=due.filter(d=>available(d.key)).slice(0,4);
  if(pending.length){
   const payload=pending.length===1?{title:pending[0].kind+" dalam "+pending[0].interval,body:pending[0].title+" · "+pending[0].time+" WIB",tag:"ikoy-"+await pushHash(pending[0].key)}:{title:"Pengingat "+pending.length+" jadwal konten",body:pending.map(d=>d.kind+" "+d.time+" WIB · "+d.title.slice(0,55)).join("\n"),tag:"ikoy-"+await pushHash(pending.map(d=>d.key).join("|"))};
   payload.ttl=Math.max(60,Math.floor((Math.min(...pending.map(d=>d.at))-now)/1000));
   await deliver(payload,pending.map(d=>d.key));
  }
  for(const msg of motivation){
   if(available(msg.key)&&!invalid)await deliver({title:msg.title,body:msg.body,tag:"rh-"+await pushHash(msg.key),ttl:Math.max(60,Math.floor((msg.at+3600000-now)/1000))},[msg.key]);
  }
 }
}

export class TikTokStore {
  constructor(ctx,env){this.ctx=ctx;this.env=env;this.syncing=null;}
  async fetch(req){
    const url=new URL(req.url),path=url.pathname,s=this.ctx.storage;
    try{
      if(path==="/internal/create-state"&&req.method==="POST"){const state=nonce();await s.put("oauth-state",{state,created:Date.now()});return json({state});}
      if(path==="/internal/consume-state"&&req.method==="POST"){const body=await readBody(req);const current=await s.get("oauth-state");await s.delete("oauth-state");return json({ok:!!(current&&current.created>Date.now()-10*60*1000&&equal(current.state,body.state))});}
      if(path==="/internal/link"&&req.method==="POST"){
        const body=await readBody(req);if(!body.access_token||!body.refresh_token||!body.open_id)return json({error:"missing_token"},400);
        const expected=(this.env.TIKTOK_EXPECTED_USERNAME||"ikyhdyat").replace(/^@/,"").toLowerCase();
        const user=await getUser(body.access_token);
        if(!user.username||user.username.replace(/^@/,"").toLowerCase()!==expected)return json({error:"wrong_account",message:"Akun TikTok yang diotorisasi tidak cocok dengan @"+expected},400);
        const existing=await s.get("account");
        if(existing&&existing.open_id!==body.open_id)return json({error:"different_account"},409);
        await s.put("account",{access_token:body.access_token,refresh_token:body.refresh_token,open_id:body.open_id,scope:body.scope||"",expires_at:Date.now()+(body.expires_in||7200)*1000,refresh_expires_at:Date.now()+(body.refresh_expires_in||15552000)*1000});
        try{await this.performSync();}catch(e){await s.put("last-error",{message:String(e.message||e).slice(0,130),at:new Date().toISOString()});}
        return json({ok:true});
      }
      if(path==="/internal/sync-if-stale"&&req.method==="POST"){
        const active=url.searchParams.get("active")==="1";
        if(active&&Date.now()-(this.lastActivePushCheck||0)>=2000&&!this.pushing){
          this.lastActivePushCheck=Date.now();
          this.pushing=runSchedulePush(s).catch(e=>console.error("active_push_tick_failed",String(e?.message||e))).finally(()=>{this.pushing=null;});
          this.ctx.waitUntil(this.pushing);
        }
        const account=await s.get("account");
        if(!account)return json({queued:false,reason:"not_connected"});
        const latest=await s.get("latest");
        const lastSuccess=Date.parse(latest?.synced_at||"")||0;
        const lastAttempt=Number(await s.get("last-sync-attempt")||0);
        const now=Date.now();
        const interval=active?2000:55000;
        const lastError=await s.get("last-error");
        const errorAt=Date.parse(lastError?.at||"")||0;
        const errorDelay=/429|rate_limit/i.test(lastError?.message||"")?60000:30000;
        const videoErrorAt=latest?.video_error?lastSuccess:0;
        if(this.syncing){if(active)await this.syncing;return json({queued:false,reason:"in_progress"});}
        if((!active&&now-lastSuccess<interval)||now-lastAttempt<interval||now-errorAt<errorDelay||now-videoErrorAt<(/429|rate_limit/i.test(latest?.video_error||"")?60000:30000))return json({queued:false,reason:"fresh_or_throttled"});
        this.syncing=(async()=>{
          await s.put("last-sync-attempt",now);
          try{return await this.performSync();}catch(error){
            await s.put("last-error",{message:String(error?.message||error).slice(0,140),at:new Date().toISOString()});
            return {ok:false};
          }
        })().finally(()=>{this.syncing=null;});
        if(active)await this.syncing;else this.ctx.waitUntil(this.syncing);
        return json({queued:true});
      }
      if(path==="/internal/sync"&&req.method==="POST"){
        if(this.syncing){const result=await this.syncing;return result instanceof Response?result:json(result||{ok:false},result?.ok?200:502);}
        this.syncing=this.performSync().then(res=>json(res)).catch(async e=>{await s.put("last-error",{message:String(e.message||e).slice(0,140),at:new Date().toISOString()});return json({ok:false,error:String(e.message||e).slice(0,140)},502);}).finally(()=>{this.syncing=null;});
        return await this.syncing;
      }
      if(path==="/internal/credentials-check"&&req.method==="GET"){
        const prior=await s.get("credentials-check");
        if(prior&&Date.now()-prior.checked_ms<20*60*1000)return json(prior.safe);
        if(!this.env.TIKTOK_CLIENT_KEY||!this.env.TIKTOK_CLIENT_SECRET)return json({result:"not_configured"});
        // Client credentials can be unsupported for Login Kit; this probe is diagnostic only.
        const form=new URLSearchParams({client_key:this.env.TIKTOK_CLIENT_KEY.trim(),client_secret:this.env.TIKTOK_CLIENT_SECRET.trim(),grant_type:"client_credentials"});
        let safe={result:"inconclusive"};
        try{
          const response=await fetch(TIKTOK_TOKEN,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:form});
          const obj=await response.json();
          if(response.ok&&obj?.access_token)safe={result:"credentials_accepted"};
          else if(obj?.error==="invalid_client")safe={result:"invalid_client"};
          else if(obj?.error==="unauthorized_client")safe={result:"credentials_recognized_grant_unavailable"};
          else safe={result:"inconclusive",error:["invalid_request","temporarily_unavailable","server_error"].includes(obj?.error)?obj.error:"unknown"};
        }catch(e){safe={result:"inconclusive",error:"network_error"};}
        await s.put("credentials-check",{checked_ms:Date.now(),safe});
        return json(safe);
      }
      if(path==="/internal/last-oauth-error"&&req.method==="GET"){
        return json(await s.get("last-oauth-error")||{result:"no_recorded_failure"});
      }
      if(path==="/internal/record-oauth-error"&&req.method==="POST"){
        const body=await readBody(req);
        const allowed=["invalid_client","invalid_grant","invalid_request","invalid_scope","unauthorized_client","unsupported_grant_type","server_error","temporarily_unavailable","unknown_error","internal_error"];
        const category=allowed.includes(body.category)?body.category:"internal_error";
        await s.put("last-oauth-error",{category,at:new Date().toISOString()});
        return json({ok:true});
      }
      if(path==="/internal/sync-diagnostics"&&req.method==="GET"){
        const acct=await s.get("account"),latest=await s.get("latest"),lastError=await s.get("last-error");
        const scopes=new Set((acct?.scope||"").split(",").map(x=>x.trim()).filter(Boolean));
        const videoCode=String(latest?.video_error||"").match(/^TikTok video list: ([a-z0-9_]+)/i);
        return json({
          connected:!!acct,
          stats_scope_granted:scopes.has("user.info.stats"),
          video_scope_granted:scopes.has("video.list"),
          snapshot_available:!!latest,
          all_metrics_zero:!!latest&&latest.followers===0&&latest.likes===0&&latest.video_count===0,
          video_api_status:latest?.video_error?(videoCode?videoCode[1]:"failed"):latest?(latest.recent_video_count===0?"no_videos":"ok"):"not_checked",
          sync_error_present:!!lastError
        });
      }
      if(path==="/internal/cleanup-production-references"&&req.method==="POST"){
        const rows=await s.list({start:"prod-ref-exp:",end:"prod-ref-exp:"+String(Date.now()).padStart(13,"0")+"~",limit:100});
        for(const [key,id] of rows){const meta=await s.get("prod-ref-meta:"+id);if(meta&&meta.expires<=Date.now())await deleteProductionReference(s,id,meta);else await s.delete(key);}
        return json({ok:true,processed:rows.size});
      }
      if(path.startsWith("/internal/production-reference/")){
        const id=path.slice("/internal/production-reference/".length);
        if(!/^ref_[A-Za-z0-9-]{8,80}$/.test(id))return json({error:"invalid_reference_id"},400);
        const meta=await s.get("prod-ref-meta:"+id);
        if(req.method==="DELETE"){await deleteProductionReference(s,id,meta);return json({ok:true});}
        if(req.method==="PUT"){
          if(meta)return json({error:"reference_exists"},409);
          const type=(req.headers.get("content-type")||"").split(";")[0],deadline=url.searchParams.get("deadline"),expires=referenceExpiry(deadline);
          if(!REF_TYPES.has(type)||!expires||expires<=Date.now())return json({error:"invalid_type_or_deadline"},400);
          const max=(type.startsWith("video/")?12:5)*1024*1024;
          if(Number(req.headers.get("content-length")||0)>max)return json({error:"reference_too_large"},413);
          const bytes=new Uint8Array(await req.arrayBuffer());if(!bytes.length||bytes.length>max)return json({error:"reference_too_large"},413);
          const chunkSize=700000,chunks=Math.ceil(bytes.length/chunkSize);
          const record={type,expires,deadline,chunks,size:bytes.length};
          await s.put({["prod-ref-meta:"+id]:record,[refExpiryKey(expires,id)]:id});
          try{for(let i=0;i<chunks;i++)await s.put("prod-ref-part:"+id+":"+i,bytes.slice(i*chunkSize,(i+1)*chunkSize).buffer);}
          catch(error){await deleteProductionReference(s,id,record);throw error;}
          return json({ok:true,expires});
        }
        if(req.method==="GET"){
          if(!meta)return json({error:"reference_not_found"},404);
          if(meta.expires<=Date.now()){await deleteProductionReference(s,id,meta);return json({error:"reference_expired"},410);}
          const bytes=new Uint8Array(meta.size);let offset=0;
          for(let i=0;i<meta.chunks;i++){const part=await s.get("prod-ref-part:"+id+":"+i);if(!part)return json({error:"reference_incomplete"},503);const v=new Uint8Array(part);bytes.set(v,offset);offset+=v.length;}
          if(offset!==meta.size)return json({error:"reference_incomplete"},503);
          return new Response(bytes,{headers:{"content-type":meta.type,"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
        }
      }
      if(path.startsWith("/internal/collaboration-pdf/")){
        const pdfId=decodeURIComponent(path.slice("/internal/collaboration-pdf/".length));
        if(!/^[A-Za-z0-9_-]{8,96}$/.test(pdfId))return json({error:"invalid_file_id"},400);
        const key="collab-pdf:"+pdfId+":",meta=await s.get(key+"meta"),chunkSize=700000,maxSize=8*1024*1024;
        if(req.method==="PUT"){
          const claimed=Number(req.headers.get("content-length")||0);
          if(claimed>maxSize)return json({error:"pdf_too_large",max_bytes:maxSize},413);
          const data=new Uint8Array(await req.arrayBuffer());
          if(data.byteLength>maxSize)return json({error:"pdf_too_large",max_bytes:maxSize},413);
          if(data.byteLength<8||String.fromCharCode(...data.subarray(0,5))!=="%PDF-")return json({error:"file_not_pdf"},415);
          const numChunks=Math.ceil(data.byteLength/chunkSize);
          for(let i=0;i<numChunks;i++){
            const slice=data.slice(i*chunkSize,(i+1)*chunkSize);
            await s.put(key+"part:"+i,slice.buffer);
          }
          if(meta&&meta.chunks>numChunks)for(let i=numChunks;i<meta.chunks;i++)await s.delete(key+"part:"+i);
          await s.put(key+"meta",{size:data.byteLength,chunks:numChunks,uploaded_at:Date.now()});
          return json({ok:true,file_id:pdfId,size:data.byteLength});
        }
        if(req.method==="GET"){
          if(!meta)return json({error:"pdf_not_found"},404);
          const bytes=new Uint8Array(meta.size);let offset=0;
          for(let i=0;i<meta.chunks;i++){
            const raw=await s.get(key+"part:"+i);
            if(!raw)return json({error:"pdf_incomplete"},503);
            const part=raw instanceof ArrayBuffer?new Uint8Array(raw):new Uint8Array(raw);
            bytes.set(part,offset);offset+=part.byteLength;
          }
          if(offset!==meta.size)return json({error:"pdf_incomplete"},503);
          return new Response(bytes,{headers:{"content-type":"application/pdf","content-disposition":"inline","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
        }
        if(req.method==="DELETE"){
          if(meta){for(let i=0;i<meta.chunks;i++)await s.delete(key+"part:"+i);await s.delete(key+"meta");}
          return json({ok:true});
        }
      }
      if(path==="/internal/push/key"&&req.method==="GET"){const key=await pushKey(s);return json({ok:true,publicKey:key.publicKey});}
      if(path==="/internal/push/subscription"&&req.method==="POST"){
        const body=await readBody(req),sub=body.subscription;if(!pushValidSub(sub))return json({error:"invalid_push_subscription"},400);
        let subject;try{subject=new URL(body.origin).origin;if(!subject.startsWith("https://"))throw Error();}catch{return json({error:"invalid_origin"},400);}
        const id="schedule-push-sub:"+await pushHash(sub.endpoint),old=await s.get(id);
        if(!old&&(await s.list({prefix:"schedule-push-sub:",limit:8})).size>=8)return json({error:"device_limit",message:"Maksimal 8 perangkat."},409);
        await s.put(id,{subscription:{endpoint:sub.endpoint,keys:{p256dh:sub.keys.p256dh,auth:sub.keys.auth}},subject,sent:old?.sent||{},attempts:old?.attempts||{},lastDelivery:old?.lastDelivery||null,lastTestAt:old?.lastTestAt||0});return json({ok:true});
      }
      if(path==="/internal/push/subscription"&&req.method==="DELETE"){const body=await readBody(req);if(typeof body.endpoint==="string")await s.delete("schedule-push-sub:"+await pushHash(body.endpoint));return json({ok:true});}
      if(path==="/internal/push/test"&&req.method==="POST"){
        const body=await readBody(req);
        if(typeof body.endpoint!=="string"||!pushEndpoint(body.endpoint))return json({error:"invalid_push_subscription"},400);
        const id="schedule-push-sub:"+await pushHash(body.endpoint),row=await s.get(id);
        if(!row)return json({error:"subscription_missing",message:"Perangkat belum terdaftar di Cloudflare. Aktifkan notifikasi kembali."},409);
        if(Date.now()-Number(row.lastTestAt||0)<15000)return json({error:"test_throttled",message:"Tunggu 15 detik sebelum mencoba tes lagi."},429);
        await s.put(id,{...row,lastTestAt:Date.now()});
        let result;
        try{result=await sendSchedulePush(await pushKey(s),row.subscription,{title:"Notification Test",body:"Notifikasi tes Rizky Hidayat dari Cloudflare.",tag:"rh-test-"+Date.now(),ttl:300},row.subject);}
        catch(e){console.warn("push_test_failed",String(e.message||e).slice(0,100));result={status:0,reason:"transport_or_encryption_error"};}
        if(result.status===404||result.status===410)await s.delete(id);
        const current=await s.get(id);if(current)await s.put(id,{...current,lastDelivery:safePushResult(result)});
        return json({ok:true,accepted:result.status>=200&&result.status<300,status:result.status,reason:result.reason||"",expired:[404,410].includes(result.status)});
      }
      if(path==="/internal/push/tick"&&req.method==="POST"){if(!this.pushing)this.pushing=runSchedulePush(s).finally(()=>this.pushing=null);await this.pushing;return json({ok:true});}
      if(path==="/internal/workspace"&&req.method==="GET"){
        const savedAt=await s.get("workspace-saved-at")||null;
        if(savedAt&&url.searchParams.get("since")===savedAt)return json({ok:true,unchanged:true,saved_at:savedAt});
        const stored=await s.get("workspace");
        return json({ok:true,workspace:normalizedWorkspace(stored),saved_at:savedAt});
      }
      if(path==="/internal/workspace"&&req.method==="PUT"){
        const len=Number(req.headers.get("content-length")||0);
        if(len>900000)return json({error:"workspace_too_large"},413);
        const raw=await req.text();
        if(raw.length>900000)return json({error:"workspace_too_large"},413);
        let parsed;
        try{parsed=JSON.parse(raw);}catch{return json({error:"invalid_json"},400);}
        return await s.transaction(async tx=>{
          const merged=mergeWorkspace(await tx.get("workspace"),parsed?.workspace);
          const serialized=JSON.stringify(merged);
          if(serialized.length>900000)return json({error:"workspace_too_large"},413);
          const prior=Date.parse(await tx.get("workspace-saved-at")||"")||0;
          const savedAt=new Date(Math.max(Date.now(),prior+1)).toISOString();
          await tx.put("workspace",merged);
          await tx.put("workspace-saved-at",savedAt);
          return json({ok:true,workspace:merged,saved_at:savedAt});
        });
      }
      if(path==="/internal/status"){
        const acct=await s.get("account"),latest=await s.get("latest"),history=await s.get("history")||[],lastError=await s.get("last-error");
        return json({connected:!!acct,scope:acct?.scope||"",latest:latest||null,history,lastError:lastError||null,account:"@"+(this.env.TIKTOK_EXPECTED_USERNAME||"ikyhdyat").replace(/^@/,"")});
      }
      if(path==="/internal/disconnect"&&req.method==="POST"){await s.delete("account");await s.delete("latest");await s.delete("history");await s.delete("last-error");return json({ok:true});}
      return json({error:"not_found"},404);
    }catch(e){return json({error:String(e.message||e).slice(0,150)},500);}
  }
  async performSync(){
    const s=this.ctx.storage;let account=await s.get("account");if(!account)throw Error("TikTok belum dihubungkan melalui OAuth");
    if(Date.now()>account.expires_at-20*60*1000){
      if(Date.now()>account.refresh_expires_at)throw Error("Refresh token kedaluwarsa; otorisasi ulang diperlukan");
      const fresh=await tokengrant(this.env,{grant_type:"refresh_token",refresh_token:account.refresh_token});
      account={...account,access_token:fresh.access_token,refresh_token:fresh.refresh_token||account.refresh_token,expires_at:Date.now()+(fresh.expires_in||7200)*1000,refresh_expires_at:Date.now()+(fresh.refresh_expires_in||15552000)*1000,scope:fresh.scope||account.scope};
      await s.put("account",account);
    }
    const user=await getUser(account.access_token);
    const expected=(this.env.TIKTOK_EXPECTED_USERNAME||"ikyhdyat").replace(/^@/,"").toLowerCase();
    if(!user.username||user.username.toLowerCase()!==expected)throw Error("Username TikTok tidak cocok");
    let videos=[],videoError=null;
    try{videos=await recentVideos(account.access_token);}catch(e){videoError=String(e.message||e).slice(0,110);}
    const previous=await s.get("latest");
    if(!videoError&&Array.isArray(previous?.videos)&&!previous.video_error){
      const prior=new Map(previous.videos.map(v=>[v.id,v.view_count]));
      videos=videos.map(v=>({...v,growth_views:Number.isFinite(v.view_count)&&Number.isFinite(prior.get(v.id))&&v.view_count>=prior.get(v.id)?v.view_count-prior.get(v.id):null}));
    }
    const snapshot={synced_at:new Date().toISOString(),username:user.username,display_name:user.display_name||"",avatar_url:user.avatar_url||"",followers:user.follower_count??null,following:user.following_count??null,likes:user.likes_count??null,video_count:user.video_count??null,recent_views:videos.reduce((sum,v)=>sum+(Number(v.view_count)||0),0),recent_video_count:videos.length,videos,video_error:videoError,source:"tiktok_official_api"};
    if(snapshot.followers===null)throw Error("TikTok tidak memberi akses user.info.stats; periksa persetujuan scope");
    await s.put("latest",snapshot);
    const hist=await s.get("history")||[];
    if(!hist.length||Date.now()-Date.parse(hist[hist.length-1].at)>=60000){
      hist.push({at:snapshot.synced_at,followers:snapshot.followers,likes:snapshot.likes,video_count:snapshot.video_count,recent_views:videos.length?snapshot.recent_views:null});
      const cutoff=Date.now()-180*24*3600*1000;await s.put("history",hist.filter(x=>new Date(x.at).getTime()>cutoff).slice(-740));
    }
    await s.delete("last-error");
    return {ok:true,synced_at:snapshot.synced_at};
  }
}
export default {
  async fetch(req,env,ctx){
    const url=new URL(req.url),path=url.pathname;
    if(!path.startsWith("/api/")){
      const asset=await env.ASSETS.fetch(req);
      if(req.method!=="GET"||!(path==="/"||path.endsWith(".html")))return asset;
      const headers=new Headers(asset.headers);
      headers.set("cache-control","no-store, no-cache, must-revalidate");
      headers.set("pragma","no-cache");
      return new Response(asset.body,{status:asset.status,headers});
    }
    if(req.method==="OPTIONS")return new Response(null,{status:405});
    if(path==="/api/tiktok/callback"&&req.method==="GET"){
      const state=url.searchParams.get("state"),code=url.searchParams.get("code");
      if(!state||!equal(state,getCookie(req,"iky_oauth")))return redirect(errURL(req,"invalid_oauth_session"));
      const v=await proxy(env,"/internal/consume-state",{method:"POST",body:JSON.stringify({state})});
      const ver=await v.json();if(!ver.ok)return redirect(errURL(req,"state_expired"));
      if(url.searchParams.get("error"))return redirect(errURL(req,"authorization_denied"));
      if(!code)return redirect(errURL(req,"no_code"));
      if(!env.TIKTOK_CLIENT_KEY||!env.TIKTOK_CLIENT_SECRET)return redirect(errURL(req,"missing_tiktok_keys"));
      try{
        const callback=(env.TIKTOK_REDIRECT_URI||new URL("/api/tiktok/callback",url.origin).href);
        const token=await tokengrant(env,{grant_type:"authorization_code",code,redirect_uri:callback});
        const v=await proxy(env,"/internal/link",{method:"POST",body:JSON.stringify(token)});
        const result=await v.json();
        if(!v.ok||!result.ok)return redirect(errURL(req,result.error||"link_failed"));
        // Only an authorized TikTok account with the exact expected username can reach this point.
        const expiry=String(Date.now()+7*24*60*60*1000),sessionNonce=nonce();
        const mac=await signature(env.DASHBOARD_PASSWORD,expiry+"."+sessionNonce);
        const res=redirect(errURL(req,"connected"));
        res.headers.append("set-cookie",secureCookie("iky_owner",expiry+"."+sessionNonce+"."+mac,7*24*60*60));
        res.headers.append("set-cookie",secureCookie("iky_oauth","",0));
        res.headers.append("set-cookie",secureCookie("iky_retry","",0));
        return res;
      }catch(e){
        console.error("TikTok OAuth callback failed",e?.oauthCategory||"internal_error",e?.oauthLogId||"");
        try{await proxy(env,"/internal/record-oauth-error",{method:"POST",body:JSON.stringify({category:e?.oauthCategory||"internal_error"})});}catch(_){}
        // Authorization codes are one-use and may expire. Retry only once with a fresh code.
        if(e?.oauthCategory==="invalid_grant"&&getCookie(req,"iky_retry")!=="1"){
          try{
            const retryStateResponse=await proxy(env,"/internal/create-state",{method:"POST"});
            const retryState=await retryStateResponse.json();
            if(retryState.state){
              const redirectUri=env.TIKTOK_REDIRECT_URI||new URL("/api/tiktok/callback",url.origin).href;
              const authorization=new URL(TIKTOK_AUTH);
              for(const [k,v] of Object.entries({client_key:env.TIKTOK_CLIENT_KEY.trim(),scope:SCOPES,response_type:"code",redirect_uri:redirectUri,state:retryState.state}))authorization.searchParams.set(k,v);
              const retry=redirect(authorization.href);
              retry.headers.append("set-cookie",secureCookie("iky_oauth",retryState.state,600));
              retry.headers.append("set-cookie",secureCookie("iky_retry","1",600));
              return retry;
            }
          }catch(retryError){console.error("TikTok fresh authorization attempt failed");}
        }
        const target=new URL(errURL(req,"token_exchange_failed"));
        if(e?.oauthCategory)target.searchParams.set("oauth_error",e.oauthCategory);
        if(e?.oauthLogId)target.searchParams.set("oauth_log_id",e.oauthLogId);
        return redirect(target.href);
      }
    }
    if(!originAllowed(req))return json({error:"invalid_origin"},403);
    if(path==="/api/tiktok/config"&&req.method==="GET"){
      return json({oauth_diagnostics:"minute-sync-v9",mode:env.TIKTOK_MODE==="production"?"production":"sandbox",app_configured:!!(env.TIKTOK_CLIENT_KEY&&env.TIKTOK_CLIENT_SECRET),session_configured:!!(env.DASHBOARD_PASSWORD&&env.DASHBOARD_PASSWORD.length>=12),redirect_uri:env.TIKTOK_REDIRECT_URI||new URL("/api/tiktok/callback",url.origin).href,expected_account:"@"+(env.TIKTOK_EXPECTED_USERNAME||"ikyhdyat").replace(/^@/,"")});
    }
    if(path==="/api/tiktok/health"&&req.method==="GET"){
      const [a,b,c]=await Promise.all([
        proxy(env,"/internal/credentials-check"),
        proxy(env,"/internal/last-oauth-error"),
        proxy(env,"/internal/sync-diagnostics")
      ]);
      const credentials=await a.json();
      const last_oauth_error=await b.json();
      const sync_diagnostics=await c.json();
      return json({credentials,last_oauth_error,sync_diagnostics,mode:env.TIKTOK_MODE==="production"?"production":"sandbox"});
    }
    // TikTok OAuth itself authenticates the owner. No separate password prompt.
    if(path==="/api/tiktok/connect"&&req.method==="POST"){
      if(!env.TIKTOK_CLIENT_KEY||!env.TIKTOK_CLIENT_SECRET)return json({error:"tiktok_app_not_configured"},503);
      if(!env.DASHBOARD_PASSWORD||env.DASHBOARD_PASSWORD.length<12)return json({error:"session_secret_not_configured"},503);
      const r=await proxy(env,"/internal/create-state",{method:"POST"});const j=await r.json();
      if(!j.state)return json({error:"state_failed"},502);
      const callback=env.TIKTOK_REDIRECT_URI||new URL("/api/tiktok/callback",url.origin).href;
      const target=new URL(TIKTOK_AUTH);
      for(const [k,v] of Object.entries({client_key:env.TIKTOK_CLIENT_KEY.trim(),scope:SCOPES,response_type:"code",redirect_uri:callback,state:j.state}))target.searchParams.set(k,v);
      const response=json({authorize_url:target.href});
      response.headers.append("set-cookie",secureCookie("iky_oauth",j.state,600));
      response.headers.append("set-cookie",secureCookie("iky_retry","",0));
      return response;
    }
    // Read-only TikTok profile snapshots are shared across the owner's devices.
    // Never expose the account's access/refresh tokens, raw video list or internal errors.
    if(path==="/api/tiktok/status"&&req.method==="GET"){
      const owner=await isOwner(req,env);
      if(owner)await proxy(env,"/internal/sync-if-stale?active=1",{method:"POST"}).catch(e=>console.error("active_sync_request_failed",String(e?.message||e)));
      const r=await proxy(env,"/internal/status");
      if(!r.ok)return json({error:"status_unavailable"},502);
      const data=await r.json();
      const lastSync=Date.parse(data.latest?.synced_at||"")||0;
      if(!owner&&data.connected&&Date.now()-lastSync>=55000){
        ctx.waitUntil(proxy(env,"/internal/sync-if-stale",{method:"POST"}).catch(e=>console.error("stale_sync_request_failed",String(e?.message||e))));
      }
      if(owner)return json({...data,owner_session:true,read_only:false});
      const raw=data.latest;
      const publicLatest=raw?{
        synced_at:raw.synced_at||null,
        username:raw.username||"",
        display_name:raw.display_name||"",
        avatar_url:raw.avatar_url||"",
        followers:raw.followers??null,
        likes:raw.likes??null,
        video_count:raw.video_count??null,
        recent_views:raw.recent_views??null,
        recent_video_count:raw.recent_video_count??0
      }:null;
      const history=Array.isArray(data.history)?data.history.slice(-180).map(h=>({
        at:h.at,followers:h.followers??null,likes:h.likes??null,
        video_count:h.video_count??null,recent_views:h.recent_views??null
      })):[];
      return json({
        connected:!!data.connected,
        owner_session:false,
        read_only:true,
        account:data.account||"",
        scope:"",
        latest:publicLatest,
        history
      });
    }
    if(path.startsWith("/api/production-reference/")&&["GET","PUT","DELETE"].includes(req.method)){
      if(!await isOwner(req,env))return json({error:"owner_authorization_required"},401);
      if(req.method!=="GET"&&!originAllowed(req))return json({error:"invalid_origin"},403);
      const id=path.slice("/api/production-reference/".length);
      if(!/^ref_[A-Za-z0-9-]{8,80}$/.test(id))return json({error:"invalid_reference_id"},400);
      const type=(req.headers.get("content-type")||"").split(";")[0];
      if(req.method==="PUT"&&(!REF_TYPES.has(type)||Number(req.headers.get("content-length")||0)>(type.startsWith("video/")?12:5)*1024*1024))return json({error:"invalid_type_or_size"},413);
      const r=await proxy(env,"/internal/production-reference/"+id+url.search,{method:req.method,...(req.method==="PUT"?{headers:{"content-type":type},body:req.body}:{})});
      return new Response(r.body,{status:r.status,headers:r.headers});
    }
    if(path.startsWith("/api/collaboration-pdf/")&&["GET","PUT","DELETE"].includes(req.method)){
      if(!await isOwner(req,env))return json({error:"owner_authorization_required"},401);
      const pdfId=path.slice("/api/collaboration-pdf/".length);
      if(!/^[A-Za-z0-9_-]{8,96}$/.test(pdfId))return json({error:"invalid_file_id"},400);
      const upstream=await proxy(env,"/internal/collaboration-pdf/"+pdfId,{
        method:req.method,
        ...(req.method==="PUT"?{headers:{"content-type":"application/pdf"},body:await req.arrayBuffer()}:{})
      });
      return new Response(upstream.body,{status:upstream.status,headers:upstream.headers});
    }
    if((path==="/api/push/key"&&req.method==="GET")||(path==="/api/push/subscription"&&["POST","DELETE"].includes(req.method))||(path==="/api/push/test"&&req.method==="POST")){
      if(!await isOwner(req,env)||!originAllowed(req))return json({error:"owner_authorization_required"},401);
      let body;if(req.method!=="GET"){if(Number(req.headers.get("content-length")||0)>12000)return json({error:"request_too_large"},413);const raw=await req.text();if(raw.length>12000)return json({error:"request_too_large"},413);try{body={...JSON.parse(raw),origin:url.origin};}catch{return json({error:"invalid_json"},400);}}
      const r=await proxy(env,path.replace("/api/","/internal/"),{method:req.method,headers:{"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});return new Response(r.body,{status:r.status,headers:HEADER});
    }
    if(path==="/api/workspace"&&["GET","PUT"].includes(req.method)){
      if(!await isOwner(req,env))return json({error:"owner_authorization_required"},401);
      const since=url.searchParams.get("since");
      const r=await proxy(env,"/internal/workspace"+(req.method==="GET"&&since?"?since="+encodeURIComponent(since):""),{
        method:req.method,
        headers:{"content-type":"application/json"},
        ...(req.method==="PUT"?{body:await req.text()}:{})
      });
      return new Response(r.body,{status:r.status,headers:HEADER});
    }
    if(!await isOwner(req,env))return json({error:"owner_authorization_required"},401);
    if(path==="/api/tiktok/sync"&&req.method==="POST"){const r=await proxy(env,"/internal/sync",{method:"POST"});return new Response(r.body,{status:r.status,headers:HEADER});}
    if(path==="/api/tiktok/disconnect"&&req.method==="POST"){const r=await proxy(env,"/internal/disconnect",{method:"POST"});return new Response(r.body,{status:r.status,headers:HEADER});}
    return json({error:"not_found"},404);
  },
  async scheduled(event,env,ctx){
    ctx.waitUntil(proxy(env,"/internal/push/tick",{method:"POST"}).catch(e=>console.error("schedule_push_tick_failed",String(e))));
    ctx.waitUntil(proxy(env,"/internal/cleanup-production-references",{method:"POST"}).catch(e=>console.error("reference_cleanup_failed",String(e))));
    if(!env.TIKTOK_CLIENT_KEY||!env.TIKTOK_CLIENT_SECRET)return;
    ctx.waitUntil(proxy(env,"/internal/sync-if-stale",{method:"POST"}).catch(e=>console.error("scheduled_sync_failed",String(e))));
  }
};