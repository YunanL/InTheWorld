import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {readFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {Society} from './social.js';
import {Resident} from './resident.js';
import {normalizeConfig,publicSettings,applySettings,atomicJSON,apiFor} from './settings.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function createLaboratory(input,directory=path.join(root,'data'),options={}) {
  mkdirSync(directory,{recursive:true});
  const config=normalizeConfig({...input,credentialsFile:input.credentialsFile||path.join(directory,'_private','api-keys.json')});
  const world=new Society(config,path.join(directory,'_world'));
  const runId=randomUUID();
  atomicJSON(path.join(directory,'_world','runs',runId+'.json'),{runId,created:new Date().toISOString(),population:config.residentNames,experimentMode:config.experimentMode,communityGoal:config.communityGoal,cognition:config.cognition,architecture:'sid-inspired-controller-parallel-modules-v1',observerBroadcast:config.observerBroadcast,worldInformationPolicy:'native-recipe-book-per-player',exploration:config.exploration,exchangePolicy:config.exchangePolicy,initialManual:config.initialManual,decisionIntervalMs:config.decisionIntervalMs,perceptionRadius:config.perceptionRadius,hearingRadius:config.hearingRadius,visionPolicy:'near-detail-and-sampled-panoramic-rays',interactionRadius:config.interactionRadius,maxCallsPerResident:config.maxCallsPerResident,minecraftVersion:config.minecraftVersion,worldSnapshot:'existing-world-not-copied',models:config.residentNames.map(id=>({resident:id,model:apiFor(config,id).model,apiUrl:apiFor(config,id).apiUrl}))});
  const budgets=new Map();
  const lab={config,world,directory,configPath:options.configPath};
  const configureResidents=next=>{
    for(const name of next.residentNames){
      const existing=world.residents.get(name);
      if(existing){existing.applyConfig(next);continue}
      const budget=budgets.get(name)||{used:0,limit:next.maxCallsPerResident};budgets.set(name,budget);
      world.residents.set(name,new Resident(name,next,directory,world,budget));
    }
    for(const name of world.residents.keys())if(!next.residentNames.includes(name))world.residents.delete(name);
  };
  configureResidents(config);
  lab.budget={get used(){return [...budgets.values()].reduce((sum,b)=>sum+b.used,0)},get limit(){return [...world.residents.values()].reduce((sum,r)=>sum+r.budget.limit,0)}};
  lab.summary=()=>({experiment:{mode:lab.config.experimentMode,communityGoal:lab.config.communityGoal,memoryProtected:true},runId,time:new Date().toISOString(),budget:{used:lab.budget.used,limit:lab.budget.limit,
    inFlight:[...world.residents.values()].reduce((n,r)=>n+r.moduleInFlight(),0),mode:'parallel-independent'},
    residents:[...world.residents.values()].map(r=>r.observerView()),
    society:{activities:[...world.activities.values()],exchangePolicy:lab.config.exchangePolicy,events:world.ledger.view(),totals:world.ledger.totals(),offers:[...world.offers.values()].slice(-100),promises:[...world.promises.values()].slice(-100)}});
  lab.resetMemories=()=>{const error=new Error('当前项目保留历史数据库，记忆归零已停用。');error.status=403;throw error;};
  lab.reconfigure=patch=>{
    if([...world.residents.values()].some(r=>r.bot||r.reconnectTimer||r.moduleInFlight()>0||r.activeOperation)){
      const error=new Error('请先让所有居民离线，等待在途操作结束，再修改人数或API。');error.status=409;throw error;
    }
    const next=applySettings(lab.config,patch,lab.configPath);lab.config=next;world.config=next;configureResidents(next);
    return publicSettings(next);
  };
  return lab;
}

export function createRequestHandler(lab) {
  return async function handler(request,response){
    const json=(status,data)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(JSON.stringify(data))};
    try{
      const config=lab.config,url=new URL(request.url,'http://127.0.0.1');
      if(!['127.0.0.1','localhost'].includes(String(request.headers.host||'').split(':')[0]))return json(403,{error:'仅支持本机访问。'});
      if(request.method==='GET'&&url.pathname==='/api/world')return json(200,lab.summary());
      if(request.method==='GET'&&url.pathname==='/api/settings')return json(200,publicSettings(config));
      if(request.method==='POST'&&['/api/control','/api/settings','/api/memory-reset'].includes(url.pathname)){
        if(!['http://127.0.0.1:'+config.dashboardPort,'http://localhost:'+config.dashboardPort].includes(request.headers.origin)||!request.headers['content-type']?.startsWith('application/json'))return json(403,{error:'仅允许观察窗口本身执行控制。'});
        let body='';for await(const chunk of request){body+=chunk;if(body.length>1024*1024)return json(413,{error:'请求过大。'})}
        const input=JSON.parse(body);
        if(url.pathname==='/api/memory-reset')return json(200,lab.resetMemories());
        if(url.pathname==='/api/settings')return json(200,lab.reconfigure(input));
        if(!['start','pause','resume','disconnect'].includes(input.command))return json(400,{error:'未知操作。'});
        const targets=input.resident?[lab.world.residents.get(input.resident)].filter(Boolean):[...lab.world.residents.values()];
        for(const r of targets){
          if(input.command==='start'){r.connect();r.setPaused(false)}
          if(input.command==='pause')r.setPaused(true);
          if(input.command==='resume'&&r.ready)r.setPaused(false);
          if(input.command==='disconnect')r.disconnect();
        }
        return json(200,lab.summary());
      }
      const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
      const file=files[url.pathname];if(request.method!=='GET'||!file)return json(404,{error:'未找到。'});
      response.writeHead(200,{'Content-Type':file[1],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'"});
      response.end(readFileSync(path.join(root,'public',file[0])));
    }catch(error){json(error.status||400,{error:/^[\u4e00-\u9fff]/.test(error.message)?error.message:'操作未完成，请检查本地配置；密钥不会回传。'})}
  };
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const configPath=path.join(root,'config.json'),lab=createLaboratory(JSON.parse(readFileSync(configPath,'utf8')),path.join(root,'data'),{configPath});
  const server=http.createServer(createRequestHandler(lab));
  server.on('error',error=>{console.error('观察窗口启动失败：',error.code||'监听失败');process.exitCode=1});
  server.listen(lab.config.dashboardPort,'127.0.0.1',()=>{
    const url=`http://127.0.0.1:${lab.config.dashboardPort}`;
    console.log(`InTheWorld — ${url}\n${lab.config.residentCount}位居民已准备；进入世界后，各自API并行请求，记忆独立。`);
    if(process.platform==='darwin')execFile('/usr/bin/open',[url],()=>{});
  });
  const stop=()=>{for(const r of lab.world.residents.values())r.disconnect();server.close();setTimeout(()=>process.exit(0),4500).unref()};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
