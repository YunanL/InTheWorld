import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import {cognitiveState,noteCognitiveEvent,cognitiveContext} from './cognition.js';
import { randomUUID } from 'node:crypto';

export class ResidentStore {
  constructor(directory, id, manual) {
    if (!/^[A-Za-z0-9_]{1,16}$/.test(id)) throw new Error('Invalid resident ID');
    this.directory = path.join(directory, id);
    mkdirSync(this.directory, { recursive: true });
    this.file = path.join(this.directory, 'state.json');
    this.state = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {
      id, born: new Date().toISOString(), memories: [], knowledge: manual.map((text, i) => ({
        id: `manual-${i}`, kind: 'manual', status: 'manual', text, source: 'initial-manual',
      })), objects: {}, relationships: {}, deaths: 0, pendingDeaths: [], reflections: [], calls: 0, tokens: 0,
    };
    this.state.importantEvents ||= [];
    this.state.places ||= {};
    this.state.trail ||= [];
    this.state.projects ||= [];
    this.state.resourceSources ||= [];
    this.state.surfaces ||= {};
    cognitiveState(this);
    // Rebuild only personal evidence when upgrading an existing resident.
    if(!this.state.cognition.migrated){for(const event of this.state.importantEvents)noteCognitiveEvent(this,event);this.state.cognition.migrated=true}
    this.save();
  }
  save() {
    const temporary = this.file + '.tmp';
    writeFileSync(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
  remember(kind, text, evidence = {}) {
    const entry = { id: randomUUID(), time: new Date().toISOString(), kind, text, ...evidence };
    this.state.memories.push(entry);
    noteCognitiveEvent(this,entry);
    if (['activity','daily_reflection','intention','god_broadcast','recipe_unlocked','heard','said','encounter','death','reflection','discovery','learned_claim','shared_knowledge','offer_received','offer_made','trade_started','trade_completed','trade_unconfirmed','delivery','promise','promise_assessed','place_shared','use_outcome'].includes(kind)) {
      this.state.importantEvents.push(entry);
    }
    if (this.state.memories.length > 600) this.state.memories.splice(0, this.state.memories.length - 600);
    appendFileSync(path.join(this.directory, 'events.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
    this.save();
    return entry;
  }
  object(type, actualName, appearance) {
    let entry = this.state.objects[type];
    if (!entry) {
      entry = { token: 'o_' + randomUUID().slice(0, 8), type, actualName, appearance };
      this.state.objects[type] = entry;
      this.save();
    }
    return entry;
  }
  resolveObject(token) {
    return Object.values(this.state.objects).find(object => object.token === token);
  }
  addRecipe(recipe, status, source) {
    const signature = JSON.stringify(recipe);
    let existing = this.state.knowledge.find(k => k.kind === 'recipe' && JSON.stringify(k.recipe) === signature);
    if (existing) {
      if (status === 'verified') {
        existing.sources = existing.sources || [existing.source];
        if (!existing.sources.some(s => JSON.stringify(s) === JSON.stringify(source))) existing.sources.push(source);
        existing.status = status; existing.source = source;
      }
      else if (!existing.sources?.some(s => JSON.stringify(s) === JSON.stringify(source))) {
        existing.sources = [...(existing.sources || [existing.source]), source];
      }
      this.save();
      return existing;
    }
    const entry = { id: randomUUID(), kind: 'recipe', status, source, sources: [source], recipe: structuredClone(recipe), time: new Date().toISOString() };
    this.state.knowledge.push(entry);
    this.save();
    return entry;
  }
  surface(type,actualName) {
    let entry=this.state.surfaces[type];
    if(!entry){entry={token:'s_'+randomUUID().slice(0,8),type,actualName};this.state.surfaces[type]=entry;this.save()}
    return entry;
  }
  recall(query) {
    let all = this.state.memories;
    const archive = path.join(this.directory,'events.jsonl');
    if (existsSync(archive)) all = readFileSync(archive,'utf8').split('\n').filter(Boolean).flatMap(line => {try{return [JSON.parse(line)]}catch{return []}});
    const terms=String(query).toLowerCase().split(/\s+/).filter(Boolean);
    return all.map(m => ({m,score:terms.reduce((n,t)=>n+(JSON.stringify(m).toLowerCase().includes(t)?1:0),0)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||Date.parse(b.m.time)-Date.parse(a.m.time)).slice(0,10).map(x=>x.m);
  }
  fact(key,text,evidence) {
    let entry=this.state.knowledge.find(k=>k.kind==='experience'&&k.key===key);
    if (!entry) {entry={id:randomUUID(),kind:'experience',status:'observed',key,text,samples:[]};this.state.knowledge.push(entry)}
    entry.text=text;entry.samples.push({time:new Date().toISOString(),...evidence});
    if(entry.samples.length>12)entry.samples.shift();
    this.save();return entry;
  }
  // This is the only persistent state a decision-maker receives. No other stores are read here.
  actorState(observation=null) {
    return {
      cognition:cognitiveContext(this,observation),
      memories: this.state.memories.slice(-30),
      reflections: this.state.reflections.slice(-8),
      important_social_experiences: this.state.importantEvents.slice(-20),
      personal_projects: this.state.projects,
      personal_movement: {visitedPathPoints:this.state.trail.length,exploration:this.state.exploration||null},
      known_places: Object.values(this.state.places).map(p => ({id:p.id,label:p.label,source:p.source,verified:p.verified})),
      relationships: this.state.relationships,
      world_recipe_objects:Object.values(this.state.objects).filter(o=>o.worldLabel).map(o=>({object:o.token,name:o.worldLabel,appearance:o.appearance})),
      knowledge: this.state.knowledge.map(k => {
        if (k.kind !== 'recipe') return { id: k.id, status: k.status, text: k.text, source:k.source };
        const token = type => Object.values(this.state.objects).find(o => o.type === type)?.token || null;
        return { id: k.id, status: k.status, source: k.source,
          grid: k.recipe.grid.map(row => row.map(type => type === null ? null : token(type))),
          text:k.text, ingredient_choices:k.worldChoices?.map(c=>c.map(type=>type===null?null:token(type))), result: token(k.recipe.result.id), resultCount: k.recipe.result.count, requiresTable: k.recipe.requiresTable };
      }),
    };
  }
}
