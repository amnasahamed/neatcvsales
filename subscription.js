import {hash,check} from './core.js'

// Deliberately separate from saving a line. Only the owner can initiate enrollment.
export async function subscribe(e,db,id,secret,audit){
 const line=await db.one('SELECT * FROM lines WHERE id=? AND active=1',id)
 check(line&&typeof secret==='string'&&await hash(secret)===line.secret,'Save the line first')
 check(!await db.one('SELECT 1 FROM subscriptions WHERE line=?',id),'Update your existing Gupshup subscription instead',409)
 const token=e['GUPSHUP_'+id]
 check(token&&e.PUBLIC_ORIGIN?.startsWith('https://'),'Configure PUBLIC_ORIGIN and the app token first')
 const url=new URL('/hooks/'+id,e.PUBLIC_ORIGIN).href
 const body=new URLSearchParams({modes:'ALL,COEXISTENCE,READ,DELIVERED,SENT',tag:'NeatCV line '+id,url,version:'3',showOnUI:'true',meta:JSON.stringify({'X-NeatCV-Token':secret})})
 const result=await fetch('https://partner.gupshup.io/partner/app/'+encodeURIComponent(line.app)+'/subscription',{method:'POST',body,headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(12000)})
 check(result.ok,'Gupshup rejected the subscription. Check app permissions and modes.',502)
 const data=await result.json()
 check(data.status==='success'&&data.subscription?.id&&data.subscription.active,'Verify subscription status with Gupshup before retrying',502)
 await e.DB.batch([db.q('INSERT INTO subscriptions VALUES(?,?,?)',id,String(data.subscription.id),Date.now()),audit('subscription',id)])
 return Response.json({ok:true})
}
