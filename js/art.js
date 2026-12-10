const tiers=['普通 Common','精良 Uncommon','稀有 Rare','极品 Apex'];
function tier(id){if(typeof maxItems!=='undefined'&&maxItems===5)return id===0?3:id===1?2:id===2?1:0;const k=id%20;return k<2?3:k<7?2:k<10?1:0}

// CryptoPunks 官方头像：全部 10000 张 24x24 像素画内嵌在单个 gallery 文件里。
// 这样无需上传 10000 个 PNG，只需一个 assets/cryptopunks_gallery.html。
// 合约编号 0-9999 -> gallery 中第 0-9999 张 <img> 的 data:image/png;base64。
const GALLERY_URL='assets/cryptopunks_gallery.html';
const PUNK_SOURCES=new Array(10000);   // 索引 0-9999 -> data URI
let punkReady=false;
const punkWaiters=[];

// 从 gallery HTML 里一次性解析出 10000 个 data URI。只 fetch 一次，之后全部走内存。
function loadPunks(){
  if(punkReady)return Promise.resolve();
  return fetch(GALLERY_URL).then(r=>{if(!r.ok)throw Error('gallery HTTP '+r.status);return r.text()})
  .then(html=>{
    const re=/src="(data:image\/png;base64,[^"]+)"/g;
    let m,i=0;
    while((m=re.exec(html))&&i<10000){PUNK_SOURCES[i++]=m[1]}
    if(i===0)throw Error('gallery 中没有找到内嵌图片');
    // 若 gallery 图片数不足 10000，其余编号回退到取模，保证不空白
    const got=i;
    for(let n=got;n<10000;n++)PUNK_SOURCES[n]=PUNK_SOURCES[n%got];
    punkReady=true;
    punkWaiters.splice(0).forEach(fn=>fn());
    console.log('[art] CryptoPunks 图库已加载 '+got+' 张（单文件）');
  }).catch(e=>{
    // 加载失败也不抛出：头像会保持本地占位图，绝不留白
    console.warn('[art] gallery 加载失败，头像使用本地占位图:',e.message);
  });
}
function onPunks(fn){if(punkReady)fn();else punkWaiters.push(fn)}

// 给一个 .portrait 节点挂上指定编号的 punk 图（data URI 直接进 --punk-src）
function applyPunk(el,num){
  const src=PUNK_SOURCES[num];
  if(!src)return false;
  el.classList.add('punk-portrait');
  el.style.setProperty('--punk-src','url("'+src+'")');
  el.setAttribute('aria-label','CryptoPunk #'+num);
  return true;
}
function normId(id){return ((Number(id)%10000)+10000)%10000}

function portrait(id){
  const p=document.createElement('div');
  const num=normId(id);
  // 默认先挂本地占位图（art-N），图库就绪后再切 punk，避免任何空窗期
  const k=num%48;
  const artClass='art-'+(k%16)+(k>=32?' series-b':k>=16?' series-a':'');
  p.className='portrait '+artClass;
  p.setAttribute('data-dyn','1');   // 标记为动态节点，静态补水跳过
  p.setAttribute('role','img');
  p.setAttribute('aria-label','CryptoPunk #'+num);
  onPunks(function(){applyPunk(p,num)});
  return p;
}

// 把 HTML 里静态写死的 .portrait.art-N 也换成 CryptoPunks 官方图。
function hydrateStaticPortraits(){
  const nodes=document.querySelectorAll('.portrait[class*="art-"]');
  for(let i=0;i<nodes.length;i++){
    const el=nodes[i];
    if(el.getAttribute('data-dyn')==='1')continue;   // 动态卡片由 portrait() 自己处理
    const m=/(?:^|\s)art-(\d+)(?:\s|$)/.exec(' '+el.className+' ');
    if(!m)continue;
    const raw=parseInt(m[1],10);
    const num=normId(raw);
    const rawClass='art-'+raw;
    onPunks(function(){
      if(applyPunk(el,num))el.classList.remove(rawClass);
    });
  }
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',hydrateStaticPortraits);
else hydrateStaticPortraits();

// 启动加载图库（单例，幂等）
loadPunks();
