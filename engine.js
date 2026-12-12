// Understands what you say. No internet or AI needed: runs on the phone.
(function(root){
const SEP = new Set([",","and","but","then","also","plus","ok","okay","alright","now","next"]);
function norm(s){
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"")
    .replace(/[’']/g,"").replace(/[.;!?:,]/g," , ").replace(/[^a-z0-9 ,]/g," ")
    .replace(/\s+/g," ").trim();
}
function stem(t){
  if(t.length<=3) return t;
  if(t.endsWith("ies")) return t.slice(0,-3)+"y";
  if(t.endsWith("oes")) return t.slice(0,-2);
  if(/(ch|sh|x|ss|z)es$/.test(t)) return t.slice(0,-2);
  if(t.endsWith("s") && !t.endsWith("ss")) return t.slice(0,-1);
  return t;
}
const SKIP = /\b(skip|skipping|not needed|dont need|do not need|no need|not bringing|not taking|wont need|not using|not doing|not serving|dont have to bring|leave it|leaving it)\b|\bno\b.*\btoday\b/;
const UNDO = /\b(uncheck|unmark|take off|undo|not done|wasnt|isnt in|actually no|my bad|mistake|didnt)\b/;
const NEG  = /\b(still|not|no|missing|need to|needs to|need|needs|have to|has to|gotta|forgot|forget|havent|hasnt|dont have|out of|later|pending|remind me)\b/;
const POS  = /\b(in|inside|loaded|load|packed|got|have|has|done|ready|check|checked|good|there|set|full|empty|on|yes|grabbed|put)\b/;

const URGENT = /\b(on the way|stop on the way|stop at|stop by|dont have any|do not have any|dont have|out of|ran out|run out|no more|none left|right now|before the event|asap|on my way)\b/;
const RESTOCK = /\b(restock|restocked|restocking|re stock|running low|run low|low on|getting low|almost out|almost gone|buy|bought|get more|need more|pick up more|order more|refill|reorder|next event|next time|after this|soon)\b/;
function chunkShop(text){ if(URGENT.test(text)) return "urgent"; if(RESTOCK.test(text)) return "restock"; return null; }
const FILLER = new Set("a an the some more any of for to we i im need needs have has got gotta gonna going will should buy restock restocked re stock get pick up order refill and so after this next event time soon on way stop by at it them that those is are be low running almost out ran run dont do not none left no right now before asap my our".split(" "));
function shopPhrase(chunk){
  const m = chunk.match(/\b(?:buy|restock|more|out of|low on|ran out of|run out of|refill|order|pick up|dont have any|dont have)\s+(.+)$/);
  if(!m) return null;
  const w = m[1].split(" ").filter(x=>x && !FILLER.has(x));
  const p = w.slice(0,4).join(" ");
  return p.length>=3 ? p : null;
}
function chunkPolarity(text){
  if(SKIP.test(text)) return "skip";
  if(UNDO.test(text)) return "undo";
  if(NEG.test(text)) return "neg";
  if(POS.test(text)) return "pos";
  return "neutral";
}

// items: [{id,name,aliases,zone}] (only the ones active today)
function buildIndex(items){
  const map = new Map();
  for(const it of items) for(const a of it.aliases){
    const toks = norm(a).split(" ").filter(Boolean).map(stem);
    const key = toks.join(" ");
    if(!map.has(key)) map.set(key,{toks,items:new Set()});
    map.get(key).items.add(it.id);
  }
  return [...map.values()].sort((a,b)=>b.toks.length-a.toks.length);
}

// returns {actions:[{id,pol}], unknownChunks:[text]}
function parse(utter, index, zones){
  const words = norm(utter).split(" ").filter(Boolean);
  const toks = words.map(stem);
  // chunks
  const chunkOf=[]; const chunks=[[]]; let c=0;
  words.forEach((w,i)=>{ if(SEP.has(w)){ c++; chunks.push([]); chunkOf.push(c); } else { chunkOf.push(c); chunks[c].push(w);} });
  const chunkTexts = chunks.map(ws=>ws.join(" "));
  let pols = chunkTexts.map(chunkPolarity);
  // neutral chunks borrow from the next chunk that has a cue, else the previous one
  const resolved = pols.slice();
  for(let i=0;i<pols.length;i++){
    if(pols[i]!=="neutral") continue;
    let p=null;
    for(let j=i+1;j<pols.length;j++) if(pols[j]!=="neutral"){p=pols[j];break;}
    if(!p) for(let j=i-1;j>=0;j--) if(pols[j]!=="neutral"){p=pols[j];break;}
    resolved[i]=p||"pos";
  }
  const used = new Array(toks.length).fill(false);
  const hits=[]; const chunkHasItem=new Set();
  for(const a of index){
    const L=a.toks.length;
    for(let i=0;i+L<=toks.length;i++){
      let ok=true;
      for(let k=0;k<L;k++){ if(used[i+k]||toks[i+k]!==a.toks[k]){ok=false;break;} }
      if(!ok) continue;
      for(let k=0;k<L;k++) used[i+k]=true;
      const ch=chunkOf[i+L-1]; chunkHasItem.add(ch);
      hits.push(...[...a.items].map(id=>({id,pol:resolved[ch],pos:i,ch})));
    }
  }
  // bulk: "everything in the fridge is in"
  const bulk=[];
  if(/\b(all|everything|every thing)\b/.test(words.join(" "))){
    const s=words.join(" ");
    for(const z of zones||[]) for(const kw of z.kw) if(new RegExp("\\b"+kw+"\\b").test(s)){
      bulk.push({zone:z.id,pol:chunkPolarity(s)==="neutral"?"pos":chunkPolarity(s)}); break;
    }
  }
  // shopping: "cleaner is in, but we need to restock it" / "no oil, I'll stop on the way"
  const shops = chunkTexts.map(chunkShop);
  for(const h of hits){
    let s = shops[h.ch];
    if(!s) for(let j=h.ch+1;j<chunkTexts.length;j++){ if(chunkHasItem.has(j)) break; if(shops[j]){ s=shops[j]; break; } }
    h.shop = s||null;
    if(shops[h.ch]==="restock") h.pol="pos";      // we have it, just buy more later
    if(shops[h.ch]==="urgent") h.pol="neg";       // don't have it: buy on the way
  }
  const shopUnknown=[];
  chunkTexts.forEach((t,i)=>{ if(!chunkHasItem.has(i) && shops[i]){ const p=shopPhrase(t); if(p) shopUnknown.push({name:p,shop:shops[i]}); } });
  hits.sort((a,b)=>a.pos-b.pos);
  const STOP=new Set("they it its theyre thats is are was were the a an to in inside need needs come came still box truck trailer fridge fridges garage house kitchen im i ive have has got loaded packed of my on put all that this those these we already there here go good done ready yes yeah too so just one more back out".split(" "));
  const unknown = chunkTexts.filter((t,i)=>t && !chunkHasItem.has(i) && /\b(in|inside|loaded|packed|got|have)\b/.test(t) && t.split(" ").some(w=>!STOP.has(w)) && !bulk.length);
  return {actions:hits.map(h=>({id:h.id,pol:h.pol,shop:h.shop})), bulk, unknown:unknown.filter(u=>!chunkShop(u)), shopUnknown};
}

const CMD = [
  ["finish", /\b(im leaving|i am leaving|driving off|drive off|heading out|lets go|lets roll|ready to go|ready to leave|done loading|im done|finish loading|finished loading|thats it|thats everything|time to go|leaving now)\b/],
  ["shop", /\b(shopping list|what do i need to buy|what do we need to buy|what do i have to buy|restock list|what to buy)\b/],
  ["status", /\b(whats left|what is left|what am i missing|what else|anything left|anything missing|status|where are we|where am i|how many left|what do i still need|whats missing|what is missing|what did i forget)\b/],
  ["quiet", /\b(be quiet|silent mode|quiet mode|stop talking|shh+|silence)\b/],
  ["talk", /\b(talk to me|talk mode|talking mode|start talking)\b/],
  ["stop", /\b(stop listening|pause listening|mic off|turn off the mic|pause the app|take a break)\b|^pause$/],
  ["undo", /^(undo|undo that|scratch that|never ?mind|go back|cancel that)$/],
  ["help", /^(help|what can i say|commands)$/],
];
function command(utter){
  const s = norm(utter).replace(/ ,/g,"").trim();
  const add = s.match(/^(?:please )?add (.+?)(?: to (?:the|my) list| for (?:this|today)(?: event)?| to this event| today)?$/);
  if(add && add[1].split(" ").length<=6) return {cmd:"add", arg:add[1]};
  for(const [name,re] of CMD) if(re.test(s)) return {cmd:name, text:s};
  return null;
}
function yesNo(utter){
  const s = norm(utter);
  if(/\b(skip|not needed|dont need|not today)\b/.test(s)) return "skip";
  if(/\b(no|nope|not yet|not there|missing|forgot|hold on|wait|negative|dont have)\b/.test(s)) return "no";
  if(/\b(yes|yeah|yep|yup|ya|yah|got it|its in|its there|they are in|theyre in|check|checked|confirmed|si|correct|loaded|good|sure|affirmative|done|in the truck)\b/.test(s)) return "yes";
  return null;
}
root.TCEngine = {norm,stem,buildIndex,parse,command,yesNo,chunkPolarity};
})(typeof window!=="undefined"?window:globalThis);
