/* Confluence Radar 대시보드 — 암호화된 데이터를 브라우저에서 풀어 보여준다 (서버 없음).
   종목마다 답은 하나(build.py decide → call). 목록·종목 화면·차트가 같은 답과 같은 가격 이름을 쓴다.
   2026-12-30 전면 개편: 오늘(매수 후보) · 종목(상태별) · 시장 · 도움말. 과거 성적은 한 곳에만, 실제 매매가 아닌 가상 기록은 따로. */
(() => {
  "use strict";
  const app = document.getElementById("app");
  const PW_KEY = "cr.pw";
  const TAB_KEY = "cr.tab2";
  const STYLE_KEY = "cr.sell";   // 파는 방식: 안정형 · 수익형. 이 기기에만 저장한다
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* 사생활 보호 모드 등 */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* 무시 */ } },
  };
  let key = null;          // CryptoKey
  let index = null;        // 목록 데이터
  const cache = new Map(); // 종목 상세

  // ── DOM 도우미 (문자열은 항상 textContent 로) ──
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(3)) {
      if (kid === null || kid === undefined || kid === false || kid === "") continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  // ── 복호화 ──
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function deriveKey(pw, sealed) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64(sealed.salt), iterations: sealed.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  }
  async function openSealed(sealed, withKey) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(sealed.iv) }, withKey || key, b64(sealed.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function fetchSealed(path) {
    const r = await fetch(path + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("데이터를 불러오지 못했습니다 (" + r.status + ")");
    return r.json();
  }
  async function unlock(pw) {
    // 비밀번호 하나 (2026-12-04: 본인 비밀번호 보유 화면 없앰 — 산 종목 관리는 텔레그램 '샀음' 기록·알림으로)
    const sealed = await fetchSealed("data/index.json");
    key = await deriveKey(pw, sealed);
    index = await openSealed(sealed);   // 틀리면 OperationError
  }

  // ── 숫자 표기 (차트 축) ──
  const trim = (v, d) => v.toLocaleString("ko-KR", { minimumFractionDigits: 0, maximumFractionDigits: d });
  function fmtPrice(v, pf) {
    if (pf === "man") return v >= 10000 ? trim(v / 10000, 2) + "만" : trim(v, 0);
    if (pf === "jpy100") return trim(v * 100, 2);
    if (pf === "usd") return trim(v, 2);
    return v >= 100 ? trim(v, 2) : trim(v, 4);
  }

  // ── 로그인 ──
  function renderLogin(msg) {
    const input = h("input", { type: "password", placeholder: "비밀번호", autocomplete: "current-password", "aria-label": "비밀번호" });
    const remember = h("input", { type: "checkbox", checked: true });
    const err = h("div", { class: "error", role: "alert" }, msg || "");
    const form = h("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = "확인 중…";
        try {
          await unlock(input.value);
          if (remember.checked) store.set(PW_KEY, input.value); else store.del(PW_KEY);
          route();
        } catch (ex) {
          err.textContent = ex.name === "OperationError" ? "비밀번호가 맞지 않습니다." : ex.message;
        }
      },
    }, input, h("label", {}, remember, "이 기기에서 기억"), h("button", { class: "btn primary", type: "submit" }, "열기"), err);
    app.replaceChildren(h("div", { class: "login" },
      h("h1", {}, "Confluence Radar"), h("p", {}, "주봉·월봉 차트에서 살 가격을 찾습니다"), form));
    input.focus();
  }

  // ── 공통 조각 ──
  function fold(title, body, open) {
    if (!body || (Array.isArray(body) && !body.flat(3).filter(Boolean).length)) return "";
    return h("details", { class: "fold", open: open ? "" : null }, h("summary", {}, title), ...[body].flat());
  }
  function section(title, sub, ...body) {
    return h("section", { class: "sec" }, h("div", { class: "sech" }, h("h2", {}, title), sub ? h("span", { class: "secsub" }, sub) : ""), ...body);
  }
  const money = (v) => String(v).replace(/\$([\d,]+)(\.\d+)?/g, (m, a, b) => `$${a}${(b || ".").padEnd(3, "0")}`);   // 달러는 늘 센트까지 — $62와 $68.19가 섞이지 않게
  const brk = (v) => money(v).replace(/~/g, "~\u200b");   // 가격 범위는 '~' 뒤에서만 줄을 바꾼다 (숫자 중간에서 끊기지 않게)
  const cell = (k, v, s, cls) => h("div", { class: cls || "" }, h("span", { class: "k" }, k), h("b", {}, v == null || v === "" ? "-" : brk(v)), s ? h("span", { class: "s" }, s) : "");
  const pcs = (v) => (v == null ? "" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + "%");
  const day = (d) => { const p = (d || "").split("-"); return p.length === 3 ? `${+p[1]}월 ${+p[2]}일` : d || "-"; };

  // ── 종목의 상태는 네 가지뿐: 매수 후보 · 기다림 · 가상 기록 · 사지 않음 (지수·환율은 흐름) ──
  const cause = (c) => c.pullback || c.breakout || c.big;   // 매수 근거: 지지 가격 + 깊은 2파 눌림, 하모닉 B 돌파, 2년 이상 큰 하모닉의 D
  const isPick = (c) => !!(c && c.kind === "buy" && cause(c) && !c.pending && c.near !== false);
  function stateOf(c) {
    if (!c) return ["no", "사지 않음"];
    if (c.kind === "buy") return isPick(c) ? ["pick", "매수 후보"] : ["wait", "기다림"];
    return { filled: ["virt", "가상 기록"], sell: ["sell", "팔 자리"], hold: ["virt", "보유 유지"], flow: ["flow", c.title || "흐름"], coin: ["no", "판단 안 함"] }[c.kind] || ["no", "사지 않음"];
  }
  // 앞의 저점부터 다시 세어 1파가 아닐 수 있는 후보: 화면 글에서 파동 이름을 뺀다. 바꿀 말은 자료(radar3/pullback.py WORDS)에서 온다
  const wordsOf = (c) => (c && c.pullback && c.pullback.words) || [];
  const plain = (c, s) => wordsOf(c).reduce((t, [a, b]) => t.split(a).join(b), s);
  function reword(c, el) {
    if (!wordsOf(c).length || !el || !el.nodeType) return el;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (!walk.currentNode.parentElement.closest(".asis")) walk.currentNode.data = plain(c, walk.currentNode.data);
    for (const x of [el, ...el.querySelectorAll("[aria-label]")]) if (x.hasAttribute("aria-label")) x.setAttribute("aria-label", plain(c, x.getAttribute("aria-label")));
    return el;
  }
  const NOT_FIRST = "큰 상승 뒤 눌림 · 1파가 아닐 수 있음";
  const chip = (c) => h("span", { class: "kchip " + stateOf(c)[0] }, stateOf(c)[1]);
  const gapText = (c) => (c.dist > 0 ? `${c.dist}% 내려오면` : c.dist < 0 ? `${-c.dist}% 올라가면` : c.dist === 0 ? "지금 그 가격" : "");
  // 아직 사지 않는 까닭 한마디
  const waitWhy = (c) => [c.near === false ? c.dist > 0 ? `아직 ${c.dist}% 위에 있음` : gapText(c) : "", c.pending ? c.hold_why || "조건 확인 전" : ""].filter(Boolean).join(" · ") || gapText(c);

  const doubt = (c) => /엇갈림/.test(c.band || "");   // AI 두 의견의 방향이 다름 — 후보에서도 빠뜨리지 않는다

  const all = () => ((index.discovery || {}).candidates || []).filter((x) => x.call);
  const byDist = (a, b) => Math.abs(a.call.dist ?? 99) - Math.abs(b.call.dist ?? 99);
  const bold = () => store.get(STYLE_KEY) === "bold";
  // B 돌파의 수익형은 D 앞 50%, 2.618배 50%. 2파 눌림의 수익형이면 1파 고점 50%, 3파 목표 25%, 2.618배 25%. 살 가격과 손절은 같다
  function shown(c) {
    if (!isPick(c) || !bold()) return c;
    const p = c.pullback, buy = ((c.zones || [])[0] || {}).hi_v;
    if (c.big) return c.big.bold.length ? { ...c, sells: c.big.bold } : c;   // 매도1 50%, 더 먼 목표 둘에 25%씩
    if (c.breakout) return { ...c, sells: [{ ...c.sells[0], name: "매도1 (50%)" }, { name: "2.618배 (50%)", range: c.breakout.far, lo_v: c.breakout.far_v, hi_v: c.breakout.far_v, pct: Math.round((c.breakout.far_v / buy - 1) * 1000) / 10 }] };
    const S = (c.sells || []).filter((s) => !s.name.startsWith("매도1")).map((s) => ({ ...s, name: s.name.startsWith("매도2") ? "매도1 (50%)" : "3파 목표 (25%)" }));
    return { ...c, sells: S.concat({ name: "2.618배 (25%)", range: p.next, lo_v: p.next_v, hi_v: p.next_v, pct: Math.round((p.next_v / buy - 1) * 1000) / 10 }) };
  }
  function styleBar(redraw) {
    const b = (name, on, v) => h("button", { "aria-pressed": String(on), onclick: () => { store.set(STYLE_KEY, v); redraw(); } }, name);
    return h("div", { class: "seg", role: "group", "aria-label": "파는 방식" }, b("안정형", !bold(), "safe"), b("수익형", bold(), "bold"));
  }
  const isDeep = (x) => !!x.call.pullback && (x.call.pullback.part || (x.call.pullback.back > 66 ? "deep" : "")) === "deep";   // 예전에 만든 목록에는 part가 없다
  const picks = () => all().filter((x) => isPick(x.call)).sort((a, b) => !!a.call.big - !!b.call.big || isDeep(a) - isDeep(b) || byDist(a, b));   // 덜 깊은 자리가 더 자주 이겼으므로 먼저 보여 준다
  const waits = () => all().filter((x) => x.call.kind === "buy" && cause(x.call) && !isPick(x.call)).sort(byDist);
  const virtuals = () => all().filter((x) => x.call.kind === "filled");
  const favorites = () => (index.groups.stocks || []).filter((x) => x.call);

  // 가격 자: 손절 — 살 가격 — 매도1 — 매도2 ┄ 3파 목표. 위치는 실제 가격 간격(비율)대로 놓고, 가장 먼 목표만 점선 끝에 따로 둔다.
  function ruler(c, now, big) {
    const z = (c.zones || [])[0], S = c.sells || [];
    if (!z || !z.stop_v || !S.length) return "";
    const plain = (s) => s.name.replace(/ \(.*/, ""), far = S.find((s) => s.name.startsWith("2.618배") || s.name.startsWith("먼 목표")) || S.find((s) => /^(3파|1\.618배) 목표/.test(s.name)), near = S.filter((s) => s !== far);
    const pts = [["stop", "손절", z.stop, z.stop_v, `−${z.stop_pct}%`], ["buy", c.kind === "filled" ? "가상 매수" : z.name, c.kind === "filled" ? z.range : c.buy || z.range, z.hi_v, ""],
      ...near.map((s) => ["sell", plain(s), s.range, s.lo_v, pcs(s.pct), (s.name.match(/\((\d+%)\)/) || [])[1]])];
    if (pts.some((p, i) => !(p[3] > 0) || (i && p[3] <= pts[i - 1][3])) || (far && !(far.lo_v > pts[pts.length - 1][3])))   // 손절을 산 가격으로 올린 뒤처럼 순서가 겹치면 글로 적는다
      return h("div", { class: "lt" }, money(pts.concat(far ? [["far", plain(far), far.range]] : []).map((p) => `${p[1]} ${p[2]}`).join(" · ")));
    const lo = Math.log(pts[0][3]), hi = Math.log(pts[pts.length - 1][3]), end = far ? 68 : 100;
    const at = (v) => Math.max(0, Math.min(100, (Math.log(v) - lo) / (hi - lo) * end));
    const nowV = z.hi_v / (1 - (z.dist || 0) / 100);
    const spots = pts.map((p) => ({ cls: p[0], name: p[1], price: p[2], pct: p[4], share: p[5], x: at(p[3]) }));
    if (far) spots.push({ cls: "far", name: plain(far), price: far.range, pct: pcs(far.pct), share: (far.name.match(/\((\d+%)\)/) || [])[1], x: 100 });
    // 이름표끼리 겹치지 않게 벌린다(양 끝은 가장자리에 붙고, 이름표 하나는 너비의 20%쯤). 점의 위치는 그대로다
    const lab = spots.map((s) => s.x), n = lab.length - 1;
    for (let i = 1; i < n; i++) lab[i] = Math.max(lab[i], i === 1 ? 30 : lab[i - 1] + 20);
    for (let i = n - 1; i > 0; i--) lab[i] = Math.min(lab[i], i === n - 1 ? 70 : lab[i + 1] - 20);
    const x0 = spots[1].x, dim = isPick(c) ? "" : " dim";   // 초록은 매수 후보의 살 가격에만
    return h("div", { class: "ruler" + dim + (big ? " big" : ""), role: "img", "aria-label": spots.map((s) => `${s.name} ${s.price}`).join(", ") + `, 지금 ${now}` },
      h("div", { class: "rnow", style: `left:${Math.max(12, Math.min(88, at(nowV)))}%` }, `지금 ${money(now)}`),
      h("div", { class: "rtrack" }, h("i", { class: "rstop", style: `left:0;width:${x0}%` }), h("i", { class: "rsell", style: `left:${x0}%;width:${end - x0}%` }),
        far ? h("i", { class: "rfar", style: `left:${end}%;width:${100 - end}%` }) : "",
        ...spots.map((s) => h("i", { class: "rdot " + s.cls, style: `left:${s.x}%` })), h("i", { class: "rhere", style: `left:${at(nowV)}%` })),
      h("div", { class: "rlabs" }, ...spots.map((s, i) => h("div", { class: `rlab ${s.cls}` + (i === 0 ? " first" : i === spots.length - 1 ? " last" : ""), style: i === spots.length - 1 ? "right:0" : `left:${lab[i]}%` },
        h("span", {}, s.name), h("b", {}, (s.cls === "sell" ? money(s.price).split("~")[0] : money(s.price).split("~").pop())), big ? h("em", {}, s.pct || (c.kind === "filled" ? "" : `지금 ${pcs(-z.dist)}`)) : "", big && s.share && isPick(c) ? h("em", { class: "share" }, `${s.share} 팔기`) : ""))));
  }
  const pickRow = (x) => reword(x.call, h("a", { class: "prow2", href: "#/s/" + x.safe },
    h("div", { class: "ph" }, h("span", { class: "pn" }, x.name), h("span", { class: "pd" }, gapText(x.call))), doubt(x.call) ? h("div", { class: "lt" }, "AI 두 의견의 방향이 엇갈립니다") : "", wordsOf(x.call).length ? h("div", { class: "lt asis" }, NOT_FIRST) : "", ruler(shown(x.call), x.price)));
  function line(x, noChip) {
    const c = x.call, z = (c.zones || [])[0], p = (c.plans || []).find((q) => q.filled);
    const text = c.kind === "buy" ? `${z ? z.name : "가격"} ${c.buy} · ${waitWhy(c)}` + (doubt(c) ? " · AI 두 의견이 엇갈림" : "")
      : c.kind === "filled" ? [p && p.kind, p && p.state].filter(Boolean).join(" · ") : c.why;
    return h("a", { class: "lrow", href: "#/s/" + x.safe }, h("div", { class: "ph" }, h("span", { class: "pn" }, x.name), noChip ? "" : chip(c), h("span", { class: "pd" }, x.price)), h("div", { class: "lt" }, brk(text || "")));
  }
  const panel = (rows) => h("div", { class: "panel" }, ...rows);

  // 과거 성적은 숫자 네 개로 한 곳에만 (config/pullback_stats.json 그대로)
  // 1파 시작점이 살 가격보다 30% 넘게 아래인가(cut)로 나눈 지난 성적. 덜 깊은 자리만(깊은 자리는 먼 쪽이 13번뿐). 앞날이 아니라 지난 일이다
  function sizeLine(r, cut) {
    const s = r.late && r.late.size, x = s && s[cut ? "far" : "close"], y = s && s[cut ? "close" : "far"], w = bold() ? "bold" : "safe";
    if (typeof cut !== "boolean" || !x || !y || !x[w] || !y[w]) return "";   // 옛 자료에는 이 값이 없다
    const say = (q) => `이긴 비율 ${q[w].win}, 이기면 평균 ${q[w].gain}, 못 이기면 ${q[w].loss}, 걸린 기간은 보통 ${q[w].days}`;
    return h("div", { class: "rs size" }, h("b", {}, cut ? "과거에 크게 움직이고 오래 걸렸던 자리" : "과거에 덜 움직이고 빨리 끝났던 자리"),
      ` · 1파 시작점이 살 가격${cut ? "보다 30% 넘게 아래입니다" : "에서 30% 안에 있습니다"}. ${r.late.since}년부터 이런 자리 ${x.n}번은 ${say(x)}입니다. 반대쪽 자리 ${y.n}번은 ${say(y)}입니다. 지난 성적이며 어느 쪽이 더 낫다는 뜻은 아닙니다.`);
  }
  function recordBox(part, cut) {   // part = 그 종목의 살 가격이 1파를 2/3 넘게 되돌렸나(deep). 없으면 전체 성적
    const all = index.record, r = (all && part && all[part]) || all;
    if (!r || !r.bold || r.bold.hit.length < 3) return "";   // 옛 목록의 수익형 성적(50·50)을 새 방식 설명 아래 두지 않는다
    const other = r !== all && all[part === "deep" ? "near" : "deep"], pick = (x) => (bold() ? x.bold : x).win;
    const v = bold() ? r.bold : r, hit = (bold() ? ["매도1(1파 고점)", "3파 목표", "2.618배"] : ["매도1", "매도2(1파 고점)", "3파 목표"]).map((n, i) => `${n} ${v.hit[i]}번`).join(" · ");
    return h("div", { class: "record" }, h("div", { class: "rt" }, `${r === all ? "이 조건" : part === "deep" ? "깊은 자리" : "덜 깊은 자리"}의 과거 성적 · ${bold() ? "수익형" : "안정형"}`),
      h("div", { class: "rg" }, cell("이긴 비율", v.win), cell("이기면 평균", v.gain, "", "g"), cell("못 이기면 평균", v.loss, "", "l"), cell("한 번에 평균", v.ret)),
      other ? h("div", { class: "rs" }, part === "deep" ? `살 가격이 1파의 3분의 2보다 깊게 되돌린 곳입니다. 덜 깊은 자리(${pick(other)})보다 덜 이겼습니다.` : `살 가격이 1파의 3분의 2 안쪽입니다. 더 깊은 자리(${pick(other)})보다 자주 이겼습니다.`) : "",
      part === "near" && r !== all ? sizeLine(r, cut) : "",
      h("div", { class: "rs" }, `${r.n}번 가운데 이 방식으로 들고 있는 동안 닿은 횟수: ${hit}`),
      r.late ? h("div", { class: "rs" }, `상장폐지되거나 인수된 회사는 시세가 없어 빠졌으므로 실제보다 좋게 나왔을 수 있습니다. 빠진 회사가 적은 ${r.late.since}년부터를 지금처럼 날마다 골라 다시 계산하면 ${r.late.n}번 가운데 이긴 비율 ${r.late[bold() ? "bold" : "safe"].win}, 한 번에 평균 ${r.late[bold() ? "bold" : "safe"].ret}입니다.`) : "",
      h("div", { class: "rs" }, `위 네 숫자는 4주마다 한 번 골라 센 미국 ${r.stocks}종목 ${r.n}번 (${r.first}~${r.last}년)의 성적입니다. 비용을 빼고 1% 넘게 벌었으면 이긴 것으로 셌습니다. 2년이 지나도 끝나지 않은 것은 그날 종가로, 하루 안의 순서를 모르는 날은 불리하게 셌습니다. 평균은 크게 오른 일부 거래가 끌어올렸습니다. 규칙을 고를 때 본 거래가 섞여 있어 앞으로는 이보다 낮을 수 있습니다.`));
  }
  function breakRecord() {   // 하모닉 B 돌파의 과거 성적 (config/breakout_stats.json 그대로)
    const r = index.break_record;
    if (!r) return "";
    const v = bold() ? r.bold : r, o = bold() ? r.old.bold : r.old, l = bold() ? r.late.bold : r.late;
    return h("div", { class: "record" }, h("div", { class: "rt" }, `하모닉 B 돌파의 과거 성적 · ${bold() ? "수익형" : "안정형"}`),
      h("div", { class: "rg" }, cell("이긴 비율", v.win), cell("이기면 평균", v.gain, "", "g"), cell("못 이기면 평균", v.loss, "", "l"), cell("한 번에 평균", v.ret)),
      h("div", { class: "rs" }, `자주 이기지만 질 때 잃는 폭이 이길 때 버는 폭보다 큽니다. ${r.late.since}년부터만 보면 ${r.late.n}번 가운데 이긴 비율 ${l.win}, 한 번에 평균 ${l.ret}로 낮아집니다.`),
      h("div", { class: "rs" }, `${r.n}번 가운데 매도1에 닿은 것은 ${v.hit[0]}번${bold() ? `, 2.618배까지 간 것은 ${v.hit[1]}번` : ""}입니다. 규칙을 고를 때 보지 않은 ${r.old.first}~${r.old.last}년 ${r.old.n}번은 이긴 비율 ${o.win}, 한 번에 평균 ${o.ret}입니다.`),
      h("div", { class: "rs" }, `미국 ${r.stocks}종목 ${r.n}번 (${r.first}~${r.last}년), 비용을 빼고 1% 넘게 벌었으면 이긴 것으로 셌습니다. 상장폐지되거나 인수된 회사는 시세가 없어 빠졌으므로 실제보다 좋게 나왔을 수 있습니다.`));
  }
  function bigRecord() {   // 2년 이상 큰 하모닉의 과거 성적 (config/bigharm_stats.json 그대로)
    const r = index.big_record;
    if (!r) return "";
    const of = (x) => (bold() ? x.bold : x), v = of(r);
    return h("div", { class: "record" }, h("div", { class: "rt" }, `큰 하모닉 D의 과거 성적 · ${bold() ? "수익형" : "안정형"}`),
      h("div", { class: "rg" }, cell("이긴 비율", v.win), cell("이기면 평균", v.gain, "", "g"), cell("못 이기면 평균", v.loss, "", "l"), cell("한 번에 평균", v.ret)),
      h("div", { class: "rs" }, `${r.n}번 가운데 닿은 횟수: ${(bold() ? ["매도1", "두 번째 목표", "마지막 목표"] : ["매도1", "매도2"]).map((n, i) => `${n} ${v.hit[i]}번`).join(" · ")}`),
      h("div", { class: "rs" }, `규칙을 고를 때 보지 않은 ${r.old.first}~${r.old.last}년 ${r.old.n}번은 이긴 비율 ${of(r.old).win}, 한 번에 평균 ${of(r.old).ret}입니다. ${r.late.since}년부터 ${r.late.n}번은 ${of(r.late).win}, ${of(r.late).ret}입니다.`),
      h("div", { class: "rs" }, `미국 ${r.stocks}종목 ${r.n}번 (${r.first}~${r.last}년), 비용을 빼고 1% 넘게 벌었으면 이긴 것으로 셌습니다. 평균은 크게 오른 일부 거래가 끌어올렸습니다. 상장폐지되거나 인수된 회사는 시세가 없어 빠졌으므로 실제보다 좋게 나왔을 수 있습니다.`));
  }
  function bigRisk() {   // 살 가격 바로 아래의 주의. 수익 숫자보다 먼저 보이게 둔다
    const r = index.big_record, k = r && r.crash;
    return h("div", { class: "risk" }, h("b", {}, "⚠ 자주 지지만 크게 버는 자리"), h("ul", {},
      r ? h("li", {}, `과거 이긴 비율이 ${r.win}입니다. 진 것이 더 많고, 못 이기면 평균 ${(bold() ? r.bold : r).loss}였습니다.`) : "",
      k ? h("li", {}, `시장이 폭락할 때 몰립니다. ${r.n}번 가운데 ${k.n}번이 ${k.month.slice(0, 4)}년 ${+k.month.slice(5)}월 한 달에 나왔고, 그 달을 빼면 한 번에 평균 ${(bold() ? k.rest.bold : k.rest).ret}입니다.`) : "",
      h("li", {}, "내려가는 도중에 사는 자리입니다. 손절에 닿으면 바로 팔아야 합니다.")));
  }
  const styleNote = (c) => (c.big ? bold() && c.big.bold.length ? "매도1에서 50%, 나머지는 더 먼 두 목표에서 25%씩 팝니다. 매도1에 닿으면 남은 몫의 손절을 산 가격으로 올립니다. 먼 목표에서 나눠 파는 것은 교재에 없습니다." : `${bold() ? "이 그림은 더 먼 목표가 없어 안정형과 같습니다. " : ""}교재의 TP1과 TP2에서 절반씩 팝니다. 매도1에 닿으면 남은 몫의 손절을 산 가격으로 올립니다.` : c.breakout ? bold() ? "매도1(D 바로 앞)에서 50%, 2.618배에서 50%를 팝니다. 매도1에 닿으면 남은 몫의 손절을 산 가격으로 올립니다. 2.618배는 교재에 없는 목표입니다." : "교재대로 매도1(D 바로 앞)에서 모두 팝니다." : bold() ? "매도1(1파 고점)에서 50%, 3파 목표에서 25%, 2.618배에서 25%를 팝니다. 매도1에 닿으면 남은 몫의 손절을 산 가격으로 올립니다." : "매도1과 매도2에서 35%씩, 3파 목표에서 30%를 팝니다. 매도1에 닿으면 남은 몫의 손절을 모두 산 가격으로 올립니다.");
  function wideNote(c) {   // 아주 먼 3파 목표는 거의 닿지 않았다는 사실을 함께 적는다
    const w = (index.record || {}).wide, far = (c.sells || []).find((s) => s.name.startsWith("3파 목표"));
    return w && far && far.pct > w.over ? h("p", { class: "as" }, `이 종목의 3파 목표는 아주 멉니다. 이렇게 먼 목표(+${w.over}% 초과)는 과거에 2년 안에 ${w.n}번 가운데 ${w.hit}번만 닿았습니다.`) : "";
  }
  const footer = () => h("div", { class: "foot" }, `규칙 ${index.rules_version || "-"} · 계산으로 만든 참고 자료이며 매매 권유가 아닙니다.`);

  // 매수 후보 목록: 덜 깊은 자리 다음에 깊은 자리. 깊은 자리는 왜 뒤에 있는지 한 줄로 적는다
  function pickList(P) {
    const up = P.filter((x) => x.call.breakout), big = P.filter((x) => x.call.big), near = P.filter((x) => x.call.pullback && !isDeep(x)), deep = P.filter(isDeep), g = index.big_record, r = (index.record || {}).deep, b = index.break_record;
    return [near.length ? panel(near.map(pickRow)) : "",
      up.length ? h("p", { class: "lead" }, h("b", {}, "올라가면 사는 자리"), ` · 하모닉 B 돌파입니다. 살 가격 위로 올라가면 삽니다.${b ? ` 과거 이긴 비율 ${(bold() ? b.bold : b).win}, ${b.late.since}년부터는 ${(bold() ? b.late.bold : b.late).win}입니다.` : ""}`) : "",
      up.length ? panel(up.map(pickRow)) : "",
      deep.length ? h("p", { class: "lead" }, h("b", {}, "깊은 자리"), r ? ` · 1파를 3분의 2 넘게 되돌린 곳입니다. 과거 이긴 비율 ${(bold() ? r.bold : r).win}로 덜 이겼습니다. 사라진 회사가 빠진 값이라 실제는 더 낮을 수 있습니다.` : " · 1파를 3분의 2 넘게 되돌린 곳입니다.") : "",
      deep.length ? panel(deep.map(pickRow)) : "",
      big.length ? h("p", { class: "lead" }, h("b", {}, "⚠ 자주 지지만 크게 버는 자리"), g ? ` · 2년 넘게 만들어진 큰 하모닉입니다. 과거 이긴 비율은 ${g.win}이고, 이기면 평균 ${(bold() ? g.bold : g).gain}, 못 이기면 ${(bold() ? g.bold : g).loss}였습니다. 폭락한 때에 몰립니다.` : " · 2년 넘게 만들어진 큰 하모닉입니다.") : "",
      big.length ? panel(big.map(pickRow)) : ""];
  }

  // ── 오늘 ──
  function homeTab() {
    const P = picks();   // 메인에는 매수 후보만 (사용자 2026-12-30)
    return [
      h("div", { class: "headline" }, h("b", {}, P.length ? `매수 후보 ${P.length}종목` : "오늘은 매수 후보가 없습니다"),
        h("p", {}, P.length ? "살 가격에 닿으면 사는 종목입니다. 내려오면 사는 자리와 올라가면 사는 자리를 나눠 보여 줍니다." : "가격과 신호가 모두 맞는 종목이 지금은 없습니다.")),
      ...pickList(P),
      footer(),
    ];
  }

  // ── 종목 ──
  let stockFilter = "pick", stockQuery = "";
  function stocksTab() {
    const FIL = [["pick", "매수 후보", picks()], ["wait", "기다림", waits()], ["fav", "관심", favorites()], ["virt", "가상 기록", virtuals()]];
    const NOTE = { virt: "프로그램이 규칙대로 적은 가상 기록입니다. 실제로 산 것이 아닙니다.",
      wait: "그림은 맞지만 가격이 아직 멀거나 필요한 신호가 나오지 않았습니다.", pick: "", fav: "" };
    const list = h("div"), seg = h("div", { class: "seg" });
    const render = () => {
      const q = stockQuery.trim().toLowerCase(), hit = (x) => x.name.toLowerCase().includes(q) || x.symbol.toLowerCase().includes(q);
      seg.replaceChildren(...FIL.map(([id, label, rows]) => h("button", { "aria-pressed": String(!q && id === stockFilter), onclick: () => { stockFilter = id; stockQuery = input.value = ""; render(); } },
        label, h("span", { class: "c" }, String(rows.length)))));
      if (q) {
        const known = [...new Map(FIL.flatMap((f) => f[2]).map((x) => [x.symbol, x])).values()], seen = new Set(known.map((x) => x.symbol));
        const rows = known.filter(hit).map((x) => line(x)).concat((index.catalog || []).filter((x) => !seen.has(x.symbol) && hit(x)).slice(0, 20).map((x) =>
          h("a", { class: "lrow", href: "#/s/" + x.safe }, h("div", { class: "ph" }, h("span", { class: "pn" }, x.name), h("span", { class: "pd" }, x.symbol)))));
        return list.replaceChildren(rows.length ? panel(rows) : h("div", { class: "empty" }, "찾는 종목이 없습니다. 최근에 분석한 종목만 나옵니다."));
      }
      const on = seg.querySelector("[aria-pressed=true]");
      if (on) requestAnimationFrame(() => { seg.scrollLeft = on.offsetLeft - seg.offsetLeft - 60; });   // 고른 칸이 화면 밖에 있지 않게
      const [id, , rows] = FIL.find((f) => f[0] === stockFilter) || FIL[0];
      list.replaceChildren(NOTE[id] ? h("p", { class: "lead" }, NOTE[id]) : "", ...(!rows.length ? [""] : id === "pick" ? pickList(rows) : [panel(rows.map((x) => line(x, id !== "fav")))]), rows.length ? "" : h("div", { class: "empty" }, "지금은 없습니다."));
    };
    const input = h("input", { class: "search", type: "search", placeholder: "종목 이름이나 코드", "aria-label": "종목 찾기", value: stockQuery, oninput: (e) => { stockQuery = e.target.value; render(); } });
    render();
    return [input, seg, list, footer()];
  }

  // ── 시장 ──
  function flowCard(x) {
    const m = x.macro, c = x.call || {}, s = (m.supports || [])[0], r = (m.resists || [])[0];
    return h("a", { class: "lrow", href: "#/s/" + x.safe },
      h("div", { class: "ph" }, h("span", { class: "pn" }, x.name), h("span", { class: "fw " + (m.above ? "up" : "down") }, m.trend.split(" (")[0]), h("span", { class: "pd" }, x.price)),
      h("div", { class: "lt" }, c.why || ""),
      h("div", { class: "lt" }, "아래 지지 ", h("b", {}, s ? brk(s.range) : "없음"), " · 위 저항 ", h("b", {}, r ? brk(r.range) : "없음")));
  }
  function marketTab() {
    const macro = (index.groups.macro || []).filter((x) => x.macro);
    return [
      h("div", { class: "tgrid2" }, ...(index.trend || []).map((t) => h("a", { class: "tcell", href: `#/s/${t.safe}` },
        h("span", { class: "tk" }, t.market), h("b", { class: t.color }, t.word), h("span", { class: "tl" }, t.line.split(" · ").pop())))),
      ...["코스피", "S&P500"].map((n) => (index.trend || []).find((t) => t.name === n && t.warn)).filter(Boolean).map((t) => h("div", { class: "note" }, t.warn)),
      macro.length ? section("지수·환율 흐름", "누르면 차트", panel(macro.map(flowCard))) : "",
      section("더 보기", "", fold("코인 (참고)", coinPanel())),
      footer(),
    ];
  }

  // ── 도움말 ──
  function checkBox() {   // 화면을 만들 때마다 도는 그림 검사 (drawcheck.py)
    const c = index.drawing_check;
    if (!c) return null;
    const say = [
      `화면의 AI 파동 ${c.drawings}개(${c.stocks}종목)가 검사한 규칙을 통과했고, 점의 가격도 야후 시세와 맞습니다.`,
      c.dropped ? `${c.dropped}종목에서는 규칙에 어긋난 그림을 뺐습니다.` : "",
      c.call_bad ? `매수 근거의 점이 실제 시세와 다른 종목이 ${c.call_bad}개 있습니다.` : `매수 근거로 쓴 점은 ${c.calls}종목 모두 야후 시세의 고점·저점과 맞습니다.`,
      c.probe_bad ? `검사기가 연습 그림 ${c.probes}개 가운데 ${c.probe_bad}개를 틀리게 갈랐습니다. 고칠 때까지 AI 그림은 참고만 하세요.` : `검사기도 답을 아는 연습 그림 ${c.probes}개로 함께 확인했습니다.`,
      c.second && c.second.same + c.second.differs + c.second.unknown ? `미국 매수 근거의 가격은 나스닥 누리집과도 견줘 ${c.second.same}종목은 차이가 0.5% 안이었습니다.${c.second.differs ? ` ${c.second.differs}종목은 달라서 그 종목 화면에 적었습니다.` : ""}${c.second.unknown ? ` ${c.second.unknown}종목은 견주지 못했습니다.` : ""}` : "",
      c.fell ? `그림 수가 지난번 ${c.before}개에서 크게 줄어 확인이 필요합니다.` : ""];
    const s = c.scan, late = s && s.late, g = c.ledger, when = g && g.at ? day(g.at.slice(0, 10)) : "";
    return section("자동 점검", !c.ok || (g && g.state === "differs") ? "확인할 것 있음" : (c.second && c.second.unknown) || (g && g.state === "failed") ? "일부 확인 못 함" : "이상 없음",
      s ? h("p", {}, `${day(s.asof)} 시세로 한국 ${s.kr}종목과 미국 ${s.us}종목을 훑었습니다.${s.lost ? ` ${s.lost}종목은 시세를 받거나 분석하지 못했습니다.` : ""}${late && late.at ? ` ${day(late.at.slice(0, 10))} 아침에는 미국 ${late.looked || 0}종목에서 새 2파 눌림을 다시 찾았습니다.${late.lost ? ` ${late.lost}종목은 보지 못했습니다.` : ""}` : ""}`) : "",
      h("p", {}, say.filter(Boolean).join(" ")),
      g ? h("p", {}, g.state === "failed" ? `${when}에는 우리가 남긴 후보·체결 기록을 다시 계산해 맞춰 보지 못했습니다.`
        : g.state === "differs" ? `${when}에 우리가 남긴 후보·체결 기록을 다시 계산해 보니 ${g.n}건이 달랐습니다. 까닭을 확인해야 합니다.`
        : `${when}에 우리가 남긴 미국 기록을 다시 계산해 맞춰 봤습니다. 판정 ${g.judged}건과 산 것으로 적은 ${g.bought}건이 모두 맞았고, ${g.searched}건은 처음부터 다시 분석해도 빠진 후보가 없었습니다.`) : "",
      h("p", { class: "muted" }, "규칙에 어긋난 그림을 거르는 검사입니다. 통과했다고 그 파동이 정답이라는 뜻은 아닙니다."));
  }
  function helpTab() {
    const G = [
      ["1파·2파·3파", "크게 오르는 첫 구간이 1파, 그 뒤 쉬면서 내려온 구간이 2파, 다시 크게 오르는 구간이 3파입니다. 우리는 2파가 깊게 내려온 곳에서 사서 3파를 노립니다."],
      ["되돌림", "1파에서 오른 폭 가운데 얼마를 다시 내줬는지입니다. 매수 후보는 50~89%를 내준 곳만 봅니다."],
      ["지지", "예전에 여러 번 멈췄던 저점이나 고점 근처의 가격입니다."],
      ["손절", "틀렸다고 보고 파는 가격입니다. 증권사 앱에 예약매도로 걸어 둡니다."],
      ["매도1·매도2·3파 목표", "이익을 나눠 파는 가격입니다. 3파 목표는 2파 바닥(살 가격이 더 낮으면 살 가격)에 1파 길이의 1.618배를 더해 구합니다."],
      ["안정형·수익형", "파는 방식입니다. 2파 눌림에서 안정형은 가까운 가격부터 세 번에 나눠 팔고, 수익형은 1파 고점에서 절반, 3파 목표와 2.618배에서 나머지를 나눠 팝니다. B 돌파의 안정형은 한 번에, 수익형은 두 번에 팝니다. 살 가격과 처음 손절은 같습니다."],
      ["하모닉 B 돌파", "고점 X, 저점 A, 고점 B, 저점 C 다음에 D까지 오르는 모양입니다. B를 넘으면 D까지 가는 일이 많아 B를 넘는 순간 삽니다. 손절은 A이고, 버터플라이와 딥크랩 두 모양만 씁니다."],
      ["큰 하모닉의 D", "저점 X, 고점 A, 저점 B, 고점 C 다음에 내려와 멈출 것으로 보는 가격대가 D입니다. X부터 C까지 2년 넘게 걸린 것만 씁니다."],
      ["일봉 신호", "일봉 스토캐스틱(12-6-3)이 위로 돌아섰는지입니다. 가격이 닿기 전날 종가로 봅니다."],
      ["40주 평균선", "최근 40주 종가의 평균입니다. 지수가 이 선 위면 오르는 흐름, 아래면 내리는 흐름으로 봅니다."],
    ];
    return [
      section("매수 후보는 이렇게 고릅니다", "내려오면 사는 자리: 2파 눌림", h("ol", { class: "steps" },
        h("li", {}, "큰 상승(1파)이 끝나고 깊게 내려온(2파) 종목을 찾습니다."),
        h("li", {}, "그 가격이 예전 저점·고점의 지지와 겹치는지 봅니다."),
        h("li", {}, "파동을 다르게 그릴 수 있으면 뺍니다. 그림이 하나로 정해질 때만 남깁니다. 다만 더 앞의 저점부터 세어 1파가 아닐 수 있는 종목은 빼지 않고 그렇게 적습니다. 그때는 '3파 목표'라고 부르지 않습니다."),
        h("li", {}, "일봉 신호까지 맞으면 매수 후보입니다."))),
      section("올라가면 사는 자리", "하모닉 B 돌파", h("ol", { class: "steps" },
        h("li", {}, "주봉에서 X·A·B·C가 버터플라이나 딥크랩 모양인 종목을 찾습니다."),
        h("li", {}, "주가가 B(살 가격) 위로 올라가면 삽니다. 증권사 앱에서는 ‘가격이 오르면 사는’ 조건 주문입니다."),
        h("li", {}, "먼저 A(손절)를 깨거나 26주 안에 B를 넘지 못하면 후보에서 뺍니다."),
        h("li", {}, "안정형은 D 바로 앞에서 모두 팔고, 수익형은 거기서 50%, 2.618배에서 50%를 팝니다."))),
      section("자주 지지만 크게 버는 자리", "2년 넘게 만들어진 큰 하모닉", h("ol", { class: "steps" },
        h("li", {}, "주봉에서 X부터 C까지 2년 넘게 걸린 강세 하모닉을 찾습니다."),
        h("li", {}, "주가가 D 구간에 내려와 닿으면 삽니다. 손절은 그 하모닉의 교재 손절입니다."),
        h("li", {}, "안정형은 TP1과 TP2에서 절반씩, 수익형은 TP1에서 50%, 더 먼 두 목표에서 25%씩 팝니다."),
        h("li", {}, h("b", {}, "진 것이 이긴 것보다 많고, 폭락할 때 한꺼번에 나옵니다."), " 이긴 비율이 높은 자리를 원하면 건너뛰어도 됩니다."))),
      section("주문하는 법", "매수 후보에만 해당합니다", h("ol", { class: "steps" },
        h("li", {}, h("b", {}, "살 가격"), "에 지정가 매수를 걸어 둡니다(B 돌파는 조건 주문). 닿으면 증권사 앱에서 체결을 확인합니다."),
        h("li", {}, "사지면 바로 ", h("b", {}, "손절"), " 가격에 예약매도를 겁니다."),
        h("li", {}, "2파 눌림의 ", h("b", {}, "안정형"), "은 매도1과 매도2에서 35%씩, 3파 목표에서 30%를 팝니다. 매도1에 닿으면 남은 몫의 손절을 모두 산 가격으로 올립니다."),
        h("li", {}, "2파 눌림의 ", h("b", {}, "수익형"), "은 1파 고점에서 50%, 3파 목표에서 25%, 2.618배에서 25%를 팝니다. 1파 고점에 닿으면 남은 몫의 손절을 산 가격으로 올립니다."),
        h("li", {}, "텔레그램에 ‘샀음 종목이름’을 보내면 안정형으로, ‘샀음 종목이름 수익형’을 보내면 수익형으로 손절·매도 알림이 갑니다."))),
      recordBox(), breakRecord(), bigRecord(),
      checkBox(),
      section("말뜻", "", h("dl", { class: "gl" }, ...G.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))))),
      section("기록", "", fold("지난 주 기록과 보낸 신호", archivePanel())),
      h("div", { class: "foot" }, `규칙 ${index.rules_version || "-"} · `,
        h("a", { href: "#", onclick: (e) => { e.preventDefault(); store.del(PW_KEY); key = null; index = null; renderLogin(); } }, "로그아웃")),
    ];
  }

  // ── 목록 화면 (아래 탭) ──
  const TABS = [["home", "오늘"], ["stocks", "종목"], ["market", "시장"], ["help", "도움말"]];
  function goTab(id) { store.set(TAB_KEY, id); renderHome(); window.scrollTo(0, 0); }
  function renderHome() {
    const saved = store.get(TAB_KEY), tab = TABS.some(([id]) => id === saved) ? saved : "home";
    const body = { home: homeTab, stocks: stocksTab, market: marketTab, help: helpTab }[tab]();
    app.replaceChildren(
      h("div", { class: "top" }, h("h1", {}, TABS.find((r) => r[0] === tab)[1]), h("span", { class: "muted" }, `${day((index.generated || "").slice(0, 10))} ${(index.generated || "").slice(11)} 갱신`)),
      ...body.flat(),
      h("nav", { class: "nav", "aria-label": "화면" }, h("div", { class: "in", role: "tablist" }, ...TABS.map(([id, label]) =>
        h("button", { role: "tab", "aria-selected": String(id === tab), onclick: () => goTab(id) }, label)))));
  }

  // ── 지난 기록 · 코인 ──
  function archivePanel() {
    const ar = index.archive || { weeks: [], signals: [] };
    const num = (v) => (v == null ? "-" : v >= 1000 ? Math.round(v).toLocaleString("ko-KR") : (+v).toLocaleString("ko-KR", { maximumFractionDigits: 2 }));
    const link = (x, text) => (x.safe ? h("a", { href: `#/s/${x.safe}` }, text) : h("span", {}, text));
    const week = (wk, i) => h("details", { open: i === 0 },
      h("summary", {}, `${wk.asof} 주`, h("span", { class: "muted" }, ` · 관심 가격대 ${wk.picks.length} · 주도주 편입 ${wk.leaders_new.length} · 이탈 ${wk.leaders_out.length}`)),
      wk.leaders_new.length ? h("div", { class: "line" }, h("b", {}, "👑 주도주 편입: "), ...wk.leaders_new.flatMap((x, k) => [k ? ", " : "", link(x, x.name)])) : "",
      wk.leaders_out.length ? h("div", { class: "line" }, h("b", {}, "주도주 이탈: "), ...wk.leaders_out.flatMap((x, k) => [k ? ", " : "", link(x, `${x.name}(${x.reason})`)])) : "",
      wk.picks.length ? h("div", { class: "tablewrap" }, h("table", { class: "leaders" },   // 예전 계획 숫자 열은 뺐다(2026-11-28)
        h("thead", {}, h("tr", {}, ...["종목", "그때 가격"].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...wk.picks.map((x) => h("tr", {},
          h("td", {}, link(x, x.name), x.leader ? " 👑" : ""), h("td", {}, num(x.price))))))) : "");
    return [
      h("h2", { style: "font-size:16px;margin:18px 0 6px" }, "주별 기록"),
      ar.weeks.length ? h("div", { class: "archive" }, ...ar.weeks.map(week)) : h("div", { class: "empty" }, "아직 기록이 없습니다."),
      ar.signals.length ? [h("h2", { style: "font-size:16px;margin:18px 0 6px" }, "보낸 신호 (최근 6개월)"),
        h("div", { class: "tablewrap" }, h("table", { class: "leaders" },
          h("thead", {}, h("tr", {}, ...["날짜", "종목", "신호", "그때 가격"].map((t) => h("th", {}, t)))),
          h("tbody", {}, ...ar.signals.map((x) => h("tr", {}, h("td", {}, x.asof), h("td", {}, link(x, x.name)),
            h("td", {}, x.label), h("td", {}, num(x.price)))))))] : "",
    ];
  }

  function coinPanel() {
    const c = index.coins;
    if (!c) return h("div", { class: "empty" }, "코인 데이터가 아직 없습니다 (주간 실행 때 만들어집니다).");
    const b = c.btc;
    const pct = (v) => (v == null ? "-" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%");
    const val = c.validation || {};
    return [
      h("div", { class: "light yellow" }, h("span", { class: "ldot" }, "β"),
        h("div", {}, h("b", {}, "베타 버전 — "), "주식용 분석을 업비트 원화 마켓 코인에 그대로 적용한 결과입니다. ",
          "업비트 공개 시세 조회만 사용하며(주문 기능 없음), 텔레그램 알림은 보내지 않습니다. ",
          "상장폐지된 코인 자료가 없어 과거 검증 결과는 실제보다 좋게 나왔을 수 있습니다.")),
      val.lines ? h("details", { open: true }, h("summary", {}, "과거 검증 요약 (" + (val.period || "") + ")"),
        h("ul", {}, ...val.lines.map((t) => h("li", {}, t)))) : "",
      b ? h("div", { class: "light " + (b.on20 ? "green" : "red") }, h("span", { class: "ldot" }, b.on20 ? "🟢" : "🔴"),
        h("div", {}, h("b", {}, "비트코인 추세 (과거 검증에서 가장 쓸 만했던 기준): "),
          `20주선 ${b.on20 ? "위" : "아래"} ${b.weeks20}주째(${b.since20}부터) · 40주선 ${b.on ? "위" : "아래"} ${b.weeks}주째(${b.since}부터) · 52주 고점 대비 ${pct(b.from_high52)}`,
          h("div", { class: "muted" }, b.on20 ? "보유 구간 — 주봉 종가가 20주선 아래로 마감하면 이탈" : "쉬는 구간 — 주봉 종가가 20주선 위로 마감하면 다시 보유 구간",
            " (과거: 수익은 그냥 보유와 비슷, 2022년 이후 최대 낙폭 −63% → −26%)"))) : "",
      // 2026-11-28: 알트코인 관심 가격대 표는 뺐다 — 과거 검증에서 아무 코인보다 나빴고 검증 자리가 아님
      h("div", { class: "note" }, "코인은 매수 자리가 없습니다. 비트코인 20주선 추세만 참고하세요."),
      h("div", { class: "note" }, `${c.asof || "-"} 기준 · 상장 2년 이상, 하루 평균 거래대금 10억 원 이상 ${(c.rows || []).length}개 분석`),
    ];
  }


  // ── 차트 ──
  class ZoneBox {  // 가로 띠 (매수·목표 구간)
    constructor(lo, hi, color) { this.lo = lo; this.hi = hi; this.color = color; }
    attached({ series }) { this.series = series; }
    paneViews() {
      return [{
        zOrder: () => "bottom",
        renderer: () => ({
          draw: (target) => target.useBitmapCoordinateSpace((scope) => {
            const y1 = this.series.priceToCoordinate(this.hi);
            const y2 = this.series.priceToCoordinate(this.lo);
            if (y1 === null || y2 === null) return;
            const top = Math.min(y1, y2) * scope.verticalPixelRatio;
            const ht = Math.max(Math.abs(y2 - y1) * scope.verticalPixelRatio, 2);
            scope.context.fillStyle = this.color;
            scope.context.fillRect(0, top, scope.bitmapSize.width, ht);
          }),
        }),
      }];
    }
  }


  let chart = null;
  let minis = [];
  function drawIndicators(el, d, tf) {
    // 보조지표 작은 차트들 (메인 차트와 가로 스크롤 연동)
    for (const m of minis) m.remove();
    minis = [];
    el.replaceChildren();
    const ind = d.ind && d.ind[tf === "L" || tf === "MID" ? "M" : tf];
    if (!ind || !chart) return;
    const ink = cssVar("--ink"), ink3 = cssVar("--ink3"), orange = "#eb6834";
    const up = cssVar("--up"), down = cssVar("--down");
    const mk = (title) => {
      const area = h("div", { class: "miniarea" });
      el.append(h("div", { class: "minichart" }, h("div", { class: "minititle" }, title), area));
      const c = LightweightCharts.createChart(area, {
        autoSize: true, layout: { background: { type: "solid", color: cssVar("--card") }, textColor: cssVar("--ink2"), fontSize: 10 },
        grid: { vertLines: { visible: false }, horzLines: { color: cssVar("--line") } },
        rightPriceScale: { borderVisible: false, minimumWidth: 70 },
        timeScale: { visible: false, borderVisible: false, rightOffset: 4 },
        crosshair: { mode: 0 }, handleScroll: false, handleScale: false,
      });
      minis.push(c);
      return c;
    };
    const ser = (c, key, color, w) => {
      const sl = c.addLineSeries({ color, lineWidth: w || 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      sl.setData(ind.t.map((t, i) => (ind[key][i] === null ? { time: t } : { time: t, value: ind[key][i] })));
      return sl;
    };
    const guide = (sl, v) => sl.createPriceLine({ price: v, color: ink3, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    let c = mk("MACD 12·26·9 — 막대: 히스토그램 · 선: MACD · 주황: 시그널");
    const hist = c.addHistogramSeries({ lastValueVisible: false, priceLineVisible: false });
    hist.setData(ind.t.map((t, i) => (ind.hist[i] === null ? { time: t } : { time: t, value: ind.hist[i], color: ind.hist[i] >= 0 ? up : down })));
    ser(c, "macd", ink);
    ser(c, "signal", orange);
    if (ind.stk) {
      c = mk((ind.st_name || "스토캐스틱") + " — 선: K · 주황: D · 20/80");
      const k = ser(c, "stk", ink, 1.5);
      ser(c, "std", orange); guide(k, 20); guide(k, 80);
    }
    if (ind.srk) {
      c = mk((ind.sr_name || "Stoch RSI") + " — 선: K · 주황: D");
      const k = ser(c, "srk", ink, 1.5);
      ser(c, "srd", orange); guide(k, 20); guide(k, 80);
    }
    c = mk("RSI 14 — 30 아래 과매도 · 70 위 과열");
    const r = ser(c, "rsi", ink, 1.5);
    guide(r, 30); guide(r, 70);
    c = mk("CCI 20 — ±100 기준선" + (ind.cci_ma ? " · 주황: 평균선" : ""));
    const cc = ser(c, "cci", ink, 1.5);
    if (ind.cci_ma) ser(c, "cci_ma", orange);
    guide(cc, 100); guide(cc, -100);
    const sync = (range) => { if (range) for (const m of minis) m.timeScale().setVisibleLogicalRange(range); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(sync);
    sync(chart.timeScale().getVisibleLogicalRange());
  }


  function drawChart(el, d, tf, logScale, view) {
    if (chart) { chart.remove(); chart = null; }
    const pf = d.price_format;
    chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { type: "solid", color: cssVar("--card") }, textColor: cssVar("--ink2"), fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: cssVar("--line") } },
      rightPriceScale: { borderVisible: false, mode: logScale ? 1 : 0, scaleMargins: { top: 0.08, bottom: 0.18 } },
      timeScale: { borderVisible: false, rightOffset: 4 },
      crosshair: { mode: 0 },
      localization: { priceFormatter: (v) => fmtPrice(v, pf), locale: "ko-KR" },
    });
    const up = cssVar("--up"), down = cssVar("--down"), bars = d[tf], n = bars.length, last = bars[n - 1];
    const candles = chart.addCandlestickSeries({
      upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, lastValueVisible: true, priceLineVisible: false,
      priceFormat: { type: "custom", formatter: (v) => fmtPrice(v, pf), minMove: 0.0001 },
    });
    const hm = view === "harm" && d.harmonics[0], ahead = [];
    if (hm) {   // 예상 점(D·TP)까지 빈 주를 채워 점 사이 간격이 실제 날짜대로 벌어지게 한다
      const t = new Date(last[0] + "T00:00:00Z"), end = (hm.proj && hm.proj.length ? hm.proj : hm.points).at(-1).t;
      while (ahead.length < 104 && (t.setUTCDate(t.getUTCDate() + 7), t.toISOString().slice(0, 10) <= end)) ahead.push({ time: t.toISOString().slice(0, 10) });
    }
    candles.setData(bars.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4] })).concat(ahead));
    if (bars.some((b) => b[5] > 0)) {
      const vol = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
      vol.setData(bars.map((b) => ({ time: b[0], value: b[5], color: b[4] >= b[1] ? "rgba(214,75,74,0.28)" : "rgba(47,111,191,0.28)" })));
    }
    const line = (color, style, width) => chart.addLineSeries({ color, lineWidth: width || 1, lineStyle: style || 0, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null });   // 파동 선이 세로 범위를 늘리지 않게
    const uniq = (pts) => (pts.every((p, i) => !i || p.time > pts[i - 1].time) ? pts : []);   // 한 봉에 점이 둘이면 순서를 모르므로 선을 긋지 않는다(점은 남는다)
    const mark = (price, color, title, style) => candles.createPriceLine({ price, color, lineWidth: 1, lineStyle: style || 0, axisLabelVisible: true, title });
    const c = d.call || {}, z = (c.zones || [])[0], keep = [];
    let from = Math.max(0, n - (tf === "W" ? 110 : 72));

    if (z && z.stop_v) {   // 가격 자와 같은 이름, 같은 가격
      if (z.hi_v / z.lo_v - 1 > 0.002 && c.kind !== "buy") candles.attachPrimitive(new ZoneBox(z.lo_v, z.hi_v, cssVar("--entry-bg")));
      mark(z.hi_v, cssVar(isPick(c) ? "--entry" : "--ink3"), c.kind === "filled" ? "가상 매수" : z.name);
      mark(z.stop_v, cssVar("--stop"), "손절", 2);
      keep.push(z.stop_v, z.hi_v);
      for (const s of shown(c).sells || []) {
        mark(s.lo_v, cssVar("--target"), plain(c, isPick(c) ? s.name.replace(/ \((\d+%)\)/, " $1 팔기") : s.name.split(" (")[0]), 2);
        if (isPick(c) || s.lo_v < z.hi_v * 2) keep.push(s.lo_v);   // 매수 후보는 파는 가격을 모두 보여 준다
      }
      const more = isPick(c) && !bold() && !c.big && (c.breakout ? c.breakout.far_v : c.pullback.next_v);   // 수익형은 파는 가격으로 이미 그렸다
      const far = isPick(c) && !bold() && c.big ? c.big.bold.filter((s) => !(c.sells || []).some((q) => q.lo_v === s.lo_v)) : [];
      for (const s of far) { mark(s.lo_v, cssVar("--ink3"), s.name.replace(/ \(.*/, "") + " (참고)", 3); keep.push(s.lo_v); }
      if (more) { mark(more, cssVar("--ink3"), "2.618배 (참고)", 3); keep.push(more); }
      const most = isPick(c) && c.pullback && c.pullback.max_v;   // 교재의 3파 최대 목표. 파는 몫은 없고 안내만 한다
      if (most) { mark(most, cssVar("--ink3"), "4.236배 (안내)", 3); keep.push(most); }
      if (c.line && tf === "W") line(cssVar("--entry"), 0, 2).setData(c.line.map((p) => ({ time: p.t, value: p.price })));
    } else if (d.macro) {
      for (const [zs, color, bg, name] of [[d.macro.supports, "--entry", "--entry-bg", "지지"], [d.macro.resists, "--target", "--target-bg", "저항"]])
        (zs || []).forEach((q) => { candles.attachPrimitive(new ZoneBox(q.lo, q.hi, cssVar(bg))); mark((q.lo + q.hi) / 2, cssVar(color), name, 2); });
    }
    if (keep.length) candles.applyOptions({ autoscaleInfoProvider: (orig) => {
      const r = orig();
      return !r || !r.priceRange ? r : { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...keep) * 0.98, maxValue: Math.max(r.priceRange.maxValue, ...keep) * 1.02 } };
    } });

    const gold = cssVar("--wave"), small = cssVar("--ink2");
    if (hm) {   // 하모닉: X-A-B-C는 실선, D와 TP1·TP2는 예상이라 점선
      const color = cssVar("--wave"), pt = (p) => ({ time: p.t, value: p.price }), path = hm.points.slice(0, 4).concat(hm.proj && hm.proj.length ? hm.proj : hm.points.slice(4));
      line(color, 0, 2).setData(uniq(path.slice(0, 4).map(pt)));
      const tail = line(color, 2, 2);
      tail.setData(uniq(path.slice(3).map(pt)));
      tail.setMarkers(path.slice(4).map((p) => ({ time: p.t, position: "inBar", color, shape: "circle", text: p.label, size: 0.6 })));
      candles.setMarkers(path.slice(0, 4).map((p, i) => ({ time: p.t, position: (i % 2 === 1) === hm.bullish ? "aboveBar" : "belowBar", color, shape: "circle", text: p.label, size: 0.6 })));
      candles.attachPrimitive(new ZoneBox(hm.prz[0], hm.prz[1], cssVar("--entry-bg")));
      from = Math.min(from, Math.max(0, bars.findIndex((b) => b[0] >= path[0].t) - 8));
    } else if (view === "own") {   // 매수 근거: 1파 시작 → 1파 끝 → 2파 저점, 또는 하모닉의 X → A → B → C. 날짜는 그 날이 든 봉으로 옮긴다
      const at = (t) => { let k = -1; while (k + 1 < n && bars[k + 1][0] <= t) k++; return k; };
      const pts = cause(c).points.map((p) => ({ ...p, k: at(p.t) })).filter((p) => p.k >= 0);
      if (pts.length > 1) {
        line(gold, 0, 2).setData(uniq(pts.map((p) => ({ time: bars[p.k][0], value: p.price }))));
        from = Math.min(from, Math.max(0, pts[0].k - 8));
      }
      candles.setMarkers(pts.map((p) => ({ time: bars[p.k][0], position: p.high ? "aboveBar" : "belowBar", color: gold, shape: "circle", text: p.label, size: 0.6 })));
    } else if (view === "ai" || view === "ai2") {
      const waves = (view === "ai2" ? d.wave_cands[1].waves : d.waves) || [], sub = view === "ai2" ? [] : d.subwaves || [];
      if (waves.length > 1) line(gold, 0, 2).setData(uniq(waves.map((w) => ({ time: w[tf], value: w.price }))));
      const dot = (w, color, size) => ({ time: w[tf], position: w.kind === "H" ? "aboveBar" : "belowBar", color, shape: "circle", text: w.label, size });
      candles.setMarkers(waves.map((w) => dot(w, gold, 0.8)).concat(sub.map((w) => dot(w, small, 0.4))).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)));
      if (waves.length > 1) from = Math.min(from, Math.max(0, bars.findIndex((b) => b[0] >= waves[0][tf]) - 8));
    }
    chart.timeScale().setVisibleLogicalRange({ from, to: n + Math.max(ahead.length + 6, (n - from) * 0.2) });
  }

  // ── 종목 화면: 답 → 가격 자 → 차트 → 이유 → 필요할 때만 ──
  function sceneBox(d) {   // AI가 그린 파동: 하나로 단정하지 않고 해석마다 확인·틀림 가격을 적는다 (dashboard/ai_scenes.py)
    const v = d.ai_scenes;
    if (!v) return d.draw_change ? h("p", { class: "muted" }, `AI 그림: ${d.draw_change}`) : "";
    const price = (name, x, past) => h("div", { class: "aip" }, h("span", { class: "k" }, name), x ? [h("b", {}, x.price), h("span", { class: "s" }, x.away || past)] : h("span", { class: "s" }, "교재에 정해진 가격 없음"));
    return fold("AI가 그린 파동 (참고)", h("div", {},
      h("p", { class: "lead" }, v.reason, v.clash ? ` ${v.clash}` : "", v.basis ? ` ${v.basis}` : "", v.same.length ? ` 두 그림이 같은 번호: ${v.same.join(" · ")}` : ""),
      d.draw_change ? h("p", { class: "muted" }, d.draw_change) : "",
      panel(v.scenes.map((s) => h("div", { class: "lrow" }, h("div", { class: "ph" }, h("span", { class: "pn" }, v.scenes.length > 1 ? `해석 ${s.rank}` : "끝난 파동과 가격")), s.moved ? h("p", { class: "lead" }, s.moved) : "",
        ...s.rows.map((r) => h("div", { class: "aiw" },
          h("div", { class: "ph" }, h("b", {}, `${r.label}까지 끝`), h("span", { class: "kchip " + (r.status === "확인" ? "pick" : "no") }, r.now), r.date ? h("span", { class: "pd" }, r.date + " 주") : ""),
          price(r.confirm && !r.confirm.up ? "깨지면 확인" : "넘으면 확인", r.confirm, r.over ? "이미 지남" : ""),
          r.levels.length ? r.levels.map((x) => price((x.up ? "넘으면 " : "깨지면 ") + (x.rule === "끝점" ? "다시 그림" : "틀림"), x, "")) : price("깨지면 틀림", null))))))), !d.call || !cause(d.call));
  }
  function whyBreak(c) {   // 하모닉 B 돌파의 까닭과 가격 계산 (radar3/breakout.py)
    const p = c.breakout, row = (k, v, ...s) => h("div", { class: "wrow" }, h("span", {}, k), h("div", {}, v, h("em", {}, ...s)));
    return section("왜 이 가격인가", "", panel([
      row("모양", `약세 ${p.kind}`, `주봉 · X ${p.days[0]} ~ C ${p.days[3]}`),
      row("X → A", money(`${p.x} → ${p.a}`), "크게 내린 구간"),
      row("A → B → C", money(`${p.a} → ${p.b} → ${p.c}`), "되오른 뒤 다시 쉰 구간"),
      row("살 가격", money(p.b), "B를 넘는 순간. B를 넘으면 D까지 간다는 교재의 돌파 매수입니다"),
      row("매도1", money(p.goal), "D 구간에 처음 들어서는 가격"),
      row("2.618배", money(p.far), money(p.sum), bold() ? "" : " · 안정형은 참고만"),
      row("손절", money(p.a), "A가 깨지면 이 그림은 버립니다. 가격이 뛰어내리면 더 낮게 팔릴 수 있습니다"),
      row("기한", `${day(p.until)}까지`, "그림이 보인 뒤 26주입니다. 교재에는 없는, 우리가 정한 값입니다. 그때까지 B를 넘지 못하면 후보에서 빠집니다")]));
  }
  function whyBig(c) {   // 큰 하모닉의 까닭과 가격 (radar3/bigharm.py)
    const p = c.big, ln = p.log ? ", 로그 눈금" : "", row = (k, v, ...s) => h("div", { class: "wrow" }, h("span", {}, k), h("div", {}, v, h("em", {}, ...s)));
    return section("왜 이 가격인가", "", panel([
      row("모양", `강세 ${p.kind}`, `주봉 · X ${p.days[0]} ~ C ${p.days[3]}, ${p.years}년`),
      row("X → A", money(`${p.x} → ${p.a}`), "크게 오른 구간"),
      row("A → B → C", money(`${p.a} → ${p.b} → ${p.c}`), "내렸다가 다시 오른 구간"),
      row("살 가격", money(c.buy), `D 구간(${money(p.zone)})에 처음 닿는 가격`),
      ...(shown(c).sells || []).map((s, i) => row(s.name.replace(/ \(.*/, ""), money(s.range), { "매도1": `D에서 ${p.ref}까지의 38.2%를 되오른 곳(TP1${ln})`, "매도2": `D에서 ${p.ref}까지의 61.8%를 되오른 곳(TP2${ln})`, "A 고점": "하모닉의 A", "먼 목표": `D에서 X → A 폭의 1.618배만큼 오른 곳${ln ? "(로그 눈금)" : ""}` }[s.name.replace(/ \(.*/, "")] || "")),
      row("손절", money(c.stop), "교재의 이 하모닉 손절입니다. 가격이 뛰어내리면 더 낮게 팔릴 수 있습니다"),
      row("기한", `${day(p.until)}까지`, "그림이 보인 뒤 26주입니다. 2년 이상과 26주는 교재에 없는, 우리가 정한 값입니다")]));
  }
  function whyBox(c) {   // 매수 후보의 까닭과 가격 계산 (radar3/pullback.py)
    const p = c.pullback;
    if (c.breakout) return whyBreak(c);
    if (c.big) return whyBig(c);
    if (!p) return "";
    const row = (k, ...v) => h("div", { class: "wrow" }, h("span", {}, k), h("div", {}, ...v));
    const o = p.origin || {};
    return section("왜 이 가격인가", "", panel([
      ...(o.note ? [h("div", { class: "wrow asis" }, h("span", {}, "앞에서부터 다시 세면"), h("div", {}, o.wave ? "작은 1파·2파일 수 있음" : NOT_FIRST, h("em", {}, money(o.note))))] : []),
      row("1파", money(`${p.start} → ${p.top}`), h("em", {}, `${p.days[0]} ~ ${p.days[1]}`)),
      row("2파", money(`${p.top} → ${p.low}`), h("em", {}, `${p.days[2]} 저점까지`)),
      row(c.zones[0].name, `1파의 ${p.back}%를 되돌린 곳`, h("em", {}, "예전 저점·고점의 지지와 겹침")),
      ...(isPick(c) && bold() ? [row("매도1", money(p.top), h("em", {}, "1파 고점"))] : [row("매도1", "살 가격과 1파 고점의 가운데"), row("매도2", money(p.top), h("em", {}, "1파 고점"))]),
      row("3파 목표", money(p.far), h("em", {}, money(p.sum))),
      ...(p.next && index.record && index.record.next ? [row(bold() ? "2.618배" : "더 갈 때", money(p.next), h("em", {}, `3파 목표에서 1파 길이만큼 더 간 곳(2.618배${bold() ? "" : ", 참고"}). 모든 깊이의 후보에서 3파 목표에 닿은 ${index.record.next.n}번 가운데 1파 고점으로 돌아오기 전에 여기까지 간 것은 ${index.record.next.hit}번입니다`))] : []),
      ...(p.max && index.record && index.record.max ? [row("4.236배", money(p.max), h("em", {}, `3파의 최대 목표입니다. 여기서 파는 몫은 없는 안내선입니다. 과거 ${index.record.max.n}번 가운데 2년 안에 ${index.record.max.two}번, 5년 안에 ${index.record.max.five}번 닿았습니다`))] : []),
      row("손절", money(p.stop), h("em", {}, p.cut ? "1파 시작점이 너무 멀어 살 가격의 30% 아래로 자름" : "1파 시작점", ". 가격이 뛰어내리면 더 낮게 팔릴 수 있습니다")),
      row("일봉 신호", p.daily ? "맞음" : "아직 안 맞음", h("em", {}, "닿기 전날 종가로 다시 봅니다")),
      ...(p.dry ? [row("거래량", p.dry.yes ? "줄어드는 중" : "줄지 않음", h("em", {}, `최근 5일과 앞 20일 비교 · 이런 자리의 과거 이긴 비율 ${p.dry.win}%(안정형)`))] : []),
      ...(c.pending && p.daily ? [row("보류 이유", c.hold_why || "-")] : []),
      row("틀리는 곳", money(`${p.wrong} 아래`), h("em", {}, "1파가 시작된 곳이 깨지면 이 그림은 버립니다"))]));
  }
  function answer(d, c, redraw) {
    const [cls, name] = stateOf(c), p = (c.plans || []).find((q) => q.filled) || {}, z = (c.zones || [])[0];
    const box = (big, sub, ...rest) => h("section", { class: "ans " + cls }, h("span", { class: "kchip " + cls }, name), h("div", { class: "aa" }, big), sub ? h("p", { class: "as" }, sub) : "", ...rest);
    if (c.kind === "buy") {
      if (isPick(c) && c.breakout) return box(["살 가격 ", h("b", {}, money(c.buy))], `지금보다 ${-c.dist}% 올라가 이 가격을 넘으면 삽니다. 하모닉 B 돌파이며, 내려올 때 사는 자리가 아닙니다.`, styleBar(redraw), ruler(shown(c), d.price, true), h("p", { class: "as" }, styleNote(c)));
      if (isPick(c) && c.big) return box(["살 가격 ", h("b", {}, money(c.buy))], `지금보다 ${c.dist}% 내려와 닿으면 삽니다. 2년 넘게 만들어진 큰 하모닉의 D입니다.`, bigRisk(), styleBar(redraw), ruler(shown(c), d.price, true), h("p", { class: "as" }, styleNote(c)));
      if (isPick(c)) return box(["살 가격 ", h("b", {}, money(c.buy))], `${c.dist > 0 ? `지금보다 ${c.dist}% 내려오면 삽니다` : c.dist < 0 ? `종가가 살 가격보다 ${-c.dist}% 아래입니다` : "지금 가격이 살 가격입니다"}. 깊은 2파 눌림과 지지가 겹칩니다.${doubt(c) ? " 다만 AI 두 의견의 방향은 엇갈립니다." : ""}`, wordsOf(c).length ? h("p", { class: "as asis" }, NOT_FIRST) : "", styleBar(redraw), ruler(shown(c), d.price, true), h("p", { class: "as" }, styleNote(c)), wideNote(c));
      return box([`${z.name} `, h("b", {}, money(c.buy))], `${waitWhy(c)}. ${c.big ? "자주 지지만 크게 버는 자리이며, 살 가격까지 5% 안으로 내려오면" : c.breakout ? "살 가격까지 5% 안으로 올라오면" : "가격과 신호가 모두 맞으면"} 매수 후보가 됩니다.`, ruler(c, d.price, true));
    }
    if (c.kind === "filled") return box(["실제로 산 것이 아닙니다"], `프로그램이 규칙대로 적은 기록입니다. ${p.kind || ""}`, ruler(c, d.price, true), h("p", { class: "as" }, p.state || ""));
    if (c.kind === "flow") return box([c.why], "", h("div", { class: "rg two" }, cell("아래 지지", c.support ? c.support.range : "없음", c.support ? c.support.dist + "%" : ""), cell("위 저항", c.resist ? c.resist.range : "없음", c.resist ? `+${c.resist.dist}%` : "")),
      d.macro ? h("p", { class: "as" }, `52주 고점 ${d.macro.hi52} · 저점 ${d.macro.lo52}`) : "");
    if (c.kind === "sell") return box([c.title], c.why, (c.nums || []).length ? h("div", { class: "rg" }, ...c.nums.slice(0, 3).map(([k, v]) => cell(k, v))) : "");
    return box([c.kind === "hold" ? "계속 보유" : c.kind === "coin" ? c.title : "지금은 사지 않습니다"], c.why);
  }

  let opened = 0;   // 늦게 도착한 앞 종목이 지금 화면을 덮지 않게
  async function renderDetail(safe) {
    const mineNo = ++opened;
    app.replaceChildren(h("div", { class: "empty" }, "불러오는 중…"));
    let d = cache.get(safe);
    if (!d) {
      try { d = await openSealed(await fetchSealed(`data/s/${safe}.json`)); cache.set(safe, d); }
      catch (e) { if (mineNo !== opened) return; app.replaceChildren(h("a", { class: "back", href: "#/" }, "← 목록"), h("div", { class: "empty" }, "이 종목의 자료를 불러오지 못했습니다.")); return; }
    }
    if (mineNo !== opened) return;
    const c = d.call || { kind: "no", why: (d.verdict || {}).headline || "" };
    const mine = (cause(c) || {}).points || [], ai = (d.waves || []).length > 1;
    // 1파가 주봉 자료보다 먼저 시작했으면 월봉부터 보여 준다
    let tf = mine.length && (!d.W.length || mine[0].t < d.W[0][0]) ? "M" : "W";
    const two = ai && (d.wave_cands || []).length > 1;   // 정말 다르게 볼 수 있을 때만 두 그림이 남는다 (dashboard/ai_scenes.py _merge)
    const views = [mine.length ? ["own", isPick(c) ? "매수 근거" : c.breakout || c.big ? "하모닉" : plain(c, "1파·2파")] : "", ai ? ["ai", two ? "AI 해석 1" : "AI 파동"] : "", two ? ["ai2", "AI 해석 2"] : "", (d.harmonics || []).length ? ["harm", "하모닉"] : ""].filter(Boolean);
    let view = (views[0] || [""])[0], before = tf;
    let logScale = d.log_default || (mine.length > 0 && Math.max(...mine.map((p) => p.price)) > 3 * Math.min(...mine.map((p) => p.price)))
      || (isPick(c) && Math.max(...(c.sells || []).map((s) => s.lo_v)) > 3 * c.zones[0].stop_v);   // 파는 가격까지 한 화면에 보이게
    const chartEl = h("div", { id: "chart", role: "img", "aria-label": `${d.name} 차트` }), indEl = h("div", { class: "minis" }), legend = h("div", { class: "legend" }), bar = h("div", { class: "seg wrap" });
    const btn = (label, on, onclick) => h("button", { "aria-pressed": String(on), onclick }, label);
    const ind = h("details", { class: "fold", ontoggle: () => { if (ind.open) drawIndicators(indEl, d, tf); } }, h("summary", {}, "보조지표 (MACD · 스토캐스틱 · RSI · CCI)"), indEl);
    const redraw = () => {
      bar.replaceChildren(btn("주봉", tf === "W", () => { tf = "W"; view = view || (views[0] || [""])[0]; redraw(); }), btn("월봉", tf === "M", () => { tf = "M"; if (view === "harm") view = views[0][0] === "harm" ? "" : views[0][0]; redraw(); }),
        btn("로그", logScale, () => { logScale = !logScale; redraw(); }),
        ...(views.length > 1 || (views.length && !view) ? [h("i", { class: "gapbar" }), ...views.map(([k, name]) => btn(name, view === k, () => {
          if (k === "harm" && view !== k) { before = tf; tf = "W"; } else if (view === "harm" && k !== view) tf = before;   // 하모닉은 주봉에만 있다
          view = k; redraw();
        }))] : []));
      legend.textContent = { own: (c.breakout || c.big ? "금색 선 = 하모닉의 X·A·B·C" : plain(c, "금색 선 = 계산에 쓴 1파와 2파")) + (isPick(c) ? " · 초록 = 살 가격 · 빨강 = 손절 · 파랑 = 파는 가격 · 회색 = 안내선" : ""), ai: "숫자 = AI가 그린 파동 (참고)", ai2: "숫자 = AI가 다르게 그린 파동 (참고)", harm: `${((d.harmonics || [])[0] || {}).name} 하모닉 (참고) · 점선은 아직 오지 않은 곳` }[view] || "";
      const dates = tf === "M" ? { own: mine.map((p) => p.t), ai: (d.waves || []).map((w) => w.M), ai2: two ? d.wave_cands[1].waves.map((w) => w.M) : [] }[view] || [] : [];
      if (new Set(dates.map((t) => t.slice(0, 7))).size < dates.length) legend.textContent += " · 한 달 안에 점이 둘 이상이라 선은 주봉에서만 보입니다";
      drawChart(chartEl, d, tf, logScale, view);
      if (ind.open) drawIndicators(indEl, d, tf);
    };
    const lt = d.long_term, L = (k, v) => (v && v.length ? h("p", {}, k + " ", h("b", {}, [v].flat().join(" / "))) : "");
    // 파는 방식을 바꾸면 달라지는 칸만 다시 그린다. 차트와 보던 위치는 그대로 둔다
    const parts = () => [answer(d, c, restyle), whyBox(c), d.second && d.second.state === "differs" ? h("div", { class: "note", style: "margin-top:10px" }, d.second.text) : "", !isPick(c) ? "" : c.big ? bigRecord() : c.breakout ? breakRecord() : recordBox(c.pullback.part, c.pullback.cut)].map((x) => reword(c, x || h("span")));
    let live = parts();
    function restyle() { const next = parts(); live.forEach((x, i) => x.replaceWith(next[i])); live = next; redraw(); }
    app.replaceChildren(
      h("a", { class: "back", href: "#/" }, "← 목록"),
      h("div", { class: "dtitle" }, h("h1", {}, d.name), h("span", { class: "muted" }, d.symbol), d.price ? h("span", { class: "dprice" }, money(d.price), h("small", {}, ` ${+d.asof.slice(5, 7)}/${+d.asof.slice(8, 10)} 종가`)) : ""),
      live[0],
      section("차트", "", bar, chartEl, legend),
      ...live.slice(1),          // 칸을 늘려도 빠지는 것이 없게 모두 붙인다
      sceneBox(d),
      section("더 보기", "", ind,
        lt ? fold("장기 지지와 저항 (월봉)", [L("지지", (lt.supports || []).map((z) => z.label)), L("저항", (lt.resist || []).map((z) => z.label))]) : "",
        h("a", { class: "more", href: d.tv_url, target: "_blank", rel: "noopener" }, "트레이딩뷰에서 열기")),
      h("div", { class: "foot" }, `${day(d.asof)} 종가 기준 · 규칙 ${index.rules_version || "-"} · 계산으로 만든 참고 자료이며 매매 권유가 아닙니다.`));
    redraw();
    window.scrollTo(0, 0);
  }

  // ── 라우팅 ──
  function route() {
    opened++;
    if (!index) return renderLogin();
    const m = location.hash.match(/^#\/s\/(.+)$/);
    if (m) renderDetail(decodeURIComponent(m[1]));
    else { for (const x of minis) x.remove(); minis = []; if (chart) { chart.remove(); chart = null; } renderHome(); }
  }
  window.addEventListener("hashchange", route);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => index && route());

  (async () => {
    const saved = store.get(PW_KEY);
    if (saved) {
      try { await unlock(saved); return route(); } catch { store.del(PW_KEY); }
    }
    renderLogin();
  })();
})();
