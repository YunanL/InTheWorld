import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {COMMUNITY_GOAL} from './sid-mode.js';

export function normalizeConfig(input) {
  const config = structuredClone(input);
  const count = config.residentCount ?? config.residentNames?.length ?? 10;
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('居民数量须为1到1000的整数；实际承载能力取决于服务器。');
  config.residentCount = count;
  config.residentNames = Array.from({length:count}, (_, i) => config.residentNames?.[i] || `ITW${String(i+1).padStart(2,'0')}`);
  if (new Set(config.residentNames).size !== count || config.residentNames.some(id => !/^[A-Za-z0-9_]{1,16}$/.test(id))) throw new Error('居民身份必须唯一且符合 Minecraft 名称规则。');
  config.maxCallsPerResident = config.maxCallsPerResident ?? config.maxSessionModelCalls ?? 1000;
  if (!Number.isInteger(config.maxCallsPerResident) || config.maxCallsPerResident < 1) throw new Error('每位居民调用额度必须为正整数。');
  config.observerBroadcast={enabled:true,players:['newphillip'],...config.observerBroadcast};
  config.perceptionRadius ??= 48;
  if(!Number.isInteger(config.perceptionRadius)||config.perceptionRadius<8||config.perceptionRadius>96)throw new Error('视野距离须为8到96格的整数。');
  config.hearingRadius ??= 7;
  config.decisionIntervalMs ??= 500;config.minDecisionGapMs ??= 1500;
  config.cognition={enabled:true,reviewIntervalMs:120000,reviewMinEvents:12,maxDialogueTurns:8,...config.cognition};
  config.experimentMode ||= 'discovery';
  if(!['sid','discovery'].includes(config.experimentMode))throw new Error('未知实验模式。');
  config.communityGoal ||= COMMUNITY_GOAL;
  config.residentApis ||= {};
  config.exploration = {enabled:false,initialMoves:6,stationaryActions:3,idleMs:20000,...config.exploration};
  for (const id of config.residentNames) {
    const api = config.residentApis[id];
    if (!api) continue;
    const endpoint = new URL(api.apiUrl || config.apiUrl);
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['127.0.0.1','localhost'].includes(endpoint.hostname))) throw new Error('API地址须使用HTTPS，本地模型可使用本机HTTP。');
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('API地址中不能包含凭据或查询参数。');
    if (typeof api.model !== 'string' || !api.model.trim()) throw new Error('请填写模型名称。');
  }
  config.exchangePolicy ||= 'voluntary';
  if (!['voluntary','protected'].includes(config.exchangePolicy)) throw new Error('未知交换制度。');
  return config;
}

export function readKeys(file) {
  return file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}
export function apiFor(config, id) {
  const custom = config.residentApis?.[id];
  return {
    ...custom,
    apiUrl:custom?.apiUrl || config.apiUrl,
    model:custom?.model || config.model,
    keyRef:custom?.keyRef || id,
    inheritKey:custom?.inheritKey ?? true,
  };
}
export function resolveKey(config, id) {
  const api = apiFor(config,id);
  const own = readKeys(config.credentialsFile)[api.keyRef];
  if (own) return own;
  if (api.envKey && process.env[api.envKey]) return process.env[api.envKey];
  if (api.inheritKey) return process.env.DEEPSEEK_API_KEY || readKeys(config.keyFile).DEEPSEEK_API_KEY || '';
  return '';
}
export function publicSettings(config) {
  return {
    experimentMode:config.experimentMode,communityGoal:config.communityGoal,
    residentCount:config.residentCount, maxCallsPerResident:config.maxCallsPerResident,
    cognitionEnabled:!!config.cognition.enabled,perceptionRadius:config.perceptionRadius,exchangePolicy:config.exchangePolicy,explorationEnabled:!!config.exploration?.enabled,
    residents:config.residentNames.map(id => {
      const api=apiFor(config,id);
      return {id,apiUrl:api.apiUrl,model:api.model,inheritKey:api.inheritKey,configured:!!resolveKey(config,id),
        dedicated:!!readKeys(config.credentialsFile)[api.keyRef] || !!(api.envKey && process.env[api.envKey])};
    }),
  };
}
export function atomicJSON(file,value,mode=0o600) {
  mkdirSync(path.dirname(file),{recursive:true});
  const temporary=file+'.tmp';
  writeFileSync(temporary,JSON.stringify(value,null,2),{mode});chmodSync(temporary,mode);renameSync(temporary,file);
}
export function applySettings(config, patch, configPath) {
  const next=structuredClone(config);
  if (patch.residentCount !== undefined) {
    next.residentCount=patch.residentCount;
    next.residentNames=next.residentNames.slice(0,patch.residentCount);
  }
  if (patch.cognitionEnabled !== undefined) next.cognition={...next.cognition,enabled:!!patch.cognitionEnabled};
  if (patch.perceptionRadius !== undefined) next.perceptionRadius=patch.perceptionRadius;
  if (patch.maxCallsPerResident !== undefined) next.maxCallsPerResident=patch.maxCallsPerResident;
  if (patch.exchangePolicy !== undefined) next.exchangePolicy=patch.exchangePolicy;
  if (patch.explorationEnabled !== undefined) next.exploration={...next.exploration,enabled:!!patch.explorationEnabled};
  const secrets=readKeys(config.credentialsFile);
  for (const api of patch.residents || []) {
    if (!/^[A-Za-z0-9_]{1,16}$/.test(api.id)) throw new Error('无效居民身份。');
    const previous=apiFor(config,api.id);
    // Existing credentials never silently follow a changed endpoint.
    if (api.apiUrl !== previous.apiUrl && !api.apiKey && !api.confirmEndpointChange) throw new Error('更换API地址时请重新输入密钥，或明确确认使用已有密钥。');
    next.residentApis[api.id]={apiUrl:api.apiUrl,model:api.model,keyRef:api.id,inheritKey:!!api.inheritKey};
    if (api.apiKey) secrets[api.id]=String(api.apiKey).trim();
    if (api.clearKey) delete secrets[api.id];
  }
  const normalized=normalizeConfig(next);
  if (config.credentialsFile) atomicJSON(config.credentialsFile,secrets);
  if (configPath) atomicJSON(configPath,normalized);
  return normalized;
}
