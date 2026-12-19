// 阅读曲线接管·官方复习界面 UI（1530 期2）。阅读卡=片文档整卡（文档卡无挖空→
// 出现即评分态，openCard :229），官方「良好」评分语义=读完确认——本模块向官方
// 复习界面注入「下一张」主钮（click=内核 Good 钮全链评分翻页；空格/回车原生保持）
// +「渐进阅读」身份徽标，官方 1/2/3/4 评分钮组 CSS 整组隐藏（跳过 -3/上一步 -2
// 保留）。键盘流（纯空格评分不产生 click-editorcontent——期1 巡查的键盘补口）：
// keydown 旁听空格/回车→延迟对账（评分态下内核空格=Good 翻页，openCard :718）。
// ⚠️ 注入必须覆盖两套 .card__action（官方按窗口宽度渲染答题/评分两套布局，跨宽度
// 断点只切 fn__none 类——childList observer 感知不到，单套注入在 resize 后主钮
// 凭空消失直到下次翻卡；vision 三轮 P1 实锤）。标记用 class 非 id（双套=双份）。
// ⚠️ DOM 依赖 3.9.0 重写复习界面须重验（cardUtils getIDFromCard 同款预警）：模板
// 类名/结构变更只动本文件（识别选择器+注入点）。
//
// 思源 3.9.0 重写了闪卡，复习界面换成新的（卡面根 .card__v2-session；3.8 及更早、
// 停在迁移 Legacy 时开的还是老的 div.card__main）。两套界面并存，各走各的：
//  · 老界面（文件前半）：revCardOnAppear 跟着编辑器出场链走，在 .card__main 里找带键的元素。老路的逻辑没变，
//    但代码不是一行没动：建徽标、建「下一张」两段和徽标文案的拼法抽成了三个新旧共用的函数（buildBadge、buildNext、
//    badgeTextOf），建出来的元素、类名、属性、监听器和挂的顺序跟原来一样（reviewMount390CardUI 单测钉着老路）；
//  · 新界面（文件后半）：卡面不是编辑器实例、不带出场链，改跟「复习面变了」走——每个露着的面各管各的，
//    拿面上当前卡的块号问内核读 custom-prog-readcard（文档块自己的 custom 属性在新卡面上不出现，DOM 上找不到键），
//    是阅读卡就在 [data-flashcard-action="ratings"] 里挂徽标和「下一张」（锚=官方「良好」钮 button[data-rating="good"]）。
//    注入物用另一组类名（…-v2），老界面那几条按类名全页找的清场、刷文案碰不到它们；反过来这里的清场只在自己的面里找。
//    藏评分钮的样式归 index.scss（M12）；这里只管挂和摘：阅读卡在场给评分行自己挂 prog-revcard，翻走就摘。
//    卡面里开着内嵌编辑器的时候摘掉（编辑态内核不评分：flashcardV2Session.ts 的 canUseReviewActions 带 !inlineEditing()），
//    退出编辑会再来一次「面变了」，那时重新问、重新挂。
//    「这块还是不是阅读卡」变了、卡还是同一张的时候（换皮卡上按 ⇧⌥C 转回记忆卡、徽标菜单里「不再推」），「面变了」不会来
//    （它的签名里没有块属性），同一张卡的捷径又只补被拿掉的注入物、不重读属性——换皮就一直挂到关掉重开，卡面上能点的
//    只剩「下一张」，点了等于给这张记忆卡按官方「良好」评分（换人验收抓到的）。补一条：订舰队「数据变了」（转回记忆卡的
//    几个入口最后都走 readCurve.ts 的 applyReadCardAction，末尾必发它），隔一会儿把「现在挂着换皮的面」重问一遍：不是阅读卡了
//    就摘，还是就原样留着。只重问挂着换皮的面（没挂的不发请求），也从不新挂——面上没卡、编辑态这些还是只由「面变了」管。
//    老界面不在这条里（它的注入物记在 cardMainEl，不进 v2Mounts；3.8 及更早、迁移没到 Active 时 v2Mounts 恒空），
//    升级前什么样现在还什么样。
//    新界面上「下一张」和键盘评分都会让内核发 flashcard-review-rating-completed，对账由 Progressive.ts 订它来做
//    （先开完撤销保护窗再巡查），这里点了「下一张」不再自己立刻巡查——立刻巡查会赶在内核落评分之前，白跑一轮。
import { readCurveTakeover } from "../../sy-tomato-plugin/src/libs/stores";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { siyuan } from "../../sy-tomato-plugin/src/libs/utils";
import { PDIGEST_CTIME } from "../../sy-tomato-plugin/src/libs/gconst";
import { sweepReadCurve } from "./readCurve";
import { openReadCardMenu } from "./readCardMenu";
import { READCARD_KEY } from "./readCurveCore";
import { badgeSpec, nextSeeHint, MaterialHint } from "./readCurveText";
import { parseBookIDFromCtime } from "./progData";
import { progStorage } from "./ProgressiveStorage";
import { isV2Active } from "../../sy-tomato-plugin/src/libs/flashMode";
import { isReviewSurfaceEditing, listReviewSurfaces, type ReviewSurface } from "../../sy-tomato-plugin/src/libs/reviewSurface";
import { pressSkip } from "../../sy-tomato-plugin/src/libs/cardUtils";
import { onFleetChanged } from "./fleetNotify";

const MARK_CLS = "prog-revcard-mark-el";
const NEXT_CLS = "prog-revcard-next-el";
const CARD_CLS = "prog-revcard";
const BADGE_TEXT_CLS = "prog-revcard-badge-text";
const NEXT_TEXT_CLS = "prog-revcard-next-text";
const CHIP_CLS = "prog-revcard-chip";
// 新界面的注入物类名：故意不跟老界面的 MARK_CLS／NEXT_CLS 同名——老界面清场、刷文案是按类名全页找的，
// 同名会被它顺手摘掉；老样式里还有一条 .prog-revcard .card__action:has(> button) .prog-revcard-next-el{display:none}
// （答题行藏主钮组），新界面的评分行 [data-flashcard-action="ratings"] 里就是直接子级 button，同名会被它藏掉
const V2_MARK_CLS = "prog-revcard-mark-v2";
const V2_NEXT_CLS = "prog-revcard-next-v2";
const V2_RATINGS_SEL = '[data-flashcard-action="ratings"]';

let observer: MutationObserver | null = null;
let cardMainEl: HTMLElement | null = null;
let keyHandler: ((e: KeyboardEvent) => void) | null = null;
let keySweepTimer: ReturnType<typeof setTimeout> | null = null;
let sweepPending = false;
let recheckTimer: ReturnType<typeof setTimeout> | null = null;

/** 打磨批·素材卡剩余量上下文：key=当前卡 readcard 值（翻卡即换——stale 查询按键丢弃）。
 *  素材态本身同步判（DOM custom 属性直读 isMaterialCard）；剩余量=异步预算（refreshBadge
 *  每次翻卡重发一书一查，含 🔨 前缀 like 过滤=未锤行天然排除） */
let matCard: { key: string; remaining: number | null } | null = null;

/** 素材卡判定（同步）：键元素上的 custom-pdigest-ctime（文档级 IAL 实时渲染进 DOM，
 *  digestMarker 同通道）→ bookID 落写作书位即素材。rpcard/片卡无此属性恒 false */
function isMaterialCard(el: HTMLElement | null): boolean {
    const bookID = el ? parseBookIDFromCtime(el.getAttribute(PDIGEST_CTIME) ?? "") : "";
    return !!(bookID && progStorage.booksInfos()[bookID]?.writing);
}

/** 翻卡预算当前素材书未锤数（「下一张」预告与徽标「剩 M 条」共用——素材间隔=
 *  materialInterval(剩余量)，非曲线上 count 推进档）。best-effort：查失败/未及返回
 *  =null（预告/徽标进度宁缺毋错回落兜底）。同 key 已有真值不重发（updateBadgeText
 *  落地重刷会进 observer 回声，无此守卫=每轮空转多一次 SQL）；落地后重刷徽标文本
 *  （A 兜底「第 N 见」→B 真值「剩 M 条」，textContent 同值跳过守卫保证无乒乓） */
function prefetchMatRemaining(key: string, el: HTMLElement | null): void {
    const bookID = el ? parseBookIDFromCtime(el.getAttribute(PDIGEST_CTIME) ?? "") : "";
    if (!bookID || !progStorage.booksInfos()[bookID]?.writing) {
        matCard = null;
        return;
    }
    if (matCard?.key === key && matCard.remaining != null) return;
    matCard = { key, remaining: null };
    void siyuan.sql(
        `select value from attributes where name='${PDIGEST_CTIME}' and value like '${bookID}#%' limit 10000000`)
        .then(rows => {
            if (matCard?.key !== key) return;
            matCard = { key, remaining: (rows as any[] ?? []).length };
            debugLog("readcurve", `mat remaining=${matCard.remaining} book=${bookID}`, "progressive");
            if (cardMainEl) updateBadgeText(cardMainEl);
        })
        .catch(() => {
            if (matCard?.key === key) matCard = null;
        });
}

/** 素材预告参（点击时刻现判）：素材态同步可得；剩余量取预算值（未及=null→不出预告） */
function materialHintOf(el: HTMLElement | null, key: string): MaterialHint | undefined {
    if (!isMaterialCard(el)) return undefined;
    return { material: true, matRemaining: matCard?.key === key ? (matCard.remaining ?? undefined) : undefined };
}

/** 当前复习容器是否渐进阅读卡：卡内容里任何带身份键的元素（6808 实测键挂点三态：
 *  文档卡=.protyle-wysiwyg 根〔doc 级 IAL 渲染位〕/ rpcard=custom 块元素本身 /
 *  片内 item 块=item 元素——□4 前的 div[data-doc-type] 窄选择器对 rpcard 恒 miss）。
 *  custom-* 渲染进 DOM attribute（custom-riff-decks 同款通道；无需 API 往返） */
function findReadCard(cardMain: HTMLElement): HTMLElement | null {
    // 合法命中面（review P1-2：带键子块被复制进普通文档时，用户官方卡整套注入=劫持）：
    // ① .protyle-wysiwyg 根（文档卡 IAL 渲染位，无 data-node-id）；② 块 id===卡 rootID
    // （rpcard custom 块/片内 item 块=块级键恰是卡的复习对象）。带 data-node-id 且≠rootID
    // 的子块键拒认
    const rootID = cardMain.querySelector(".card__block")?.getAttribute("data-node-id") ?? "";
    for (const el of cardMain.querySelectorAll<HTMLElement>(`[${READCARD_KEY}]`)) {
        const nid = el.getAttribute("data-node-id");
        if (!el.classList.contains("protyle-wysiwyg") && nid !== rootID) continue;
        return el;
    }
    return null;
}

/** 卡的块 ID（徽标菜单/动作目标）：键元素自带（块级键）优先，缺省回落 .card__block
 *  （文档卡的根块 id 挂在 card__block 上，wysiwyg 根无 data-node-id——6808 实锤） */
function cardBlockID(cardMain: HTMLElement): string {
    const found = findReadCard(cardMain);
    return found?.getAttribute("data-node-id")
        ?? cardMain.querySelector(".card__block")?.getAttribute("data-node-id") ?? "";
}

/** 卸载注入物（翻页换普通卡/关页签/插件 unload；评分行 DOM 持存时主动摘，官方
 *  重写 DOM 时节点自己消失——remove 双保险；class 摘=两套全覆盖） */
function teardown() {
    observer?.disconnect();
    observer = null;
    if (keySweepTimer) { clearTimeout(keySweepTimer); keySweepTimer = null; }
    sweepPending = false;
    if (cardMainEl) {
        cardMainEl.classList.remove(CARD_CLS);
        cardMainEl = null;
    }
    document.querySelectorAll(`.${MARK_CLS}, .${NEXT_CLS}`).forEach(e => e.remove());
    if (keyHandler) {
        document.removeEventListener("keydown", keyHandler, true);
        keyHandler = null;
    }
}

/** 徽标文案（老界面、新界面共用一个拼法）：素材卡走「剩 M 条」/「第 N 见」，其余按曲线档位；
 *  毕业卡、读不出档位的只显「渐进阅读」 */
function badgeTextOf(key: string, hint?: MaterialHint): { text: string; lastSee: boolean } {
    const spec = badgeSpec(key, hint?.material ?? false, hint?.matRemaining);
    const text = !spec ? tomatoI18n.渐进阅读
        : `${tomatoI18n.渐进阅读} · ${spec.lastSee ? `${spec.text} · ${tomatoI18n.最后一见}` : spec.text}`;
    return { text, lastSee: !!spec?.lastSee };
}

/** □4 徽标进度刷新（翻页换卡：评分行 DOM 持存，徽标文本不刷会是旧卡的 N/5）——
 *  两套评分行的徽标全刷（class 选择器天然覆盖）。打磨批：翻卡顺带预算素材剩余量
 *  （「下一张」预告与徽标「剩 M 条」共用——见 prefetchMatRemaining） */
function refreshBadge(cardMain: HTMLElement) {
    const keyEl = findReadCard(cardMain);
    prefetchMatRemaining(keyEl?.getAttribute(READCARD_KEY) ?? "", keyEl);
    updateBadgeText(cardMain);
}

/** 徽标文本纯刷新（不重发剩余量查询——prefetchMatRemaining 落地回调复用，防回声环）：
 *  素材卡走 materialHintOf 消费预算值（B 主「剩 M 条」/未及 A 兜底「第 N 见」） */
function updateBadgeText(cardMain: HTMLElement) {
    const keyEl = findReadCard(cardMain);
    const key = keyEl?.getAttribute(READCARD_KEY) ?? "";
    const { text, lastSee } = badgeTextOf(key, materialHintOf(keyEl, key));
    document.querySelectorAll<HTMLElement>(`.${MARK_CLS}`).forEach(b => {
        const t = b.querySelector(`.${BADGE_TEXT_CLS}`);
        // ⚠同值也必须跳过：Element.textContent 赋值是 replace-all 语义（同值也替换
        // 子 Text 节点=childList mutation），本函数在自家 observer 回调内被调——无值
        // 比较守卫=observer↔refreshBadge 无限乒乓，复习界面 100% 同步死循环（09-11
        // 主实例 ⌃0 卡死根因，renderer 100%CPU+内存狂涨）
        if (t && t.textContent !== text) t.textContent = text;
        b.classList.toggle("prog-revcard-last", lastSee);
    });
}

/** 下一张即时反馈（□4）：label 闪换「N 天后再见」，1.2s 还原（翻到普通卡时钮随
 *  teardown 消失，isConnected 防游离改写） */
function flashNextLabel(btn: HTMLButtonElement, hint: string) {
    const label = btn.querySelector(`.${NEXT_TEXT_CLS}`);
    if (!label) return;
    label.textContent = hint;
    btn.classList.add("prog-revcard-flashed");
    clearTimeout((btn as any).__flashTimer as number | undefined);
    (btn as any).__flashTimer = setTimeout(() => {
        if (label.isConnected) label.textContent = tomatoI18n.下一张;
        btn.classList.remove("prog-revcard-flashed");
    }, 1200);
}

/** 徽标（「渐进阅读」身份＋进度文案，点击开阅读卡动作菜单）。老界面、新界面共用这一个画法；
 *  markCls=挂在徽标上的标记类（两边不同名，各自清场、刷文案互不碰）；blockIDOf=点的那一刻取这张卡的块号；
 *  afterAction=菜单里动作落地后的收尾 */
function buildBadge(markCls: string, blockIDOf: () => string, afterAction: (act: string) => void): HTMLElement {
    const badge = document.createElement("span");
    badge.className = `prog-revcard-badge ${markCls}`;
    badge.setAttribute("aria-label", tomatoI18n.tip设置阅读曲线);
    // 常态白芯片收进内层：徽标盒在评分行对齐规则里是 86px 全盒（钮带几何+大热区），
    // 芯片直接挂盒上=常态底色把整盒撑成 86px 白柱——视觉体必须内层收口（bear 09-14
    // 二次反馈：不悬浮也要按钮样子）
    const chip = document.createElement("span");
    chip.className = CHIP_CLS;
    const bicon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    // iconBookmark=番茄阅读点卡身份行同款（sprite 无 iconBook，空引用渲染为空盒）
    bicon.innerHTML = '<use xlink:href="#iconBookmark"></use>'; // svg use 必 innerHTML（命名空间坑）
    const t = document.createElement("span");
    t.className = BADGE_TEXT_CLS;
    chip.append(bicon, t);
    badge.append(chip);
    // □4 徽标=动作菜单入口（不再推/每 N 天/再来一轮/推迟/转记忆卡）
    badge.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = blockIDOf();
        debugLog("readcurve.ui", `badge menu click block=${id}`, "progressive");
        void openReadCardMenu(id, { clientX: e.clientX, clientY: e.clientY }, afterAction);
    });
    return badge;
}

/** 「下一张」主钮（官方 Good 钮同款主色）。onClick 收到钮自己（闪换文案要用） */
function buildNext(onClick: (btn: HTMLButtonElement) => void): HTMLButtonElement {
    const next = document.createElement("button");
    next.className = "b3-button b3-button--info";
    next.setAttribute("aria-label", tomatoI18n.tip下一张);
    const icon = document.createElement("div");
    icon.className = "card__icon";
    icon.textContent = "📖";
    const nextText = document.createElement("span");
    nextText.className = NEXT_TEXT_CLS;
    nextText.textContent = tomatoI18n.下一张;
    next.append(icon, nextText);
    next.addEventListener("click", () => onClick(next));
    return next;
}

/** 单套评分行注入：主钮组（官方组形态 <div><span></span><button>）+ 行首徽标 */
function mountIntoAction(action: HTMLElement, good: HTMLButtonElement, cardMain: HTMLElement) {
    const next = buildNext((btn) => {
        // 内核原生链：评分+翻页+计数；对账由下方 sweep 补。isConnected 防御：
        // 持引用的 good 若已随评分行重写而游离，打空即可勿再评分（review P2-3）
        if (!good.isConnected) return;
        // □4 评分即时反馈：曲线族消耗轮次→闪「N 天后再见」（分片=完成翻篇、毕业=toast，均不出）。
        // 打磨批：素材卡间隔=materialInterval(剩余量)（预算值未及/查询失败=不出预告宁缺毋错）
        const keyEl = findReadCard(cardMain);
        const key = keyEl?.getAttribute(READCARD_KEY) ?? "";
        const hint = nextSeeHint(key, Date.now(), materialHintOf(keyEl, key));
        good.click();
        void sweepReadCurve("cardflip-btn");
        if (hint) flashNextLabel(btn, hint);
    });
    // ⚠主钮必须包 div 组挂进 .card__action——官方 CSS 对裸 button 直接子级有
    // width:25% 规则（第一套布局）会把主钮拉成空宽块（vision 一轮 P0 实锤）。
    // NEXT_CLS 挂组壳不挂钮（review P0-1）：官方 .card__action > div 带 flex:1，
    // teardown 只摘钮会残留空壳占行额、read→normal→read 循环逐圈累积——摘壳连钮带走
    const nextGroup = document.createElement("div");
    nextGroup.className = NEXT_CLS;
    nextGroup.append(document.createElement("span"), next);

    // 不再推/转记忆卡后当前卡失效：点官方「跳过」翻页（skipCardCache 纯会话
    // 缓存不改 due 不评分，对已摘卡安全；转记忆卡留官方 FSRS 语义不跳）
    const badge = buildBadge(MARK_CLS, () => cardBlockID(cardMain), (act) => {
        if (act === "stop") {
            cardMain.querySelector<HTMLButtonElement>(`button[data-type="-3"]`)?.click();
        }
    });

    action.prepend(badge);
    action.append(nextGroup); // 评分钮组（已隐藏）之后、行尾——主钮收尾位
}

/** 注入：两套 .card__action 全挂（resize 断点只切类，observer 不感知）+ 键盘旁听 */
function mount(cardMain: HTMLElement) {
    const actions = [...cardMain.querySelectorAll<HTMLElement>(".card__action")];
    const good = actions
        .map(a => a.querySelector<HTMLButtonElement>(`button[data-type="3"]`))
        .find(g => !!g);
    // Good 钮=评分态锚（两套中必有其一；都无=答题瞬间态，下一事件/observer 兜）
    if (!actions.length || !good) return;
    teardown();
    cardMainEl = cardMain;
    cardMain.classList.add(CARD_CLS);
    for (const a of actions) mountIntoAction(a, good, cardMain);
    refreshBadge(cardMain);

    // 键盘旁听（一次）：阅读卡在场时空格/回车=Good 评分翻页（内核 :718），延迟对账
    // 补键盘流（评分落库后巡查摘卡+续推）；pending 防连按重入
    keyHandler = (e: KeyboardEvent) => {
        if (e.key !== " " && e.key !== "Enter") return;
        if (!document.querySelector(`.${MARK_CLS}`)) return; // 已翻到普通卡
        if (sweepPending) return;
        sweepPending = true;
        keySweepTimer = setTimeout(() => {
            keySweepTimer = null;
            sweepPending = false;
            void sweepReadCurve("cardflip-key");
        }, 800);
    };
    document.addEventListener("keydown", keyHandler, true);

    // 防孤儿+翻页重挂（两判定）：①徽标离开文档=评分行被整段重写（内核会话内其实
    // 只切 fn__none 类、genCardCount 只改计数——此判定为第三方改 DOM 的防御位）
    // ——清场+recheck 重注入；②徽标还在但当前卡已非阅读卡（翻页只重写卡内容区、
    // 评分行 DOM 持存；事件链每次翻卡必发 loaded-protyle-static→revCardOnAppear，
    // 但纯键盘流/事件丢失时 observer 是兜底）——注入物与新卡态不符，同样清场
    observer = new MutationObserver(() => {
        const cm = cardMainEl;
        if (!cm) return;
        if (!document.querySelector(`.${MARK_CLS}`)) {
            teardown();
            scheduleRecheck();
        } else if (!findReadCard(cm)) {
            teardown();
            // 同款 recheck 兜底：此分支除真翻到普通卡外，还有「同卡 DOM 瞬态窗口」（伴学
            // 面板等第三方注入的 childList 突变里 custom 键短暂不在 DOM）误判路径——无
            // recheck 则徽标永久失踪到下次翻卡（revbadge2 6810 实锤）。recheck 自带
            // findReadCard 守卫：普通卡空转、阅读卡 200ms 后重挂
            scheduleRecheck();
        } else {
            // □4：翻页换卡的内容区晚于事件链渲染（revCardOnAppear 刷新时键属性未上 DOM
            // → 徽标回落静态文案），childList 变更兜底再刷一次进度
            refreshBadge(cm);
        }
    });
    observer.observe(cardMain, { childList: true, subtree: true });
    debugLog("readcurve", "card UI mounted", "progressive");
}

/** 翻页后新卡 re-check（防抖：官方翻页连发多批 DOM 变更） */
function scheduleRecheck() {
    if (recheckTimer) return;
    recheckTimer = setTimeout(() => {
        recheckTimer = null;
        const cm = document.querySelector<HTMLElement>(".card__main");
        if (cm && findReadCard(cm)) mount(cm);
    }, 200);
}

/** 出场链入口（Progressive 四事件分支调：翻卡=loaded/switch、点击=click） */
export function revCardOnAppear(protyleEl: HTMLElement | undefined) {
    if (!readCurveTakeover.get() || !protyleEl) return;
    // 复习 Dialog 整树移除不触发 observer（mutation 发生在父层）——入口收尸（review P2-2）
    if (cardMainEl && !cardMainEl.isConnected) teardown();
    const cardMain = protyleEl.closest<HTMLElement>(".card__main");
    if (!cardMain) return;
    if (!findReadCard(cardMain)) {
        // 普通卡：清掉上一张阅读卡的残留注入（评分套还原=类摘除+钮移除即无痕）。
        // 带 recheck 兜底（同 observer 分支②）：事件早于键属性上 DOM 的瞬态误拆 200ms 自愈
        if (cardMainEl === cardMain) {
            teardown();
            scheduleRecheck();
        }
        return;
    }
    if (document.querySelector(`.${MARK_CLS}`) && cardMainEl === cardMain) {
        refreshBadge(cardMain); // 同卡已挂：只刷徽标进度（□4 翻页换卡 N/5 跟新）
        return;
    }
    mount(cardMain);
}

// ==================== 思源 3.9.0 新复习界面（卡面不是编辑器实例）====================

/** 每个复习面（会话根）对着哪张卡。key 是空的 = 这张卡问过内核、不是阅读卡，不用挂（记一笔，同卡的下一轮回调不再白问） */
interface V2Mount {
    blockID: string;
    key: string;
    /** 素材卡：custom-pdigest-ctime 归属的写作书号；不是素材卡是空串 */
    materialBookID: string;
    /** 素材剩余量预算（同老界面的 matCard，这里按面各记各的）；不是素材卡、或者还没查回来是 null */
    mat: { key: string; remaining: number | null } | null;
    badge: HTMLElement | null;
    next: HTMLElement | null;
}
const v2Mounts = new Map<HTMLElement, V2Mount>();
/** 正在问内核「这张卡是不是阅读卡」的面：会话根 → 块号。问回来了面已经翻到别的卡上，这一轮就作废 */
const v2Asking = new Map<HTMLElement, string>();

/** 摘掉一个面上的注入物（面里遗留的也一并摘——插件重载前那一轮挂的也算） */
function unmountV2(session: HTMLElement): void {
    v2Mounts.delete(session);
    session.querySelectorAll(`.${V2_MARK_CLS}, .${V2_NEXT_CLS}`).forEach(e => e.remove());
    session.querySelectorAll(`.${CARD_CLS}`).forEach(e => e.classList.remove(CARD_CLS));
    session.classList.remove(CARD_CLS);   // 早先的构建把它挂在面根上，顺手摘掉
}

/** 新界面一个面上的徽标文案 */
function updateV2BadgeText(m: V2Mount): void {
    const { text, lastSee } = badgeTextOf(m.key, m.mat ? { material: true, matRemaining: m.mat.remaining ?? undefined } : undefined);
    const t = m.badge?.querySelector(`.${BADGE_TEXT_CLS}`);
    if (t && t.textContent !== text) t.textContent = text;   // 同值跳过（防回声环，updateBadgeText 同款）
    m.badge?.classList.toggle("prog-revcard-last", lastSee);
}

/** 素材书未锤数（prefetchMatRemaining 同一句 SQL） */
async function fetchMatRemaining(bookID: string): Promise<number> {
    const rows = await siyuan.sql(
        `select value from attributes where name='${PDIGEST_CTIME}' and value like '${bookID}#%' limit 10000000`);
    return (rows as any[] ?? []).length;
}

/** 在一个复习面上挂徽标和「下一张」。不是阅读卡（key 空）只记一笔不挂；同一张卡的注入物还在页面上就不重挂 */
function mountV2(surface: ReviewSurface, key: string, materialBookID: string): void {
    const mounted = v2Mounts.get(surface.session);
    if (mounted && mounted.blockID === surface.blockID && (mounted.badge?.isConnected ?? true)) return;
    unmountV2(surface.session);
    if (!key) {
        v2Mounts.set(surface.session, { blockID: surface.blockID, key: "", materialBookID: "", mat: null, badge: null, next: null });
        return;
    }
    const ratings = surface.session.querySelector<HTMLElement>(V2_RATINGS_SEL);
    if (!ratings?.querySelector('button[data-rating="good"]')) return;   // 没有评分行（模板变了）：不挂，下一轮回调再试
    const m: V2Mount = { blockID: surface.blockID, key, materialBookID, mat: null, badge: null, next: null };
    // 不再推/转记忆卡后当前卡失效：翻过去。新界面没有 -3 跳过钮，走适配层的 pressSkip（它认得出新界面，
    // 跳不过回 false；转记忆卡留官方 FSRS 语义不跳）
    m.badge = buildBadge(V2_MARK_CLS, () => m.blockID, (act) => {
        if (act === "stop") void pressSkip();
    });
    m.next = buildNext((btn) => {
        const good = ratings.querySelector<HTMLButtonElement>('button[data-rating="good"]');
        if (!good?.isConnected) return;
        // 卡面里开着内嵌编辑器：内核这时候不评分（canUseReviewActions 为假），官方钮点了没动作——这里也不点、不闪文案，
        // 不然用户以为评上了（正常情况下编辑一开始注入物就被摘掉了，这句兜「面变了」还没报上来的那一瞬）
        if (isReviewSurfaceEditing(surface)) return;
        const hint = nextSeeHint(m.key, Date.now(), m.mat ? { material: true, matRemaining: m.mat.remaining ?? undefined } : undefined);
        good.click();
        // 对账不在这儿做：内核评分落库以后发 flashcard-review-rating-completed，Progressive.ts 订了它，
        // 先开完撤销保护窗再巡查（理由见文件头）。这里立刻巡查会赶在内核落评分之前
        if (hint) flashNextLabel(btn, hint);
    });
    // 新界面主钮不包 div、直接挂进评分行吃官方的等分规则，标记类只能挂在钮自己身上（清场按它找）
    m.next.classList.add(V2_NEXT_CLS);
    ratings.prepend(m.badge);
    ratings.append(m.next);
    // 样式靠它藏官方四个评分钮（index.scss，M12）。挂在评分行自己身上，不挂面根：面根的 class 是「复习面跟踪器」
    // 认「面变了」的签名的一部分（reviewSurface.ts 的 signatureOf），挂上去会让所有订「面变了」的白跑一轮
    ratings.classList.add(CARD_CLS);
    v2Mounts.set(surface.session, m);
    updateV2BadgeText(m);
    if (materialBookID) {
        m.mat = { key, remaining: null };
        void fetchMatRemaining(materialBookID).then(remaining => {
            if (v2Mounts.get(surface.session) !== m) return;
            m.mat = { key, remaining };
            debugLog("readcurve", `mat remaining=${remaining} book=${materialBookID}`, "progressive");
            updateV2BadgeText(m);
        }).catch(() => {
            if (v2Mounts.get(surface.session) === m) m.mat = null;
        });
    }
}

/** 「面变了」以后对一遍每个面上的换皮。changed=这次变了的面；domOnly=这次只是面里的内容动了（内核重绘了卡面），
 *  只把被拿掉的注入物补回来，不新挂。接管关着不挂（跟老界面 revCardOnAppear 同一个开关）；回调开头先等模式：
 *  新复习界面只在 v2-active 下有，别的模式直接走 */
export async function revCardOnSurfaceChange(changed: ReviewSurface[], domOnly = false): Promise<void> {
    if (!readCurveTakeover.get()) return;
    if (!(await isV2Active())) return;
    const live = new Map<HTMLElement, ReviewSurface>();
    for (const s of listReviewSurfaces()) live.set(s.session, s);
    for (const s of changed ?? []) {
        if (!s?.session) continue;
        const now = live.get(s.session);
        // 面没了：回调参数里标了 gone 的、已经不在页面上的、现在列不到的——清场（先认回调里那个 gone，不等再列一遍面）
        if (s.gone || !s.session.isConnected || !now || now.gone) {
            unmountV2(s.session);
            v2Asking.delete(s.session);
            continue;
        }
        // 藏着的面不动它
        if (!now.visible) continue;
        // 收尾面上没有卡、翻页的空档里没有当前卡、卡面里开着内嵌编辑器（编辑态内核不评分，「下一张」留着是个点了没动作还闪文案的死钮；
        // 摘抄卡面那边的胶囊同一个判法）：都清（空档过了、退出编辑了都会再报一次「面变了」，那时再挂）
        if (now.complete || !now.blockID || now.editing) {
            unmountV2(s.session);
            v2Asking.delete(s.session);
            continue;
        }
        const mounted = v2Mounts.get(s.session);
        if (mounted && mounted.blockID === now.blockID) {
            // 同一张卡：内核重绘卡面把注入物拿掉了就照原样补回来
            if (mounted.badge && !mounted.badge.isConnected) mountV2(now, mounted.key, mounted.materialBookID);
            continue;
        }
        if (domOnly && !mounted) continue;
        // 换了卡（或者这张卡还没问过）：拿块号问内核
        if (v2Asking.get(s.session) === now.blockID) continue;
        v2Asking.set(s.session, now.blockID);
        unmountV2(s.session);
        let attrs: Record<string, string> | null = null;
        try {
            attrs = ((await siyuan.getBlockAttrs(now.blockID)) ?? null) as Record<string, string> | null;
        } catch (error) {
            debugLog("readcurve.ui", `新复习界面上读卡属性失败 block=${now.blockID}: ${error}`, "progressive");
        }
        if (v2Asking.get(s.session) !== now.blockID) continue;   // 中间又翻页了：那一轮自己会挂
        v2Asking.delete(s.session);
        // 问内核这几十毫秒里面可能已经换了卡：按现在的面重读一遍，不是这张卡就不挂
        const fresh = listReviewSurfaces().find(x => x.session === s.session);
        if (!fresh || fresh.blockID !== now.blockID || !fresh.visible || fresh.complete || fresh.editing) continue;
        // 读失败不记「不是阅读卡」：下一轮回调再试
        if (attrs === null) continue;
        const bookID = parseBookIDFromCtime(attrs[PDIGEST_CTIME] ?? "");
        mountV2(fresh, attrs[READCARD_KEY] ?? "", bookID && progStorage.booksInfos()[bookID]?.writing ? bookID : "");
    }
}

// ---- 重问：换皮卡上转回记忆卡这类「还是不是阅读卡变了、卡没换」的事，「面变了」报不上来，靠舰队「数据变了」补 ----

/** 「数据变了」来了以后隔这么久再重问（毫秒）：一次动作里连着来的几次通知并成一次 */
const RESYNC_DELAY_MS = 200;
let resyncTimer: ReturnType<typeof setTimeout> | null = null;
/** 正在重问的那几笔挂载记录（同一个面连着来了两次通知，上一次还没回来就不重复问） */
const v2Resyncing = new WeakSet<V2Mount>();

/** 把「现在挂着换皮的面」各重问一遍「这块还是不是阅读卡」。只重问挂着换皮的面（问过、不是阅读卡的不白问），
 *  也从不新挂——面上没卡、编辑态、藏着的面都不碰，还是只由「面变了」管。一个面都没挂着换皮就头一句打住，
 *  不探模式、不发请求：v2Mounts 只有新界面（v2-active）才会写，所以 3.8 及更早、迁移没到 Active 的时候恒是这样。
 *  后面两道闸跟 revCardOnSurfaceChange 一样 */
async function resyncMountedV2(): Promise<void> {
    if (![...v2Mounts.values()].some(m => m.badge || m.next)) return;
    if (!readCurveTakeover.get()) return;
    if (!(await isV2Active())) return;
    const live = listReviewSurfaces();
    for (const [session, mounted] of [...v2Mounts]) {
        if (!mounted.badge && !mounted.next) continue;   // 这个面问过、不是阅读卡：没挂东西
        // 面没了、藏了、收尾了、翻页的空档里、编辑态：不动（「面变了」的回调会清）；
        // 已经翻到别的卡上：那一轮回调自己会问新卡，这里不插手
        const now = live.find(x => x.session === session);
        if (!now || now.gone || !session.isConnected || !now.visible || now.complete || now.editing) continue;
        if (now.blockID !== mounted.blockID) continue;
        void resyncOneV2(session, mounted);
    }
}

/** 一个挂着换皮的面重问一遍。读回来只有三种结局：不是阅读卡了→摘；还是阅读卡、键没变→不动；
 *  还是阅读卡、键变了（改成每 N 天、再来一轮……）→只换徽标文案。没读成、或者读的这几十毫秒里面这个面被重挂／摘掉了，都不动 */
async function resyncOneV2(session: HTMLElement, mounted: V2Mount): Promise<void> {
    if (v2Mounts.get(session) !== mounted || v2Resyncing.has(mounted)) return;
    v2Resyncing.add(mounted);
    let attrs: Record<string, string> | null = null;
    try {
        attrs = ((await siyuan.getBlockAttrs(mounted.blockID)) ?? null) as Record<string, string> | null;
    } catch (error) {
        debugLog("readcurve.ui", `新复习界面上重读卡属性失败 block=${mounted.blockID}: ${error}`, "progressive");
    }
    v2Resyncing.delete(mounted);
    // 以那一轮为准：这个面已经被重挂（翻了页）或者摘掉了
    if (v2Mounts.get(session) !== mounted) return;
    // 没读成不当成「不是阅读卡」：保持原样（跟「面变了」那条路同一个规矩）
    if (attrs === null) return;
    const key = attrs[READCARD_KEY] ?? "";
    if (key) {
        if (mounted.key !== key) {
            mounted.key = key;
            if (mounted.mat) mounted.mat.key = key;
            updateV2BadgeText(mounted);
        }
        return;
    }
    // 不再是阅读卡了（转成了记忆卡、不再推送……）：换皮摘掉——评分行上的 prog-revcard 一起摘，官方四档回来。
    // 记一笔「问过、不是阅读卡」：同一张卡的下一轮回调不再白问
    debugLog("readcurve.ui", `rev card skin removed on resync block=${mounted.blockID}`, "progressive");
    unmountV2(session);
    v2Mounts.set(session, { blockID: mounted.blockID, key: "", materialBookID: "", mat: null, badge: null, next: null });
}

/** 舰队「数据变了」通知的入口：隔一会儿重问一次；已经排着的不重排（连着来的几次并成一次） */
function scheduleResync(): void {
    if (resyncTimer) return;
    resyncTimer = setTimeout(() => {
        resyncTimer = null;
        void resyncMountedV2();
    }, RESYNC_DELAY_MS);
}
// 订在模块级（不动 Progressive.ts 的 onload／onunload）：重问只跟这个文件自己的记录（v2Mounts）打交道。
// 思源每次加载插件都是把整包重新 eval 一遍（app/src/plugin/loader.ts 的 runCode），上一次的订阅连同上一次的监听表
// 一起作废，不会越订越多
onFleetChanged(scheduleResync);

/** 插件 unload 清理（onunload 调） */
export function disposeRevCardUI() {
    teardown();
    for (const session of [...v2Mounts.keys()]) unmountV2(session);
    v2Asking.clear();
    if (recheckTimer) { clearTimeout(recheckTimer); recheckTimer = null; }
    if (resyncTimer) { clearTimeout(resyncTimer); resyncTimer = null; }
}
