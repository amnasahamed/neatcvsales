import {DatabaseSync,backup} from 'node:sqlite'
import {readFileSync,writeFileSync,existsSync,unlinkSync,mkdtempSync,rmSync} from 'node:fs'
import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
export async function archive(mode,input,output,pass){
 if(!pass||pass.length<24)throw Error('Set BACKUP_PASSWORD to at least 24 characters')
 if(existsSync(output))throw Error('Choose a new destination')
 const temp=mkdtempSync(join(tmpdir(),'neatcv-')),file=join(temp,'db')
 try{
  if(mode==='save'){
   const db=new DatabaseSync(input,{readOnly:true})
   try{await backup(db,file)}finally{db.close()}
   const salt=randomBytes(16),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',scryptSync(pass,salt,32),iv)
   const bytes=Buffer.concat([cipher.update(readFileSync(file)),cipher.final()])
   writeFileSync(output,Buffer.concat([salt,iv,cipher.getAuthTag(),bytes]),{mode:0o600,flag:'wx'})
  }else if(mode==='restore'){
   const b=readFileSync(input),cipher=createDecipheriv('aes-256-gcm',scryptSync(pass,b.subarray(0,16),32),b.subarray(16,28))
   cipher.setAuthTag(b.subarray(28,44))
   const plain=Buffer.concat([cipher.update(b.subarray(44)),cipher.final()])
   writeFileSync(file,plain,{mode:0o600})
   const db=new DatabaseSync(file,{readOnly:true})
   try{
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Failed integrity check')
    db.prepare('SELECT id FROM lines LIMIT 1').get()
   }finally{db.close()}
   writeFileSync(output,plain,{mode:0o600,flag:'wx'})
  }else throw Error('Use save or restore')
 }finally{rmSync(temp,{recursive:true,force:true})}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await archive(process.argv[2],process.argv[3],process.argv[4],process.env.BACKUP_PASSWORD)
