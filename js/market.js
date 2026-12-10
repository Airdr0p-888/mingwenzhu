'use strict';
let marketSeed=Date.now()>>>0, marketVersion='', hashIndex, searchTimer;
window.apeDigest=id=>E.sha256(E.toUtf8Bytes(JSON.stringify({collection:'QBBA',network:NETWORK.id,id,tier:tier(id),artwork:id%48,version:'illustration-v3'})));
function randomRank(id){let x=(id^marketSeed)>>>0;x=Math.imul(x^(x>>>16),0x45d9f3b);x=Math.imul(x^(x>>>16),0x45d9f3b);return (x^(x>>>16))>>>0}
async function readGroups(ids,seq){
 const source=vault,groups=[...new Set(ids.filter(id=>!stateById.has(id)).map(id=>Math.floor(id/100)*100))];let cursor=0,done=0;
 const blockTag=groups.length?await rpc.getBlockNumber():undefined;
 await Promise.all(Array.from({length:Math.min(4,groups.length)},async()=>{while(cursor<groups.length){const start=groups[cursor++];if(seq!==gallerySeq)return;const [states,owners]=await source.items(start,Math.min(100,maxItems-start),{blockTag});if(seq!==gallerySeq||source!==vault)return;states.forEach((state,i)=>stateById.set(start+i,{state:Number(state),owner:owners[i]}));done++;if(groups.length>4)el('catalogStatus').textContent=`正在同步全系列状态 ${done} / ${groups.length} 批…`;}}));
}
window.renderMarket=async()=>{
 const seq=++gallerySeq,filter=el('filter').value,q=el('search').value.trim().toLowerCase(),size=Number(el('pageSize').value);
 try{
 let ids=filter==='mine'?myIds.slice():Array.from({length:maxItems},(_,i)=>i);
 if(q){let target=-1;if(/^\d+$/.test(q))target=Number(q);else if(/^(0x)?[a-f0-9]{64}$/.test(q)){if(!hashIndex){hashIndex=new Map();for(let id=0;id<10000;id++)hashIndex.set(apeDigest(id).slice(2),id)}target=hashIndex.get(q.replace(/^0x/,''))??-1}ids=ids.filter(id=>id===target)}
 if(filter==='available'||filter==='pooled'){if(!ready)ids=[];else{await readGroups(ids,seq);if(seq!==gallerySeq)return;ids=ids.filter(id=>stateById.get(id)?.state===(filter==='available'?0:2))}}
 const sort=el('sort').value;if(sort==='rarity')ids.sort((a,b)=>tier(b)-tier(a)||a-b);else if(sort==='random')ids.sort((a,b)=>randomRank(a)-randomRank(b));else ids.sort((a,b)=>a-b);
 const count=ids.length,pages=Math.max(1,Math.ceil(count/size));page=Math.max(1,Math.min(page,pages));const shown=ids.slice((page-1)*size,page*size);
 if(ready)await readGroups(shown,seq);if(seq!==gallerySeq)return;
 el('galleryGrid').replaceChildren(...shown.map(id=>makeCard(id)));
 if(!shown.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent=!ready&&filter!=='all'?'请先加载合约，再查询真实持有和可铸造状态。':filter==='mine'&&!account?'连接钱包查看你的铭文。':'没有匹配的铭文。';el('galleryGrid').append(empty)}
 el('pageText').textContent=`${page} / ${pages}`;el('pageJump').value=page;el('pageJump').max=pages;el('prev').disabled=page<=1;el('next').disabled=page>=pages;
 el('galleryRange').textContent=count?`${(page-1)*size+1}–${Math.min(page*size,count)} / ${count.toLocaleString()}`:'0 个结果';el('galleryTotal').textContent=maxItems.toLocaleString();
 el('galleryMode').textContent=ready?`链上系列 · ${maxItems===5?'快速测试 5 张':'完整模式'}`:'完整系列预览 · 未加载合约';
 el('catalogStatus').textContent=ready?'编号与状态来自测试网合约；48 款插画循环用于展示。':'48 款插画样稿循环展示；10,000 个编号预览，不代表 10,000 款独立画稿。';
 }catch(e){if(seq===gallerySeq){el('catalogStatus').textContent='链上状态读取失败，请刷新重试。';throw e}}
};
window.refreshMarket=async(block,minted,held)=>{
 const source=vault;const [pooled,burned,weight,received,paid,escrow,balance,last]=await Promise.all([source.pooledAvailable(),source.totalBurned(),source.totalWeight(),source.dividendsReceived(),source.dividendsPaid(),source.escrowBnb(),token.balanceOf(source.target),account?source.lastMintBlock(account):0n]);if(source!==vault)return;
 const [spent,burnedBuy,paidWallet,pendingWallet,queued]=await Promise.all([source.buybackSpentBnb(),source.buybackTokensBurned(),source.walletPaidBnb(),source.walletPendingBnb(),source.pendingDividendBnb()]);if(source!==vault)return;
 for(const [id,value]of[['buybackSpent',fmt(spent,8)],['buybackBurned',fmt(burnedBuy,2)],['walletPaid',fmt(paidWallet,8)],['walletPending',fmt(pendingWallet,8)],['queuedDividends',fmt(queued,8)]])el(id).textContent=value;
 const version=[source.target,block.number,account].join(':');if(version!==marketVersion){stateById.clear();marketVersion=version}
 const booked=await source.requestsTotal();const percent=Number(booked)*100/maxItems;
 for(const [id,value] of Object.entries({headerBlock:'#'+block.number,progressText:`${booked.toLocaleString()} / ${maxItems.toLocaleString()} 已预约 · ${minted} 已发卡`,progressPercent:percent.toFixed(1)+'%',progressPhase:el('phase').textContent,countHeld:held.toLocaleString(),countPooled:pooled.toLocaleString(),countAvailable:(BigInt(maxItems)-minted).toLocaleString(),countRefunded:(minted-held-pooled).toLocaleString(),indexedBlock:'最近同步区块 #'+block.number,totalWeight:(Number(weight)/10).toLocaleString()+'×',totalBurned:fmt(burned,0)+' CRYPTOPUNKS',dividendsReceived:fmt(received,8)+' BNB',dividendsPaid:fmt(paid,8)+' BNB',escrowBnb:fmt(escrow,5)+' BNB',vaultTokenBalance:fmt(balance,0)+' CRYPTOPUNKS',ruleSupply:maxItems.toLocaleString(),ruleWindow:maxItems===5?'10 分钟':'7 天',myMintStatus:account?(Number(last)===block.number?'本钱包已在当前区块铸造，请等待下一区块。':'本钱包当前区块尚未铸造。'):'连接钱包后显示本区块铸造状态。'})){if(el(id))el(id).textContent=value}
 el('progressBar').style.width=percent+'%';document.querySelector('.mint-progress').setAttribute('aria-valuenow',percent);
 for(const [id,address]of[['vaultExplorer',vault.target],['tokenExplorer',token.target]]){el(id).href=EXPLORER+'/address/'+address;el(id).target='_blank';el(id).rel='noopener noreferrer'}
 el('openDex').href=opened?'https://pancakeswap.finance/swap?chain='+NETWORK.dex+'&outputCurrency='+token.target:'#launch';el('openDex').textContent=opened?'在 PancakeSwap 交易':'开池后进入 DEX';el('openDex').target=opened?'_blank':'_self';el('openDex').rel='noopener noreferrer';
};
async function quote(exactBuy=false){
 el('quoteDetails').open=true;
 if(!ready||!opened)throw Error('请先加载已成功开池的 CRYPTOPUNKS 测试网合约。');
 const r=new E.Contract(ROUTER,[...dexAbi,'function getAmountsIn(uint256,address[]) view returns(uint256[])'],rpc),buy=el('quoteSide').value==='buy';let amount;
 if(exactBuy){const gross=(E.parseEther('50000')*100n+97n)/98n;const a=await r.getAmountsIn(gross,[WBNB,token.target]);amount=a[0];el('quoteAmount').value=E.formatEther(amount);el('parityQuote').textContent=fmt(amount,8)+' BNB';}else{const raw=el('quoteAmount').value.trim();if(!/^\d+(\.\d{1,18})?$/.test(raw))throw Error('请输入有效的正数金额（最多 18 位小数）。');amount=E.parseEther(raw)}
 if(amount<=0n)throw Error('报价金额必须大于零。');const a=await r.getAmountsOut(buy?amount:amount*98n/100n,buy?[WBNB,token.target]:[token.target,WBNB]);const net=buy?a[1]*98n/100n:a[1];el('quoteResult').textContent=fmt(net,buy?3:8)+(buy?' CRYPTOPUNKS':' BNB');el('quoteTimestamp').textContent='查询时间 '+new Date().toLocaleTimeString('zh-CN')+' · 估算含税，不含 Gas';
 const url=new URL('https://pancakeswap.finance/swap');url.searchParams.set('chain','bscTestnet');url.searchParams.set('inputCurrency',buy?'BNB':token.target);url.searchParams.set('outputCurrency',buy?token.target:'BNB');url.searchParams.set('exactAmount',E.formatEther(amount));url.searchParams.set('exactField','input');el('openDex').href=url.href;
}
function resetQuote(){el('quoteResult').textContent='—';el('quoteTimestamp').textContent='金额已更新，请重新获取报价。';el('quoteAmountLabel').textContent=el('quoteSide').value==='buy'?'支付 BNB':'支付 CRYPTOPUNKS'}
el('quoteButton').onclick=()=>run(()=>quote());el('quoteSide').onchange=resetQuote;el('quoteAmount').oninput=resetQuote;
el('quoteBuy50k').onclick=()=>run(async()=>{el('quoteSide').value='buy';resetQuote();await quote(true)});el('quoteSell25k').onclick=()=>run(async()=>{el('quoteSide').value='sell';el('quoteAmount').value='25000';resetQuote();await quote()});
for(const id of ['filter','sort','pageSize'])el(id).onchange=()=>{page=1;run(renderGallery)};
el('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;renderGallery().catch(e=>toast(errorText(e)))},180)};
el('randomize').onclick=()=>{marketSeed=(Math.random()*4294967296)>>>0;el('sort').value='random';page=1;run(renderGallery)};
el('jumpForm').onsubmit=e=>{e.preventDefault();page=Number(el('pageJump').value)||1;run(renderGallery)};
document.querySelectorAll('[data-open]').forEach(button=>button.onclick=()=>el(button.dataset.open).showModal());
for(const id of ['rulesDialog','theoryDialog'])el(id).onclick=e=>{if(e.target===el(id))el(id).close()};
el('hashDemo').onclick=()=>{el('hashReadout').textContent=E.sha256(E.toUtf8Bytes(el('hashDemoInput').value))};el('hashTamper').onclick=()=>{el('hashDemoInput').value+='!';el('hashDemo').click()};
renderGallery().catch(e=>toast(errorText(e)));

el('browseVault').onclick=()=>{el('filter').value='pooled';page=1;run(renderGallery)};
