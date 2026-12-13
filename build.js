import {readFileSync,writeFileSync} from 'node:fs'
const page=readFileSync('shell.html','utf8').replace('/*DASHBOARD*/',()=>readFileSync('dashboard.js','utf8'))
writeFileSync('index.html',page)
writeFileSync('page.js','export default '+JSON.stringify(page))
