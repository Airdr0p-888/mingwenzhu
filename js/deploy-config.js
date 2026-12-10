/*
 * QBBA 部署参数 → 主站文案联动
 * ------------------------------------------------------------------
 * 部署页跳转时把税率/分配参数编码进 URL 的 cfg 查询串；
 * 主站加载后读取 cfg，把 index.html 中带 data-cfg 标记的静态文案替换成实际值。
 * 没有 cfg 参数时保持页面默认文案不变（向后兼容）。
 *
 * cfg 查询串格式（key:value 用逗号分隔）：
 *   buy,sell,liq,div,buyback,fee,supply,total,mintPrice,blockCap
 *   例：5,3,60,25,15,2,1000000000,10000,0.001,10
 */
(function () {
  "use strict";

  var KEYS = ["buy", "sell", "liq", "div", "buyback", "fee", "supply", "total", "mintPrice", "blockCap"];

  // 从 URL 读取 cfg 参数
  function readCfg() {
    try {
      var raw = new URL(location.href).searchParams.get("cfg");
      if (!raw) return null;
      var parts = String(raw).split(",");
      if (parts.length < 5) return null;
      var c = {};
      KEYS.forEach(function (k, i) { if (parts[i] !== undefined && parts[i] !== "") c[k] = parts[i]; });
      return c;
    } catch (e) { return null; }
  }

  // 数字格式化：去掉多余的小数点 0
  function num(v, digits) {
    var n = Number(v);
    if (!isFinite(n)) return v;
    var s = digits === undefined ? String(n) : n.toFixed(digits);
    if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }
  function comma(v) {
    var n = Number(v);
    if (!isFinite(n)) return String(v);
    return n.toLocaleString("en-US");
  }
  function pct(v) { return num(v) + "%"; }

  // 根据 cfg 生成每个 data-cfg 的新文案
  function buildText(c) {
    var buy = pct(c.buy), sell = pct(c.sell);
    var liq = pct(c.liq), div = pct(c.div), buyback = pct(c.buyback);
    var wallet = num(100 - Number(c.liq));           // 加池后剩余进钱包的本金占比
    var taxWallet = num(100 - Number(c.div) - Number(c.buyback)); // 税款里钱包分成
    var mintPrice = num(c.mintPrice || "0.001");
    var blockCap = num(c.blockCap || "10");
    var supply = comma(c.supply || "1000000000");
    var total = comma(c.total || "10000");
    // wrap 销毁比例 = 1/fee（fee=50 → 2%）；兑回成本 = 100% + 1/fee
    var fee = Number(c.fee || "50");
    var burnPct = num(100 / fee), burnCost = num(100 + 100 / fee);
    // 面值（从部署页 par 未编码，此处只按默认展示，面值文案不做动态）
    return {
      navTax: buy + " / " + sell,
      statTax: buy + " / " + sell,
      statDiv: div,
      lifecycleGrad: "铸造本金的 " + liq + " 与一半代币供应加入 V2 交易对，" + wallet + "% 本金转入固定钱包",
      earnDiv: div,
      convertBurn: "累计置换通缩销毁（" + burnPct + "% / 次）",
      wrapCost: "兑回需要面额的 " + burnCost + "% CRYPTOPUNKS，额外 " + burnPct + "% 永久销毁。",
      spotQuote: "报价含 " + buy + " 买卖税",
      spotBuyback: "使用税款的 " + buyback + " · 无调用者奖励",
      deployFine: "买卖税 " + buy + " / " + sell + " · " + div + " 分红 / " + buyback + " 回购销毁 / " + taxWallet + "% 固定钱包",
      taxIntro: buy + " 买卖税先以 CRYPTOPUNKS 累积。任何人可触发税款兑换，全部 tBNB 进入金库后按 " + div + " / " + buyback + " / " + taxWallet + "% 分配",
      diffBurn: burnPct + " 兑回销毁",
      diffDiv: div + " 持有分红",
      diffAlloc: div + " 按铭文权重分红，" + buyback + " 回购 CRYPTOPUNKS 并销毁，" + taxWallet + "% 自动转给固定收款钱包",
      theoryDone: burnPct + " 销毁、" + buy + " 买卖税、税款分配：" + div + " 分红、" + buyback + " 回购销毁",
      taxSplit: "税款按用户指定的 " + div + " / " + buyback + " / " + taxWallet + "% 分配",
      rulesDiv: "税款兑换为 tBNB 后，" + div + " 按持有权重 3.0 / 1.8 / 1.2 / 1.0 分配。已累计分红独立记账，拆币不抹除已累计部分。" + buyback + " 用于回购销毁。无持有人时，" + div + " 分红暂存，首个兑回形成持有权重后分配。"
    };
  }

  // 应用：把标记元素的文本内容替换为实际值
  function apply() {
    var c = readCfg();
    if (!c) return false;
    var texts = buildText(c);
    var nodes = document.querySelectorAll("[data-cfg]");
    var changed = 0;
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-cfg");
      if (texts[key] !== undefined) {
        // rulesDiv 内含分段，直接替换 textContent（保留元素本身）
        nodes[i].textContent = texts[key];
        changed++;
      }
    }
    return changed;
  }

  // 暴露给主站
  window.QBBA_DEPLOY_CONFIG = { readCfg: readCfg, buildText: buildText, apply: apply, KEYS: KEYS };
})();
