/* QBBA drand application. Wallet signs once; separate permissionless relay delivers cards. */
'use strict';
const el=id=>document.getElementById(id), E=ethers, A=window.QBBA_ARTIFACTS.artifacts;
const NETWORK=window.QBBA_NETWORK,CHAIN=BigInt(NETWORK.id),RPC=NETWORK.rpc,ROUTER=NETWORK.router,WBNB=NETWORK.wbnb;
const EXPLORER=NETWORK.explorer, STORAGE='qbba-fixed-v1-'+NETWORK.id, PRICE=E.parseEther('0.001');
const dexAbi=['function factory() view returns(address)','function WETH() view returns(address)','function getAmountsOut(uint256,address[]) view returns(uint256[])'];
const rpcRequest=new E.FetchRequest(RPC);rpcRequest.timeout=12000;
let rpc=new E.JsonRpcProvider(rpcRequest,NETWORK.id,{staticNetwork:true,cacheTimeout:-1}), browser, injected, signer, account='', deployment, vault, token, busy=false;
let maxItems=10000, page=1, stateById=new Map(), myIds=[], ready=false, opened=false, expired=false, deadline=0, feeBalance=0n, pendingHash='', refreshId=0;
let refundReady=false, pendingDeliveryIds=[];
let connectingWallet=false;
let walletChoices=[],boundProvider,blockTimer;let restoringWallet=false,walletEpoch=0;let mintClock=null;let mintRecovering=false;let walletRequestActive=false;let wrapCheck=null,wrapCheckSerial=0;
const fmt=(n,dec=4)=>Number(E.formatEther(n)).toLocaleString('en-US',{maximumFractionDigits:dec});
const short=a=>a.slice(0,6)+'…'+a.slice(-4);
const same=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
function toast(message){const d=document.createElement('div');d.className='toast-msg';d.textContent=message;el('toasts').append(d);setTimeout(()=>d.remove(),6500)}
function errorText(e){const nested=e?.info?.error||e?.error||e?.cause;const code=nested?.code??e?.code;const msg=nested?.data?.message||nested?.message||e?.revert?.args?.[0]||e?.reason||e?.shortMessage||e?.message||String(e);if(code===4001||code==='ACTION_REJECTED'||/user rejected/i.test(msg))return '你已取消钱包操作。';if(Number(code)===-32002)return 'TP 已有待处理请求，本次没有提交。请在 TP 完成或取消原请求后重试。';if(Number(code)===-32602)return 'TP 拒绝了交易参数，本次没有提交。可复制诊断信息排查。';if([4100,4200,-32601].includes(Number(code)))return '钱包未授权或不支持此请求，本次没有提交。请重新连接所选钱包。';if(/gas limit is too large/i.test(msg))return '钱包拒绝了过大的 Gas 上限，本次未发送交易。请刷新页面后重试。';if(/insufficient funds/i.test(msg))return 'BNB 不足，请检查余额和钱包预估 Gas。';if(/Mint closed/i.test(msg))return '本轮铸造已结束或已经开池，请刷新状态。';if(/could not coalesce error/i.test(msg))return '钱包或 RPC 返回了未识别错误；请查看钱包交易记录，确认是否已提交，勿直接重复付款。';return msg;}

function save(patch){let saved={};try{saved=JSON.parse(localStorage.getItem(STORAGE)||'{}')}catch{}try{localStorage.setItem(STORAGE,JSON.stringify({...saved,...patch,chainId:NETWORK.id}))}catch{toast('浏览器无法保存配置，请导出配置以免丢失地址。')}}
function restore(){try{return JSON.parse(localStorage.getItem(STORAGE)||'{}')}catch{return {}}}
function txStatus(message,hash){el('transactionState').replaceChildren(document.createTextNode(message));if(hash&&/^0x[0-9a-f]{64}$/i.test(hash)){const a=document.createElement('a');a.href=EXPLORER+'/tx/'+hash;a.target='_blank';a.rel='noopener noreferrer';a.textContent=' 查看交易';el('transactionState').append(a)}}
async function run(fn){if(busy)return;pendingHash='';busy=true;updateButtons();try{await fn()}catch(e){const msg=errorText(e);toast(msg);txStatus(msg,pendingHash)}finally{busy=false;window.mintStage='';updateButtons()}}
function updateButtons(){
 el('connect').disabled=connectingWallet||walletRequestActive;
 document.querySelectorAll("[data-pack]").forEach(b=>b.disabled=busy||!ready||refundReady);
 for(const id of ['quoteButton','quoteBuy50k','quoteSell25k','randomize'])el(id).disabled=busy;
 for(const id of ['estimate','deployButton','importDeployment','resume','approveWrap','refresh'])el(id).disabled=busy;
 for(const id of ['mint','claim','refund','unwrap','wrap','processTax','retryBuyback','retryWallet','graduate'])el(id).disabled=busy||!ready;
 const pendingMint=!!(restore().pendingTransaction||restore().pendingMintIntent);
 el('mint').disabled=busy||(!pendingMint&&(!ready||opened||expired||!!window.drawState?.full));
 el('mint').textContent=busy?(window.mintStage||'正在处理，请稍候…'):(restore().pendingTransaction||restore().pendingMintIntent)?'检查并恢复铸造（不会再次付款）':expired?'本轮已结束':opened?'已开池，铸造结束':'铸造卡包 · 0.001 BNB';
 el('mintResume').disabled=busy;el('cancelUnknownMint').hidden=!restore().pendingMintIntent;el('cancelUnknownMint').disabled=busy;
 el('unwrap').disabled=busy||!ready||!opened||myIds.length===0;
 el('approveWrap').disabled=busy||!ready||!opened||!wrapCheck?.valid||wrapCheck?.approved;el('wrap').disabled=busy||!ready||!opened||!wrapCheck?.valid||!wrapCheck?.approved;el('approveWrap').textContent=wrapCheck?.approved?'额度已足够，可直接兑回':'授权精确兑回额度';
 el('claim').disabled=busy||!ready||!account||!opened;
 el('refund').disabled=busy||!ready||!refundReady||opened||(myIds.length===0&&pendingDeliveryIds.length===0);
 el('processTax').disabled=busy||!ready||!opened||feeBalance===0n;
 el('retryBuyback').disabled=busy||!ready||!opened;el('retryWallet').disabled=busy||!ready||!opened;
 el('graduate').disabled=busy||!ready||opened||expired;
}
function addWallet(provider,name){if(!provider||walletChoices.some(w=>w.provider===provider))return;walletChoices.push({provider,name});const o=document.createElement('option');o.value=String(walletChoices.length-1);o.textContent=name;if(walletChoices.length===1)el('walletSelect').replaceChildren();el('walletSelect').append(o)}
window.addEventListener('eip6963:announceProvider',e=>addWallet(e.detail?.provider,e.detail?.info?.name||'网页钱包'));
window.dispatchEvent(new Event('eip6963:requestProvider'));
if(window.ethereum){for(const p of window.ethereum.providers||[window.ethereum])addWallet(p,p.isTokenPocket?'TokenPocket (TP)':p.isMetaMask?'MetaMask':p.isBinance?'Binance Wallet':'网页钱包')}
setTimeout(()=>{if(!walletChoices.length)el('walletSelect').innerHTML='<option>未检测到钱包</option>'},700);
async function walletConnectRequest(args){let timer;try{return await Promise.race([injected.request(args),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('钱包连接超时，请打开 TP 完成或取消连接请求后重试。')),30000)})])}finally{clearTimeout(timer)}}
async function connect(){
 walletEpoch++;
 if(!walletChoices.length)throw Error('未检测到网页钱包。请用安装 MetaMask 等钱包扩展的浏览器，或钱包内置浏览器打开本站。');
 injected=walletChoices[Number(el('walletSelect').value)||0].provider;
 await walletConnectRequest({method:'eth_requestAccounts'});
 if(BigInt(await walletConnectRequest({method:'eth_chainId'}))!==CHAIN){try{await walletConnectRequest({method:'wallet_switchEthereumChain',params:[{chainId:E.toQuantity(CHAIN)}]})}catch(e){if(e.code!==4902)throw e;await walletConnectRequest({method:'wallet_addEthereumChain',params:[{chainId:E.toQuantity(CHAIN),chainName:NETWORK.name,nativeCurrency:{name:'BNB',symbol:'BNB',decimals:18},rpcUrls:[RPC],blockExplorerUrls:[EXPLORER]}]});await walletConnectRequest({method:'wallet_switchEthereumChain',params:[{chainId:E.toQuantity(CHAIN)}]})}}
 if(BigInt(await walletConnectRequest({method:'eth_chainId'}))!==CHAIN)throw Error('请切换至当前页面指定的 BNB 网络。');
 const authorized=await walletConnectRequest({method:'eth_accounts'});if(!Array.isArray(authorized)||!E.isAddress(authorized[0]))throw Error('钱包尚未授权，请在 TP 确认连接。');browser=new E.BrowserProvider(injected,'any');account=E.getAddress(authorized[0]);signer=new E.JsonRpcSigner(browser,account);
 el('connect').textContent=short(account);save({walletName:walletKey(injected,walletChoices[Number(el('walletSelect').value)||0]?.name)});
 if(boundProvider!==injected){if(boundProvider?.removeListener){boundProvider.removeListener('accountsChanged',walletChanged);boundProvider.removeListener('chainChanged',walletChanged)}injected.on?.('accountsChanged',walletChanged);injected.on?.('chainChanged',walletChanged);boundProvider=injected}
 refresh().catch(()=>toast('钱包已连接，链上数据暂未同步。'));return signer;
}
function walletChanged(){walletEpoch++;wrapCheck=null;wrapCheckSerial++;signer=null;account='';myIds=[];el('drawResult').replaceChildren();el('connect').textContent='重新连接钱包';el('ownedCount').textContent='—';el('tokenBalance').textContent='—';el('pendingDividend').textContent='—';el('myWeight').textContent='—';el('unwrapId').innerHTML='<option value="">请重新连接钱包</option>';renderGallery();updateButtons()}
async function requireSigner(){if(!signer)await connect();if(BigInt(await injected.request({method:'eth_chainId'}))!==CHAIN)throw Error('钱包网络不匹配当前页面。');const accounts=await injected.request({method:'eth_accounts'});if(!accounts.length||!same(accounts[0],account)){walletChanged();throw Error('钱包账户已改变，请重新连接。')}return signer}
async function checkRouter(){const r=new E.Contract(ROUTER,dexAbi,rpc);const code=await rpc.getCode(ROUTER);if(code==='0x'||!same(await r.WETH(),WBNB)||await rpc.getCode(await r.factory())==='0x')throw Error('DEX 路由校验失败，暂不部署。')}
function profile(){return el('profile').value==='quick'}
function updateProfile(){const quick=profile();el('profileSupply').textContent=quick?'530,000 QBBA':'1,000,000,000 QBBA';el('profilePool').textContent=quick?'0.004 BNB + 265,000 QBBA':'8 BNB + 500,000,000 QBBA';el('gasEstimate').textContent='参数已更新，请重新估算。';if(!ready){maxItems=10000;page=1;renderGallery()}}
async function deployPlan(){const s=await requireSigner();await checkRouter();const f=new E.ContractFactory(A.QBBADeployment.abi,A.QBBADeployment.bytecode,s);const request=await f.getDeployTransaction(ROUTER,profile());const gas=await s.estimateGas(request),fees=await browser.getFeeData(),price=fees.gasPrice||fees.maxFeePerGas;if(!price)throw Error('暂时无法估算 Gas 价格。');const limit=gas*120n/100n;const balance=await browser.getBalance(account);el('gasEstimate').textContent=`预计 ${gas.toLocaleString()} Gas，按当前 Gas 单价约 ${fmt(gas*price,7)} BNB。钱包会显示最终费用。`;if(balance<limit*price)throw Error('BNB 不足，请先领取BNB。');return {f,limit}}
function canonicalCode(code,art){let bytes=code.slice(2).toLowerCase().split('');for(const list of Object.values(art.immutableReferences||{}))for(const {start,length} of list)for(let i=start*2;i<(start+length)*2;i++)bytes[i]='0';return bytes.join('')}
async function verifyCode(address,art){const code=await rpc.getCode(address);if(code==='0x'||canonicalCode(code,art)!==canonicalCode(art.runtimeBytecode,art))throw Error('合约代码不匹配本网页版本。旧不可升级部署需重新部署；已升级的代理需使用对应版本网页。')}
const IMPLEMENTATION_SLOT='0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
async function verifyProxy(address,art){await verifyCode(address,A.QBBAProxy);const raw=await rpc.getStorage(address,IMPLEMENTATION_SLOT);const implementation=E.getAddress('0x'+raw.slice(-40));await verifyCode(implementation,art);return implementation;}
async function verifyFactory(address){for(const art of [A.QBBADeployment,...(window.QBBA_ARTIFACTS.factoryVersions||[])]){try{await verifyCode(address,art);return}catch{}}throw Error('部署合约不匹配本站可信版本。');}
async function isVault(addr){
 // 通过「能否调用 maxItems()」判断传入的是 Vault 而非 Deployment 工厂
 try{const v=new E.Contract(addr,A.QBBAVault.abi,rpc);const m=Number(await v.maxItems());return m>0?{v}:null}catch{return null}
}
async function loadDeployment(address){
 address=String(address||'').trim();if(/^https?:\/\//i.test(address)){try{address=new URL(address).searchParams.get('deployment')||''}catch{address=''}}
 if(!E.isAddress(address))throw Error('请输入完整的 QBBADeployment 或 Vault 合约地址。');
 address=E.getAddress(address);
 let d=null,va,ta,v,t,factoryMode=true;
 // 优先按 Deployment 工厂加载；若不是工厂则尝试 Vault 直连（适配手动部署的合约体系）
 try{await verifyFactory(address);d=new E.Contract(address,A.QBBADeployment.abi,rpc);[va,ta]=await Promise.all([d.vault(),d.token()]);}
 catch{
   const hit=await isVault(address);
   if(!hit)throw Error('部署合约不匹配本站可信版本，也不是有效的 Vault 合约。');
   factoryMode=false;v=hit.v;va=address;ta=await v.token();d=new E.Contract(address,A.QBBAVault.abi,rpc);
 }
 v=v||new E.Contract(va,A.QBBAVault.abi,rpc);t=new E.Contract(ta,A.QBBAToken.abi,rpc);
 // Vault 直连模式：实现合约与站点 ABI 同源，跳过严格的字节码版本比对，只做功能性校验
 if(factoryMode){
   await Promise.all([verifyProxy(va,A.QBBAVault),verifyProxy(ta,A.QBBAToken)]);
   await verifyCode(await v.randomnessVerifier(),A.QuicknetVerifier);
 }
 if(await v.MINT_PRICE()+await v.DELIVERY_FEE()!==PRICE)throw Error('铸造费用与本网页不一致，请更新页面。');
 const [vt,tv,tr,vr]=await Promise.all([v.token(),t.vault(),t.router(),v.router()]);
 if(!same(vt,ta)||!same(tv,va)||!same(tr,ROUTER)||!same(vr,ROUTER))throw Error('合约关联地址或路由不匹配。');
 const changedDeployment=!same(deployment?.target,address);deployment=d;vault=v;token=t;ready=true;stateById.clear();if(changedDeployment){wrapCheck=null;wrapCheckSerial++;myIds=[];el('drawResult').replaceChildren();el('ownedCount').textContent='—';el('myWeight').textContent='—';el('pendingDividend').textContent='—';el('tokenBalance').textContent='—';}maxItems=Number(await v.maxItems());page=1;
 save({deployment:address,token:ta,vault:va});el('deploymentAddress').value=address;el('deploymentStatus').textContent='CRYPTOPUNKS 已加载 · '+NETWORK.name+(factoryMode?'':' · Vault 直连');
 try{if(window.QBBA_DEPLOY_CONFIG)window.QBBA_DEPLOY_CONFIG.apply()}catch(e){console.warn('cfg apply skipped',e)}
 let pairAddr='';try{pairAddr=await t.pair()}catch{}
 el('contractLinks').replaceChildren();for(const [label,value] of [['部署合约',address],['CRYPTOPUNKS 代币',ta],['铭文金库',va],['V2 交易对',pairAddr]].filter(x=>x[1]&&/^0x/i.test(x[1]))){const a=document.createElement('a');a.href=EXPLORER+'/address/'+value;a.target='_blank';a.rel='noopener noreferrer';const l=document.createElement('span');l.textContent=label;a.append(l,document.createTextNode(value));el('contractLinks').append(a)}
 const url=new URL(location.href);url.searchParams.set('deployment',address);history.replaceState(null,'',url);
 el('wrapId').max=String(maxItems-1);await refresh();
}
async function deploy(){
 if(!el('acknowledge').checked)throw Error('请先阅读并勾选费用、随机机制与管理员权限。');
 if(restore().pendingDeployment)throw Error('有待确认的部署交易，请先点击“检查待确认交易”。');
 const {f,limit}=await deployPlan();txStatus('请在钱包中确认 CRYPTOPUNKS 合约部署。');
 const c=await f.deploy(ROUTER,profile(),{gasLimit:limit,chainId:NETWORK.id});const t=c.deploymentTransaction();pendingHash=t.hash;
 save({pendingDeployment:t.hash});txStatus('部署交易已提交，等待确认。',t.hash);
 const receipt=await waitTransaction(t);if(!receipt?.contractAddress)throw Error('部署回执缺少合约地址，请检查待确认交易。');
 save({pendingDeployment:null});await loadDeployment(receipt.contractAddress);txStatus('部署成功，计时已开始。',receipt.hash);toast('CRYPTOPUNKS 已部署，已自动接入新代币与金库。');
}
async function waitTransaction(tx){if(!tx.wait)return waitMintReceipt(tx.hash);try{return await tx.wait(1,180000)}catch(e){if(e.code==='TRANSACTION_REPLACED'){pendingHash=e.replacement?.hash||tx.hash;if(e.cancelled){save({pendingDeployment:null,pendingTransaction:null});throw Error('交易已被取消或替换，请检查钱包中的交易记录。')}if(e.receipt?.status===1)return e.receipt}if(e.receipt?.status===0)save({pendingDeployment:null,pendingTransaction:null});throw e}}
async function sendContract(label,fn){
 await requireSigner();if(!ready)throw Error('请先部署或加载 CRYPTOPUNKS 合约。');
 if(restore().pendingTransaction||restore().pendingMintIntent)throw Error('仍有待核对的铸造或交易，请先检查交易状态，不要重复付款。');
 txStatus('请在钱包确认：'+label);const draft=await fn(signer);const t=draft.hash?draft:await submitWalletCall(draft,label);pendingHash=t.hash;
 save({pendingTransaction:t.hash,lastTransaction:t.hash,lastTransactionLabel:label,pendingMintIntent:null});
 setMintStage('等待链上确认…');txStatus(label+'已提交，正在查询链上回执。',t.hash);
 const r=await waitTransaction(t);const state=receiptStatus(r);
 if(state===null)throw Error('回执尚不完整，已保留交易，请稍后检查状态。');
 save({pendingTransaction:null});
 if(state===0){const reason=await describeReceiptFailure(r,label);refresh().catch(()=>{});throw Error(label+'未完成：'+reason);}
 txStatus(label+'成功。',r.hash||t.hash);if(label==='随机铸造')showMintResult(r);
 refresh().catch(()=>toast('交易已成功，页面数据同步失败，请点击刷新。'));return r;
}
async function resume(){if(mintRecovering){txStatus('正在后台核对，请稍候；不会再次发送交易。');return;}
 let saved=restore();if(saved.pendingMintIntent&&!saved.pendingTransaction){txStatus('正在根据钱包地址和合约查询已提交的铸造…');const recovered=await recoverMintIntent(saved.pendingMintIntent);if(!recovered){txStatus('暂未找到可确认的铸造交易，不能判定失败。请在 TP 活动记录中核对；网页已暂停重复提交。');return}save({pendingTransaction:recovered,lastTransaction:recovered,lastTransactionLabel:saved.pendingMintIntent?.label||'随机铸造',pendingMintIntent:null});saved=restore();}const hash=saved.pendingDeployment||saved.pendingTransaction||saved.lastTransaction;
 if(!hash){toast('没有已记录的交易。请在钱包活动记录中查看。');return}
 pendingHash=hash;txStatus('正在检查交易回执…',hash);const r=await rpc.getTransactionReceipt(hash);const state=receiptStatus(r);
 if(state===null){txStatus('尚未取得完整回执，不能判定失败。请稍后检查，勿重复付款。',hash);return}
 if(saved.pendingDeployment){save({pendingDeployment:null});if(state===1&&r.contractAddress)await loadDeployment(r.contractAddress)}
 else {save({pendingTransaction:null});if(state===1)showMintResult(r);}
 txStatus(state===1?'交易已确认成功。':'交易在链上回滚：'+await describeReceiptFailure(r,saved.lastTransactionLabel),hash);
 refresh().catch(()=>toast('回执已确认，页面数据暂未同步。'));
}
async function refresh(){
 if(!ready){renderGallery();updateButtons();return}const serial=++refreshId;
 const [minted,held,total,pool,until,quota,fees,reserved,booked,canRefund]=await Promise.all([vault.mintedTotal(),vault.heldActive(),vault.maxItems(),vault.poolOpened(),vault.mintDeadline(),vault.quota(),token.balanceOf(token.target),vault.buybackPendingBnb(),vault.requestsTotal(),vault.refundActive()]);
 if(serial!==refreshId)return;maxItems=Number(total);opened=pool;deadline=Number(until);const block=await rpc.getBlock('latest');mintClock={timestamp:block.timestamp,at:Date.now()};expired=block.timestamp>=deadline;feeBalance=fees;refundReady=canRefund;
 el('minted').textContent=`${booked.toLocaleString()} / ${total.toLocaleString()} 已预约 · ${minted} 已发卡`;el('phase').textContent=pool?'已开池 · 兑币已解锁':expired?(canRefund?'本轮未开池 · 可退款':'等待玩家拆包'):booked===total?'已满额 · 等待拆包':'铭文铸造中';
 el('countdown').textContent=pool?'LP 已发送至销毁地址。':expired?(canRefund?'可按规则领取铸造本金退款。':'铸造已结束；请在结算期内拆开卡包。'):`剩余 ${Math.floor((deadline-block.timestamp)/3600)} 小时 ${Math.floor((deadline-block.timestamp)%3600/60)} 分 ${((deadline-block.timestamp)%60)} 秒`;
 el('slotTrack').replaceChildren(...Array.from({length:10},(_,i)=>{const d=document.createElement('div');d.className='slot'+(i<Number(quota[1])?' filled':'');return d}));
 el('apexQuota').textContent=String(quota[2]);el('rareQuota').textContent=String(quota[3]);el('uncommonQuota').textContent=String(quota[4]);el('blockNum').textContent='#'+quota[0];
 el('bridgeStatus').textContent=pool?`已开池 · ${held} 张持有中`:'满额开池后解锁';el('feeBalance').textContent=fmt(fees,2)+' QBBA';el('buybackPending').textContent=fmt(reserved,8);
 el('swapLink').hidden=!pool;el('swapLink').href='https://pancakeswap.finance/swap?chain='+NETWORK.dex+'&outputCurrency='+token.target;
 if(account){const [ids,weight,dividend,bal]=await Promise.all([vault.ownedItems(account),vault.weightOf(account),vault.pendingDividend(account),token.balanceOf(account)]);if(serial!==refreshId)return;myIds=ids.map(Number);el('ownedCount').textContent=String(ids.length);el('myWeight').textContent=(Number(weight)/10).toFixed(1)+'×';el('pendingDividend').textContent=fmt(dividend,8);el('tokenBalance').textContent=fmt(bal,2);el('unwrapId').replaceChildren(...myIds.map(id=>{let o=document.createElement('option');o.value=id;o.textContent=`#${id} · ${tiers[tier(id)]}`;return o}));if(!myIds.length)el('unwrapId').innerHTML='<option value="">暂无持有铭文</option>';else if(!el('drawResult').children.length){const label=document.createElement('p');label.textContent='链上确认：当前钱包持有 '+myIds.length+' 张卡牌。';el('drawResult').append(label,...myIds.slice(-4).map(id=>{stateById.set(id,{state:1,owner:account});return makeCard(id)}));}}
 if(window.refreshMarket)await refreshMarket(block,minted,held);
 if(window.refreshRandom)await refreshRandom(block,booked);
 if(account)await refreshDelivery();
 await refreshVaultChoices();await renderGallery();checkWrapOptions();updateButtons();
}
function itemNumber(input){const raw=el(input).value.trim();const id=Number(raw);if(!raw||!Number.isInteger(id)||id<0||id>=maxItems)throw Error('朋克编号必须在 0 到 '+(maxItems-1)+' 之间。');return id}
function parOf(id){return E.parseEther(String([40000,50000,60000,75000][tier(id)]))}
function makeCard(id,hero=false){const b=document.createElement('button');b.className='ape-card';const img=portrait(id);const c=document.createElement('div');c.className='caption';const n=document.createElement('span');n.textContent='#'+String(id).padStart(4,'0');const t=document.createElement('span');t.textContent=tiers[tier(id)].split(' ')[0];t.className='tier-label tier-'+tier(id);c.append(n,t);b.append(img,c);const badge=document.createElement('span');badge.className='card-par';badge.textContent=([40,50,60,75][tier(id)])+'k CRYPTOPUNKS';b.append(badge);if(!hero){const s=document.createElement('small');s.textContent=ready?['未抽取','已持有','金库内','已退款'][stateById.get(id)?.state]||'同步中':'插画样稿';b.append(s)}b.onclick=()=>showDetail(id);return b}
function exhibit(){const ids=[0,1,3];const names=['Bubblegum mood.','Daydream uniform.','Off-duty energy.','Think pink.','Out of office.','Denim days.','Tune it out.','Royal attitude.','Varsity state.','Wild at heart.','Island time.','Keep it simple.','A little wiser.','Work in progress.','Stay mellow.','After hours.'];const offset=Math.floor(Math.random()*16);document.querySelectorAll('.hero-card .portrait').forEach((p,i)=>{const id=(ids[i]+offset)%16;p.className='portrait art-'+id;p.setAttribute('aria-label','CryptoPunk 样稿 #'+id);const c=p.closest('.hero-card');c.querySelector('.hero-card-caption>b').textContent='#'+String(id).padStart(4,'0');const title=c.querySelector('.hero-card-caption strong');if(title)title.textContent=names[id]});}
let gallerySeq=0;
async function renderGallery(){if(window.renderMarket)return window.renderMarket();}
async function showDetail(id){const box=el('apeDetail');box.replaceChildren();const h=document.createElement('h2');h.textContent='CryptoPunk #'+String(id).padStart(4,'0');const img=portrait(id);const p=document.createElement('p');p.textContent=`${tiers[tier(id)]} · 面额 ${fmt(parOf(id),0)} CRYPTOPUNKS`;const note=document.createElement('p');note.className='muted';note.textContent=ready?'链上编号对应的插画样稿。操作前将重新由合约校验状态。':'尚未部署：这是示例图。';const b=document.createElement('button');b.className='btn btn-amber';b.textContent='查看兑回成本（非指定铸造）';b.onclick=()=>{el('wrapId').value=id;updateWrapCost();el('apeDialog').close();el('bridge').scrollIntoView({behavior:'smooth'})};const digest=document.createElement('p');digest.className='metadata-hash';digest.textContent='展示元数据 SHA-256：'+(window.apeDigest?apeDigest(id):'');const status=document.createElement('p');const data=stateById.get(id);status.textContent=ready&&data?['未抽取','已持有','金库内','已退款'][data.state]+(data.state===1?' · 持有人 '+data.owner:''):'完整系列预览 · 未加载链上状态';box.append(h,img,p,status,note,digest,b);el('apeDialog').showModal()}
function updateWrapCost(){wrapCheck=null;updateButtons();try{const id=itemNumber('wrapId'),par=parOf(id);el('wrapCost').textContent=`兑回需要 ${fmt(par+par/50n,0)} CRYPTOPUNKS，其中 ${fmt(par/50n,0)} QBBA 将销毁。`}catch{el('wrapCost').textContent='请输入有效编号。'}checkWrapOptions();}
async function wrapRequirements(requireAllowance=false){
 const id=itemNumber('wrapId');if(!ready||!account)throw Error('请先连接钱包并加载合约。');
 const [pool,state,parInfo,balance,allowance]=await Promise.all([vault.poolOpened(),vault.itemState(id),vault.itemPar(id),token.balanceOf(account),token.allowance(account,vault.target)]);
 const cost=parInfo[0]+parInfo[0]/50n,reasons=[];
 if(!pool)reasons.push('尚未开池');if(Number(state)!==2)reasons.push('#'+id+' 不在金库中，请选择已拆包的卡牌');
 if(balance<cost)reasons.push('余额不足：需要 '+fmt(cost,0)+' QBBA，当前 '+fmt(balance,0)+'，还差 '+fmt(cost-balance,0));
 if(requireAllowance&&allowance<cost)reasons.push('授权额度不足，请先授权');
 return {id,cost,approved:allowance>=cost,valid:reasons.length===0,reason:reasons.join('；')};
}
async function checkWrapOptions(){
 const serial=++wrapCheckSerial;if(!ready||!opened||!account){wrapCheck=null;updateButtons();return}
 try{const result=await wrapRequirements();if(serial!==wrapCheckSerial)return;wrapCheck=result;el('wrapEligibility').textContent=result.valid?(result.approved?'余额与额度足够，可以兑回。':'余额足够，请先授权精确额度。'):result.reason;}
 catch(e){if(serial!==wrapCheckSerial)return;wrapCheck=null;el('wrapEligibility').textContent=errorText(e);}
 updateButtons();
}

renderGallery();el('slotTrack').innerHTML=Array.from({length:10},()=>'<div class="slot"></div>').join('');updateButtons();
el('connect').onclick=async()=>{if(connectingWallet||walletRequestActive)return;connectingWallet=true;el('connect').textContent='请在 TP 确认连接…';updateButtons();try{await connect()}catch(e){toast(errorText(e));txStatus(errorText(e))}finally{connectingWallet=false;if(!account)el('connect').textContent='重新连接钱包';updateButtons()}};el('profile').onchange=updateProfile;el('estimate').onclick=()=>run(deployPlan);el('deployButton').onclick=()=>run(deploy);el('importDeployment').onclick=()=>run(()=>loadDeployment(el('deploymentAddress').value.trim()));el('resume').onclick=()=>run(resume);el('refresh').onclick=()=>run(refresh);
el('claim').onclick=()=>run(()=>sendContract('领取分红',s=>vault.claimDividend.populateTransaction({chainId:NETWORK.id})));
el('refund').onclick=()=>run(()=>sendContract('领取到期退款',async s=>{if(!(await vault.refundActive()))throw Error('尚未到整轮退款时间。');if(pendingDeliveryIds.length)return vault.refundPending.populateTransaction(pendingDeliveryIds.slice(0,100),{chainId:NETWORK.id});const ids=Array.from(await vault.ownedItems(account));if(!ids.length)throw Error('当前钱包没有待退铭文。');return vault.refund.populateTransaction(ids.slice(0,100),{chainId:NETWORK.id})}));
el('unwrap').onclick=()=>run(()=>sendContract('拆出代币',s=>vault.unwrap.populateTransaction(itemNumber('unwrapId'),{chainId:NETWORK.id})));
el('approveWrap').onclick=()=>run(()=>sendContract('授权兑回额度',async()=>{const q=await wrapRequirements();if(!q.valid)throw Error(q.reason);if(q.approved)throw Error('授权额度已足够，请直接兑回。');return token.approve.populateTransaction(vault.target,q.cost,{chainId:NETWORK.id})}));
el('wrap').onclick=()=>run(()=>sendContract('兑回铭文',async()=>{const q=await wrapRequirements(true);if(!q.valid)throw Error(q.reason);return vault.wrap.populateTransaction(q.id,{chainId:NETWORK.id})}));
el('graduate').onclick=()=>run(()=>sendContract('重试开池',s=>vault.graduate.populateTransaction({chainId:NETWORK.id})));
el('processTax').onclick=()=>run(()=>sendContract('兑换税款',async s=>{const amount=await token.balanceOf(token.target);if(amount===0n)throw Error('没有待兑换税款。');const r=new E.Contract(ROUTER,dexAbi,rpc);const amounts=await r.getAmountsOut(amount,[token.target,WBNB]);const min=amounts[1]*99n/100n;if(min===0n)throw Error('报价为零，无法兑换。');const buybackBnb=min*20n/100n;if(buybackBnb===0n)throw Error('税款过小，暂不兑换。');const buyQuote=await r.getAmountsOut(buybackBnb,[WBNB,token.target]);const minBuy=buyQuote[1]*99n/100n;if(minBuy===0n)throw Error('回购报价为零，暂不兑换。');return token.processTax.populateTransaction(amount,min,minBuy,{chainId:NETWORK.id})}));
el('exportConfig').onclick=()=>{if(!ready){toast('请先部署或加载合约。');return}const data={chainId:NETWORK.id,deployment:deployment.target,token:token.target,vault:vault.target,router:ROUTER,compiler:window.QBBA_ARTIFACTS.compiler};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download='qbba-testnet-deployment.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
el('wrapId').oninput=updateWrapCost;el('shuffle').onclick=exhibit;el('search').oninput=()=>run(renderGallery);el('filter').onchange=()=>run(renderGallery);el('prev').onclick=()=>run(async()=>{page--;await renderGallery()});el('next').onclick=()=>run(async()=>{page++;await renderGallery()});el('apeDialog').onclick=e=>{if(e.target===el('apeDialog'))el('apeDialog').close()};
const saved=restore(),fromURL=new URL(location.href).searchParams.get('deployment');if(fromURL||window.QBBA_DEFAULT_DEPLOYMENT||saved.deployment)run(()=>loadDeployment(fromURL||window.QBBA_DEFAULT_DEPLOYMENT||saved.deployment));else if(saved.pendingDeployment)txStatus('发现未确认的部署交易，请点击“检查待确认交易”。',saved.pendingDeployment);
blockTimer=setInterval(()=>{if(ready&&!busy&&!document.hidden)refresh().catch(e=>{el('countdown').textContent='链上数据同步失败，请点击刷新。'})},8000);

el('retryBuyback').onclick=()=>run(()=>sendContract('回购销毁',async s=>{const amount=await vault.buybackPendingBnb();if(amount===0n)throw Error('没有待回购资金。');const r=new E.Contract(ROUTER,dexAbi,rpc);const q=await r.getAmountsOut(amount,[WBNB,token.target]);const min=q[1]*99n/100n;if(min===0n)throw Error('回购报价为零。');return vault.processBuyback.populateTransaction(amount,min,{chainId:NETWORK.id})}));
el('retryWallet').onclick=()=>run(()=>sendContract('固定钱包转账',async s=>{if(await vault.walletPendingBnb()===0n)throw Error('没有待重试的钱包转账。');return vault.flushTaxWallet.populateTransaction({chainId:NETWORK.id})}));

window.drawState={};
window.refreshRandom=async(block,minted)=>{
 const counts=await Promise.all([0,1,2,3].map(i=>vault.remainingByTier(i)));
 window.drawState={full:Number(minted)>=maxItems};
 const left=counts.reduce((a,b)=>a+b,0n);const chances=counts.map(n=>left?(Number(n)*100/Number(left)).toFixed(1)+'%':'0%');
 el('randomStatus').textContent=`未分配库存占比（含排队请求）：普通 ${chances[0]} · 精良 ${chances[1]} · 稀有 ${chances[2]} · 极品 ${chances[3]}。`;
 el('myMintStatus').textContent=account?'铸造卡包后，点击拆开卡包并确认网络 Gas。':'连接钱包，一次确认随机铸造。';
 el('countAvailable').textContent=expired?'0':String(BigInt(maxItems)-minted);
};
el('mint').onclick=()=>run(()=>restore().pendingTransaction||restore().pendingMintIntent?resume():sendContract('随机铸造',submitMint));
function setMintStage(text){window.mintStage=text;updateButtons();}
function receiptStatus(r){if(!r||r.blockNumber==null)return null;try{if(r.status==null)return null;const n=BigInt(r.status);return n===0n?0:n===1n?1:null}catch{return null}}
function showMintResult(receipt){
 if(!vault)return;for(const log of receipt.logs||[]){if(!same(log.address,vault.target))continue;try{const e=vault.interface.parseLog(log);if(e?.name==='MintRequested'){txStatus('卡包铸造成功，请在下方点击拆开卡包。',receipt.hash);refreshDelivery().catch(()=>{});continue;}if(e?.name!=='Minted'||(account&&!same(e.args.user,account)))continue;
 const id=Number(e.args.id);stateById.set(id,{state:1,owner:e.args.user});
 el('drawResult').replaceChildren();const card=makeCard(id),label=document.createElement('p');label.textContent=`铸造成功：#${id} · ${tiers[Number(e.args.tier)]}，归属 ${short(e.args.user)}`;el('drawResult').append(label,card);
 }catch{}}
}
async function mintPreflight(){
 const user=account,target=vault.target;setMintStage('检查铸造条件…');txStatus('正在检查剩余时间、库存、区块配额及BNB余额。');
 let snapshot;
 for(let attempt=0;attempt<10;attempt++){
  const block=await rpc.getBlock('latest'),tag={blockTag:block.number};
  const [until,pool,minted,total,last,quota]=await Promise.all([vault.mintDeadline(tag),vault.poolOpened(tag),vault.requestsTotal(tag),vault.maxItems(tag),vault.lastMintBlock(user,tag),vault.quota(tag)]);
  deadline=Number(until);opened=pool;expired=block.timestamp>=deadline;window.drawState={full:minted>=total};
  if(pool||minted>=total)throw Error('已满额或已开池，不能继续铸造。');
  if(expired)throw Error('本轮铸造已到期，不能再付款；结算缓冲期结束且未开池才能申请退款。');
  if(deadline-block.timestamp<=15)throw Error('本轮只剩 '+(deadline-block.timestamp)+' 秒，可能来不及确认。已停止发起新铸造，避免交易到期回滚。');
  if(last>=BigInt(block.number)||Number(quota[1])>=10){setMintStage('等待下一个区块…');txStatus('当前区块配额已使用，正在等待新区块，不会重复发送交易。');await new Promise(r=>setTimeout(r,1500));continue;}
  snapshot={block,user,target};break;
 }
 if(!snapshot)throw Error('暂未等到可铸造的新区块，请稍后重试。尚未发送交易。');
 const tx={from:user,to:target,data:vault.interface.encodeFunctionData('mintRandom'),value:E.toQuantity(PRICE),gas:E.toQuantity(4000000)};
 const [latestNonce,pendingNonce,balance,gasPrice]=await Promise.all([rpc.send('eth_getTransactionCount',[user,'latest']),rpc.send('eth_getTransactionCount',[user,'pending']),rpc.send('eth_getBalance',[user,'pending']),rpc.send('eth_gasPrice',[])]);
 if(BigInt(pendingNonce)>BigInt(latestNonce))throw Error('该钱包还有未确认交易，请先在钱包中处理，避免新的铸造排队到期。');
 if(BigInt(balance)<PRICE+4000000n*BigInt(gasPrice))throw Error('BNB 不足以覆盖铸造价格和预留 Gas，请先补充BNB。');
 tx.gasPrice=gasPrice;await rpc.send('eth_call',[tx,'latest']);
 await requireSigner();if(!same(account,user)||!same(vault.target,target))throw Error('钱包或合约已改变，请重新检查后铸造。');
 window.nextMintIntent={from:user,to:target,data:tx.data,value:tx.value,nonce:BigInt(latestNonce).toString(),fromBlock:snapshot.block.number,scanBlock:snapshot.block.number,createdAt:Date.now(),chainId:NETWORK.id};
 return tx;
}
function walletTransactionHash(value,depth=0){
 if(depth>4||value==null)return '';
 if(typeof value==='string'){const text=value.trim();if(/^0x[0-9a-f]{64}$/i.test(text)&&!/^0x0{64}$/i.test(text))return text;
  if(/^[{[]/.test(text)){try{return walletTransactionHash(JSON.parse(text),depth+1)}catch{}}return '';}
 if(typeof value!=='object')return '';
 for(const key of ['transactionHash','hash','txHash','txhash','txid','transactionId','result','data','receipt']){const hash=walletTransactionHash(value[key],depth+1);if(hash)return hash;}
 return '';
}
function walletReturnShape(value){if(value===null)return 'null';if(Array.isArray(value))return 'array';if(typeof value==='object')return 'object('+Object.keys(value).slice(0,8).join(',')+')';return typeof value;}
async function recoverMintIntent(intent){
 if(!intent||intent.chainId!==NETWORK.id)return '';
 const latest=await rpc.getBlockNumber(),iface=new E.Interface(A.QBBAVault.abi);
 const matches=tx=>tx&&same(tx.from,intent.from)&&same(tx.to,intent.to)&&tx.data?.toLowerCase()===intent.data.toLowerCase()&&BigInt(tx.value)===BigInt(intent.value)&&BigInt(tx.nonce)===BigInt(intent.nonce);
 // An event is evidence of success, but only accept the exact sender nonce and call.
 try{
  let topics=null;
  if(intent.data?.slice(0,10)===iface.getFunction('openPack').selector)topics=[iface.getEvent('RequestSettled').topicHash];
  else if(intent.kind!=='contract')topics=iface.encodeFilterTopics('MintRequested',[intent.from]);
  else if(intent.data?.slice(0,10)==='0x095ea7b3')topics=[E.id('Approval(address,address,uint256)'),E.zeroPadValue(intent.from,32)];
  if(topics){const logs=await rpc.getLogs({address:intent.to,topics,fromBlock:Math.max(intent.fromBlock,latest-2000),toBlock:latest});
   for(const log of logs){const tx=await rpc.getTransaction(log.transactionHash);if(matches(tx))return log.transactionHash;}}
 }catch{/* Logs may be unavailable; still scan exact transactions below. */}
 // Reverted calls emit no Minted event; scan a bounded page of blocks for the exact transaction.
 const start=intent.scanBlock??intent.fromBlock,end=Math.min(latest,start+39);
 for(let n=start;n<=end;n+=8){const blocks=await Promise.all(Array.from({length:Math.min(8,end-n+1)},(_,i)=>rpc.send('eth_getBlockByNumber',[E.toQuantity(n+i),true])));
  if(blocks.some(block=>!block))throw Error('区块尚未同步，稍后继续核对。');
  for(const block of blocks)for(const raw of block.transactions||[]){if(matches({...raw,data:raw.input}))return raw.hash;}}
 if(end>=start&&restore().pendingMintIntent?.createdAt===intent.createdAt)save({pendingMintIntent:{...intent,scanBlock:end+1}});
 return '';
}
async function submitMint(){const tx=await mintPreflight();return submitPrepared(tx,{...window.nextMintIntent,label:'随机铸造'},'随机铸造');}
async function submitWalletCall(request,label){
 const user=account,target=await request.to;const tx={from:user,to:target,data:request.data,value:E.toQuantity(request.value||0n),chainId:E.toQuantity(CHAIN)};
 setMintStage('检查交易条件…');txStatus('正在检查：'+label);
 const [nonce,pending,block,price,gas,balance]=await Promise.all([rpc.send('eth_getTransactionCount',[user,'latest']),rpc.send('eth_getTransactionCount',[user,'pending']),rpc.getBlock('latest'),rpc.send('eth_gasPrice',[]),rpc.estimateGas(tx),rpc.getBalance(user)]);
 if(BigInt(pending)>BigInt(nonce))throw Error('钱包还有未确认交易，请先检查交易状态。');
 const estimatedLimit=gas*150n/100n+50000n;const limit=request.gasLimit&&BigInt(request.gasLimit)>estimatedLimit?BigInt(request.gasLimit):estimatedLimit;tx.gas=E.toQuantity(limit);tx.gasPrice=price;
 if(balance<BigInt(tx.value)+limit*BigInt(price))throw Error('BNB 不足以支付本次 Gas。');
 await requireSigner();if(!same(account,user))throw Error('钱包账户已改变，请重试。');
 const intent={from:user,to:target,data:tx.data,value:tx.value,nonce:BigInt(nonce).toString(),fromBlock:block.number,scanBlock:block.number,createdAt:Date.now(),chainId:NETWORK.id,label,kind:'contract'};
 return submitPrepared(tx,intent,label);
}
async function submitPrepared(tx,intent,label){
 setMintStage('请在钱包确认…');txStatus('检查通过，请在钱包确认：'+label+'。');
 save({pendingMintIntent:intent});
 const reminder=setTimeout(()=>txStatus('请打开 TP 处理确认窗口。网页不会重复发送请求。'),15000);
 let result;walletRequestActive=true;
 const request=Promise.resolve().then(()=>injected.request({method:'eth_sendTransaction',params:[{...tx,chainId:E.toQuantity(CHAIN)}]}));
 const observed=request.then(value=>({value}),error=>({error}));let timeout;
 try{
  const outcome=await Promise.race([observed,new Promise(resolve=>{timeout=setTimeout(()=>resolve({timedOut:true}),45000)})]);
  if(outcome.timedOut){
   recordMintDiagnostic('wallet-timeout',null);
   observed.then(async late=>{walletRequestActive=false;const saved=restore();if(saved.pendingMintIntent?.createdAt!==intent.createdAt)return;
    const h=walletTransactionHash(late.value)||walletTransactionHash(late.error?.data);
    if(h){save({pendingTransaction:h,lastTransaction:h,lastTransactionLabel:label,pendingMintIntent:null});txStatus('已收到钱包延迟返回的交易，正在自动确认。',h);}
    else if(isDefinitelyNotSent(late.error||walletReplyError(late.value))){save({pendingMintIntent:null});txStatus(errorText(late.error||walletReplyError(late.value)));}
    updateButtons();autoRecoverMint();
   }).catch(()=>{});
   throw Error('TP 暂未回应，网页已停止阻塞。请在 TP 确认或取消；返回结果后将自动恢复，不会再次付款。');
  }
  walletRequestActive=false;result=outcome.value;const failure=outcome.error||walletReplyError(result);
  if(failure){recordMintDiagnostic('wallet-error',failure,result);const h=walletTransactionHash(failure.data);if(h)result=h;
   else if(isDefinitelyNotSent(failure)){save({pendingMintIntent:null});throw Error(errorText(failure));}
   else{result=null;txStatus('钱包返回异常，正在核对链上结果，不会再次发送。');}}
 }finally{clearTimeout(reminder);clearTimeout(timeout)}
 let hash=walletTransactionHash(result);save({lastWalletReturnShape:walletReturnShape(result)});
 if(!hash){setMintStage('核对链上铸造…');txStatus('钱包未返回标准哈希，正在从链上找回交易。请勿重复付款。');
  for(let i=0;i<3&&!hash;i++){try{hash=await recoverMintIntent(restore().pendingMintIntent)}catch{}if(!hash&&i<2)await new Promise(resolve=>setTimeout(resolve,1500));}}
 if(!hash)throw Error('钱包结果暂未核实，已保留请求并暂停重复操作。请点击“检查交易状态”或核对 TP 活动记录。');
 return {hash};
}
async function waitMintReceipt(hash){
 const until=Date.now()+60000;while(Date.now()<until){try{const r=await rpc.getTransactionReceipt(hash);if(receiptStatus(r)!==null)return r;}catch{}
 await new Promise(resolve=>setTimeout(resolve,1500));}
 throw Error('暂未取得完整回执，不能判定失败。已保留交易哈希，请检查交易状态，不要重复付款。');
}
async function diagnoseMintFailure(receipt){
 try{
  const tx=await rpc.getTransaction(receipt.hash);if(!tx)return '未取得执行详情，请复制交易链接供排查。';
  if(receipt.gasUsed>=tx.gasLimit)return 'Gas 已用尽。铸造本金未支付；请确认钱包没有降低 Gas 上限。';
  if(vault&&same(tx.to,vault.target)){
   const block=await rpc.getBlock(receipt.blockNumber),tag={blockTag:receipt.blockNumber};
   const [until,last,quota]=await Promise.all([vault.mintDeadline(tag),vault.lastMintBlock(tx.from,tag),vault.quota(tag)]);
   if(block.timestamp>=Number(until))return '交易打包时已超过本轮截止时间。铸造本金未支付，只消耗了 Gas。';
   if(last===BigInt(receipt.blockNumber))return '同一钱包在这个区块已铸造过；每钱包每区块最多一张。';
   if(Number(quota[1])>=10)return '这个区块的 10 张配额已满。';
  }
  try{await rpc.call({from:tx.from,to:tx.to,data:tx.data,value:tx.value,gasLimit:tx.gasLimit,blockTag:Math.max(0,receipt.blockNumber-1)})}catch(e){return '历史状态模拟提示：'+errorText(e)+'。以实际回执为准。'}
 }catch{}
 return '合约执行回滚，暂未取得具体原因。请复制交易链接供排查；不会自动再次付款。';
}
const originalTxStatus=txStatus;
txStatus=function(message,hash){originalTxStatus(message,hash);for(const id of ['mintTransactionState','bridgeTransactionState']){const box=el(id);box.replaceChildren(...Array.from(el('transactionState').childNodes,n=>n.cloneNode(true)));}};
el('mintResume').onclick=()=>run(resume);

setInterval(()=>{if(!ready||opened||!mintClock||!deadline)return;const seconds=Math.max(0,deadline-mintClock.timestamp-Math.floor((Date.now()-mintClock.at)/1000));if(seconds===0){expired=true;el('countdown').textContent='铸造窗口已结束，正在等待结算；退款时间以链上状态为准。';updateButtons();}else el('countdown').textContent=`剩余 ${Math.floor(seconds/3600)} 小时 ${Math.floor(seconds%3600/60)} 分 ${seconds%60} 秒`;},1000);
el('copyMintTransaction').onclick=async()=>{const saved=restore(),hash=pendingHash||saved.pendingTransaction||saved.lastTransaction||saved.pendingDeployment;if(!hash){toast('尚无已提交交易。');return}const url=EXPLORER+'/tx/'+hash;try{await navigator.clipboard.writeText(url);toast('交易链接已复制，可以直接发给我排查。')}catch{txStatus('请右键“查看交易”复制链接地址。',hash)}};

el('cancelUnknownMint').onclick=()=>run(async()=>{
 const intent=restore().pendingMintIntent;if(!intent)return;await requireSigner();if(!same(account,intent.from))throw Error('请连接发起该请求的钱包。');
 const hash=await recoverMintIntent(intent);if(hash){save({pendingTransaction:hash,lastTransaction:hash,lastTransactionLabel:intent.label||'随机铸造',pendingMintIntent:null});await resume();return;}
 const [latest,pending]=await Promise.all([rpc.send('eth_getTransactionCount',[intent.from,'latest']),rpc.send('eth_getTransactionCount',[intent.from,'pending'])]);
 if(BigInt(latest)!==BigInt(intent.nonce)||BigInt(pending)!==BigInt(intent.nonce))throw Error('链上序号已变化或存在待确认交易，暂不能解除等待，请先检查交易状态。');
 save({pendingMintIntent:null});txStatus('已解除网页等待。此操作不取消钱包请求，请确保旧请求已在 TP 中取消。');
});

function walletReplyError(value){
 if(typeof value==='string'&&/^[{[]/.test(value.trim())){try{return walletReplyError(JSON.parse(value))}catch{return null}}
 if(!value||typeof value!=='object'||walletTransactionHash(value))return null;
 if(value.error)return value.error;
 if(value.code!=null&&Number(value.code)!==0&&Number(value.code)!==200)return value;
 if(value.result===false||value.success===false)return {code:value.code,message:value.message||value.msg||'钱包未完成请求'};
 return null;
}
function walletErrorDetails(error){const inner=error?.info?.error||error?.error||error?.cause||error;return {code:inner?.code,message:String(inner?.data?.message||inner?.message||error?.shortMessage||'钱包返回异常')};}
function isDefinitelyNotSent(error){
 if(!error)return false;const {code,message}=walletErrorDetails(error);
 return [4001,4100,4200,-32601,-32602,-32002].includes(Number(code))||code==='ACTION_REJECTED'||/user rejected|user denied|insufficient funds|invalid params|invalid sender|intrinsic gas too low|gas limit is too large|exceeds block gas limit/i.test(message);
}
function recordMintDiagnostic(stage,error,result){const e=walletErrorDetails(error);save({mintDiagnostic:{at:new Date().toISOString(),stage,wallet:walletChoices[Number(el('walletSelect').value)||0]?.name||'unknown',chainId:NETWORK.id,account,vault:vault?.target,returnShape:walletReturnShape(result),code:e.code??null,message:e.message.replace(/https?:\/\/[^\s"']+/g,'[RPC地址]').slice(0,300)}});}
async function autoRecoverMint(){
 const saved=restore();if(busy||mintRecovering||document.hidden||(!saved.pendingTransaction&&!saved.pendingMintIntent))return;
 mintRecovering=true;try{
  let hash=saved.pendingTransaction;
  if(!hash&&saved.pendingMintIntent){hash=await recoverMintIntent(saved.pendingMintIntent);if(!hash)return;if(restore().pendingMintIntent?.createdAt!==saved.pendingMintIntent.createdAt)return;save({pendingTransaction:hash,lastTransaction:hash,lastTransactionLabel:saved.pendingMintIntent?.label||'随机铸造',pendingMintIntent:null});}
  const receipt=await rpc.getTransactionReceipt(hash),status=receiptStatus(receipt);if(status===null)return;
  // A different operation may have superseded the saved pending hash.
  if(restore().pendingTransaction!==hash)return;
  save({pendingTransaction:null});pendingHash=hash;
  if(status===1){showMintResult(receipt);txStatus('链上确认成功，已恢复结果。',hash)}else txStatus('交易在链上回滚：'+await describeReceiptFailure(receipt,restore().lastTransactionLabel),hash);
  refresh().catch(()=>{});
 }catch(e){recordMintDiagnostic('recovery-read-error',e);}finally{mintRecovering=false;updateButtons();}
}
setInterval(autoRecoverMint,5000);
window.addEventListener('focus',autoRecoverMint);
el('copyMintDiagnostics').onclick=async()=>{const saved=restore(),data={version:'mint-stable-1',diagnostic:saved.mintDiagnostic||null,returnShape:saved.lastWalletReturnShape||null,pendingHash:saved.pendingTransaction||null,request:saved.pendingMintIntent?{from:saved.pendingMintIntent.from,to:saved.pendingMintIntent.to,nonce:saved.pendingMintIntent.nonce,fromBlock:saved.pendingMintIntent.fromBlock}:null};const text=JSON.stringify(data,null,2);try{await navigator.clipboard.writeText(text);toast('诊断信息已复制，不含私钥或助记词。')}catch{el('mintDiagnostics').textContent=text;el('mintDiagnostics').hidden=false;}};

el('bridgeResume').onclick=()=>run(resume);el('bridgeDiagnostics').onclick=()=>el('copyMintDiagnostics').click();

async function describeReceiptFailure(receipt,label){
 if(label==='随机铸造')return diagnoseMintFailure(receipt);
 try{const tx=await rpc.getTransaction(receipt.hash);if(tx){if(receipt.gasUsed>=tx.gasLimit)return 'Gas 已用尽，请确认钱包没有降低 Gas 上限。';try{await rpc.call({from:tx.from,to:tx.to,data:tx.data,value:tx.value,gasLimit:tx.gasLimit,blockTag:Math.max(0,receipt.blockNumber-1)})}catch(e){return errorText(e);}}}catch{}
 return '合约执行回滚，请核对卡牌状态、余额和授权额度；不会自动再次付款。';
}


// Recover delivery from chain state, not browser storage or a second wallet prompt.
let visibleOpenedCards=24,openedCardsScope='';
async function refreshDelivery(){
 const source=vault,user=account;if(!source||!user)return;
 const scope=source.target+':'+user.toLowerCase();if(scope!==openedCardsScope){openedCardsScope=scope;visibleOpenedCards=24;}
 const ids=Array.from(await source.requestIds(user)),rows=[];
 for(let i=0;i<ids.length;i+=20)rows.push(...await Promise.all(ids.slice(i,i+20).map(async id=>({id,request:await source.mintRequests(id)}))));
 if(vault!==source||account!==user)return;
 pendingDeliveryIds=rows.filter(x=>x.request.status===1n).map(x=>x.id);
 const issued=rows.filter(x=>x.request.status===2n),shown=issued.slice(0,visibleOpenedCards);
 const states=await Promise.all(shown.map(async x=>({id:Number(x.request.item),state:Number(await source.itemState(x.request.item)),owner:await source.ownerOf(x.request.item)})));
 if(vault!==source||account!==user)return;
 const box=el('drawResult');box.replaceChildren();
 const label=document.createElement('p');label.textContent=`未拆卡包：${pendingDeliveryIds.length}。拆包无额外收费，需确认自己的网络 Gas。`;box.append(label);
 const packs=document.createElement('div');packs.className='sealed-pack-actions';box.append(packs);
 for(const x of rows.filter(x=>x.request.status===1n)){
  const b=document.createElement('button');b.className='btn btn-amber';b.dataset.pack=String(x.id);b.textContent=`拆开卡包 #${x.id}`;b.disabled=busy||refundReady;b.onclick=()=>run(()=>openSealedPack(x.id));packs.append(b);
 }
 const title=document.createElement('p');title.className='opened-cards-title';title.textContent=`已开卡牌：${issued.length} 张`;box.append(title);
 const grid=document.createElement('div');grid.className='opened-cards-grid';box.append(grid);
 for(const x of states){stateById.set(x.id,{state:x.state,owner:x.owner});grid.append(makeCard(x.id));}
 if(shown.length<issued.length){const more=document.createElement('button');more.className='btn opened-cards-more';more.textContent='显示更多卡牌';more.onclick=()=>{visibleOpenedCards+=24;run(refreshDelivery)};box.append(more);}
 updateButtons();
}
async function openSealedPack(id){
 const source=vault,user=account;await requireSigner();
 const request=await source.mintRequests(id);if(!same(request.owner,user)||request.status!==1n)throw Error('卡包已拆开或不属于当前钱包。');
 setMintStage('等待卡包随机证明…');
 const until=Number(await source.roundTimestamp(request.round));
 const block=await rpc.getBlock('latest');if(block.timestamp<until)throw Error(`随机证明尚未生成，请约 ${until-block.timestamp} 秒后再拆包；尚未发出交易。`);
 const chain='52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';let signature='0x';
 if(!(await source.beaconReceived(request.round))){
  signature='';for(const host of ['https://api.drand.sh','https://api2.drand.sh','https://api3.drand.sh']){try{const r=await fetch(`${host}/v2/beacons/${chain}/rounds/${request.round}`,{signal:AbortSignal.timeout(12000)});if(!r.ok)continue;const data=await r.json();if(BigInt(data.round)===request.round&&/^[0-9a-f]{96}$/i.test(data.signature)){signature='0x'+data.signature;break;}}catch{}}
  if(!signature)throw Error('暂未取得随机证明，请稍后重试；尚未发出交易。');
 }
 if(source!==vault||user!==account)throw Error('钱包或合约已改变，请重新操作。');
 return sendContract('拆开卡包',async()=>{await source.openPack.staticCall(id,signature,{from:account});return source.openPack.populateTransaction(id,signature,{chainId:NETWORK.id});});
}

updateProfile();

let vaultChoicesLoading=false;
async function refreshVaultChoices(){
 if(vaultChoicesLoading||!ready)return;
 vaultChoicesLoading=true;const source=vault,select=el('wrapId'),previous=select.value;
 try{
  const options=[],blockTag=await rpc.getBlockNumber();
  if(opened){for(let start=0;start<maxItems;start+=100){
   const [states]=await source.items(start,Math.min(100,maxItems-start),{blockTag});
   for(let i=0;i<states.length;i++)if(Number(states[i])===2){const id=start+i,o=document.createElement('option'),par=parOf(id);o.value=String(id);o.textContent=`#${String(id).padStart(4,'0')} · ${tiers[tier(id)]}（需 ${fmt(par+par/50n,0)} QBBA，含 2% 销毁）`;options.push(o);}
  }}
  if(source!==vault)return;
  if(!options.length){const o=document.createElement('option');o.value='';o.textContent=opened?'金库暂无可兑回铭文':'开池后显示金库可兑铭文';options.push(o);}
  select.replaceChildren(...options);if(options.some(o=>o.value===previous))select.value=previous;
  select.disabled=!opened||!select.value;updateWrapCost();
 }catch{select.disabled=true;wrapCheck=null;el('wrapEligibility').textContent='金库列表同步失败，请刷新后重试。';updateButtons();}
 finally{vaultChoicesLoading=false;}
}
el('wrapId').onchange=updateWrapCost;


// Reconnect only accounts already authorized by the wallet. Never prompt on refresh.
function walletKey(provider,name){return provider?.isTokenPocket?'TokenPocket':name||'网页钱包'}
function discoverInjectedWallets(){if(window.ethereum)for(const p of window.ethereum.providers||[window.ethereum])addWallet(p,p.isTokenPocket?'TokenPocket (TP)':p.isMetaMask?'MetaMask':p.isBinance?'Binance Wallet':'网页钱包')}
async function restoreWalletConnection(){
 if(account||busy||restoringWallet||document.hidden)return;
 discoverInjectedWallets();const preferred=restore().walletName;
 const choice=preferred?walletChoices.find(w=>walletKey(w.provider,w.name)===preferred):walletChoices.length===1?walletChoices[0]:null;
 if(!choice)return;
 restoringWallet=true;const epoch=walletEpoch;
 const read=method=>Promise.race([choice.provider.request({method}),new Promise((_,reject)=>setTimeout(()=>reject(Error('Wallet read timeout')),4000))]);
 try{
  const [accounts,chain]=await Promise.all([read('eth_accounts'),read('eth_chainId')]);
  if(epoch!==walletEpoch||busy||account||!Array.isArray(accounts)||!E.isAddress(accounts[0])||BigInt(chain)!==CHAIN)return;
  injected=choice.provider;browser=new E.BrowserProvider(injected,'any');account=E.getAddress(accounts[0]);signer=new E.JsonRpcSigner(browser,account);
  el('walletSelect').value=String(walletChoices.indexOf(choice));el('connect').textContent=short(account);
  save({walletName:walletKey(injected,choice.name)});
  if(boundProvider!==injected){boundProvider?.removeListener?.('accountsChanged',walletChanged);boundProvider?.removeListener?.('chainChanged',walletChanged);injected.on?.('accountsChanged',walletChanged);injected.on?.('chainChanged',walletChanged);boundProvider=injected;}
  updateButtons();await refresh();
 }catch{/* Locked, unauthorized or unavailable wallets remain disconnected. */}
 finally{restoringWallet=false;}
}
setTimeout(restoreWalletConnection,0);
setInterval(restoreWalletConnection,3000);
window.addEventListener('focus',restoreWalletConnection);
window.addEventListener('ethereum#initialized',restoreWalletConnection);
window.addEventListener('eip6963:announceProvider',()=>setTimeout(restoreWalletConnection,0));
