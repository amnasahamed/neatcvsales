import {check,hash,ctx,day,valid,phone} from './core.js'
export async function receive(req,e,id,context,normalize,media){
 const db=ctx(e),line=await db.one('SELECT * FROM lines WHERE id=? AND active=1',id)
 check(line&&line.secret===await hash(req.headers.get('x-neatcv-token')||''),'Unauthorized',401)
 const raw=await req.text()
 check(raw.length<=12000000,'Send a smaller batch',413)
 const data=JSON.parse(raw),changes=(data.entry||[]).flatMap(a=>a.changes||[])
 check(changes.length,'Missing entry')
 const ids=[]
 for(const c of changes){
  const v=c.value||{},chunks=[]
  for(const k of ['messages','message_echoes','statuses']){
   if(v[k]?.length)for(let i=0;i<v[k].length;i+=30)chunks.push({metadata:v.metadata,contacts:v.contacts,[k]:v[k].slice(i,i+30)})
  }
  for(const h of v.history||[])for(const t of h.threads||[])for(let i=0;i<(t.messages||[]).length;i+=30)chunks.push({metadata:v.metadata,history:[{threads:[{id:t.id,messages:t.messages.slice(i,i+30)}]}]})
  if(!chunks.length)chunks.push(v)
  for(const value of chunks){
   const body=JSON.stringify({entry:[{changes:[{field:c.field,value}]}]}),key=await hash(id+':'+body)
   check(body.length<450000,'Batch too large',413)
   await db.run('INSERT OR IGNORE INTO inbox(id,line,at,data) VALUES(?,?,?,?)',key,id,Date.now(),body)
   ids.push(key)
  }
 }
 const work=async()=>{
  for(const key of ids.slice(0,6))await processEvent(e,db,key,normalize)
  if(e.MEDIA)await media(e)
 }
 if(context?.waitUntil)context.waitUntil(work())
 else await work()
 return new Response(null,{status:204})
}
export async function processEvent(e,db,key,normalize){
 const x=await db.one('SELECT * FROM inbox WHERE id=?',key)
 if(!x)return
 const line=await db.one('SELECT * FROM lines WHERE id=?',x.line)
 try{
  const data=JSON.parse(x.data),v=data.entry[0].changes[0].value
  if(v.metadata?.display_phone_number)check(phone(v.metadata.display_phone_number)===line.phone)
  const rows=normalize(data,line),statements=rows.map(r=>db.q('INSERT OR IGNORE INTO messages(line,mid,phone,customer,at,outgoing,body,kind,url,referral) VALUES(?,?,?,?,?,?,?,?,?,?)',...r))
  for(const s of v.statuses||[]){
   const at=Number(s.timestamp)*1000
   check(s.id&&s.status&&Number.isFinite(at))
   statements.push(db.q('INSERT INTO delivery VALUES(?,?,?,?) ON CONFLICT(line,mid) DO UPDATE SET state=excluded.state,at=excluded.at WHERE excluded.at>=delivery.at',x.line,s.id,s.status,at))
  }
  if(!statements.length&&!v.history?.length)throw Error()
  if(rows.length)statements.push(db.q('UPDATE lines SET last=? WHERE id=?',Date.now(),x.line))
  await e.DB.batch([...statements,db.q('DELETE FROM inbox WHERE id=?',key)])
 }catch{
  await e.DB.batch([db.q("UPDATE inbox SET error='Check number, event format or storage',attempts=attempts+1,next=? WHERE id=?",Date.now()+60000*2**x.attempts,key),db.q('UPDATE lines SET failures=failures+1 WHERE id=?',x.line)])
 }
}
export async function drain(e,db,normalize){
 for(const row of await db.all('SELECT id FROM inbox WHERE next<=? AND attempts<5 ORDER BY at LIMIT 10',Date.now()))await processEvent(e,db,row.id,normalize)
}
