import {createHash} from 'node:crypto'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {local,seed} from './local.js'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const worker=(await import('./worker.js')).default
function setup(){
 const e=local(),admin=e.ADMIN_KEY=crypto.randomUUID(),staff=e.STAFF_1=crypto.randomUUID()
 const call=(url,b,key=admin,token='')=>worker.fetch(new Request('https://local/'+url,{method:b?'POST':'GET',headers:{authorization:'Bearer '+key,'x-neatcv-token':token},body:b?JSON.stringify(b):undefined}),e,{waitUntil:()=>{}})
 return {e,call,staff}
}
test('five lines, role scope, chat privacy, tasks',async()=>{
 const {e,call,staff}=setup();seed(e.db)
 assert.equal((await call('api/state',null,'bad')).status,401)
 assert.equal((await (await call('api/state')).json()).lines.length,5)
 const data=await(await call('api/state',null,staff)).json()
 for(const a of [data.chats,data.leads,data.reports,data.tasks])assert(a.every(x=>x.line===1))
 assert.equal((await call('api/chat?line=2&phone=0',null,staff)).status,403)
 assert.equal((await call('api/save',{action:'task',line:1,title:'Check',due:'2026-12-23'},staff)).status,403)
 assert.equal((await call('api/save',{action:'complete',id:1,answer:'Done'},staff)).status,200)
})
test('duplicate detection and override',async()=>{
 const {call,e}=setup()
 const b={action:'lead',phone:'9876543210',line:1,customer:'Test',stage:'Enquiry',amount:0,service:'CV',notes:'',due:''}
 assert.equal((await call('api/save',b)).status,200)
 assert.equal((await(await call('api/save',{...b,phone:'+91 9876543210'})).json()).duplicate.length,1)
 assert.equal((await call('api/save',{...b,reason:'Second CV'})).status,200)
 assert.equal(e.db.prepare('SELECT count(*) n FROM leads').get().n,2)
})
test('webhook auth, retries, echo, history, expiry',async()=>{
 const {call,e}=setup()
 const {secret}=await(await call('api/save',{action:'line',line:2,name:'Test',phone:'919876543210',app:'test'})).json()
 const m={id:'m1',timestamp:Math.floor(Date.now()/1000),from:'919877777777',to:'919876543210',text:{body:'Hi'},type:'text'}
 const data={entry:[{changes:[{value:{messages:[m]}},{field:'smb_message_echoes',value:{message_echoes:[{...m,id:'m2',to:m.from,from:m.to}]}},{value:{history:[{threads:[{id:m.from,messages:[m]}]}]}}]}]}
 assert.equal((await call('hooks/2',data)).status,401)
 for(let i=0;i<2;i++)assert.equal((await call('hooks/2',data,'',secret)).status,204)
 const d=await(await call('api/state')).json()
 assert.equal(d.chats[0].received,1);assert.equal(d.chats[0].sent,1);assert.equal(d.leads.length,0)
 e.db.exec('UPDATE messages SET at=0');await worker.scheduled({},e)
 assert.equal((await(await call('api/state')).json()).chats.length,0)
})
test('standalone preview renders all screens and lead form',async()=>{
 let elements={},context=vm.createContext({URL,console,document:{querySelector:s=>elements[s]??={showModal(){}},addEventListener(){}},window:{scrollTo(){}}})
 vm.runInContext(readFileSync('NeatCV.html','utf8').split('<script>')[1].split('</script>')[0],context)
 await vm.runInContext('load()',context)
 for(let i=0;i<11;i++){vm.runInContext('go('+i+')',context);assert(elements['#body'].innerHTML.length>40)}
 vm.runInContext('lead()',context);assert(elements.dialog.innerHTML.includes('New lead'))
})
test('working hours exclude overnight wait',async()=>{
 const {elapsed}=await import('./worker.js')
 assert.equal(elapsed(Date.parse('2026-01-01T17:45:00+05:30'),Date.parse('2026-01-02T09:15:00+05:30'),{start:9,end:18}),30)
})
test('nightly assessment is cached for unchanged chats',async()=>{
 const {e}=setup();e.GEMINI_KEY='mock';e.MODEL='mock'
 const prev=globalThis.fetch,clock=Date.now
 try{
  Date.now=()=>Date.parse('2026-02-01T23:00:00+05:30')
  for(const i of [0,1])e.db.prepare("INSERT INTO messages(line,mid,at,phone,body,outgoing,kind) VALUES(1,?,?,'919999999999','Hi',?,'text')").run('m'+i,Date.now()-100+i,i)
  let calls=0
  globalThis.fetch=async()=>{calls++;return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({score:null,feedback:'Limited',evidence:['m0']})}]}}]})}
  await worker.scheduled({},e);await worker.scheduled({},e)
  assert.equal(calls,1);assert.equal(e.db.prepare('SELECT COUNT(*) n FROM reports').get().n,1)
 }finally{globalThis.fetch=prev;Date.now=clock}
})
test('revocable scoped access and manager boundaries',async()=>{
 const {call}=setup()
 let a=await(await call('api/save',{action:'invite',role:'manager',duration:2,permissions:'lead',name:'M'})).json()
 assert(a.credential)
 assert.equal((await call('api/save',{action:'config'},a.credential)).status,403)
 assert.equal((await(await call('api/state',null,a.credential)).json()).extra,null)
 await call('api/save',{action:'revoke',id:1})
 assert.equal((await call('api/state',null,a.credential)).status,401)
})
test('two tenants have separate keys, storage and platform metadata',async()=>{
 const a=setup().e,b=setup().e
 seed(a.db)
 const env={TENANTS:{'cv.local':'CV_','other.local':'OT_'},CV_DB:a.DB,OT_DB:b.DB,CV_ADMIN_KEY:a.ADMIN_KEY,OT_ADMIN_KEY:b.ADMIN_KEY,PLATFORM_KEY:crypto.randomUUID()}
 const ask=(host,key,path='api/state')=>worker.fetch(new Request('https://'+host+'/'+path,{headers:{authorization:'Bearer '+key}}),env)
 assert.equal((await ask('other.local',a.ADMIN_KEY)).status,401)
 assert.equal((await ask('unknown.local',a.ADMIN_KEY)).status,404)
 assert.equal((await(await ask('other.local',b.ADMIN_KEY)).json()).leads.length,0)
 const meta=await(await ask('cv.local',env.PLATFORM_KEY,'platform')).json()
 assert.equal(meta.length,2);assert(!JSON.stringify(meta).includes('Aisha'))
})
test('integration PUT idempotency, conflict, pagination and read permissions',async()=>{
 const {e,call}=setup()
 const secret=(await(await call('api/save',{action:'invite',name:'CRM',permissions:'lead,export',role:'integration',duration:1})).json()).credential
 const put=(stage,k='abcdefgh')=>worker.fetch(new Request('https://local/v1/leads',{method:'PUT',headers:{authorization:'Bearer '+secret,'Idempotency-Key':k},body:JSON.stringify({line:1,customer:'Test',phone:'9999999999',stage,external_id:'crm-1'})}),e)
 assert.equal((await put('Enquiry')).status,200)
 assert.equal((await(await put('Enquiry')).json()).replay,true)
 assert.equal((await put('Quoted')).status,409)
 assert.equal((await put('Quoted','abcdefgh2')).status,200)
 assert.equal((await call('api/state',null,secret)).status,403)
 for(const path of ['leads','messages','reports','contacts','conversations','assessments','employees','tasks'])assert.equal((await call('v1/'+path,null,secret)).status,200,path)
 const leads=(await(await call('v1/leads',null,secret)).json()).data
 assert.equal(leads.length,1);assert.equal(leads[0].stage,'Quoted')
})
test('receipts can precede messages and invalid events go to retry',async()=>{
 const {e,call}=setup(),{secret}=await(await call('api/save',{action:'line',line:1,name:'Owner',phone:'9876543210',app:'test'})).json()
 const send=value=>worker.fetch(new Request('https://local/hooks/1',{method:'POST',headers:{'x-neatcv-token':secret},body:JSON.stringify({entry:[{changes:[{value}]}]})}),e)
 const timestamp=Math.floor(Date.now()/1000)
 await send({statuses:[{id:'x',timestamp,status:'read'}]})
 await send({statuses:[{id:'x',timestamp:timestamp-60,status:'delivered'}]})
 await send({messages:[{id:'x',timestamp,from:'919999999999',type:'text',text:{body:'hello'}}]})
 assert.equal((await(await call('api/chat?line=1&phone=919999999999&before=0&mid=')).json())[0].state,'read')
 await send({unsupported:true})
 assert.equal((await(await call('api/state')).json()).extra.issues[0].kind,'capture')
})
test('follow-up duplicates and opt-outs blocked, manager feedback retained',async()=>{
 const {call,e}=setup();seed(e.db)
 const task={action:'task',title:'Check',line:1,phone:'910000000000',due:'2027-01-01',required:'on'}
 assert.equal((await call('api/save',task)).status,200)
 assert.equal((await call('api/save',task)).status,409)
 await call('api/save',{action:'feedback',id:6,comment:'Good'})
 assert.equal(e.db.prepare('SELECT comment FROM assignment WHERE task=6').get().comment,'Good')
 e.db.exec("UPDATE leads SET optout=1")
 assert.equal((await call('api/save',{...task,phone:'910000000002'})).status,400)
})
test('outbox signs events and retries failures without changing event ID',async()=>{
 const {e,call}=setup(),{deliver,ctx}=await import('./core.js'),old=fetch
 await call('api/save',{action:'task',line:1,title:'Check',due:'2027-01-01'})
 e.WEBHOOK_URL='https://test.invalid';e.SIGNING_KEY='local-only'
 let ids=[],sigs=[]
 try{
  globalThis.fetch=async(url,args)=>{ids.push(JSON.parse(args.body).event);sigs.push(args.headers['X-Signature']);return new Response('',{status:ids.length===1?503:200})}
  await deliver(e,ctx(e));e.db.exec('UPDATE outbox SET next=0');await deliver(e,ctx(e));await deliver(e,ctx(e))
  assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);assert.equal(sigs[0].length,64)
 }finally{globalThis.fetch=old}
})
test('business calendar, metadata, ownership and search scopes',async()=>{
 const {call,staff}=setup()
 const base={action:'lead',line:1,phone:'9999999999',customer:'Test',stage:'Quoted',amount:999,notes:'',due:'',service:'CV',campaign:'Gulf'}
 await call('api/save',base)
 await call('api/save',{...base,id:1,line:2})
 const data=await(await call('api/state')).json()
 assert.equal(data.timeline.length,2);assert.equal(data.leads[0].campaign,'Gulf')
 assert.equal((await(await call('api/state',null,staff)).json()).leads.length,0)
 assert.equal((await call('api/search?q=CV',null,staff)).status,200)
 const {elapsed}=await import('./worker.js')
 assert.equal(elapsed(Date.parse('2026-12-15T10:00:00+05:30'),Date.parse('2026-12-15T15:00:00+05:30'),{start:9,end:18,holidays:['2026-12-15']}),0)
})
test('encrypted backup restores the CRM, refuses wrong key and overwrite',async()=>{
 const {archive}=await import('./backup.js'),fs=await import('node:fs'),os=await import('node:os')
 const dir=fs.mkdtempSync(os.tmpdir()+'/neatcv-test-'),pass=crypto.randomUUID()
 try{
  const source=local(dir+'/source')
  seed(source.db);source.db.close()
  await archive('save',dir+'/source',dir+'/backup',pass)
  await assert.rejects(archive('restore',dir+'/backup',dir+'/restored',crypto.randomUUID()))
  await archive('restore',dir+'/backup',dir+'/restored',pass)
  const restored=local(dir+'/restored')
  assert.equal(restored.db.prepare('SELECT count(*) n FROM leads').get().n,136)
  restored.db.close()
  await assert.rejects(archive('restore',dir+'/backup',dir+'/source',pass))
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})
test('30 day activity with 15,000 chats and 60,000 messages',async()=>{
 const {e,call}=setup()
 const t=Date.now()
 e.db.exec(`WITH RECURSIVE p(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM p WHERE i<15000), turns(j) AS (VALUES(0),(1),(2),(3))
 INSERT INTO messages(line,mid,phone,at,outgoing,kind,body) SELECT i%5+1,i||'-'||j,'91999'||printf('%07d',i),${t}-i*160000+j*1000,j%2,'text','Sample' FROM p CROSS JOIN turns`)
 const state=await(await call('api/state?days=30')).json()
 assert.equal(state.chats.length,15000)
 assert.equal(state.chats.reduce((s,x)=>s+x.sent+x.received,0),60000)
})
test('owner-only Gupshup registration uses pinned HTTPS callback, authenticated metadata and no automatic history request',async()=>{
 const {call,e,staff}=setup()
 e.PUBLIC_ORIGIN='https://cv.test';e.GUPSHUP_1='mock-token'
 const {secret}=await(await call('api/save',{action:'line',line:1,name:'A',phone:'9876543210',app:'demo'})).json()
 const b={action:'subscribe',line:1,secret}
 assert.equal((await call('api/save',b,staff)).status,403)
 const old=fetch
 try{
  globalThis.fetch=async(url,args)=>{
   assert.equal(url,'https://partner.gupshup.io/partner/app/demo/subscription')
   assert.equal(args.body.get('url'),'https://cv.test/hooks/1')
   assert.equal(JSON.parse(args.body.get('meta'))['X-NeatCV-Token'],secret)
   return Response.json({status:'success',subscription:{active:true,id:123}})
  }
  assert.equal((await call('api/save',b)).status,200)
  assert.equal((await call('api/save',b)).status,409)
 }finally{globalThis.fetch=old}
})
test('preview switches roles and all rendered action handlers compile',async()=>{
 const elements={},context=vm.createContext({URL,console,document:{querySelector:s=>elements[s]??={showModal(){}},addEventListener(){}},window:{scrollTo(){}}})
 vm.runInContext(readFileSync('NeatCV.html','utf8').split('<script>')[1].split('</script>')[0],context)
 await vm.runInContext('load()',context)
 for(const action of [...Array.from({length:11},(_,i)=>'go('+i+')'),'lead()','task()','invite()','lineForm(1)']){
  vm.runInContext(action,context)
  for(const el of Object.values(elements))for(const [,handler] of (el.innerHTML||'').matchAll(/on(?:click|change|submit|input)="([^"]+)"/g))new Function('event',handler)
 }
 await vm.runInContext('viewer=3;tab=0;load()',context)
 assert(vm.runInContext('D.actor===3&&C.every(x=>x.line===3)&&R.every(x=>x.line===3)',context))
})
test('voice download, private playback, cached transcript and metered evidence scoring',async()=>{
 const {call,e,staff}=setup()
 const original=globalThis.fetch,clock=Date.now
 const bucket=new Map()
 e.MEDIA={put:async(k,s,meta)=>bucket.set(k,{bytes:await new Response(s).arrayBuffer(),...meta}),get:async k=>{let x=bucket.get(k);return {...x,body:x.bytes,size:x.bytes.byteLength,arrayBuffer:()=>x.bytes}},delete:async k=>bucket.delete(k)}
 e.MODEL='test';e.GEMINI_KEY='mock';e.GUPSHUP_2='mock'
 let transcriptions=0
 try{
  Date.now=()=>Date.parse('2026-10-10T23:30:00+05:30')
  globalThis.fetch=async(url,args)=>{
   if(url.includes('gupshup.io'))return new Response('fake-voice',{headers:{'Content-Type':'audio/ogg'}})
   const audio=JSON.parse(args.body).contents[0].parts.length===2
   if(audio)transcriptions++
   const result=audio?{text:'CV rate ethra?'}:{feedback:'Answer pricing.',competencies:{clarity:70,accuracy:99,discovery:90},exercise:'Reply',evidence:['a']}
   return Response.json({usageMetadata:{totalTokenCount:100},candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})
  }
  const {secret}=await(await call('api/save',{action:'line',line:2,name:'Pilot',phone:'9876543210',app:'app'})).json()
  const from='919876543219',timestamp=Date.now()/1000-60
  await worker.fetch(new Request('https://local/hooks/2',{method:'POST',headers:{'x-neatcv-token':secret},body:JSON.stringify({entry:[{changes:[{value:{messages:[{type:'audio',audio:{id:'abc'},timestamp,from,id:'a'}],message_echoes:[{type:'text',text:{body:'Hello'},timestamp:timestamp+20,to:from,id:'b'}]}}]}]})}),e)
  await worker.scheduled({},e);await worker.scheduled({},e)
  const state=await(await call('api/state')).json()
  assert.equal(transcriptions,1);assert.equal(state.extra.usage.length,2)
  assert.equal(JSON.parse(state.reports[0].feedback).score,80)
  const path='api/media?key='+encodeURIComponent([...bucket.keys()][0])
  assert.equal((await call(path,null,staff)).status,404)
  assert.equal(await(await call(path)).text(),'fake-voice')
  Date.now=()=>Date.parse('2027-05-10T23:30:00+05:30')
  await worker.scheduled({},e);assert.equal(bucket.size,0)
 }finally{globalThis.fetch=original;Date.now=clock}
})
test('real UI against local Worker opens history, saves an enquiry and updates team state',async()=>{
 const {e}=setup()
 seed(e.db)
 const elements={},context=vm.createContext({URL,console,setTimeout:()=>{},sessionStorage:{keyValue:e.ADMIN_KEY},location:{origin:'https://local'},document:{querySelector:s=>elements[s]??={showModal(){this.open=true},close(){this.open=false},querySelector(){return null}},addEventListener(){}},window:{scrollTo(){}},fetch:(url,opts)=>worker.fetch(new Request('https://local'+url,opts),e)})
 const html=await(await worker.fetch(new Request('https://local/'),e)).text()
 await vm.runInContext(html.split('<script>')[1].split('</script>')[0],context)
 await vm.runInContext('go(1);chat(3,"910000000007",1)',context)
 assert.match(elements.dialog.innerHTML,/applying for a role/)
 assert.match(elements.dialog.innerHTML,/Evidence/)
 await vm.runInContext('api("save",{action:"lead",customer:"New lead",phone:"9876543210",line:2,stage:"Enquiry",amount:100,notes:"",service:"CV",due:""}).then(load)',context)
 assert.equal(vm.runInContext('D.leads[0].customer',context),'New lead')
})

function pinSetup(){
 const {e,call,staff}=setup()
 e.PIN_PEPPER=crypto.randomUUID()+crypto.randomUUID()
 const sign=(body,ip='192.0.2.1',origin='https://local',cookie='')=>worker.fetch(new Request('https://local/api/auth/pin',{
  method:'POST',headers:{origin,cookie,'content-type':'application/json','cf-connecting-ip':ip},body:JSON.stringify(body)
 }),e)
 const browser=(path,cookie,body,origin='https://local')=>worker.fetch(new Request('https://local/'+path,{
  method:body?'POST':'GET',headers:{cookie,origin,'content-type':'application/json'},body:body?JSON.stringify(body):undefined
 }),e)
 const invite=async(username='employee',line=2)=> (await call('api/save',{action:'invitePin',name:'Test Person',username,role:'staff',line,duration:30,permissions:'lead,complete'})).json()
 return {e,call,staff,sign,browser,invite}
}
const sessionCookie=r=>r.headers.get('set-cookie').split(';')[0]
test('PIN sign-in keeps staff scoped, protects browser writes and signs out server-side',async()=>{
 const {e,call,staff,sign,browser,invite}=pinSetup();seed(e.db)
 const login=await invite()
 assert.match(login.pin,/^\d{8}$/)
 assert.equal(e.db.prepare('SELECT digest FROM people WHERE id=1').get().digest,null)
 assert.notEqual(e.db.prepare('SELECT verifier FROM pin_accounts').get().verifier,login.pin)
 assert.equal((await sign(login,'192.0.2.1','https://other.test')).status,403)
 assert.equal((await call('api/save',{action:'invitePin'},staff)).status,403)
 const r=await sign(login);assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true})
 assert.match(r.headers.get('set-cookie'),/^__Host-neatcv_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/)
 assert.equal(r.headers.get('cache-control'),'no-store')
 const cookie=sessionCookie(r)
 const state=await (await browser('api/state',cookie)).json()
 assert.equal(state.name,'Test Person');assert.deepEqual(state.lines.map(l=>l.id),[2]);assert(!state.extra)
 assert.equal((await browser('api/chat?line=3&phone=0',cookie)).status,403)
 assert.equal((await browser('v1/leads',cookie)).status,401)
 assert.equal((await browser('api/save',cookie,{action:'invitePin'})).status,403)
 assert.equal((await browser('api/save',cookie,{action:'complete',id:2,answer:'yes'},'https://other.test')).status,403)
 assert.equal((await browser('api/save',cookie,{action:'complete',id:2,answer:'yes'})).status,200)
 const out=await browser('api/auth/logout',cookie,{})
 assert.match(out.headers.get('set-cookie'),/Max-Age=0/)
 assert.equal((await browser('api/state',cookie)).status,401)
})
test('owner can bootstrap, rotate and revoke PIN access without changing keys',async()=>{
 const {e,call,sign,browser,invite}=pinSetup()
 const p=await (await call('api/save',{action:'ownerPin'})).json()
 assert.equal(p.username,'owner')
 const owner=sessionCookie(await sign(p))
 assert.equal((await (await browser('api/state',owner)).json()).role,'admin')
 const employee=await invite('My.Team')
 assert.equal(employee.username,'my.team')
 const first=sessionCookie(await sign(employee))
 const id=e.db.prepare("SELECT person FROM pin_accounts WHERE username='my.team'").get().person
 const changed=await (await browser('api/save',owner,{action:'resetPin',id})).json()
 assert.match(changed.pin,/^\d{8}$/)
 assert.equal((await browser('api/state',first)).status,401)
 const second=sessionCookie(await sign(changed))
 assert.equal((await call('api/save',{action:'revoke',id})).status,200)
 assert.equal((await browser('api/state',second)).status,401)
 assert.equal((await sign(changed)).status,401)
 assert.equal((await call('api/state')).status,200)
 const rows=(await (await call('api/state')).json()).extra.users
 assert(rows.every(x=>!('verifier' in x)&&!('pin' in x)&&!('digest' in x)))
})
test('owner signs in with a PIN only, may choose 4-6 digits, and short PINs are capped per day',async()=>{
 const {e,call,sign,invite}=pinSetup()
 assert.equal((await call('api/save',{action:'ownerPin',pin:'123'})).status,400)
 const p=await (await call('api/save',{action:'ownerPin',pin:'4821'})).json()
 assert.deepEqual(p,{username:'owner',pin:'4821'})
 assert.equal((await sign({pin:'4821'})).status,200)
 assert.equal((await sign({pin:'48210000'})).status,400)
 const id=e.db.prepare("SELECT person FROM pin_accounts WHERE username='owner'").get().person
 const generated=await (await call('api/save',{action:'resetPin',id})).json()
 assert.match(generated.pin,/^\d{6}$/)
 assert.equal((await sign({pin:'4821'})).status,401)
 assert.equal((await sign({pin:generated.pin})).status,200)
 const staff=await invite()
 assert.equal((await call('api/save',{action:'resetPin',id:e.db.prepare("SELECT person FROM pin_accounts WHERE username='employee'").get().person,pin:'1234'})).status,400)
 assert.match(staff.pin,/^\d{8}$/)
 const wrong=generated.pin==='000000'?'111111':'000000'
 for(let round=0;round<4;round++){
  for(let i=0;i<5;i++)assert.equal((await sign({pin:wrong},'192.0.2.'+(round*5+i))).status,401)
  e.db.exec("UPDATE limits SET expires=0 WHERE expires<"+(Date.now()+20*60*1000))
 }
 assert.equal((await sign({pin:generated.pin},'192.0.2.99')).status,429)
})
test('a one-time setup PIN creates the owner account once and is then removed',async()=>{
 const {e,sign}=pinSetup()
 const digest=createHash('sha256').update('s1:5813').digest('hex')
 e.db.prepare("INSERT INTO pin_setup VALUES('owner','s1',?)").run(digest)
 assert.equal((await sign({pin:'1111'})).status,401)
 const r=await sign({pin:'5813'})
 assert.equal(r.status,200)
 assert.equal(e.db.prepare('SELECT count(*) n FROM pin_setup').get().n,0)
 const row=e.db.prepare("SELECT p.role,a.verifier FROM pin_accounts a JOIN people p ON p.id=a.person WHERE a.username='owner'").get()
 assert.equal(row.role,'admin');assert.notEqual(row.verifier,digest)
 assert.equal((await sign({pin:'5813'})).status,200)
 e.db.prepare("INSERT INTO pin_setup VALUES('owner','s2',?)").run(createHash('sha256').update('s2:9999').digest('hex'))
 assert.equal((await sign({pin:'9999'})).status,401)
 assert.equal(e.db.prepare('SELECT count(*) n FROM pin_setup').get().n,0)
})
test('inputs are bounded: body size, text length, dates and amounts',async()=>{
 const {call}=setup()
 const lead={action:'lead',phone:'9876543210',line:1,customer:'Test',stage:'Enquiry',amount:100,service:'CV',notes:'',due:''}
 assert.equal((await call('api/save',{...lead,notes:'x'.repeat(70000)})).status,413)
 assert.equal((await call('api/save',{...lead,notes:'x'.repeat(2001)})).status,400)
 assert.equal((await call('api/save',{...lead,customer:'x'.repeat(101)})).status,400)
 assert.equal((await call('api/save',{...lead,due:'next week'})).status,400)
 assert.equal((await call('api/save',{...lead,amount:10000001})).status,400)
 assert.equal((await call('api/save',{...lead,customer:{a:1}})).status,400)
 assert.equal((await call('api/save',{...lead,line:9})).status,400)
 assert.equal((await call('api/save',{action:'task',line:1,title:'Check',due:'soon'})).status,400)
 assert.equal((await call('api/save',{action:'task',line:1,title:'x'.repeat(301),due:'2027-01-01'})).status,400)
 assert.equal((await call('api/save',{action:'settings',policy:'x'.repeat(20001),start:9,end:18})).status,400)
 assert.equal((await call('api/save',{action:'settings',policy:'ok',start:9.5,end:18})).status,400)
 assert.equal((await call('api/save',['not','an','object'])).status,400)
 assert.equal((await call('api/save',{...lead,due:'2027-01-31'})).status,200)
})
test('speed to lead: first reply per new contact, ignoring conversations staff started',async()=>{
 const {call,e}=setup(),now=Date.now(),m=e.db.prepare("INSERT INTO messages(line,mid,phone,at,outgoing,body,kind) VALUES(?,?,?,?,?,'x','text')")
 m.run(1,'a1','919000000001',now-600000,0);m.run(1,'a2','919000000001',now-480000,1)
 m.run(2,'b1','919000000002',now-300000,0)
 m.run(3,'c1','919000000003',now-300000,1);m.run(3,'c2','919000000003',now-200000,0)
 const {firsts}=await(await call('api/state?days=1')).json()
 const by=Object.fromEntries(firsts.map(f=>[f.phone,f]))
 assert.equal(by['919000000001'].reply-by['919000000001'].first_at,120000)
 assert.equal(by['919000000002'].reply,null)
 assert.equal(by['919000000003'],undefined)
})
test('PIN guesses are throttled across IPs, including for unknown usernames',async()=>{
 const {e,sign,invite,browser}=pinSetup(),login=await invite()
 const wrong={...login,pin:login.pin==='11111111'?'22222222':'11111111'}
 for(let i=0;i<5;i++)assert.equal((await sign(wrong,'192.0.2.'+i)).status,401)
 const limited=await sign(login,'192.0.2.10')
 assert.equal(limited.status,429)
 assert(Number(limited.headers.get('retry-after'))>0)
 assert.equal((await sign({...wrong,username:'nonexistent'})).status,401)
 e.db.exec('UPDATE limits SET expires=0')
 const accepted=await sign(login)
 assert.equal(accepted.status,200)
 const cookie=sessionCookie(accepted)
 e.db.exec('UPDATE browser_sessions SET expires=0')
 assert.equal((await browser('api/state',cookie)).status,401)
})
