// v5 □5 摘抄痕迹（docs/prog-v5-floatbar-design.md §5）：分片/原文双侧标记已摘块。
// 数据链：digest 夹子树内摘抄行块 IAL custom-progref → 原文块 ID；refMap = ref值 → 摘抄块 ID 数组（□15 数组化）。
// 打标：当前文档 DOM 块（data-node-id ∈ refMap 键 或 块 DOM 属性 custom-progref ∈ 键）
// → 注入 span.prog-digest-mark（单摘直跳/多摘弹列表）。
// □15 安全实验结论（2026-08-28 dev 实例）：.sy md5/updated 不变、不进事务不同步，
// reload 即消无幽灵块；**span 永不加 textContent 是硬约束**——带文本的 span 在非只读块
// 被编辑时文本会以 NodeTextMark 卷入 .sy（实测），无文本纯样式 span 被干净剥离零污染。
// □12 修正（2026-08-29 dev 实例实测）：块 div 上 setAttribute 的 custom-* 属性会被
// 编辑事务卷进 IAL 落盘（kramdown 出现 custom-prog-digested=""，只读时代结论在解锁
// 分片后失效）——**块 div 一律零改动**，痕迹只由 span 承载，CSS 锚定用 :has() 选择器。
import { Menu, getAllEditor } from "siyuan";
import { siyuan } from "../../sy-tomato-plugin/src/libs/utils";
import { OpenSyFile2 } from "../../sy-tomato-plugin/src/libs/docUtils";
import { PDIGEST_CTIME, RefIDKey } from "../../sy-tomato-plugin/src/libs/gconst";
import { events } from "../../sy-tomato-plugin/src/libs/Events";
import { PdigestReviewKey, ReviewKey } from "./reviewQueue";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { parseBookIDFromCtime, escapeHtml } from "./progData";
import { PIECE_IDX_KEY, digestTagKind } from "./originTrace";
import { progStorage } from "./ProgressiveStorage";
import { showFloatTip, hideFloatTip, tipOwnedByOther } from "./floatTip";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { buildDigestMenuItems, digestJumpOf, groupDigestRows, mergeRefRows, DigestRow } from "./digestList";
import { digestStateOf, digestStateIcon } from "./digestState";
import { openDigestReviewMenu } from "./reviewMenu";
import { digestBadgeInputOf, cardIDSetOf, invalidateDigestBadge } from "./digestBadgeStore";
import { digestBadgeOf, fmtDueDate, DigestBadge } from "./digestBadge";
import { srcReachOf, SrcReach } from "./revSrcGuard";
// prog=模块单例（Progressive.ts:2218）。循环依赖 Progressive→ProgressiveBtn→digestMarker
// →Progressive 与 helper/tailCardRender →Progressive 既有循环同构：prog 只在事件
// handler 内消费，模块顶层不求值，CJS 打包安全。
import { prog } from "./Progressive";

const MARK_CLASS = "prog-digest-mark";
const CACHE_TTL_MS = 60_000;

// OpenSyFile2 需要 Plugin 实例（打开文档定位摘抄块），index.ts onload 时注入
let pluginRef: any = null;

export function initDigestMarker(plugin: any) {
    pluginRef = plugin;
}

// refMap 缓存：新摘抄后 invalidateDigestMarker 失效，下次出场重查
const cache = new Map<string, { map: Map<string, string[]>; ts: number }>();

// 空结果负缓存（群反馈 650189 根治配套）：refMap 首查为空的 bookID 记会话级 Set，
// 后续出场跳过 SQL——普通文档出场补挂后高频触发（切页签/出场链五事件反复调），
// 空结果靠 60s TTL 过期后每轮重发两条 SQL 浪费。invalidateDigestMarker 同步解除
// （newDigestDoc 落库必调）：该 bookID 下新建摘抄即恢复重查。只增不清+插件 reload
// 清零，同 ProgressiveBtn.verifiedNormalDoc 模式。
const emptyRefBooks = new Set<string>();

export function invalidateDigestMarker(bookID: string) {
    cache.delete(bookID);
    emptyRefBooks.delete(bookID);
}

/** ref值 → 摘抄块 ID 数组（升序=时间序；同原文块多次摘抄全部收集，□15 前只留最新）。
 *  ctime 双 like 含 🔨 锤前缀（期A 写作书素材推过即锤——单 like 会漏已锤素材，
 *  原文侧痕迹凭空消失；queryDigestTree:313 同款双 like） */
async function buildRefMap(bookID: string): Promise<Map<string, string[]>> {
    const docRows = await siyuan.sqlAttr(
        `select block_id from attributes where name="${PDIGEST_CTIME}" and (value like "${bookID}#%" or value like "🔨#${bookID}#%") limit 1000000`,
    );
    const docIDs = docRows.map((r: any) => r.block_id);
    if (docIDs.length === 0) {
        debugLog("digestmark", `buildRefMap bookID=${bookID} 摘抄文档0（负缓存候选）`, "progressive");
        return new Map();
    }
    const rows = await siyuan.sqlAttr(
        `select block_id, value from attributes where name="${RefIDKey}" and root_id in (${docIDs.map((id: string) => `"${id}"`).join(",")}) limit 1000000`,
    );
    const map = mergeRefRows(rows);
    debugLog("digestmark", `buildRefMap bookID=${bookID} 文档${docIDs.length} ref${map.size}`, "progressive");
    return map;
}

async function refMapOf(bookID: string, force = false): Promise<Map<string, string[]>> {
    const hit = cache.get(bookID);
    if (!force && hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.map;
    // 负缓存只拦非 force：force=调用方明确要重查（如摘抄刚落库），须穿透
    if (!force && emptyRefBooks.has(bookID)) return new Map();
    const map = await buildRefMap(bookID);
    if (map.size === 0) emptyRefBooks.add(bookID);
    else cache.set(bookID, { map, ts: Date.now() });
    return map;
}

/**
 * 只清不打：digest 卡片出场用（digestMarkBookID digest 态返回空串）——卡片零痕迹。
 * 清残留的必要性：修复前版本满挂的 span 是纯 DOM 注入零落盘（reload 即消），但插件
 * 热升级/集市更新 reload 不重建已开文档的 DOM，须出场主动剥一遍。零 SQL。
 */
export function clearDigestMarks(protyle: any) {
    protyle?.wysiwyg?.element?.querySelectorAll(`.${MARK_CLASS}`).forEach(m => m.remove());
}

/**
 * 对当前文档打摘抄痕迹。片态：块靠 DOM 属性 custom-progref 命中；
 * 原文书态：原文块自身 ID 即 ref 值直接命中。幂等：重复调用清旧标重打。
 * □15 起事件级重打：protyle 懒加载是双向窗口（向下滚底部出新块 + 顶部折叠卸载，
 * 重展开后块重渲染丢标），400 段长文初始仅渲染 ~24%——markDigests 随
 * loaded_protyle_dynamic 等事件反复调用（ProgressiveBtn 出场链）。
 */
export async function markDigests(protyle: any, bookID: string, force = false) {
    const welement: HTMLElement = protyle?.wysiwyg?.element;
    if (!welement || !bookID) return;
    const refMap = await refMapOf(bookID, force);
    // 清旧标紧贴打标（同一同步段，review P1#1：清在 await 前时并发交错「A清→B清→A打→B打」
    // 会同块双插 span）；早退仍在清标后——摘抄被删光（refMap 空）时也清掉残留旧标
    // （文档重渲染后残留 span 会孤儿化，直接按 span 类清；块 div 无任何注入物）
    welement.querySelectorAll(`.${MARK_CLASS}`).forEach(m => m.remove());
    if (refMap.size === 0) return;
    welement.querySelectorAll<HTMLElement>(`div[data-node-id]`).forEach((div) => {
        const ref = div.getAttribute(RefIDKey) ?? div.getAttribute("data-node-id");
        const digestIDs = ref ? refMap.get(ref) : undefined;
        if (!digestIDs?.length) return;
        div.insertBefore(digestMarkSpan(digestIDs), div.firstChild);
    });
}

/** 痕迹节点：空的 span、永不带文字（文件头注的硬约束）。点一下跳摘抄——只有一条直跳，多条弹列表 */
function digestMarkSpan(digestIDs: string[]): HTMLSpanElement {
    const span = document.createElement("span");
    span.className = MARK_CLASS;
    span.setAttribute("data-digest-ids", digestIDs.join(","));
    span.setAttribute("contenteditable", "false");
    span.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        if (!pluginRef) return;
        const jump = digestJumpOf(digestIDs);
        if (jump) OpenSyFile2(pluginRef, jump);
        else openDigestListMenu(ev, digestIDs);
    });
    return span;
}

/** 块 div 自己名下的痕迹节点（只认直接子级，嵌在里面的块各算各的）；没有回 null */
function digestMarkOf(div: HTMLElement): HTMLElement | null {
    for (const child of div.children) {
        if (child.classList.contains(MARK_CLASS)) return child as HTMLElement;
    }
    return null;
}

/**
 * 在一段 DOM 里「补」摘抄痕迹（思源 3.9.0 新复习界面的卡面用，ProgressiveBtn 的复习面同步调）。哪个块该挂、挂哪几条摘抄，
 * 跟 markDigests 一个字不差（块的 custom-progref，没有就用块号，查同一本书的 refMap，同一份缓存）。区别在「缺了才补」：
 * 已经挂着的痕迹（摘抄清单也一样）一个节点都不碰，多出来的（这块已经不算摘抄了）才摘。为什么不清了重挂——复习面跟踪器
 * 盯着面里的增删，插件往面里动一下节点它就再报一轮「面里的内容动了」；这儿要是每轮都清了重挂，就成了「挂→报→重挂→报」
 * 的死循环。markDigests 的调用方都是编辑器出场事件驱动，照旧清了重挂。
 * stillValid：问完内核以后再看一眼这张卡还在不在面上，不在就不挂（翻页翻得快的时候，迟到的那份别挂到下一张卡上）。
 */
export async function ensureDigestMarks(welement: HTMLElement | null | undefined, bookID: string, stillValid?: () => boolean): Promise<void> {
    if (!welement || !bookID) return;
    const refMap = await refMapOf(bookID);
    if (stillValid && !stillValid()) return;
    welement.querySelectorAll<HTMLElement>(`div[data-node-id]`).forEach((div) => {
        const ref = div.getAttribute(RefIDKey) ?? div.getAttribute("data-node-id");
        const digestIDs = ref ? refMap.get(ref) : undefined;
        const existing = digestMarkOf(div);
        if (!digestIDs?.length) {
            existing?.remove();
            return;
        }
        if (existing?.getAttribute("data-digest-ids") === digestIDs.join(",")) return;
        existing?.remove();
        div.insertBefore(digestMarkSpan(digestIDs), div.firstChild);
    });
}

/**
 * 多摘列表（□15 拍板：思源原生 Menu 轻量列表，点击跳；可见性期1 □1 B：按摘抄文档分组
 * （同 root_id 多块合并一行）+ 悬空孤儿剔除（SQL 查无此块不显示）+ 头部「共 N 条摘抄」，
 * N=去重后文档数；最新文档排最上）。期2 □2 A：行首四态活图标（实时 IAL 现查）。
 * 标题行无 click + addSeparator——reviewMenu 标题行同款（vision P1：同级列表扫不出标题）。
 * independent 第三参 + setTimeout open——click 处理器内弹菜单惯例（reviewMenu 同款，
 * 单例菜单会被同次冒泡清空）。
 */
async function openDigestListMenu(ev: MouseEvent, ids: string[]) {
    const rows: DigestRow[] = ((await siyuan.sql(
        `select b.id, b.content, b.root_id, d.content as doc from blocks b left join blocks d on d.id = b.root_id `
        + `where b.id in (${ids.map(id => `"${id}"`).join(",")}) limit 1000`,
    )) ?? []) as any[];
    // 文档真实块序（getChildBlocks）——断句块 id 序≠文档序（实测），预览拼接/跳转落点都靠它
    const rootIDs = [...new Set(rows.map(r => r.root_id).filter(Boolean))] as string[];
    const docOrders = new Map<string, string[]>(
        (await Promise.all(rootIDs.map(async rid => [rid, (await siyuan.getChildBlocks(rid)).map(b => b.id)])))
            .filter(([, order]) => (order as string[]).length > 0) as [string, string[]][],
    );
    const groups = groupDigestRows(ids, rows, docOrders);
    // 四态判定数据（期2 □2 A）：复访/思考双键一次 SQL（think 多块任一有效即思考）+ 卡组 set
    const schedRows = ((await siyuan.sql(
        `select name, root_id, value from attributes where root_id in (${rootIDs.map(id => `"${id}"`).join(",")}) `
        + `and name in ("${PdigestReviewKey}", "${ReviewKey}") limit 10000`,
    )) ?? []) as any[];
    const schedByDoc = new Map<string, { pdigest?: string; think?: string }>();
    for (const r of schedRows) {
        if (!r?.root_id) continue;
        const m = schedByDoc.get(r.root_id) ?? {};
        if (r.name === PdigestReviewKey) m.pdigest = r.value;
        else if (r.name === ReviewKey && !m.think) m.think = r.value;
        schedByDoc.set(r.root_id, m);
    }
    const cardSet = rootIDs.length > 0 ? await cardIDSetOf(rootIDs) : new Set<string>();
    const items = buildDigestMenuItems(groups).map((it, i) => {
        const g = groups[i];
        const m = schedByDoc.get(g.rootId) ?? {};
        return {
            ...it,
            icon: digestStateIcon(digestStateOf(m.pdigest ?? "", m.think ?? "", cardSet.has(g.rootId))),
        };
    });
    if (items.length === 0) return;
    const menu = new (Menu as any)("progDigestListMenu", undefined, true) as Menu;
    menu.addItem({ label: `<span style="font-weight:600">${tomatoI18n.摘抄列表共(items.length)}</span>` });
    menu.addSeparator();
    for (const it of items) {
        menu.addItem({
            icon: it.icon,
            // label=用户标题/内容预览，Menu label 走 innerHTML 须转义（□12 存量补）
            label: escapeHtml(it.label),
            click: () => { if (pluginRef) OpenSyFile2(pluginRef, it.id); },
        });
    }
    setTimeout(() => menu.open({
        x: ev.clientX > 0 ? ev.clientX : innerWidth / 2,
        y: ev.clientY > 0 ? ev.clientY : innerHeight / 2,
    }), 0);
}

/** 来源胶囊 hover tip 文案（need-0925-02）：三态拼装——可达带名=来源行；关闭笔记本
 *  =专属小字提示（revSrcGuard 长条撤除后的承接面）；硬失败/可达无名=不可达兜底。
 *  消费层 i18n 拼装（stateBadgeLabel 同惯例）。 */
export function digestTagTipOf(label: string, r: SrcReach): string {
    if (r.reason === "ok" && r.title) return `${label}\n${tomatoI18n.摘抄来源提示(r.title)}`;
    if (r.reason === "closed") return `${label}\n${tomatoI18n.来源在关闭的笔记本}`;
    return `${label}\n${tomatoI18n.来源不可达}`;
}

// 书名+可达性缓存（「回原书」胶囊带书名）：出场链五事件+翻卡反复幂等重挂，每次
// 重挂重发 srcReachOf（getBlockInfo+lsNotebooks 两连）+ok 态 getBlockAttrs 取名会
// 放大——60s TTL 防放大（refMapOf 同哲学，只增不清 reload 清零；不接
// invalidateDigestMarker——那是摘抄落库钩子，书名/笔记本开关与它无关，TTL 过期兜底）。
const bookReachCache = new Map<string, { reach: SrcReach; title: string; ts: number }>();

/** 书可达性+书名：可达性走 srcReachOf（closed 软失败必须查 lsNotebooks——裸
 *  getBlockAttrs 刚关笔记本照常返回会误显书名）；书名走 getBlockAttrs(bookID).title
 *  （srcReachOf().title=getBlockInfo().rootTitle 是树根语义，书非顶层文档时非书名，
 *  digestCrumbs 同款）。书名查询失败落空串（ok+空名走「来源不可达」兜底，
 *  digestTagTipOf 既有语义）。 */
async function bookReachOf(bookID: string): Promise<{ reach: SrcReach; title: string }> {
    const hit = bookReachCache.get(bookID);
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit;
    const reach = await srcReachOf(bookID);
    const title = reach.reason === "ok"
        ? String((await siyuan.getBlockAttrs(bookID).catch(() => null))?.title ?? "")
        : "";
    const entry = { reach, title, ts: Date.now() };
    bookReachCache.set(bookID, entry);
    return entry;
}

/**
 * 摘抄文档标题区身份徽章（progpolish □4）：摘抄文档出场时在 .protyle-title 注入
 * 「✒ 摘抄」胶囊，点击跳回摘抄来源（need-0925-03：openOriginFromDigest 四级链
 * ——选中块带 progref 直跳原文块→parentID 是片则回片→片已删按序号重建→书兜底，
 * 浮条路径胶囊/「回原书」钮同款入口）；复访菜单入口不丢——浮条 ✧ 钮（case
 * "revisit"）与复访态类型胶囊（attachStateBadge st-click）仍开 openDigestReviewMenu。
 * 「回原书」操作胶囊（复习卡需求）：同排并列第三颗——复习态浮条默认不出场
 * （hideBtnsInFlashCard 出厂 true），官方复习卡宿主上胶囊=唯一显式回原书入口，点击同走
 * 四级链；与状态胶囊（prog-digest-state）同随本函数挂载清理。⚠️挂载时序契约（review
 * 2026-10-12 #1）：出场链对胶囊的调用必须先于 card__block 浮条守卫（ProgressiveBtn
 * 卡宿主分支 return 前 + 尾部无条件调用）——hideBtnsInFlashCard 只管浮条，胶囊不随其
 * 退场；挪回守卫后的 digest 分支=默认用户胶囊与浮条同生同灭，主场景落空。
 * 纯 DOM 注入零落盘；出场链五事件反复调用，幂等清旧重挂（markDigests 同哲学），
 * title 重渲染丢注入由下次出场事件补挂。
 * 安全性：本函数只动 title 区（.protyle-title__input 的兄弟节点），不碰 wysiwyg
 * 内容块——「span 永不加 textContent」硬约束防的是带文本 span 被编辑卷入 .sy
 * （见文件头 □15），title 区不受此限，徽章带文字安全。
 */
export function markDigestTag(protyle: any) {
    const root: HTMLElement = protyle?.element;
    if (!root) return;
    // 清旧紧贴判定（阴性也清）：切到普通文档/片态时清掉残留旧徽章防串文档
    root.querySelectorAll(".prog-digest-tag").forEach(t => t.remove());
    root.querySelectorAll(".prog-digest-state").forEach(t => t.remove());
    const wys = protyle?.wysiwyg?.element;
    if (!wys?.getAttribute(PDIGEST_CTIME)) return;
    const title = root.querySelector<HTMLElement>(".protyle-title");
    if (!title) return; // 无标题布局（移动端等），静默降级
    // □2 类型字标：素材（ctime 归属写作书）> 片摘（片序号键）> 书摘（ctime 归属注册书）
    // > 札记（非书）——全类型统一「摘抄」被用户点名无信息量；问题/整摘靠 title 的
    // ❓/[整] 前缀自表达。素材档（群反馈 650189 09-14）：槽内摘抄/纯收集书摘抄的
    // ctime 挂写作书——writing 标记只在注册书上有意义，booksInfos 缺键即非写作书
    const kind = digestTagKind(
        wys.getAttribute(PIECE_IDX_KEY),
        parseBookIDFromCtime(wys.getAttribute(PDIGEST_CTIME) ?? ""),
        (id) => progStorage.isRegisteredBook(id),
        (id) => progStorage.booksInfos()[id]?.writing === true,
    );
    const label = kind === "material" ? tomatoI18n.素材
        : kind === "piece" ? tomatoI18n.片摘
        : kind === "book" ? tomatoI18n.书摘
        : tomatoI18n.札记徽章;
    const tag = document.createElement("span");
    tag.className = "prog-digest-tag";
    tag.setAttribute("contenteditable", "false");
    tag.innerHTML = `<svg><use xlink:href="#iconProgQuill"></use></svg>${label}`;
    // hover 来源提示：aria-label 驱动 #prog-float-tip 单例（自建元素对思源 tip 生态隐身，
    // □10/□1 坑）。need-0925-02：判定收编 srcReachOf 两态（原只看 getBlockInfo null——
    // 刚关的笔记本 blocktree 未清时 code 0 照常返回，胶囊会误显来源名如无其事）；closed
    // 态显「来源在关闭的笔记本」小字。tip 随本挂点同链同权：日常打开/复习界面不分场景。
    // 懒查（群反馈 650189 01-01：复习翻卡卡顿）：srcReachOf=getBlockInfo+lsNotebooks 两连，
    // 出场链五事件+每翻一张卡重挂一次就重发两请求，而 tip 只有 hover 才看得见——改为首次
    // mouseenter 才发。挂载时先落只有类型名的临时 aria-label（首次 hover 立刻有 tip，不等
    // 查询），查到了还在指针下就补弹完整文案（showFloatTip 同宿主重弹放行）。
    const parentID = wys.getAttribute("custom-pdigest-parent-id");
    if (parentID) {
        tag.setAttribute("aria-label", label);
        let reachAsked = false, hovered = false;
        tag.addEventListener("mouseenter", () => {
            hovered = true;
            if (!reachAsked) {
                reachAsked = true;
                srcReachOf(parentID).then((r) => {
                    if (!tag.isConnected) return;
                    tag.setAttribute("aria-label", digestTagTipOf(label, r));
                    if (hovered && !tipOwnedByOther(tag)) showFloatTip(tag);
                }).catch(() => { });
            }
            // tipOwnedByOther 守卫（B2）：浮条 tip 占单例时指针穿透命中本胶囊不偷换/偷藏
            if (!tipOwnedByOther(tag)) showFloatTip(tag);
        });
        tag.addEventListener("mouseleave", () => {
            hovered = false;
            if (!tipOwnedByOther(tag)) hideFloatTip(tag);
        });
    }
    tag.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        // need-0925-03：点击=跳回摘抄来源（prog.openOriginFromDigest 四级链，浮条
        // 路径胶囊同款）。选区从摘抄文档自身 protyle 取（selectedDivsSync 内部按
        // wysiwyg element 收集，分屏下不误取他文档）；空选区传空数组走文档级兜底
        // （openOriginFromDigest 按文档序取首个 progref 落原文位置）。
        void prog.openOriginFromDigest(
            protyle?.block?.rootID ?? "",
            events.selectedDivsSync(protyle)?.ids ?? [],
        );
    });
    const input = title.querySelector(".protyle-title__input");
    if (input) title.insertBefore(tag, input.nextSibling);
    else title.append(tag);
    // 「回原书」操作胶囊（胶囊行并列）：点击与类型胶囊同款走 openOriginFromDigest
    // 四级链——片摘自己的 progref 精确落原书原文位置，引用断了回落片→序号重切→书。
    // 复习界面场景是本胶囊的存在理由：复习态浮条默认不出场（hideBtnsInFlashCard），
    // 官方复习卡宿主与日常打开同一渲染链（revSrcGuard 头注「不做场景判别」），胶囊=
    // 复习卡面上唯一显式回原书入口。挂 prog-digest-tag 主类=同排同款视觉（origin 仅
    // 多一条换行覆写规则见 index.scss .prog-digest-origin），头部清旧段随之幂等；状态
    // 胶囊异步挂载锚类型胶囊右邻，终序稳定为 ✏️[状态]📖。
    const origin = document.createElement("span");
    origin.className = "prog-digest-tag prog-digest-origin";
    origin.setAttribute("contenteditable", "false");
    // 基础文案按 kind 分叉：素材档语境词「回出处」（浮条 isMaterialDoc 同款——素材来源
    // 不一定是书）；piece/book/free 统一「回原书」。free 不排除带名——书移出注册表的
    // 存量卡 digestTagKind 落 free 但 ctime bookID 非空、书通常仍在库，复习场景照样要
    // 扫一眼知道是哪本书；free-self（三链全空 bookID=发起普通文档）显「回原书：{发起
    // 文档名}」与点击去向（parentDoc）一致，措辞偏差与现状 free 裸「回原书」同级。
    const originLabel = kind === "material" ? tomatoI18n.回出处 : tomatoI18n.回原书;
    const originTip = kind === "material" ? tomatoI18n.tip回出处 : tomatoI18n.tip回原书;
    origin.innerHTML = `<svg><use xlink:href="#iconProgBook"></use></svg>${originLabel}`;
    origin.setAttribute("aria-label", `${originLabel}\n${originTip}`);
    // tipOwnedByOther 守卫同 tag（B2，协议见 floatTip.ts tipHost）
    origin.addEventListener("mouseenter", () => { if (!tipOwnedByOther(origin)) showFloatTip(origin); });
    origin.addEventListener("mouseleave", () => { if (!tipOwnedByOther(origin)) hideFloatTip(origin); });
    origin.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        void prog.openOriginFromDigest(
            protyle?.block?.rootID ?? "",
            events.selectedDivsSync(protyle)?.ids ?? [],
        );
    });
    title.insertBefore(origin, tag.nextSibling);
    // 书名异步补写：先挂基础文案占位再补（异步只改文本，不动 listener/锚点——出场链
    // 五事件并发的清旧重挂契约见 markDigests 头注）。发起条件=bookID 非空（畸形/远古
    // 档 ctime 首段空直接跳过零 API）。bookReachOf 60s TTL 判三态；代际守卫同
    // digestBadgeInputOf（切文档/页签断连丢弃迟到结果）。ok 带名→innerHTML 整段重建
    // （svg use 必须走 innerHTML 通道；书名 escapeHtml 防注入破胶囊结构）；closed/gone
    // 只降级 aria-label 不动 innerHTML——按钮不摘不停（点击四级链 live 查询重开笔记本
    // 即恢复；tip 文案 60s TTL 过期或 reload 后自愈，缓存只增不清）。
    const ctime = wys.getAttribute(PDIGEST_CTIME) ?? "";
    const bookID = parseBookIDFromCtime(ctime);
    if (bookID) {
        bookReachOf(bookID).then(({ reach, title: bookName }) => {
            if (!origin.isConnected || !wys.isConnected || wys.getAttribute(PDIGEST_CTIME) !== ctime) return;
            if (reach.reason === "ok" && bookName) {
                const withName = kind === "material"
                    ? tomatoI18n.回出处带名(bookName)
                    : tomatoI18n.回原书带书名(bookName);
                origin.innerHTML = `<svg><use xlink:href="#iconProgBook"></use></svg>${escapeHtml(withName)}`;
                origin.setAttribute("aria-label", `${withName}\n${originTip}`);
            } else if (reach.reason === "closed") {
                origin.setAttribute("aria-label", `${originLabel}\n${tomatoI18n.来源在关闭的笔记本}`);
            } else {
                origin.setAttribute("aria-label", `${originLabel}\n${tomatoI18n.来源不可达}`);
            }
        }).catch(() => { });
    }
    // □1 类型胶囊（六态）：来源胶囊右邻，异步查询后代际守卫注入。清理已在本函数头部
    // 与来源胶囊同段做（阴性也清）；此处迟到查询只插不清——插入前按类再清一遍防
    // 出场链五事件并发双插（同文档同值，后到覆盖先到无害）
    const docID = protyle?.block?.rootID ?? "";
    if (!docID) return;
    const titleText = (title.querySelector(".protyle-title__input")?.textContent ?? "").trim();
    digestBadgeInputOf(docID, titleText)
        .then((badgeInput) => {
            // 代际守卫：同 protyle 切文档（ctime 变）/页签关闭（断连）后丢弃迟到结果
            if (!badgeInput || !wys.isConnected || wys.getAttribute(PDIGEST_CTIME) !== ctime) return;
            // □1 完成复访后胶囊即时跳下轮：onApplied（setReview 后回调）重挂。复访动作只动
            // 文档级 pdigest-review——走 getBlockAttrs 内核直读（SQL attributes 有写后立读
            // 窗口，800ms 延迟仍读到旧值且回填缓存钉死 60s，e2e 实锤）；think/卡组不受复访
            // 动作影响沿用首查值；invalidate 让下次出场走 SQL 重查拿全量新态。400ms 错峰菜单关闭动画
            const refreshStateBadge = () => {
                setTimeout(() => {
                    siyuan.getBlockAttrs(docID).then((attrs: any) => {
                        if (!wys.isConnected || wys.getAttribute(PDIGEST_CTIME) !== ctime) return;
                        invalidateDigestBadge(docID);
                        attachStateBadge(title, tag, digestBadgeOf({
                            ...badgeInput, pdigestReview: attrs?.[PdigestReviewKey] ?? "",
                        }, Date.now()), docID, bookID, refreshStateBadge);
                    }).catch(() => { });
                }, 400);
            };
            attachStateBadge(title, tag, digestBadgeOf(badgeInput, Date.now()), docID, bookID, refreshStateBadge);
        })
        .catch(() => { });
}

/** 摘抄完成链重挂（09-13 盲区③竞态根治，digestUtils.setDigestCard 完成后调）：
 *  addCardSetDueTime 内部 1s 延迟才 addRiffCards，otab.open 触发的首次 markDigestTag
 *  必然先于卡落库 → 胶囊误显「留档」且无出场事件纠正（用户停在摘抄文档上静止）。
 *  延到卡落库后失效缓存+重挂（refreshMaterialTraceFor「入槽即见」同款模式）。
 *  ⚠ editor 枚举必须放延迟回调内：otab.open 后立即枚举时新页签 editor 尚未注册
 *  （protyle 异步就绪），零命中=永不重挂（e2e 实锤）。双发（1.3s/2.6s）锁余量：
 *  大库/索引重建中的实例 addRiffCards 落库可超 1.3s（6809 实测卡 2s 后才落），
 *  单发查空会把 cardInSet=false 钉进 60s 缓存——每发都 invalidate 防钉死；两发
 *  幂等（markDigestTag 清旧重挂）。getAllEditor 不可用即跳过，出场事件兜底。 */
export function refreshDigestTagBadgeFor(docID: string, delayMs = 1300) {
    // recite 三件①（tailbatch □11）：第三发 5.2s——背诵快捷键（⌥⌘8 逐摘入卡）在巨库
    // 实测卡落库+编辑器注册可双双超 2.6s 双发窗，留档态钉进 60s 缓存无事件纠正；
    // 三发幂等（markDigestTag 清旧重挂），每发先 invalidate 防钉死
    for (const delay of [delayMs, delayMs * 2, delayMs * 4]) {
        setTimeout(() => {
            try {
                for (const editor of getAllEditor() as any[]) {
                    const p = editor?.protyle;
                    if (p?.block?.rootID === docID) {
                        // 双失效：出场首挂（约 t+0.2s）已把 cardInSet=false 写进 60s 缓存
                        invalidateDigestBadge(docID);
                        markDigestTag(p);
                    }
                }
            } catch { /* editor 枚举失败不挡摘抄主链，出场事件兜底 */ }
        }, delay);
    }
}

/** 类型胶囊文案（消费层 i18n 拼装，纯函数在 digestBadge）：复访带 ✧ 与日期（到期
 *  今天/逾期整日显原日期），思考带 ❓ 与日期，心得 ✓ 灰显，背诵/仿写/留档裸词。 */
function stateBadgeLabel(b: DigestBadge): string {
    switch (b.kind) {
        case "review": return `✧ ${tomatoI18n.复访} · ${b.dueToday ? tomatoI18n.今天 : fmtDueDate(b.next)}`;
        case "think": return `❓ ${tomatoI18n.思考} · ${fmtDueDate(b.next)}`;
        case "insight": return `✓ ${tomatoI18n.心得}`;
        case "recite": return tomatoI18n.背诵;
        case "forRecite": return tomatoI18n.仿写;
        default: return tomatoI18n.留档;
    }
}

/** 类型胶囊 DOM：anchor=来源胶囊（右邻）。复访态可点开 ✧ 复访菜单（完成/推迟高频
 *  动作的就近入口），其余态静态展示。textContent 组装（title 区无「零 textContent」
 *  约束，markDigestTag 注释同款）。onApplied=复访动作落盘后重查重挂（跳下轮即时反映）。 */
function attachStateBadge(
    title: HTMLElement, anchor: HTMLElement, badge: DigestBadge, docID: string,
    bookID = "", onApplied?: () => void,
) {
    title.querySelectorAll(".prog-digest-state").forEach(t => t.remove());
    const tag = document.createElement("span");
    tag.className = `prog-digest-state st-${badge.kind}${badge.due ? " st-due" : ""}`;
    tag.setAttribute("contenteditable", "false");
    tag.textContent = stateBadgeLabel(badge);
    if (badge.kind === "review") {
        tag.classList.add("st-click");
        tag.addEventListener("click", (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            openDigestReviewMenu(docID, ev, onApplied, bookID);
        });
    }
    title.insertBefore(tag, anchor.nextSibling);
}
