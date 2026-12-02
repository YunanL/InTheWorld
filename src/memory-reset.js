import {mkdirSync,readdirSync,existsSync,cpSync,rmSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ResidentStore} from './store.js';

export function resetMemoryFiles(directory,names,manual=[],now=new Date()){
 const backup=path.join(path.dirname(directory),'memory-backups',now.toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));
 mkdirSync(backup,{recursive:true,mode:0o700});
 const residents=readdirSync(directory,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.isSymbolicLink()&&/^[A-Za-z0-9][A-Za-z0-9_]{0,15}$/.test(e.name)&&existsSync(path.join(directory,e.name,'state.json'))).map(e=>e.name);
 const worldFiles=['ledger.jsonl','agreements.json'].filter(name=>existsSync(path.join(directory,'_world',name)));
 // Complete the backup before replacing any active data. Keys, config, world saves and run manifests are untouched.
 for(const name of residents)cpSync(path.join(directory,name),path.join(backup,name),{recursive:true});
 for(const name of worldFiles){mkdirSync(path.join(backup,'_world'),{recursive:true,mode:0o700});cpSync(path.join(directory,'_world',name),path.join(backup,'_world',name))}
 writeFileSync(path.join(backup,'reset.json'),JSON.stringify({created:now.toISOString(),residents,configuredResidents:names,scope:'personal-memory-and-social-records',minecraftWorld:'preserved',apiCredentials:'preserved',sessionQuota:'preserved'},null,2),{mode:0o600});
 const staging=path.join(directory,'_reset-'+randomUUID());mkdirSync(staging,{mode:0o700});
 try{
  for(const name of new Set([...residents,...names]))new ResidentStore(staging,name,manual);
  for(const name of new Set([...residents,...names])){
   rmSync(path.join(directory,name),{recursive:true,force:true});renameSync(path.join(staging,name),path.join(directory,name));
  }
  for(const name of worldFiles)rmSync(path.join(directory,'_world',name));
 }catch(error){
  // Restore the previous generation if replacement fails partway through.
  for(const name of residents){rmSync(path.join(directory,name),{recursive:true,force:true});cpSync(path.join(backup,name),path.join(directory,name),{recursive:true})}
  for(const name of worldFiles)cpSync(path.join(backup,'_world',name),path.join(directory,'_world',name));
  throw error;
 }finally{rmSync(staging,{recursive:true,force:true})}
 return {backup,residents:[...new Set([...residents,...names])],resetAt:now.toISOString()};
}
