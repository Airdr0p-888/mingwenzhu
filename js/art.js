const tiers=['普通 Common','精良 Uncommon','稀有 Rare','极品 Apex'];
function tier(id){if(typeof maxItems!=='undefined'&&maxItems===5)return id===0?3:id===1?2:id===2?1:0;const k=id%20;return k<2?3:k<7?2:k<10?1:0}

// CryptoPunks 官方头像（本地 10000 张 24x24 像素画）
// 合约编号 0-9999 -> punk0000.png ~ punk9999.png（4 位补零，与官方 CryptoPunk #id 一一对应）
// 本地图加载快、不依赖外网；万一缺图则回退到本地占位图，绝不空白。
const PUNK_BASE='assets/cryptopunks_10000_24px/punks/';
function portrait(id){
  const p=document.createElement('div');
  const num=((id%10000)+10000)%10000;          // 归一到 0-9999
  const file='punk'+String(num).padStart(4,'0')+'.png';
  const url=PUNK_BASE+file;

  // 默认先挂本地占位图（art-N），图片预加载成功后再切到 punk，避免任何空窗期
  const k=num%48;
  const artClass='art-'+(k%16)+(k>=32?' series-b':k>=16?' series-a':'');
  p.className='portrait '+artClass;
  p.setAttribute('data-dyn','1');   // 标记为动态节点，静态补水跳过
  p.setAttribute('role','img');
  p.setAttribute('aria-label','CryptoPunk #'+num);

  const probe=new Image();
  probe.onload=function(){
    p.className='portrait punk-portrait';
    p.style.setProperty('--punk-src','url("'+url+'")');
    p.setAttribute('aria-label','CryptoPunk #'+num);
  };
  probe.src=url;
  return p;
}

// 把 HTML 里静态写死的 .portrait.art-N 也换成 CryptoPunks 官方图。
// 这些节点不经过 portrait() 生成，原本显示 qbba.css 里的占位 sprite。
// 图片预加载成功后再切换，避免出现灰色空窗。
function hydrateStaticPortraits(){
  var nodes=document.querySelectorAll('.portrait[class*="art-"]');
  for(var i=0;i<nodes.length;i++){
    var el=nodes[i];
    if(el.getAttribute('data-dyn')==='1') continue;   // 动态卡片由 portrait() 自己处理
    var m=/(?:^|\s)art-(\d+)(?:\s|$)/.exec(' '+el.className+' ');
    if(!m) continue;
    var raw=parseInt(m[1],10);
    var num=((raw%10000)+10000)%10000;
    var url=PUNK_BASE+'punk'+String(num).padStart(4,'0')+'.png';
    (function(target,src,n,rawClass){
      var probe=new Image();
      probe.onload=function(){
        target.classList.remove(rawClass);
        if(!target.classList.contains('punk-portrait')) target.classList.add('punk-portrait');
        target.style.setProperty('--punk-src','url("'+src+'")');
        target.setAttribute('aria-label','CryptoPunk #'+n);
      };
      probe.src=src;
    })(el,url,num,'art-'+raw);
  }
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',hydrateStaticPortraits);
else hydrateStaticPortraits();
