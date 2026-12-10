'use strict';
// Explicit query selects testnet; production defaults to BSC mainnet.
window.QBBA_NETWORK=new URL(location.href).searchParams.get('network')==='testnet'?{
 id:97,name:'BNB Smart Chain Testnet',rpc:'https://bsc-testnet-rpc.publicnode.com',
 router:'0x9Ac64Cc6e4415144C455BD8E4837Fea55603e5c3',wbnb:'0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',explorer:'https://testnet.bscscan.com',dex:'bscTestnet'
}:{id:56,name:'BNB Smart Chain',rpc:'https://bsc-rpc.publicnode.com',
 router:'0x10ED43C718714eb63d5aA57B78B54704E256024E',wbnb:'0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',explorer:'https://bscscan.com',dex:'bsc'};
if(window.QBBA_NETWORK.id===56){
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node;
 while(node=walker.nextNode()){if(['SCRIPT','STYLE'].includes(node.parentElement?.tagName))continue;node.nodeValue=node.nodeValue.replaceAll('tBNB','BNB').replaceAll('测试网','主网').replaceAll('测试币','BNB').replaceAll('TESTNET','MAINNET');}
 const note=document.querySelector('.ftr-note');if(note)note.textContent='固定合约版 · 售罄开池 · 需部署新合约';
 document.querySelectorAll('a[href*="faucet"]').forEach(a=>a.hidden=true);
 const profile=document.getElementById('profile');if(profile){profile.value='full';profile.disabled=true;}
}

// 默认加载咱们自己的 BSC 主网 Vault（EIP-1967 代理地址，前端会自动解析实现合约）。
// 仍可用 ?deployment=0x... 覆盖；localStorage 里若有旧地址也会被 URL/此默认值优先覆盖。
window.QBBA_DEFAULT_DEPLOYMENT=window.QBBA_NETWORK.id===56?'0xD803081DfDbF4FAd945B7127F1587E75801d2444':null;
