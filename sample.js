let viewer=0
function switchView(i){viewer=Number(i);tab=owner=0;search=stage='';load()}
function switcher(){return '<select aria-label="Demo role" onchange="switchView(this.value)"><option value="0">Manager demo</option>'+sample.lines.map(l=>'<option value="'+l.id+'" '+(viewer===l.id?'selected':'')+'>'+esc(l.name)+'</option>').join('')+'</select>'}
async function api(path,b){
 const u=new URL(path,'https://preview/'),p=u.searchParams
 if(path.startsWith('state')){
  const from=sample.from+(30-Number(p.get('days')))*86400000
  const chats=sample.chats.filter(c=>c.at>=from).map(c=>{
   const a=sample.messages.filter(m=>m.line===c.line&&m.phone===c.phone&&m.at>=from)
   return {...c,sent:a.filter(m=>m.outgoing).length,received:a.filter(m=>!m.outgoing).length}
  })
  const lines=sample.lines.map(l=>{
   let waits=[]
   for(const c of chats.filter(x=>x.line===l.id)){
    let start=null
    for(const m of sample.messages.filter(x=>x.phone===c.phone&&x.line===l.id&&x.at>=from).reverse()){
     if(!m.outgoing)start??=m.at
     else if(start!=null){
      let shift=0
      for(let d=Math.floor((start+19800000)/86400000)*86400000-19800000;d<m.at;d+=86400000)
       shift+=Math.max(0,Math.min(m.at,d+sample.settings.end*3600000)-Math.max(start,d+sample.settings.start*3600000))
      waits.push([shift,m.at-start]);start=null
     }
    }
   }
   const avg=i=>waits.length?Math.round(waits.reduce((a,w)=>a+w[i],0)/60000/waits.length):null
   return {...l,wait:avg(0),actual:avg(1)}
  })
  if(viewer){
   const state={...sample,actor:viewer,role:'staff',extra:null,lines:lines.filter(l=>l.id===viewer),from,chats:chats.filter(x=>x.line===viewer)}
   for(const k of ['tasks','reports','leads','activity','timeline'])state[k]=state[k].filter(x=>x.line===viewer)
   return state
  }
  return {...sample,chats,from,lines}
 }
 if(path.startsWith('search'))return sample.messages.filter(m=>(!viewer||m.line===viewer)&&m.body.toLowerCase().includes(p.get('q').toLowerCase())).slice(0,100)
 if(path.startsWith('chat'))return sample.messages.filter(m=>m.line==p.get('line')&&m.phone===p.get('phone'))
 b.line=+b.line;b.amount=+b.amount;b.optout=!!b.optout
 if(b.action==='config')sample.cfg=b.cfg
 if(b.action==='feedback')sample.tasks.find(t=>t.id===b.id).comment=b.comment
 if(b.action==='invite'){
  sample.extra.users.push({...b,id:Date.now(),permissions:JSON.stringify(b.permissions.split(',')),expires:Date.now()+Number(b.duration)*86400000})
  return {credential:'Demo only · no valid key generated'}
 }
 if(b.action==='revoke')sample.extra.users.find(x=>x.id===b.id).revoked=1
 if(b.action==='lead'){
  b.phone=b.phone.replace(/\D/g,'');if(b.phone.length===10)b.phone='91'+b.phone
  if(!/^[1-9]\d{9,14}$/.test(b.phone))throw Error('Invalid number')
  let old=sample.leads.find(x=>x.id===b.id),duplicate=sample.leads.filter(x=>x.phone===b.phone)
  if(duplicate.length&&old?.phone!==b.phone&&!b.reason)return {duplicate}
  if(old)Object.assign(old,b);else sample.leads.unshift({...b,id:Date.now(),created:Date.now()})
  sample.timeline.unshift({lead:old?.id||sample.leads[0].id,at:Date.now(),line:b.line,stage:b.stage})
 }
 if(b.action==='task'){
  if(b.phone&&sample.tasks.some(x=>!x.done&&x.phone===b.phone))throw Error('Already assigned')
  sample.tasks.unshift({...b,id:Date.now()})
 }
 if(b.action==='complete')Object.assign(sample.tasks.find(x=>x.id===b.id),{done:1,answer:b.answer})
 if(b.action==='correct')sample.reports.find(x=>x.id===b.id).correction=b.correction
 if(b.action==='settings'){sample.settings=b;sample.extra.versions.unshift({id:sample.extra.versions.length+1,at:Date.now(),body:b.policy})}
 if(b.action==='pause')sample.lines[b.line-1].active=0
 if(b.action==='line'){
  const phone=b.phone.replace(/\D/g,'')
  if(!/^[1-9]\d{9,14}$/.test(phone))throw Error('Invalid number')
  Object.assign(sample.lines[b.line-1],{name:b.name,phone,app:b.app,active:1})
  return {secret:'Demo only. No webhook was created.'}
 }
 return {}
}
