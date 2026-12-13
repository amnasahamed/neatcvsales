import './build.js'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,existsSync,writeFileSync,renameSync} from 'node:fs'
import {createServer} from 'node:http'
import {pathToFileURL} from 'node:url'
export function local(file=':memory:'){
 const db=new DatabaseSync(file)
 db.exec(readFileSync('schema.sql','utf8'))
 const DB={prepare(sql){return {bind(...a){const s=db.prepare(sql);return {first:()=>s.get(...a),all:()=>({results:s.all(...a)}),run:()=>s.run(...a)}}}},batch(q){db.exec('BEGIN');try{let r=q.map(s=>s.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}}
 return {DB,db}
}
export function seed(db){
 const now=Date.now(),day=86400000,date=n=>new Date(now+19800000+n*day).toISOString().slice(0,10)
 const names=['Aisha Kareem','Nihal Ali','Riya Thomas','Adil Rahman','Sara Joseph']
 const clients=['Anjali Menon','Nikhil Das','Fathima P','Joel George','Nisha Nair','Rahul Dev','Maya Roy','Samir Khan','Arya K','Arjun Kumar','Leena Paul','Haris A']
 for(let i=1;i<=5;i++)db.prepare('UPDATE lines SET name=? WHERE id=?').run(names[i-1],i)
 // Each sample staff member has a distinct profile so the scorecard shows realistic differences.
 const profiles={1:{reply:3,stages:['Enquiry','Paid','Delivered','Paid','Draft','Quoted','Delivered','Lost']},2:{reply:14,stages:['Quoted','Paid','Enquiry','Lost','Delivered','Quoted','Enquiry','Lost']},3:{reply:48,stages:['Quoted','Enquiry','Paid','Lost','Enquiry','Quoted','Draft','Lost']},4:{reply:5,stages:['Enquiry','Quoted','Lost','Enquiry','Quoted','Lost','Paid','Enquiry']},5:{reply:95,stages:['Enquiry','Lost','Quoted','Enquiry','Lost','Enquiry','Paid','Quoted']}}
 const ads=['Gulf jobs','Career change','Freshers']
 for(let i=0;i<164;i++){
  let line=i%5+1,prof=profiles[line],p='91000000'+String(i).padStart(4,'0'),name=clients[i%12]+(i>=12?' '+i:''),t=now-((i*37)%167+1)*3600000,stage=prof.stages[Math.floor(i/5)%8]
  let msgs=['Hi, can you help me update my CV?','Sure! What role are you applying for?','I’m applying for a role in Dubai. How much would it cost?','I can share the CV package details. Do you have an existing CV?','Yes, can we start today?','Great, I have sent the payment link.']
  let at=t,count=[2,4,2,4,3,2,4,6][Math.floor(i/5)%8]
  // A few recent enquiries per slower staff member are still waiting for a first reply.
  if(line>=3&&i%7===3){count=1;at=now-((i%5)+1)*47*60000}
  for(let j=0;j<count;j++){
   if(j)at+=(j%2?prof.reply*(0.5+((i*7+j)%10)/10):8+(i+j)%25)*60000
   const referral=j===0&&i%5!==4?JSON.stringify({source_type:'ad',source_id:ads[i%3],headline:ads[i%3]+' CV offer'}):null
   db.prepare("INSERT INTO messages(line,mid,phone,customer,at,outgoing,body,kind,referral) VALUES(?,?,?,?,?,?,?,'text',?)").run(line,i+'-'+j,p,name,Math.min(at,now-60000),j%2,msgs[j],referral)
  }
  if(i%6!==1)db.prepare("INSERT INTO leads(line,phone,customer,service,stage,amount,due,notes,optout,created) VALUES(?,?,?,?,?,?,?,'',0,?)").run(line,p,name,['ATS CV','CV + LinkedIn','Cover letter'][i%3],stage,[999,1499,499][i%3],i%4?'':date(i%3-1),t)
 }
 db.exec("INSERT INTO lead_meta SELECT id,'Meta',CASE id%3 WHEN 0 THEN 'Gulf jobs' WHEN 1 THEN 'Career change' ELSE 'Freshers' END,CASE WHEN stage='Lost' THEN CASE id%3 WHEN 0 THEN 'Budget' ELSE 'Timeline' END ELSE '' END,CASE WHEN id%9=0 THEN 'Online builder' ELSE '' END,CASE WHEN id%8=0 THEN 'Same-day delivery' ELSE '' END,CASE WHEN stage='Quoted' THEN 'Pricing question' ELSE '' END,'{}' FROM leads")
 for(let i=1;i<=5;i++)db.prepare('INSERT INTO tasks(line,title,due) VALUES(?,?,?)').run(i,['Review open quotes','Practice a pricing objection','Check draft approvals','Review unanswered chats','Confirm delivery dates'][i-1],date(i-2))
 db.prepare('INSERT INTO reports(line,phone,at,latest,feedback,policy) VALUES(?,?,?,?,?,?)').run(3,'910000000007',now,now,JSON.stringify({score:74,competencies:{clarity:85,discovery:76,accuracy:null,closing:61},signals:{price:true},feedback:'The customer asked about pricing. Check the package and include a clear quote in your reply.',exercise:'Write a two-line quote for a Dubai job seeker.',evidence:['7-2']}),'Sample')
 db.exec("INSERT INTO assignment(task,report,required) VALUES(3,1,1);UPDATE tasks SET title='Practice a pricing objection and a delivery deadline' WHERE id=3")
 for(let i=1;i<6;i++){
  const stamp=now-day*i
  db.prepare('INSERT INTO reports(line,phone,at,latest,feedback,policy) VALUES(?,?,?,?,?,?)').run(3,'910000000007',stamp,stamp,JSON.stringify({score:80-i*4,competencies:{clarity:85-i,discovery:82-i*3,closing:64-i*5},feedback:'Confirm the next step after discussing the package.',exercise:'Offer two clear next steps.',evidence:['7-2']}),'Sample')
 }

}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const demo=process.argv.includes('--demo'),port=demo?4173:4174
 let e=local(demo?':memory:':'neatcv.sqlite')
 if(demo){seed(e.db);e.DEMO=true;e.ADMIN_KEY='local-preview-only-neatcv';e.STAFF_1='local-preview-only-staff1';e.PIN_PEPPER=crypto.randomUUID()+crypto.randomUUID()}
 else{
  if(!existsSync('.keys.json'))writeFileSync('.keys.json',JSON.stringify(Object.fromEntries(['ADMIN_KEY',...Array.from({length:5},(_,i)=>'STAFF_'+(i+1))].map(k=>[k,crypto.randomUUID()])),null,2),{mode:0o600})
  const keys=JSON.parse(readFileSync('.keys.json'))
  if(!keys.PIN_PEPPER){
   keys.PIN_PEPPER=crypto.randomUUID()+crypto.randomUUID()
   writeFileSync('.keys.tmp',JSON.stringify(keys,null,2),{mode:0o600,flag:'wx'})
   renameSync('.keys.tmp','.keys.json')
  }
  Object.assign(e,keys)
 }
 const worker=(await import('./worker.js')).default
 createServer(async(req,res)=>{
  if(req.headers.host!=='127.0.0.1:'+port){res.writeHead(403);return res.end()}
  let chunks=[];for await(let c of req)chunks.push(c)
  const response=await worker.fetch(new Request('http://127.0.0.1:'+port+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),e,{waitUntil:p=>p.catch(console.error)})
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))
 }).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
}
