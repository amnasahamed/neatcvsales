import {local,seed} from './local.js'
import {writeFileSync,readFileSync} from 'node:fs'
const e=local()
seed(e.db)
e.DEMO=true;e.ADMIN_KEY=crypto.randomUUID()
const worker=(await import('./worker.js')).default
const state=await(await worker.fetch(new Request('https://demo/api/state?days=30',{headers:{authorization:'Bearer '+e.ADMIN_KEY}}),e)).json()
state.messages=e.db.prepare('SELECT * FROM messages ORDER BY at DESC').all()
const html=readFileSync('index.html','utf8').replace(/let demo=.*?,D,tab/,"let demo=true,key='preview',D,tab").replace("async function api(path,data){", 'const sample='+JSON.stringify(state)+';\n'+readFileSync('sample.js','utf8')+'\nasync function unused(path,data){').replace('sessionStorage.keyValue=key;','').replace("btn('Sign out',","btn('Reset demo','location.reload()')+falseButton('Sign out',").replace('const $=',"const falseButton=()=>'', $=").replace("pill('Sample data',true)","switcher()").replace("Sales workspace</b>","Demo · resets on reload</b>")
writeFileSync('NeatCV.html',html)
