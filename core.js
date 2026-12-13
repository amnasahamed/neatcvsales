export const defaults={
 business:'NeatCV',mode:'built-in',stages:['Enquiry','Quoted','Paid','Draft','Delivered','Lost'],
 closed:['Paid','Draft','Delivered','Lost'],fields:[],holidays:[],leave:{},reportHour:22,
 weights:{clarity:20,discovery:20,accuracy:20,objections:20,closing:20},
 threshold:70,budget:5000,perMillion:0,delay:60
}
export const day=86400000
export const config=async db=>({...defaults,...JSON.parse((await db.one('SELECT data FROM config')).data)})
export function check(ok,msg='Invalid input',status=400){if(!ok)throw Response.json({error:msg},{status})}
// Bounded input helpers: every free-text field has a hard length cap and a type check.
export function text(v,max,label='Text',required=false){
 if(v==null)v=''
 check(typeof v==='string'||typeof v==='number',label+' is invalid')
 v=String(v).trim()
 check(v.length<=max,label+' is too long (max '+max+' characters)')
 check(!required||v,label+' is required')
 return v
}
export const isDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+'T00:00:00Z'))
export const maxAmount=10000000
export async function readJson(req,max=65536){
 check(+(req.headers.get('content-length')||0)<=max,'Request is too large',413)
 const raw=await req.text()
 check(raw.length<=max,'Request is too large',413)
 try{return {raw,body:JSON.parse(raw)}}catch{check(false,'Request body must be JSON')}
}
export const ctx=e=>{
 const q=(sql,...args)=>e.DB.prepare(sql).bind(...args)
 return {q,all:async(...a)=>(await q(...a).all()).results,one:(...a)=>q(...a).first(),run:(...a)=>q(...a).run()}
}
export const phone=s=>{let p=String(s||'').replace(/\D/g,'');return p.length===10?'91'+p:p}
export const valid=p=>/^[1-9]\d{9,14}$/.test(p)
export const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('')
export const bytes=s=>new TextEncoder().encode(s)
export const hash=async s=>hex(await crypto.subtle.digest('SHA-256',bytes(s)))
export const adminActions=['line','pause','settings','invite','revoke','invitePin','resetPin','ownerPin','retry','config']
export const permissions=['lead','task','correct','complete','feedback','export']
export async function identify(req,e,db,session){
 const key=(req.headers.get('authorization')||'').match(/^Bearer (.{24,})$/)?.[1]
 check(key||session,'Sign in to your workspace',401)
 const now=Date.now()
 const ip=req.headers.get('cf-connecting-ip')||'local'
 const bucket=await hash(ip+':'+Math.floor(now/60000))
 const limit=await db.one('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET n=n+1 RETURNING n',bucket,now+60000)
 check(limit.n<=240,'Too many requests',429)
 if(session&&!key)return {...session,actor:session.role==='staff'?session.line:'admin',permissions:JSON.parse(session.permissions)}
 if(key===e.ADMIN_KEY)return {role:'admin',name:'Owner',actor:'admin',permissions}
 for(let i=1;i<=5;i++)if(key===e['STAFF_'+i])return {role:'staff',actor:i,name:'line '+i,permissions:['lead','complete']}
 const a=await db.one('SELECT * FROM people WHERE digest=? AND revoked=0 AND expires>?',await hash(key),now)
 check(a,'Invalid or expired key',401)
 return {...a,actor:a.role==='staff'?a.line:'admin',permissions:JSON.parse(a.permissions)}
}
export async function accounts(b,db,audit,e){
 const label=b.action==='revoke'?'':text(b.name,100,'Name',true)
 if(b.action==='revoke'){
  check(Number.isSafeInteger(+b.id),'Invalid account')
  check(!await db.one("SELECT 1 FROM pin_accounts WHERE username='owner' AND person=?",+b.id),'Reset the owner PIN instead',409)
  await e.DB.batch([db.q('UPDATE people SET revoked=1 WHERE id=?',+b.id),db.q('DELETE FROM browser_sessions WHERE person=?',+b.id),audit('revoke',b.id)])
  return Response.json({ok:true})
 }
 const secret=crypto.randomUUID()+crypto.randomUUID(),n=Number(b.duration)
 const rights=(b.permissions||'').split(',').filter(x=>permissions.includes(x))
 check(label&&['staff','manager','integration'].includes(b.role)&&Number.isInteger(n)&&n>=1&&n<=365)
 check(b.role!=='staff'||[1,2,3,4,5].includes(+b.line))
 await e.DB.batch([db.q('INSERT INTO people(name,role,line,permissions,digest,expires) VALUES(?,?,?,?,?,?)',label,b.role,b.role==='staff'?+b.line:null,JSON.stringify(rights),await hash(secret),Date.now()+n*day),audit('invite',label)])
 return Response.json({credential:secret})
}
export async function operations(db){
 return {
  users:await db.all('SELECT p.id,p.name,p.role,p.line,p.permissions,p.expires,p.revoked,a.username FROM people p LEFT JOIN pin_accounts a ON a.person=p.id ORDER BY p.id DESC'),
  events:await db.all('SELECT * FROM audit ORDER BY rowid DESC LIMIT 80'),
  versions:await db.all('SELECT * FROM policies ORDER BY id DESC LIMIT 20'),
  reviews:await db.all('SELECT * FROM reviews ORDER BY id DESC LIMIT 40'),
  usage:await db.all("SELECT line,kind,count(*) calls,sum(ok) success,sum(tokens) tokens,sum(cost) cost FROM usage WHERE at>=? GROUP BY line,kind",month()),
  issues:await db.all(`SELECT 'capture' kind,id,line,attempts,error FROM inbox WHERE error IS NOT NULL UNION ALL SELECT 'delivery',id,0,attempts,error FROM outbox WHERE sent IS NULL AND error IS NOT NULL UNION ALL SELECT 'media',mid,line,tries,'Download or transcript unavailable' FROM messages WHERE tries>=4 UNION ALL SELECT 'review',phone,line,attempts,'Analysis failed' FROM jobs WHERE attempts>=4 LIMIT 100`),
  queued:await db.one('SELECT (SELECT count(*) FROM inbox) incoming,(SELECT count(*) FROM outbox WHERE sent IS NULL) outgoing')
 }
}
export function month(){let t=new Date(Date.now()+19800000);return Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),1)-19800000}
export async function deliver(e,db){
 if(!e.WEBHOOK_URL?.startsWith('https://')||!e.SIGNING_KEY)return
 const key=await crypto.subtle.importKey('raw',bytes(e.SIGNING_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 for(const x of await db.all('SELECT * FROM outbox WHERE sent IS NULL AND attempts<6 AND next<=? ORDER BY at LIMIT 12',Date.now())){
  const t=Date.now(),body=JSON.stringify({event:x.id,type:x.kind,resource:x.resource,created:x.at})
  const signature=hex(await crypto.subtle.sign('HMAC',key,bytes(t+'.'+body)))
  try{
   const r=await fetch(e.WEBHOOK_URL,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Time':String(t),'X-Signature':signature},body,signal:AbortSignal.timeout(7000)})
   if(!r.ok)throw Error()
   await db.run('UPDATE outbox SET sent=?,error=NULL WHERE id=?',t,x.id)
  }catch{await db.run("UPDATE outbox SET attempts=attempts+1,next=?,error='Destination unavailable' WHERE id=?",t+60000*2**x.attempts,x.id)}
 }
}
export async function external(req,u,e,db,a,audit){
 check(a.role==='integration'||a.role==='admin','Integration credentials required',403)
 const resource=u.pathname.slice(4),p=u.searchParams
 const tables={contacts:'(SELECT min(id) id,phone,count(*) opportunities FROM leads GROUP BY phone)',leads:'leads',messages:'(SELECT rowid id,line,mid,phone,body,kind,outgoing,at FROM messages)',conversations:'(SELECT min(rowid) id,line,phone,max(at) latest FROM messages GROUP BY line,phone)',assessments:'reports',tasks:'tasks',employees:'(SELECT id,name,active FROM lines)',reports:`(SELECT min(id) id,line,date(at/1000,'unixepoch','+330 minutes') date_ist,count(*) assessed FROM reports GROUP BY line,date_ist)`}
 check(Object.hasOwn(tables,resource),'Unknown resource',404)
 if(req.method==='GET'){
  check(a.permissions.includes('export'),'Read permission required',403)
  const cursor=Number(p.get('after')||0),limit=Math.min(100,Math.max(1,Number(p.get('limit')||50)))
  check(Number.isSafeInteger(cursor)&&Number.isInteger(limit))
  await audit('export',resource).run()
  const rows=await db.all('SELECT * FROM '+tables[resource]+' WHERE id>? ORDER BY id LIMIT ?',cursor,limit)
  return Response.json({data:rows,next:rows.length===limit?rows.at(-1).id:null})
 }
 check(resource==='leads'&&req.method==='PUT'&&a.permissions.includes('lead'),'Lead write required',403)
 const {raw,body:b}=await readJson(req),ext=b?.external_id,k=req.headers.get('Idempotency-Key')
 check(typeof ext==='string'&&ext.length>0&&ext.length<200&&k?.length>=8&&k.length<=200,'Check external_id and Idempotency-Key')
 const fingerprint=await hash(raw),request=(a.id||'root')+':'+k
 const old=await db.one('SELECT fingerprint FROM requests WHERE k=?',request)
 const found=await db.one('SELECT lead FROM external_ids WHERE external=?',ext)
 if(old){check(old.fingerprint===fingerprint,'Key already used',409);return Response.json({id:found.lead,replay:true})}
 const cfg=await config(db),pnum=phone(b.phone)
 const customer=text(b.customer,100,'Customer',true),service=text(b.service,100,'Service'),due=b.due||'',reason=text(b.reason,300,'Reason')
 check(valid(pnum)&&[1,2,3,4,5].includes(b.line)&&cfg.stages.includes(b.stage)&&Number.isSafeInteger(b.amount??0)&&(b.amount??0)>=0&&(b.amount??0)<=maxAmount&&(!due||isDate(due)),'Check phone, line, stage, amount and due date')
 const args=[b.line,pnum,customer,service,b.stage,b.amount||0,due]
 if(!found&&await db.one('SELECT id FROM leads WHERE phone=?',pnum))check(reason,'Duplicate contact needs reason',409)
 const statements=found?[db.q('UPDATE leads SET line=?,phone=?,customer=?,service=?,stage=?,amount=?,due=? WHERE id=?',...args,found.lead)]:[db.q("INSERT INTO leads(line,phone,customer,service,stage,amount,due,reason,created,optout,notes) VALUES(?,?,?,?,?,?,?,?,?,0,'')",...args,reason,Date.now()),db.q('INSERT INTO external_ids VALUES(?,last_insert_rowid())',ext)]
 await e.DB.batch([db.q('INSERT INTO requests VALUES(?,?,?)',request,fingerprint,Date.now()),...statements,audit('sync',ext)])
 return Response.json({id:(await db.one('SELECT lead FROM external_ids WHERE external=?',ext)).lead})
}
