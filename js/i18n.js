'use strict';
(()=>{
 const dict=window.QBBA_TRANSLATIONS||{}, originals=new WeakMap(),attributes=new WeakMap();
 let language='en';try{language=localStorage.getItem('qbba-language')==='zh'?'zh':'en';}catch{}
 const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const templates=[];
 for(const [source,target] of Object.entries(dict)){
  if(!source.includes('${'))continue;
  const slots=source.match(/\$\{[^}]*\}/g)||[];
  if(!slots.every(s=>target.includes(s)))continue;
  try{templates.push({pattern:new RegExp('^'+source.split(/\$\{[^}]*\}/).map(escape).join('([\\s\\S]*?)')+'$'),slots,target});}catch{}
 }
 function english(value){
  const key=value.trim();if(dict[key])return value.replace(key,dict[key]);
  for(const {pattern,slots,target} of templates){const match=key.match(pattern);if(match){let result=target;slots.forEach((s,i)=>{result=result.replace(s,english(match[i+1]));});return result;}}
  return value;
 }
 function translateText(node){
  if(!node.parentElement||node.parentElement.closest('script,style,textarea,[data-no-translate]'))return;
  let state=originals.get(node);if(!state||node.nodeValue!==state.rendered)state={source:node.nodeValue};
  state.rendered=language==='en'?english(state.source):state.source;
  originals.set(node,state);if(node.nodeValue!==state.rendered)node.nodeValue=state.rendered;
 }
 function scan(root){
  if(root.nodeType===3){translateText(root);return;}
  if(root.nodeType!==1&&root.nodeType!==9)return;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode())translateText(node);
  const elements=root.querySelectorAll?.('[placeholder],[aria-label],[title],[alt]')||[];
  for(const element of elements){let saved=attributes.get(element)||{};
   for(const key of ['placeholder','aria-label','title','alt']){const current=element.getAttribute(key);if(current===null)continue;let state=saved[key];if(!state||state.rendered!==current)state={source:current};state.rendered=language==='en'?english(state.source):state.source;saved[key]=state;if(current!==state.rendered)element.setAttribute(key,state.rendered);}
   attributes.set(element,saved);
  }
 }
 const button=document.getElementById('languageToggle');
 function apply(){document.documentElement.lang=language==='en'?'en':'zh-CN';document.title='CRYPTOPUNKS · Pixel Club';scan(document.body);button.textContent=language==='en'?'中文':'EN';button.setAttribute('aria-label',language==='en'?'Switch to Chinese':'切换至英文');}
 button.onclick=()=>{language=language==='en'?'zh':'en';try{localStorage.setItem('qbba-language',language);}catch{}apply();};
 apply();
 const observer=new MutationObserver(records=>{observer.disconnect();for(const r of records){if(r.type==='characterData')scan(r.target);else if(r.type==='childList')r.addedNodes.forEach(scan);else scan(r.target.parentElement||r.target);}observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','aria-label','title','alt']});});
 observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','aria-label','title','alt']});
 window.QBBA_I18N={get language(){return language},translate:english};
})();
