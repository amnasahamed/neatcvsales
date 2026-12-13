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
