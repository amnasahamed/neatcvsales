import {bytes,check,day,hash,hex,permissions} from './core.js'

const sessionAge=8*3600
const lockMs=15*60*1000
const dayMs=24*3600*1000
const usernameOf=value=>typeof value==='string'?value.trim().toLowerCase():''
const usernameOK=/^[a-z0-9][a-z0-9._-]{2,39}$/
const info=async e=>{
 check(typeof e.PIN_PEPPER==='string'&&e.PIN_PEPPER.length>=32,'PIN sign-in has not been configured by the workspace owner',503)
 return crypto.subtle.importKey('raw',bytes(e.PIN_PEPPER),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}
const signatureData=(username,salt,pin)=>bytes(JSON.stringify(['neatcv-pin-v1',username,salt,pin]))
const fromHex=s=>Uint8Array.from(s.match(/../g),n=>parseInt(n,16))
const randomToken=()=>hex(crypto.getRandomValues(new Uint8Array(32)))
function newPin(digits=8){
 const size=10**digits,ceiling=Math.floor(4294967296/size)*size,candidate=new Uint32Array(1)
 do{crypto.getRandomValues(candidate)}while(candidate[0]>=ceiling)
 return String(candidate[0]%size).padStart(digits,'0')
}
// The owner signs in with a PIN only (4-6 digits); staff accounts keep 8-digit PINs.
const ownerPinOK=/^\d{4,6}$/
function origin(req){
 const url=new URL(req.url)
 check(url.protocol==='https:'||url.hostname==='127.0.0.1','HTTPS is required',403)
 check(req.headers.get('origin')===url.origin,'Open the workspace directly and try again',403)
}
const cookieName=req=>new URL(req.url).protocol==='https:'?'__Host-neatcv_session':'neatcv_local_session'
const cookie=(req,token,maxAge)=>cookieName(req)+'='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(new URL(req.url).protocol==='https:'?'; Secure':'')
function cookieToken(req){
 const prefix=cookieName(req)+'='
 const token=(req.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(prefix))?.slice(prefix.length)
 return /^[a-f0-9]{64}$/.test(token||'')?token:null
}

async function limit(db,scope,value,max,now,window=lockMs){
 const bucket=await hash('pin:'+scope+':'+value)
 const r=await db.one(`INSERT INTO limits VALUES(?,1,?)
 ON CONFLICT(bucket) DO UPDATE SET n=CASE WHEN expires<=? THEN 1 ELSE min(n+1,?) END,
 expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING n,expires`,bucket,now+window,now,max+1,now)
 if(r.n>max)throw Response.json({error:'Too many sign-in attempts. Try again in a few minutes.'},{status:429,headers:{'Retry-After':String(Math.ceil((r.expires-now)/1000))}})
}
async function readSignIn(req){
 const reader=req.body?.getReader()
 check(reader,'Enter your username and PIN')
 const buf=new Uint8Array(1024)
 let size=0
 while(true){
  const {done,value}=await reader.read()
  if(done)break
  if(size+value.length>buf.length){
   await reader.cancel()
   check(false,'Sign-in data is too large',413)
  }
  buf.set(value,size)
  size+=value.length
 }
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,size)))}
 catch{check(false,'Invalid sign-in data')}
}

// One-time owner bootstrap: an operator can insert a pin_setup row (salt + SHA-256 of salt:PIN)
// directly in D1 when the workspace key is unavailable. The first correct sign-in creates the
// real peppered owner account and deletes the setup row. Ignored once an owner PIN exists.
async function claimOwnerSetup(db,e,pin,now){
 let setup=null
 try{setup=await db.one("SELECT salt,digest FROM pin_setup WHERE username='owner'")}catch{return}
 if(!setup||await hash(setup.salt+':'+pin)!==setup.digest)return
 if(await db.one("SELECT 1 FROM pin_accounts WHERE username='owner'"))return void await db.run("DELETE FROM pin_setup WHERE username='owner'")
 const salt=randomToken(),verifier=hex(await crypto.subtle.sign('HMAC',await info(e),signatureData('owner',salt,pin)))
 await e.DB.batch([
  db.q("INSERT INTO people(name,role,line,permissions,expires) VALUES('Owner','admin',NULL,?,253402300799000)",JSON.stringify(permissions)),
  db.q("INSERT INTO pin_accounts(username,salt,verifier,person) VALUES('owner',?,?,last_insert_rowid())",salt,verifier),
  db.q("DELETE FROM pin_setup WHERE username='owner'"),
  db.q("INSERT INTO audit VALUES(?,'admin','Owner PIN set up from one-time setup PIN','owner')",now)
 ])
}

export async function sessionRoute(req,e,db,path){
 check(req.method==='POST','Method not allowed',405)
 origin(req)
 const now=Date.now(),old=cookieToken(req)
 if(path==='/api/auth/logout'){
  if(old)await db.run('DELETE FROM browser_sessions WHERE digest=?',await hash(old))
  return Response.json({ok:true},{headers:{'Set-Cookie':cookie(req,'',0)}})
 }
 check(/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''),'JSON required',415)
 await limit(db,'ip',req.headers.get('cf-connecting-ip')||'local',30,now)
 const body=await readSignIn(req)
 const username=body?.username==null||body.username===''?'owner':usernameOf(body.username),pin=body?.pin
 check(usernameOK.test(username)&&typeof pin==='string'&&(username==='owner'?ownerPinOK:/^\d{8}$/).test(pin),username==='owner'?'Enter your 4–6 digit PIN':'Enter your username and 8-digit PIN')
 await limit(db,'user',username,5,now)
 // Short PINs: also cap guesses per day so a 4-digit PIN cannot be brute-forced in days.
 await limit(db,'userday',username,20,now,dayMs)
 if(username==='owner')await claimOwnerSetup(db,e,pin,now)
 const key=await info(e)
 const row=await db.one(`SELECT p.id,a.salt,a.verifier,p.expires FROM pin_accounts a JOIN people p ON p.id=a.person
 WHERE a.username=? AND p.revoked=0 AND p.expires>?`,username,now)
 const ok=await crypto.subtle.verify('HMAC',key,row?fromHex(row.verifier):new Uint8Array(32),
  signatureData(username,row?.salt||'none',pin))
 check(row&&ok,'Username or PIN is incorrect',401)
 const token=randomToken(),expiry=Math.min(row.expires,now+sessionAge*1000)
 await e.DB.batch([
  ...(old?[db.q('DELETE FROM browser_sessions WHERE digest=?',await hash(old))]:[]),
  db.q('INSERT INTO browser_sessions VALUES(?,?,?,?)',await hash(token),row.id,row.salt,expiry),
  db.q('DELETE FROM limits WHERE bucket IN(?,?)',await hash('pin:user:'+username),await hash('pin:userday:'+username)),
  db.q("INSERT INTO audit VALUES(?,?,'PIN sign-in','')",now,'user '+row.id)
 ])
 return Response.json({ok:true},{headers:{'Set-Cookie':cookie(req,token,Math.floor((expiry-now)/1000))}})
}

export async function pinUser(req,db){
 const token=cookieToken(req)
 if(!token||new URL(req.url).pathname.startsWith('/v1/'))return null
 if(req.method!=='GET'&&req.method!=='HEAD')origin(req)
 const now=Date.now()
 return db.one(`SELECT p.id,p.name,p.role,p.line,p.permissions FROM browser_sessions s JOIN people p ON p.id=s.person
 JOIN pin_accounts a ON a.person=p.id AND a.salt=s.version
 WHERE s.digest=? AND s.expires>? AND p.expires>? AND p.revoked=0`,await hash(token),now,now)
}

export async function managePin(b,db,audit,e){
 const reset=b.action==='resetPin', now=Date.now()
 const current=reset?await db.one(`SELECT a.username,a.person FROM pin_accounts a JOIN people p ON p.id=a.person
 WHERE a.person=? AND p.revoked=0 AND p.expires>?`,Number(b.id),now):null
 if(reset)check(current,'PIN account is unavailable',404)
 const mode=b.action==='ownerPin',role=mode?'admin':b.role
 const username=current?.username||(mode?'owner':usernameOf(b.username))
 if(!reset){
  check(usernameOK.test(username),'Use 3–40 letters, digits, dots, dashes or underscores for the username')
  check(mode||username!=='owner','That username is reserved')
  check(!await db.one('SELECT 1 FROM pin_accounts WHERE username=?',username),'That username already exists',409)
 }
 const isOwner=username==='owner',chosen=typeof b.pin==='string'?b.pin.trim():''
 check(!chosen||(isOwner&&ownerPinOK.test(chosen)),isOwner?'Choose a PIN of 4–6 digits':'Staff PINs are generated automatically')
 const pin=chosen||newPin(isOwner?6:8),salt=randomToken()
 const verifier=hex(await crypto.subtle.sign('HMAC',await info(e),signatureData(username,salt,pin)))
 const record=audit(reset?'PIN reset':'PIN account created',username)
 if(reset){
  await e.DB.batch([db.q('UPDATE pin_accounts SET salt=?,verifier=? WHERE person=?',salt,verifier,current.person),
   db.q('DELETE FROM browser_sessions WHERE person=?',current.person),
   db.q('DELETE FROM limits WHERE bucket IN(?,?)',await hash('pin:user:'+username),await hash('pin:userday:'+username)),record])
 }else{
  const duration=Number(b.duration),name=mode?'Owner':b.name?.trim()
  check(name&&name.length<=100&&(mode||['staff','manager'].includes(role)),'Enter a name and choose a role')
  check(mode||(Number.isInteger(duration)&&duration>=1&&duration<=365),'Choose 1–365 days')
  check(role!=='staff'||[1,2,3,4,5].includes(+b.line),'Choose a WhatsApp line')
  const rights=mode?permissions:(typeof b.permissions==='string'?b.permissions:'').split(',').filter(x=>permissions.includes(x))
  try{
   await e.DB.batch([db.q('INSERT INTO people(name,role,line,permissions,expires) VALUES(?,?,?,?,?)',name,role,role==='staff'?+b.line:null,JSON.stringify(rights),mode?253402300799000:now+duration*day),
    db.q('INSERT INTO pin_accounts(username,salt,verifier,person) VALUES(?,?,?,last_insert_rowid())',username,salt,verifier),record])
  }catch(err){
   check(!await db.one('SELECT 1 FROM pin_accounts WHERE username=?',username),'That username already exists',409)
   throw err
  }
 }
 return Response.json({username,pin})
}
