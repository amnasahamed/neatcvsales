let campaign='',since='',untilDate='',onlyNew=false
const select=(label,key,items,v)=>'<label>'+label+'<select name="'+key+'">'+options(items,v)+'</select></label>'
const optional=(s,k,v)=>field(s,k,v,'text','')
const hidden=(k,v)=>'<input type="hidden" name="'+k+'" value="'+esc(v)+'">'
const money=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2})
const dateKey=t=>new Date(t+19800000).toISOString().slice(0,10)
const avg=nums=>nums.length?Math.round(nums.reduce((a,b)=>a+b,0)/nums.length):'—'
const summary=(pairs)=>'<div class="grid">'+pairs.map(([label,value])=>'<section class="card"><small>'+esc(label)+'</small><div class="stat">'+esc(value)+'</div></section>').join('')+'</div>'
function reasons(label,items){
 const m=new Map()
 for(const [s,l] of items)if(s){let list=m.get(s)||[];list.push(l);m.set(s,list)}
 return card(label,table(['Category','Cases','Review'],[...m].sort((a,b)=>b[1].length-a[1].length).map(([s,rows])=>[esc(s),rows.length,rows.slice(0,3).map(x=>chatBtn(x)).join(' ')])))
}
function insights(){
 const campaigns=[...new Set(L.map(x=>x.campaign).filter(Boolean))]
 const rows=L.filter(l=>(since?dateKey(l.created)>=since:l.created>=D.from)&&(!untilDate||dateKey(l.created)<=untilDate)&&(!campaign||campaign===l.campaign)&&(!stage||stage===l.stage))
 const wins=rows.filter(l=>['Paid','Draft','Delivered'].includes(l.stage))
 const filters='<div class="row" style="margin-top:18px"><select onchange="campaign=this.value;draw()"><option value="">All campaigns</option>'+options(campaigns,campaign)+'</select><select onchange="stage=this.value;draw()"><option value="">All stages</option>'+options(stages,stage)+'</select><input aria-label="From" type="date" value="'+since+'" onchange="since=this.value;draw()"><input aria-label="To" type="date" value="'+untilDate+'" onchange="untilDate=this.value;draw()">'+btn('Clear','go(8,owner)')+'</div>'
 const signals=R.filter(r=>rows.some(l=>l.line===r.line&&l.phone===r.phone)).map(r=>[JSON.parse(r.feedback).signals,r]).filter(([s])=>s)
 return filters+summary([['Enquiries',rows.length],['Converted',wins.length],['Conversion',rows.length?(wins.length*100/rows.length).toFixed(1)+'%':'—'],['Won quote value',money(sum(wins,'amount'))]])+
 '<div class="split equal">'+reasons('Service demand',rows.map(l=>[l.service,l]))+reasons('Recorded loss reasons',rows.filter(l=>l.stage==='Lost').map(l=>[l.lost||'Not recorded',l]))+reasons('Competitors mentioned',rows.map(l=>[l.competitor,l]))+reasons('Unmet requests',rows.map(l=>[l.unmet,l]))+'</div>'+
 card('AI signals · verify against the chat',table(['Conversation','Pricing','Reported rejection','Competitor','Unmet need'],signals.map(([s,r])=>[chatBtn(r),s.price?'Mentioned':'—',esc(s.explicitRejection||'—'),esc(s.competitor||'—'),esc(s.unmet||'—')])))+
 card('Campaign performance',table(['Campaign','Leads','Won','Won quote value'],[...new Set(rows.map(l=>l.campaign||'Unattributed'))].map(s=>{let f=x=>(x.campaign||'Unattributed')===s;return [esc(s),rows.filter(f).length,wins.filter(f).length,money(sum(wins.filter(f),'amount'))]})))
}
function recover(){
 const suggestions=[]
 for(let c of C){
  const contacts=D.leads.filter(l=>l.phone===c.phone),l=contacts.find(x=>x.line===c.line)
  if(c.blocked||contacts.some(x=>x.optout||D.cfg.closed.includes(x.stage))||D.tasks.some(x=>x.phone===c.phone&&!x.done))continue
  const age=(Date.now()-c.at)/60000
  const intent=l?.intent||''
  const reason=contacts.length>1?'Review multiple opportunities':!c.outgoing&&age>D.cfg.delay?'Customer waiting':intent&&(!l.due||l.due<=today())?intent:l?.stage==='Quoted'&&age>=1440?'Quote awaiting decision':!l?'Unregistered enquiry':''
  if(reason)suggestions.push([!c.outgoing&&age>D.cfg.delay?0:1,c,reason,l?.due||today()])
 }
 return card('Recovery queue',table(['Priority','Customer','Reason','Last contact','Suggested date','Owner',''],suggestions.sort((a,b)=>a[0]-b[0]).map(([priority,c,s,date])=>[pill(priority?'Review':'High',!priority),chatBtn(c),esc(s),fmt(c.at),esc(date),name(c.line),admin&&s!=='Review multiple opportunities'?btn('Assign','task('+c.line+',\''+c.phone+'\')'):'Review chat'])),pill(suggestions.length+' opportunities'))+card('Due or overdue · all open leads',table(['Customer','Owner','Due','Stage',''],due().map(l=>[esc(l.customer),name(l.line),esc(l.due),pill(l.stage),btn('Update','lead('+l.id+')')])))
}
function team(){
 const x=D.extra,ownerPin=x.users.find(u=>u.username==='owner')
 const interactive=key!=='preview'
 const create='<div class="row">'+(interactive?btn('Create staff PIN','invitePin()','primary'):'')+btn('Create access key','invite()')+'</div>'
 const explanation=D.demo?'<p class="muted">For a real login test, use the local server. This demo has no private data.</p>':'<p class="muted">Give each staff member their own username and PIN. Their account only opens their assigned WhatsApp line. Rotate a lost PIN or revoke access when someone leaves.</p>'
 return card('Workspace access',explanation+'<div class="row" style="margin-top:12px">'+(interactive?(ownerPin?btn('Reset owner PIN','resetPin('+ownerPin.id+')','link'):btn('Set up owner PIN','ownerPin()','link')):'')+'</div>'+
  table(['Name','Role','Sign-in','Line','Expires','Actions'],x.users.map(u=>[esc(u.name),esc(u.role==='admin'?'owner':u.role),u.username?esc(u.username)+' · PIN':'Access key',u.line?name(u.line):'All lines',u.username==='owner'?'No expiry':fmt(u.expires),u.revoked||u.expires<Date.now()?pill('Inactive'):(u.username?btn('Reset PIN','resetPin('+u.id+')'):'')+(u.username==='owner'?'':btn('Revoke','revoke('+u.id+')','link'))])),create)+
 card('Five WhatsApp assignments',table(['Staff','Number','Incoming','Outgoing','Last message event'],D.lines.map(l=>{let c=D.chats.filter(x=>x.line===l.id);return [name(l.id),esc(l.phone||'Unconfigured'),sum(c,'received'),sum(c,'sent'),l.last?fmt(l.last):'—']})),btn('Manage lines','go(6)','link'))+
 card('Recent access and changes',table(['Time','Actor','Action','Detail'],x.events.map(a=>[fmt(a.at),esc(a.actor),esc(a.action),esc(a.detail)])))
}
const rights=s=>['lead','complete','task','correct','feedback','export'].map(p=>'<label style="display:block"><input type="checkbox" name="right" value="'+p+'" '+(s&&['lead','complete'].includes(p)?'checked':'')+'> '+p+'</label>').join('')
function invitePin(){
 form('Create staff PIN','invitePin',field('Name','name','','text','required')+field('Username','username','','text','required minlength="3" maxlength="40" autocomplete="off"')+select('Role','role',['staff','manager'])+assign(1)+field('Expires after days','duration',90,'number','min="1" max="365" required')+
 '<small>Staff can view only their assigned line. Managers can view all five lines. Choose what the account can edit.</small>'+rights(true))
}
function ownerPin(){form('Set up owner PIN','ownerPin','<p>You will sign in with this PIN only. Keep the workspace key stored separately so you can recover access.</p>'+field('Choose a PIN (4–6 digits, leave blank to generate one)','pin','','password','inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="new-password"'))}
function showPin(result){
 pop('Copy sign-in details','<div class="stack"><p>This PIN is shown only once. Share it privately with the assigned person.</p><div><small>Username</small><br><code>'+esc(result.username)+'</code></div><div><small>PIN</small><br><code>'+esc(result.pin)+'</code></div></div>')
}
function resetPin(id){
 const isOwner=D.extra.users.some(u=>u.id===id&&u.username==='owner')
 form('Reset PIN','resetPin','<p>This ends existing sessions for this account and replaces its PIN.'+(isOwner?'':' The username stays the same.')+'</p>'+(isOwner?field('Choose a PIN (4–6 digits, leave blank to generate one)','pin','','password','inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="new-password"'):''),id)
}
function invite(){
 form('Create access key','invite',field('Name','name')+select('Role','role',['staff','manager','integration'])+assign(1)+field('Expires after days','duration',30,'number')+
 '<small>Staff can only access their line. Managers can read all lines. Integration keys use the versioned API. Select additional permissions below.</small>'+rights(false))
}
async function revoke(id){if(confirm('Revoke this account and end its sessions?')){await api('save',{action:'revoke',id});load()}}
function health(){
 const x=D.extra,total=sum(x.usage,'cost'),pct=100*total/D.cfg.budget
 return summary([['Pending events',x.queued.incoming],['Unsent webhooks',x.queued.outgoing],['Model tokens',sum(x.usage,'tokens')],['Estimated AI cost',D.cfg.perMillion?money(total):'Unset']])+
 card('This month · Gemini',table(['Staff','Operation','Calls','Succeeded','Tokens','Estimate'],x.usage.map(m=>[name(m.line),esc(m.kind),m.calls,m.success,m.tokens,D.cfg.perMillion?money(m.cost):'—'])),pill(D.cfg.perMillion?Math.round(pct)+'% of '+money(D.cfg.budget):'Add a token rate in Settings',pct>=80))+
 card('Failed jobs',table(['Operation','Staff','Attempts','Problem',''],x.issues.map((r,i)=>[esc(r.kind),name(r.line)||'Workspace',r.attempts,esc(r.error),btn('Retry','retry('+i+')')])))+
 card('Review history',table(['Time','Manager','Reason'],x.reviews.map(r=>[fmt(r.at),esc(r.actor),esc(r.reason)])))
}
async function retry(i){const x=D.extra.issues[i];await api('save',{action:'retry',line:x.line,ref:x.id,kind:x.kind});load()}
function preferences(){
 const c=D.cfg
 return settings()+card('Pipeline and review rules','<form class="stack" onsubmit="saveRules(event)">'+field('Business name','business',c.business)+select('CRM ownership','mode',['built-in','external'],c.mode)+field('Stages, comma separated','stages',c.stages.join(', '))+optional('Exclude from recovery','closed',c.closed.join(', '))+optional('Additional lead fields','fields',c.fields.join(', '))+
 '<div class="split equal">'+field('Waiting alert in minutes','delay',c.delay,'number')+field('Nightly review hour in IST','reportHour',c.reportHour,'number')+field('Coaching threshold','threshold',c.threshold,'number')+field('Monthly budget in rupees','budget',c.budget,'number')+field('Blended ₹ per million tokens · 0 disables estimate','perMillion',c.perMillion,'number')+'</div>'+
 '<h2>Score weights</h2><div class="split equal">'+Object.entries(c.weights).map(([k,v])=>field(k,k,v,'number')).join('')+'</div>'+
 optional('Holidays · YYYY-MM-DD, separated by commas','holidays',c.holidays.join(', '))+D.lines.map(l=>optional(l.name+' · leave dates','leave'+l.id,(c.leave[l.id]||[]).join(', '))).join('')+'<button class="primary">Save rules</button></form>')+
 card('Policy versions',D.extra.versions.map(x=>'<details><summary>Version '+x.id+' · '+fmt(x.at)+'</summary><p>'+esc(x.body)+'</p></details>').join('')||'<small>No changes recorded</small>')
}
async function saveRules(event){
 event.preventDefault()
 const data=Object.fromEntries(new FormData(event.target)),cfg=JSON.parse(JSON.stringify(D.cfg)),csv=s=>[...new Set(s.split(',').map(x=>x.trim()).filter(Boolean))]
 for(const k of ['business','mode'])cfg[k]=data[k]
 for(const k of ['delay','reportHour','budget','perMillion','threshold'])cfg[k]=Number(data[k])
 for(const k of ['stages','closed','fields','holidays'])cfg[k]=csv(data[k])
 for(const k of Object.keys(cfg.weights))cfg.weights[k]=Number(data[k])
 for(const l of D.lines)cfg.leave[l.id]=csv(data['leave'+l.id])
 await api('save',{action:'config',cfg});await load();error('Rules saved')
}
function metadata(l){
 let custom=typeof l.custom==='string'?JSON.parse(l.custom||'{}'):l.custom||{}
 return optional('Lead source','source',l.source)+optional('Campaign','campaign',l.campaign)+optional('Loss reason · only if confirmed','lost',l.lost)+optional('Competitor','competitor',l.competitor)+optional('Unmet request','unmet',l.unmet)+select('Follow-up reason','intent',['','High interest','Pricing question','Returning later','Unavailable service','Consultation complete'],l.intent)+D.cfg.fields.map((k,i)=>optional(k,'field'+i,custom[k])).join('')+
 (l.id?'<details><summary>Stage and owner history</summary>'+D.timeline.filter(t=>t.lead===l.id).map(t=>'<p>'+fmt(t.at)+' · '+name(t.line)+' · '+esc(t.stage)+'</p>').join('')+'</details>':'')
}
function progress(){
 const rows=R.map(r=>({...r,...JSON.parse(r.feedback)}))
 const ratings=rs=>avg(rs.filter(r=>!r.correction&&Number.isFinite(r.score)).map(r=>r.score))
 const cutoff=n=>Date.now()-n*86400000
 const group=D.lines.filter(l=>!owner||l.id===owner).map(l=>{
  const f=rows.filter(x=>x.line===l.id)
  const practices=T.filter(t=>t.report&&t.line===l.id)
  return [name(l.id),ratings(f.filter(x=>dateKey(x.at)===today())),ratings(f.filter(x=>x.at>=cutoff(7))),ratings(f.filter(x=>x.at<cutoff(7)&&x.at>=cutoff(14))),ratings(f.filter(x=>x.at>=cutoff(30))),practices.filter(t=>t.done).length+' / '+practices.length]
 })
 return card('Coaching progress',table(['Staff','Today','7 days','Prior week','30 days','Exercises done'],group))+
 '<small>Average of available scores. Corrected assessments are excluded. Review up to 300 recent assessments.</small>'+recurrence()+coaching()
}
function breakdown(a){
 return '<div class="row">'+Object.entries(a.competencies||{}).map(([k,v])=>pill(k+' · '+(v??'—'),v!=null&&v<D.cfg.threshold)).join('')+'</div><small>'+esc(a.weakness||'')+' · '+(a.policyVersion?'Policy v'+esc(a.policyVersion):'No policy reference')+'</small>'
}
async function fullSearch(){
 if(!search.trim())return error('Enter a search term first')
 const hits=(await api('search?q='+encodeURIComponent(search.trim()))).filter(c=>!owner||owner===c.line)
 pop('Matching messages',hits.map(x=>'<div class="bubble">'+chatBtn(x)+'<p>'+esc(x.body)+'</p><small>'+fmt(x.at)+'</small></div>').join('')||'No matches')
}
function feedback(id){form('Coaching note','feedback',area('Feedback for the employee','comment',T.find(t=>t.id===id)?.comment),id)}
function assignments(){return tasks()+card('Practice and feedback',table(['Exercise','Staff','Requirement','Manager note',''],T.filter(t=>t.report||t.required).map(t=>[esc(t.title),name(t.line),t.required?'Mandatory':'Recommended',esc(t.comment||'—'),admin?btn('Feedback','feedback('+t.id+')'):!t.done?btn('Practice','rehearse('+t.id+')'):''])))}
function rehearse(id){
 const t=T.find(x=>x.id===id)
 pop('Customer practice','<p>'+esc(t.title)+'</p><div id="practice" class="stack"><div class="bubble">I found someone who can do it for less. What makes your service worth paying for?</div></div><form class="stack" id="roleplay">'+area('Your reply · only visible in this exercise','reply')+'<button class="primary">Continue</button></form>')
 const f=$('#roleplay'),history=[]
 f.onsubmit=async ev=>{
  ev.preventDefault()
  const text=f.elements.reply.value.trim()
  if(!text)return
  history.push(text)
  if(history.length===1){
   $('#practice').innerHTML+='<div class="bubble out">'+esc(text)+'</div><div class="bubble">I have a deadline tomorrow. What do you need from me, and what can you promise?</div>'
   f.elements.reply.value=''
   f.querySelector('button').textContent='Submit both replies for review'
  }else{
   await api('save',{action:'complete',id,answer:'Pricing objection · '+history[0]+' | Deadline · '+history[1]})
   modal.close();await load()
  }
 }
}
function recurrence(){
 const groups={}
 for(const r of R){
  if(r.correction)continue
  for(const [key,value] of Object.entries(JSON.parse(r.feedback).competencies||{})){
   if(!Number.isFinite(value))continue
   const k=r.line+'-'+key
   const g=groups[k]??={line:r.line,key,latest:value,count:0}
   if(value<D.cfg.threshold)g.count++
  }
 }
 return card('Repeated coaching needs',table(['Staff','Skill','Below threshold','Latest score','Trend'],Object.values(groups).filter(x=>x.count>=2).map(x=>[name(x.line),esc(x.key),x.count,x.latest,x.latest>=D.cfg.threshold?pill('Improving'):pill('Review',true)])))
}
