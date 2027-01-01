import { IProtyle } from "siyuan";
import { getAllEditor } from "siyuan";
import { CONTENT_EDITABLE, MarkKey, PDIGEST_CTIME, PDIGEST_PARENT_ID } from "../../sy-tomato-plugin/src/libs/gconst";
import { getActiveDocID, getContenteditableElement, getSyElement, isEditor, siyuan } from "../../sy-tomato-plugin/src/libs/utils";
import { HtmlCBType } from "./constants";
import { prog } from "./Progressive";
import { events } from "../../sy-tomato-plugin/src/libs/Events";
import { getGlobal, setGlobal } from "stonev5-utils";
import { mount, unmount } from "svelte";
import ProgressiveFloatBtns from "./ProgressiveFloatBtns.svelte";
import { digSubrankOpen, floatbarExpandPref, hideBtnsInFlashCard, initProgFloatBtnsDisable, pieceTailCard, writableWithGet } from "../../sy-tomato-plugin/src/libs/stores";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { FloatDocKind, detectFloatDoc, expandAtAppear, shouldRefreshDue, digestMarkBookID } from "./progFloatState";
import { progStorage } from "./ProgressiveStorage";
import { formatDueCount } from "./progFloatState";
import { markDigests, markDigestTag, clearDigestMarks, ensureDigestMarks } from "./digestMarker";
import { detectWritingTreeDoc } from "./writeTree";
import { getDocIalPieces } from "./progData";
import { isCardHost, revTraceOnAppear } from "./revTrace";
import { PIECE_IDX_KEY } from "./originTrace";
import { isV2Active } from "../../sy-tomato-plugin/src/libs/flashMode";
import { listReviewSurfaces, type ReviewSurface } from "../../sy-tomato-plugin/src/libs/reviewSurface";
import { markMaterials } from "./materialMarker";
import { markMaterialTraces, markMaterialTag } from "./materialTrace";
import { fetchBookCardRows } from "./cardList";
import { ensureDigestTailCard } from "./tailCardAppend";

const Prog_BUTTON = "custom-prog-button";
const Prog_BUTTON_NoteID = "custom-prog-button-noteID";
const Prog_BUTTON_BookID = "custom-prog-button-bookID";
const Prog_BUTTON_Point = "custom-prog-button-point";

// v5 □5 浮条三态 stores：show=体系内文档在场（球或浮条），expanded=浮条展开（false 时收起为球）。
// 出场展开态走 expandAtAppear（2026-09-02）：floatbarExpandPref 持久偏好优先，无偏好时
// 维持出厂默认（片/free 展开、书/摘抄收球——旧 userCollapsed〔session 级〕随之退役，其
// 「本会话收过片态也出球」语义被持久偏好覆盖）。
let show = writableWithGet(false)
let expanded = writableWithGet(false)
let kind = writableWithGet<FloatDocKind | null>(null)
let title = writableWithGet("")
let point = writableWithGet(0)
let noteID = writableWithGet("")
let bookID = writableWithGet("")
let zIndexPlus = writableWithGet(false)
let dueText = writableWithGet("")        // 附属卡到期胶囊文案（空=不渲染，formatDueCount 产出）

/** □1-② 入槽菜单遮挡让路（鸟 09-08 反馈②）：闪卡预览态浮条 z=999 会整盖内核 Menu
 *  （内核弹层走 ++zIndex 计数器自 11 起，恒 <999）。弹菜单前临时降回安全档 10，
 *  菜单关闭（点项/外点/Esc 都走 remove→closeCB）后还原；闪卡预览抬层的既有语义
 *  本身不动。返回是否真的降了层，供还原侧条件判断（常态浮条本就 z=10 无需动） */
export function yieldFloatbarForMenu(): boolean {
    if (!zIndexPlus.get()) return false;
    zIndexPlus.set(false);
    debugLog("slotmenu", "yield floatbar z 999→10（入槽菜单让路）", "progressive");
    return true;
}
export function restoreFloatbarAfterMenu(yielded: boolean) {
    if (!yielded) return;
    zIndexPlus.set(true);
    debugLog("slotmenu", "restore floatbar z→999（菜单关闭）", "progressive");
}
const digOpen = digSubrankOpen          // □2 摘抄子排开合：持久记忆（digSubrankOpen，收起跨分片/
                                         // 跨会话记住）；开合只归 ✂ 管与显式命令（⌥Z 改道），出场链不再强制展开

export function progFloatStores() {
    return { show, expanded, kind, title, point, noteID, bookID, zIndexPlus, dueText, digOpen };
}

// DigestProgressiveBox ⌥z 改道需要读出场态（show+kind=当前文档在三态内；□10 toggle 化
// 还要 digOpen/expanded 判「激活态」与收缩通道）
export { show, kind, digOpen, expanded, noteID, zIndexPlus };

/** 展开浮条（球点击 / 命令通道）；显式意志落盘（2026-09-02 起跨会话记忆）。子排不
 *  联动——□2 起开合持久记忆只归 ✂ 与显式命令管，点球展开浮条尊重用户上次的子排状态 */
export function expandFloatBar() {
    floatbarExpandPref.set(true);
    void floatbarExpandPref.write();
    expanded.set(true);
}

/** 收起为球（浮条 ✕）；显式意志落盘——之后一切态出场都收球，直到再次展开。
 *  digOpen 不清——子排开合只归 ✂ 管，且随 digSubrankOpen 持久记忆 */
export function collapseFloatBar() {
    floatbarExpandPref.set(false);
    void floatbarExpandPref.write();
    expanded.set(false);
    cardHostExplicit = false; // □3：显式收起=撤销复习宿主放行（用户意志优先）
}

/** 展开浮条并打开摘抄子排（⌥z 摘抄模式命令在三态文档内的改道出口）。
 *  write 与 ✂ 对称（review P1-1）：显式展开也是「对子排的一次意志」，落盘防被
 *  settingCfg 搭车写反转——set 只写内存，任何整文件 saveData 都会带走它 */
export function openDigestSubrank() {
    expandFloatBar();
    digOpen.set(true);
    void digSubrankOpen.write();
}

// □3 复习卡再摘抄（刘璐 09-21「复习卡上直接划选」）：复习宿主（card__block）浮条默认
// 被 hideBtnsInFlashCard/freeSession 守卫收起——尾卡「再摘抄」钮点击=显式意志，放行
// 出场（守卫管「自动出场」，不管显式请求）。放行持续到复习结束/用户收起/离开卡宿主：
// 同卡内划选（click-editorcontent 重出场）不收浮条，翻卡也不收（用户开了就是要在复习
// 现场连续用）；清点=显式 ✕（collapseFloatBar）、freeFloatOff、非卡宿主出场、卡宿主销毁。
let cardHostExplicit = false;

/** 思源 3.9.0 的新复习界面：卡面不是编辑器，点一下卡面正文才在卡面里开一个内嵌编辑器（app/src/card/flashcardV2InlineEditor.ts，
 *  是个真 Protyle，根元素 div.protyle 在 [data-flashcard-inline-editor] 盒子里，官方 getAllEditor 认得出）。
 *  这个盒子露在外面（宽度大于 0）才算开着：同时开着几个复习面时内嵌编辑器可能不止一个，藏在后台页签里的那个盒子宽是 0。
 *  shownOnly=false 时不看宽度，只要根元素在那个盒子里就算（给销毁事件用：那一刻盒子已经在拆了）。
 *  3.8 及更早页面上没有这种盒子，恒回 null */
function inlineEditorBoxOf(protyle: IProtyle | null | undefined, shownOnly = true): HTMLElement | null {
    const el = protyle?.element;
    const box = el && typeof el.closest === "function" ? el.closest("[data-flashcard-inline-editor]") as HTMLElement | null : null;
    if (!box || (shownOnly && box.getBoundingClientRect().width <= 0)) return null;
    return box;
}

/** 复习卡宿主（出场链口径）：老的闪卡预览／复习界面宿主（根元素带 card__block 类），或者思源 3.9.0 新复习界面卡面里开着的内嵌编辑器。
 *  两边都先认新的、认不出再走老的判法；3.8 及更早前半句恒假，等于原来的 isCardHost */
function isReviewHost(protyle: IProtyle): boolean {
    return !!inlineEditorBoxOf(protyle) || isCardHost(protyle);
}

/** □3：当前在场的复习卡宿主 protyle（card__block）。点击复习卡后 events.currentProtyle
 *  即它；一次都没点过卡内容时（打开复习直接点尾卡钮）currentProtyle 还是后台文档——
 *  兜底扫编辑器注册表（dialogs.editors 注册面=getActiveEditor 同一扫描面）。
 *  思源 3.9.0 的新复习界面：卡面里开着的内嵌编辑器也是复习卡宿主（认法见 inlineEditorBoxOf），排在老判法前面 */
export function cardHostProtyle(): IProtyle | null {
    if (inlineEditorBoxOf(events.currentProtyle())) return events.currentProtyle();
    const inline = getAllEditor().find(p => !!inlineEditorBoxOf(p?.protyle))?.protyle;
    if (inline) return inline;
    const cur = events.currentProtyle();
    if (cur?.element?.classList?.contains("card__block")) return cur;
    return getAllEditor().find(p => p?.protyle?.element?.classList?.contains("card__block"))?.protyle ?? null;
}

/** □3：尾卡「再摘抄」钮在浮条未出场时的强制出场出口（浮条已在场走原 toggle 语义，
 *  见 DigestProgressiveBox.digestModeToggle）。返回是否真出了场——卡内容非渐进文档
 *  （三态识别落空）时不出场并回滚旗标，调用方维持原语义兜底 */
export async function forceCardHostFloatBar(): Promise<boolean> {
    const host = cardHostProtyle();
    if (!host) return false;
    cardHostExplicit = true;
    await progressiveBtnFloating(host);
    if (!show.get()) {
        cardHostExplicit = false;
        return false;
    }
    openDigestSubrank();
    return true;
}

// □11 自由态（第四态）：会话级上岗/下班——上岗后本会话所有普通文档浮条都到场，
// 浮条 ✕=本会话下班（不写 floatbarExpandPref——下班是退出自由态，非展开偏好意志）。
let freeSession = false;

// □12 窗口期兜底的负结果缓存（review P1-1）：重查内核真值仍识别不出的 docID=真普通
// 文档，记住后本会话不再对它兜底重查（防出场锁被 await 拖过内核往返丢兄弟事件）。
// 只增不清，插件 reload 自然清零；安全性论证见识别段注释。
const verifiedNormalDoc = new Set<string>();

/** 状态栏 ✂ 钮通道（writebook-next □3 二击语义重分配）：浮条在场=生命周期 toggle
 *  （free 态二击=下班消失——free 恒展开无球态且 collapse 会错误落盘展开偏好，须走
 *  freeFloatOff；三态展开=收缩成球；球态=展开，子排开合尊重 digSubrankOpen 持久
 *  记忆）；不在场=自由态上岗/出场。摘抄子排的显式入口归浮条 ✂ 钮（digOpen.toggle）
 *  与 ⌥Z「渐进阅读摘抄模式」（DigestProgressiveBox.enterDigestMode 独立出口）。
 *  编辑器解析不出时只置上岗位，下次出场事件（点击编辑器/切页签）自然带出浮条。 */
export async function toggleFreeFloat(withSubrank = false) {
    if (show.get() && kind.get()) {
        if (kind.get() === "free") {
            freeFloatOff();
        } else if (expanded.get()) {
            collapseFloatBar();
        } else {
            expandFloatBar();
        }
        return;
    }
    freeSession = true;
    // 出场求值：优先最近交互的编辑器，兜底按激活页签文档 ID 匹配
    // （文档树点开还没点内容时 events.protyle 为空，同 addProgressiveReading 先例）
    let protyle = events.protyle?.protyle ?? null;
    if (!protyle) {
        const docID = getActiveDocID();
        if (docID) {
            protyle = getAllEditor().find(p => p?.protyle?.block?.rootID === docID)?.protyle ?? null;
        }
    }
    if (protyle) {
        await progressiveBtnFloating(protyle);
        if (withSubrank && kind.get() === "free") {
            digOpen.set(true);
            void digSubrankOpen.write(); // 同 openDigestSubrank：显式意志落盘（review P1-1）
        }
    }
}

/** 自由态下班（浮条 ✕）：本会话普通文档不再出浮条；可随时再上岗（✂ 钮/⌥Z） */
export function freeFloatOff() {
    freeSession = false;
    show.set(false);
    cardHostExplicit = false; // □3：显式下班=撤销复习宿主放行
}

// 子排常驻后无需「不可见即清」兜底（旧订阅防 ⇧⌥Z 开子排后跨文档带旧开合态）——开是默认态，
// 出场 docChanged 恒重置为开，✂ 收起只在同文档会话内生效（2026-08-31 随子排转常驻移除）。

// 浮条组件的卸载函数挂在 globalThis 上（setGlobal 自动加盐前缀）：挂它的那一代自己留，谁来都调得到。
// 浮条直挂 document.body，内核卸载只摘它登记过的顶栏/状态栏图标和插件样式，不碰插件自己挂的 DOM——
// 不自己摘，界面上停用再启用渐进，停用前的浮条就留在页面上，新旧并存，一轮多攒一条（fc390 换人验收
// 附带观察 2 实锤）。卸载又必须用挂它那一代的 unmount：思源每加载一次插件就 window.eval 重跑整份代码，
// 各带一份 Svelte 运行时，而 unmount 只认本运行时登记过的组件，新一代拿自己的 unmount 去卸上一代的
// 组件查不到、静默返回（改前这里就是那么卸的，从来没摘掉过）。摘法同浮层 overlays.ts：卸载函数挂
// globalThis + 新一代挂之前先摘上一代的（部署重载的惰性路径不走 onunload）+ onunload 兜底；番茄浮球
// sweepFloatingBalls 是同一家族的先例（body 直挂的东西卸载时得自己收）。
const FLOAT_BTN_HANDLE_KEY = "initProgFloatBtns 2025-07-15 23:47:53";
/** 本代挂的浮条组件的卸载函数（本代没挂过=空） */
let myFloatBtnDestroy: (() => void) | null = null;

/** 摘掉 globalThis 上登记的那条浮条并清登记，谁挂的都摘 */
function takeProgFloatBtns(): void {
    const prev = getGlobal<(() => void) | null>(FLOAT_BTN_HANDLE_KEY);
    if (typeof prev !== "function") return; // 没挂过（空），或旧版本代码留的是组件对象而不是卸载函数——都认不出来，不动
    setGlobal(FLOAT_BTN_HANDLE_KEY, null);
    prev();
}

/** 插件 onunload 调：摘掉本代挂的浮条组件（停用、重载时收走）。只摘自己挂的那条——
 *  页面上那条要是新一代的（本代卸载迟到了），不碰 */
export function destroyProgFloatBtns(): void {
    if (getGlobal<(() => void) | null>(FLOAT_BTN_HANDLE_KEY) !== myFloatBtnDestroy) return;
    takeProgFloatBtns();
    myFloatBtnDestroy = null;
}

export function initProgFloatBtns() {
    takeProgFloatBtns(); // 上一代留下的先摘，开关关着也要摘：下面挂的（或不挂）之后页面上不能还留着旧的
    myFloatBtnDestroy = null;
    if (initProgFloatBtnsDisable.get()) {
        return;
    }
    const btns = mount(ProgressiveFloatBtns, {
        target: document.body,
        props: {
            show, expanded, kind, title, point, noteID, bookID, zIndexPlus, dueText, digOpen,
        }
    });
    myFloatBtnDestroy = () => unmount(btns);
    setGlobal(FLOAT_BTN_HANDLE_KEY, myFloatBtnDestroy);
}

/** 附属卡到期数（出场时异步刷新，防抖 bookID）。bookcards □3 起口径=清单账
 *  （ctime 归属行 due 求和，fetchBookCardRows 缓存共享）——与「本书卡清单」浮层
 *  同源同数字（bear 拍板统一）；物理夹位置从方程消失（鸟 09-04「跟标记不跟位置」
 *  根治）：摘抄搬走徽标照算、且不再触发 ensureDigestDir 建夹副作用 */
let lastDueKey = "";
async function refreshDue(bookID: string) {
    if (bookID === lastDueKey) return;
    lastDueKey = bookID;
    try {
        const rows = await fetchBookCardRows(bookID);
        if (lastDueKey !== bookID) return;
        const due = rows.reduce((s, r) => s + (r.due ?? 0), 0);
        dueText.set(formatDueCount(due));
        debugLog("floatbar", `refreshDue book=${bookID} rows=${rows.length} due=${due}`, "progressive");
    } catch (e) {
        console.error("prog float due refresh failed", e);
    }
}

/** 浮条系统总开关（设置项+命令共用）：关=不出球不出浮条（出场 gate） */
export function toggleFloatBarSystem() {
    const next = !initProgFloatBtnsDisable.get();
    initProgFloatBtnsDisable.set(next);
    if (next) {
        show.set(false);
    } else expanded.set(expandAtAppear(floatbarExpandPref.get(), kind.get() ?? "book")); // 重开后与出场同款求值（对齐偏好）
}
// （□11.1「片内双色」.prog-piece-live 挂类/清类逻辑已随 2026-08-30 用户实测反馈退役——
// 原文灰显+笔记继承属性同色没法分清，回归原文不做色彩修饰的老形态，CSS 与本体同批移除）

// □2 存量摘抄补插负缓存：出场事件高频面（click-editorcontent 等每击必发），识别命中过的
// docID 记住不再重查；mark/ctime 全仓只随新建文档写入（□12 论证），态不会漂移，插件
// reload 自然清零。未识别出的文档不缓存（与下方 verifiedNormalDoc 同款谨慎）。
const tailRetrofitSeen = new Set<string>();

/** □2 存量摘抄打开时幂等补插（挂在出场链但先于浮条总开关——收束卡是文档级常驻产物，
 *  浮条关不该拦补插）；仅编辑器宿主（块引浮窗/搜索预览/闪卡预览不补）。
 *  开关关期不进负缓存（review P2-2）：否则关→开同 session 内已打开过的摘抄被锁死不补插。 */
function retrofitDigestTailCard(protyle: IProtyle): void {
    try {
        if (pieceTailCard.get() === false) return;
        if (!isEditor(protyle)) return;
        const { attrs, docID } = events.getInfo(protyle);
        if (!docID || !attrs || tailRetrofitSeen.has(docID)) return;
        const id = detectFloatDoc(attrs, docID, bid => progStorage.docBookID(bid));
        if (!id) return;
        if (id.kind === "digest") {
            // □11：ctime 锚写作书=素材文档，不补 digest 尾卡——素材≠摘抄，动作行
            // （送仿写/回原书/汇总/再摘抄）语义错位，且 flag 置位绕过「写作书片尾卡
            // 一期不做」拍板。写留言入口不丢（阅读卡菜单仍在）。不进负缓存：writing
            // 位可漂移（书转回阅读书后素材语义恢复=digest 该补插，态要跟随）。
            // 谓词纪律：peekBookInfo 勿裸查 booksInfos（review P2-2，ctime 值可撞非块 id）
            const writing = () => !!progStorage.peekBookInfo(id.bookID)?.writing;
            if (writing()) return;
            tailRetrofitSeen.add(docID);
            void ensureDigestTailCard(docID, id.bookID, writing).catch(() => { });
            return;
        }
        tailRetrofitSeen.add(docID);
    } catch { /* 装饰层静默不扰主流程 */ }
}

// ==================== 思源 3.9.0 新复习界面：露着的时候后台文档的浮条不出场 ====================
// 升级前官方复习界面是个模态对话框，切过去复习，浮条要么被它整个盖住、要么是复习卡宿主自己的（z999）。
// 3.9.0 把复习界面改成了页签（或者一个普通浮窗）：页签形态下它跟文档页签并排，切过去复习不出场链事件，后台文档的浮条
// 原样留在窗口底下，正好盖住卡面底部的四个评分钮和「继续复习」；浮窗形态下浮条的层级还特意比复习浮窗高（M0 的
// reviewDialogTopZ，为的是内嵌编辑器里的浮条点得到）。所以把「页面上有露着的新复习面」也认成「在复习」：
//   · 挂在后台文档上的浮条——收；复习面都收起来了（页签切走、浮窗关掉）再放出来，等于升级前关掉复习对话框以后浮条还在；
//   · 挂在这张卡里开着的内嵌编辑器上的浮条（「再摘抄」放行出来的）——留着，那是复习卡自己的浮条；
//     只是那张卡的面被切走、内嵌编辑器不露了的时候也收（升级前关对话框=编辑器销毁=浮条跟着收，这里补上同款）。
// 卡面本身（没开内嵌编辑器）出不了浮条：它不是编辑器，浮条子排的动作都是照着当前编辑器的选区做的。
// 3.8 及更早页面上没有新复习面，下面这几段全是空转，行为不变。

/** 浮条现在挂在哪个编辑器上（show 那一刻记下的） */
let floatProtyle: IProtyle | null = null;
/** 被复习面拦下没出场的那个编辑器：它本来该出浮条，等复习面都收起来再放出来 */
let floatHeldBy: IProtyle | null = null;

/** 页面上有没有露着的新复习面（页签、浮窗两种形态都算；藏在后台页签里的不算） */
function anyReviewSurfaceShown(): boolean {
    return listReviewSurfaces().some(s => s && !s.gone && s.visible);
}

/** 这个编辑器的浮条这会儿该不该被复习面拦下：有露着的复习面，而它不是这张卡里开着的内嵌编辑器（那一种是复习卡自己的浮条） */
function floatHeldByReview(protyle: IProtyle): boolean {
    if (isReviewHost(protyle)) return false;
    return anyReviewSurfaceShown();
}

/** 复习面都收起来了：把被拦下的那个编辑器的浮条放出来。只在本来的条件都还成立时才放——浮条总开关没关、浮条没改挂别的文档、
 *  那个编辑器还在页面上而且是露着的（页签切到了别的文档上就不放，切回来出场链自己会出） */
function releaseFloatHeldByReview(): void {
    const held = floatHeldBy;
    floatHeldBy = null;
    if (!held || show.get()) return;
    // 浮条总开关关着就不放：出场链开头本来就不让浮条出（initProgFloatBtnsDisable 那一句），这里是另一条放它出来的路，同样要挡——
    // 不然「被复习面拦下 → 关掉总开关 → 复习页签切走」浮条会自己冒出来
    if (initProgFloatBtnsDisable.get()) return;
    if (noteID.get() !== events.getInfo(held).docID) return;
    const el = held.element;
    if (!el?.isConnected || el.getClientRects().length === 0) return;
    show.set(true);
}

/** 复习面变了以后对一遍浮条（Progressive.onload 订「面变了」，回调里同步调——只看 DOM、不发请求、不等模式，
 *  面一露出来就得马上收，不然评分钮被盖到下一次翻卡）。传进来的是页面上现在的全部复习面 */
export function floatBarFollowReviewSurfaces(live: ReviewSurface[]): void {
    const host = floatProtyle;
    // 浮条挂在这张卡的内嵌编辑器上（「再摘抄」放行出来的）：它是复习卡自己的浮条，有露着的复习面也留着；
    // 只是那个编辑器不露了（面被切走）就收，放行标记一起清。挂在老界面卡宿主（card__block）上的不归这儿管，照升级前
    if (show.get() && host && inlineEditorBoxOf(host, false)) {
        if (!inlineEditorBoxOf(host)) {
            show.set(false);
            cardHostExplicit = false;
            if (floatHeldBy === host) floatHeldBy = null;
        }
        return;
    }
    if (live.some(s => s && !s.gone && s.visible)) {
        if (show.get() && floatProtyle && !isReviewHost(floatProtyle)) {
            show.set(false);
            floatHeldBy = floatProtyle;
        }
        return;
    }
    releaseFloatHeldByReview();
}

/** 浮条跟着一张卡的内嵌编辑器走到底：那个编辑器销毁了（点了「继续复习」）就把它从两本账上划掉 */
function forgetFloatProtyle(protyle: IProtyle): void {
    if (floatProtyle === protyle) floatProtyle = null;
    if (floatHeldBy === protyle) floatHeldBy = null;
}

export async function progressiveBtnFloating(protyle: IProtyle, closed = false) {
    if (closed) {
        // destroy_protyle 只收浮条、不做任何全局态清理：被销毁视图的 DOM 随页签消亡，全局
        // 清理会误伤仍存活的视图（□20 实锤：读下一篇链新片挂载态被旧片 destroy 抹掉；分屏
        // 关一方同理——「派发点紧跟 DOM 移除」已逐族核验 /opt/projects/siyuan
        // app/src/protyle/util/destroy.ts，思源升级若改 destroy 语义需复核此处）。
        // 宿主 gate：noteID 只可能被编辑器或闪卡预览宿主写入，其它 protyle（块引浮窗/搜索
        // 预览/历史版本视图）销毁时宿主页签还开着，不收浮条。
        const canHost = isEditor(protyle) || isCardHost(protyle) || !!inlineEditorBoxOf(protyle, false);
        if (canHost && events.getInfo(protyle).docID == noteID.get()) {
            show.set(false)
        }
        cardHostExplicit = false; // □3：卡宿主销毁（复习界面关闭/翻卡拆建）=放行失效
        forgetFloatProtyle(protyle);
        return;
    }
    retrofitDigestTailCard(protyle);
    if (initProgFloatBtnsDisable.get()) {
        show.set(false);
        return;
    }
    let { attrs, docID, name } = events.getInfo(protyle)
    let attrsIsFinal = false;   // attrs 已直查内核（闪卡预览分支）——识别落空也无需兜底重查
    zIndexPlus.set(false);
    if (isReviewHost(protyle)) {
        // 闪卡预览里显示的是分片：维持片态出场（hideBtnsInFlashCard 可关）；
        // □11 free 态不进闪卡预览（普通文档的卡预览弹 free 浮条违反直觉，review P2）
        // □3：cardHostExplicit=尾卡「再摘抄」钮的显式放行（forceCardHostFloatBar），
        // 两守卫都让路——守卫管自动出场，显式请求胜出
        if (events.isMobile || (hideBtnsInFlashCard.get() && !cardHostExplicit) || (freeSession && !cardHostExplicit)) {
            // digest 胶囊先于浮条守卫（review 2026-10-12 #1/#2）：hideBtnsInFlashCard 只管
            // 浮条不出场，title 区「✒ 身份 [状态] 📖回原书」胶囊=复习卡上唯一显式回原书
            // 入口（hideBtnsInFlashCard 出厂默认 true，挂载留在守卫后=默认用户永远看不到）。
            // markDigestTag 自带 digest 判据：digest 卡照挂；翻卡复用同一 Protyle（Title.render
            // 只 setTitle 不清注入），普通卡/片卡在此剥掉上一张的胶囊残留（阴性也清）。
            // isMobile 维持原守卫不挂（任务1「既有 isMobile 守卫不变」口径）
            if (!events.isMobile) markDigestTag(protyle);
            show.set(false);
            return;
        }
        attrs = await siyuan.getBlockAttrs(docID)
        attrsIsFinal = true;
        name = attrs.title;
        zIndexPlus.set(true);
    } else {
        if (!isEditor(protyle)) {
            // 思源 3.9.0 新复习界面上点铅笔弹出的编辑浮窗（内核拿块面板装的那个）也不是文档编辑器，可它是复习卡的一部分，
            // 见文件后面「复习卡的铅笔编辑浮窗」那段。别的面板（块引浮窗、搜索预览）升级前就不打痕迹，照旧什么都不做。
            // 打痕迹要等内核回话，不占出场锁：放出去自己跑
            if (isReviewSourceEditor(protyle)) void markReviewSourceEditor(protyle);
            return;
        }
        cardHostExplicit = false; // □3：离开卡宿主（普通编辑器出场）=放行失效
    }

    // v5 三态识别（progFloatState.detectFloatDoc：判据优先级 pdigest > mark > books，
    // 真实 digest 文档自带片形状 custom-progmark 防删护栏，mark 优先会误判成片）。
    // □12 窗口期兜底：attrs 是 events.getInfo 的 protyle IAL 快照，片/digest 刚创建时
    // custom-progmark 两步后补（createDocWithMd→setBlockAttrs）尚未反映进快照（巨书实测
    // 24s+ 才随事件刷新），识别落空会把刚开的片误判成 free 态出场（或直接不出场）。
    // 落空≠不存在——识别不出时用 getBlockAttrs 查内核真值再识别一次（书态不依赖 attrs，
    // 首轮即命中，不触发重查），仍识别不出才是真的普通文档。
    // 负缓存（review P1-1）：重查仍落空的 docID 记住，后续出场事件不再重查——出场链五事件
    // 走 ifAvailable 锁（拿不到即丢弃不排队），await 重查会把锁拖过一次内核往返，普通文档
    // 的事件高频面会在毫秒窗内丢兄弟事件。缓存安全性：mark/ctime 全仓只随新建文档写入
    // （无给既有文档后补的 flow），片/digest 恒新 docID 不命中，普通→书走 book 分支首轮
    // 即判；插件 reload 自然清零。
    // dirbook □1：book 态判据经 bookOf 反查书根——dirMode 卷文档同权出场（载荷
    // bookID=书根，noteID=卷 id 保持宿主身份）。负缓存加 gate：卷→书根映射
    // （volOwner）未就绪时的落空可能是卷文档而非普通文档，不进负缓存，下次出场重试。
    const bookOf = (id: string) => progStorage.docBookID(id);
    let id = detectFloatDoc(attrs, docID ?? "", bookOf);
    // !isCardHost=结构性双保险：卡宿主守卫放行后 attrsIsFinal=true 本就跳过本块，显式
    // 判定使「卡片宿主不进树判定」成为不变式（复习界面无手动槽懒补标场景——快照非
    // 现场，全树拉取纯浪费），未来 attrsIsFinal 语义重构不破功
    if (!id && docID && !attrsIsFinal && !isReviewHost(protyle) && !verifiedNormalDoc.has(docID)) {
        id = detectFloatDoc(await siyuan.getBlockAttrs(docID), docID, bookOf);
        if (!id) {
            // progtree □1 树兜底：手动建的书下槽（无 MarkKey）立即生效——树判定命中
            // 即懒补标（MarkKey 统一 0 值=出场识别缓存标记）并以 piece 态出场；判空
            // 才进负缓存；"unknown"（拉取失败/休眠书）跳过本轮不下结论（P1-2：
            // 瞬时故障≠普通文档，误进负缓存会钉死一个真槽直到 reload）
            const wBookID = await detectWritingTreeDoc(docID).catch(() => "unknown" as const);
            if (wBookID && wBookID !== "unknown") {
                await siyuan.setBlockAttrs(docID, { [MarkKey]: getDocIalPieces(wBookID, 0) } as any).catch(() => { });
                debugLog("progtree", `lazyMark doc=${docID} book=${wBookID}（手动槽出场补标）`);
                id = { kind: "piece", bookID: wBookID, point: 0 };
            } else if (wBookID === "unknown") {
                // 不确定：不补标不进负缓存，下次出场重判
            } else if (progStorage.volOwnerReady()) {
                verifiedNormalDoc.add(docID);
            } else {
                // 映射未就绪（onLayoutReady 前的出场/构建失败自愈）：kick 一次重建，
                // 落空不钉死——就绪后卷文档首轮即命中；普通文档在就绪前窗口每次出场
                // 多一次 getBlockAttrs 兜底重查，窗口秒级可接受
                void progStorage.warmVolOwner();
            }
        }
    }
    // progtree □1 拖出剥标：活跃注册写作书片出场验树——被拖出写作书=槽身份失效，剥
    // MarkKey 降级（本次按普通文档走，下次出场 free；再拖回来懒补标闭环）。阅读
    // 书片不验（MarkKey 体系照旧）；ignored/archived 休眠书跳过（P1-1：验树 filter
    // 排除休眠书恒 null，照剥会把休眠书的槽全部降级=不对称且带写副作用）；"unknown"
    // （拉取失败）同样跳过（P1-2：误剥比晚剥代价高）。卡片宿主（hideBtnsInFlashCard
    // 关/再摘抄放行后的翻卡现场）同样跳过：复习卡是渲染快照非拖动现场，每张片卡对
    // 每本写作书全树拉取纯浪费，且翻卡瞬间带写副作用（剥标）——真拖出的片由编辑器
    // 出场补剥（本块对编辑器宿主照跑），降级最多延迟到用户真正打开该文档
    const bi1 = id ? progStorage.peekBookInfo(id.bookID) : undefined;
    if (id?.kind === "piece" && docID && bi1?.writing && !bi1.ignored && !bi1.archived && !isReviewHost(protyle)) {
        // cacheNegative：剥标验树吃新鲜缓存「不含」结论（免每击实拉；陈旧树晚剥 30s
        // 同档可接受，误剥有再拖回来懒补标闭环兜底——对照懒补标通道不吃负结论的缘由
        // 见 writeTree.detectWritingTreeDoc 头注）
        const wBookID = await detectWritingTreeDoc(docID, { cacheNegative: true }).catch(() => "unknown" as const);
        if (wBookID === null) {
            await siyuan.setBlockAttrs(docID, { [MarkKey]: "" } as any).catch(() => { });
            debugLog("progtree", `unmark doc=${docID} book=${id.bookID}（拖出写作书，剥槽标）`);
            id = null;
        }
    }
    const nextBookID = id?.bookID ?? "";
    const nextPoint = id?.point ?? 0;
    let nextKind: FloatDocKind | null = id?.kind ?? null;

    // □11 自由态：普通文档（非三态）在自由态上岗时以 free 态出场（✂📥 两键）
    if (docID == null || (nextKind == null && !freeSession)) {
        // 痕迹只挂源文档（群反馈 650189 根治）：普通文档出场补挂摘抄痕迹——markDigests
        // 自指 docID（free 摘抄 ctime=docID#ct 命中 refMap），不看自由态是否上岗（用户
        // 日常打开/复习流打开同权补挂）；digestMarker 空结果负缓存防高频 SQL。浮条
        // 语义不变：普通文档不出场（show=false 原样）。
        if (docID != null && nextKind == null) {
            markDigests(protyle, docID).catch(() => { });
            // 摘抄胶囊残留清理（review 2026-10-12 #2）：同宿主 Protyle 切到普通文档
            // （编辑器切页签/混合卡组翻到普通卡）时 Title.render 只 setTitle 不清注入，
            // digest 胶囊残留成死钮——markDigestTag 阴性也清（头部清旧段先于 ctime 判定）
            markDigestTag(protyle);
            // 期C 变形汇总：普通文档也可能被直送过入槽（血缘=源doc#块），同权补挂
            markMaterialTraces(protyle).catch(() => { });
            markMaterialTag(protyle).catch(() => { });
        }
        show.set(false);
        return;
    }
    if (nextKind == null) nextKind = "free";

    // 同文档重复触发（click-editorcontent 等）不重置展开态；跨文档按态重置
    const docChanged = docID !== noteID.get() || nextKind !== kind.get();
    // 思源 3.9.0 的新复习界面露着（见文件前面「露着的时候后台文档的浮条不出场」）：浮条这次不出，其余状态照常记全
    // （文档、态、展开偏好都按出场的规矩走），等复习面都收起来了直接放出来；复习卡自己的浮条（内嵌编辑器上的）不受影响
    const heldByReview = floatHeldByReview(protyle);
    show.set(!heldByReview);
    floatProtyle = protyle;
    floatHeldBy = heldByReview ? protyle : null;
    noteID.set(docID);
    kind.set(nextKind);
    title.set(name);
    point.set(nextPoint);
    bookID.set(nextBookID);
    if (docChanged) {
        // □2（2026-09-01）：digOpen 不再强制置开——子排开合随 digSubrankOpen 持久记忆，
        // 用户收起后切分片/换文档保持收起（原「每次出场重新展开」拍板随用户反馈推翻）
        // 展开态同款持久化（2026-09-02）：expandAtAppear 偏好优先——书/摘抄态出场不再
        // 无条件收球，跟随用户最后一次显式意志；无意志维持出厂默认（片/free 展开）
        expanded.set(expandAtAppear(floatbarExpandPref.get(), nextKind));
        if (nextBookID && shouldRefreshDue(nextBookID, bid => progStorage.isRegisteredBook(bid))) refreshDue(nextBookID);
    }
    // 摘抄痕迹：四态出场求值（digestMarkBookID）——片态（块 custom-progref 命中）与
    // 书态原文（块 ID 即 ref 值）双侧打标；free 态自指 docID；digest 态恒不打（卡片
    // 零痕迹，群反馈 650189 根治：拷贝块 progref 全命中源 refMap=满挂「整篇变色」
    // 根因，痕迹只挂源文档——v3.4.1 出场链使满挂从概率性一次变每次出场幂等重打）。
    // □15 移出 docChanged：出场链由五种事件驱动（含 loaded_protyle_dynamic），protyle
    // 懒加载双向窗口（向下滚出新块 + 顶部折叠重展开）都会丢标须重打；幂等清旧重打，
    // refMap 60s 缓存+空结果负缓存兜底开销。
    const markBookID = digestMarkBookID(nextKind, nextBookID, docID ?? "");
    if (markBookID) {
        markDigests(protyle, markBookID).catch(() => { });
    } else if (nextKind === "digest") {
        // 卡片只清不打：剥掉修复前版本满挂的残留 span（纯 DOM 零落盘，但插件热升级
        // reload 不重建已开文档 DOM，须出场主动清；零 SQL）
        clearDigestMarks(protyle);
    }
    // 期C 变形汇总（□9）：反查「本文档内容进了哪些槽」——块侧痕迹+文档级徽标
    // 「已入 N 槽」。四态统一挂（digest 态=素材文档核心场景；空结果负缓存防抖），
    // 与 markDigests 同随出场事件反复调用幂等补挂
    if (docID != null) {
        markMaterialTraces(protyle).catch(() => { });
        markMaterialTag(protyle).catch(() => { });
    }
    // revtrace 修订痕迹（□3）：四态出场全染（book/piece/digest/free；卡片宿主在
    // revTraceOnAppear 入口直接 return——复习卡是渲染快照非阅读现场，翻卡高频不清不染，
    // perf 战役定的 gate）；纯视图零档案，enroll 基线+updated 色层实时算。
    // 普通文档（自由态未上岗）的域外出场不在此链——Progressive.ts 五事件 listener 独立
    // 挂（□8 修：绑四态链时开新文档/懒加载新块永不染，A5 实锤）；两挂点幂等并存
    revTraceOnAppear(protyle, docID ?? "").catch(() => { });
    // 期5 素材徽标：写作书片态打（素材块 custom-prog-material 命中；幂等清旧重挂，
    // 与 markDigests 同随出场事件反复调用——protyle 懒加载窗口丢标补挂）
    if (nextKind === "piece" && nextBookID && progStorage.peekBookInfo(nextBookID)?.writing) {
        markMaterials(protyle);
    }
    // 摘抄文档身份徽章（progpolish □4）：title 区注入「✒ 摘抄」胶囊（零落盘），
    // 同出场链反复调用，markDigestTag 幂等清旧重挂；title 重渲染丢注入由下次事件补挂。
    // 无条件调用（review 2026-10-12 #2）：非 digest 态（片/书/free）出场在此清同宿主
    // 上一文档的胶囊残留（Title.render 切文档只 setTitle 不清注入；阴性也清=头部语义）
    markDigestTag(protyle);
}

export function addClickEvent(element: HTMLElement) {
    element?.querySelectorAll(`div[${Prog_BUTTON}]`).forEach((e: HTMLElement) => {
        e.addEventListener("click", btnProcessor);
        e.style.backgroundColor = "var(--b3-font-background11)";
        getContenteditableElement(e)?.setAttribute(CONTENT_EDITABLE, "false");
    });
}

async function btnProcessor(ev: MouseEvent) {
    ev.stopPropagation();
    const e = getSyElement(ev.target as HTMLElement);
    if (!e) return;
    const cbType = Number(e.getAttribute(Prog_BUTTON)) as HtmlCBType;
    const bookID = e.getAttribute(Prog_BUTTON_BookID);
    if (cbType == HtmlCBType.nop) {
        //
    } else if (cbType == HtmlCBType.readThisBlock) {
        const blockID = bookID;
        await prog.readThisPiece(blockID);
    } else {
        const noteID = e.getAttribute(Prog_BUTTON_NoteID);
        const point = Number(e.getAttribute(Prog_BUTTON_Point));
        await prog.htmlBlockReadNextPeice(bookID, noteID, cbType, point);
    }
}

export function getContentPrefix(level: number) {
    const h = level > 1 ? "|" : "";
    const s = "　　".repeat(level - 1);
    const d = ["", "", "", "", "", "", "", "", ""][level];
    // const d = ["[Z]", "[A]", "[B]", "[C]", "[D]", "[E]", "[F]", "[G]", "[H]"][level];
    return h + s + d;
}

/** 滚筒换书（公共组 🔄）：无参 startToLearn 走滚筒出下一本（出片即轮转）。
 *  □4③ writingBookID（写作书系文档语境）：换到下一本写作书（noCount 导航），不进阅读滚筒 */
export async function floatSwapBook(writingBookID?: string) {
    if (writingBookID) {
        await prog.swapWritingBook(writingBookID);
        return;
    }
    await prog.startToLearnWithLock();
}

// ==================== 思源 3.9.0 新复习界面：摘抄卡面上的身份／状态胶囊 ====================
// 升级前复习卡宿主是个编辑器实例，摘抄文档卡出场时 markDigestTag 往它的 .protyle-title 里挂三颗胶囊（✒ 摘抄、背诵/留档…
// 这类状态、回原书）——hideBtnsInFlashCard 出厂开着，复习态浮条不出场，这三颗是卡上唯一显式的回原书入口。
// 3.9.0 的新复习界面卡面不是编辑器实例，没有 .protyle-title，文档块自己的 custom-* 属性在卡面上也不出现，这三颗就挂不上了。
// 这里跟着「面变了」走：每个露着的复习面各管各的（同时开着几个面也不串），拿面上当前卡的块号问内核，是摘抄文档就挂，
// 换卡重挂、面收尾／被切走／没了就清（回调参数里 gone 的面也靠这里清，不等会话结束的事件）。
// 挂法：胶囊的画法一个字不改，还是调 markDigestTag——它只认 protyle.element（找 .protyle-title、清旧）、protyle.wysiwyg.element
// （读 custom-pdigest-ctime 三个键、判还在不在页面上）、protyle.block.rootID（回原书用）。所以照这三个字段拼一个「假 protyle」：
// element=面包屑行尾的壳，壳里一个带 .protyle-title 类的小盒（官方给它写了 34px 的上边距，行内样式归零），再藏一个带键的空元素。
// 面藏着不挂（后台页签里的面宽是 0，挂了也看不见，白问内核）；卡面里开着内嵌编辑器时不挂（编辑器自己的标题区有胶囊，
// 这里再挂就是两份）；移动端不挂（升级前的卡宿主守卫就是 isMobile 不挂）。
// ⚠只动壳里的东西，内核的面包屑（[data-flashcard-path]）一个字不碰：内核每出一张卡都重写它。

/** 面包屑行尾那个壳的类名。摘抄胶囊、「已入 N 槽」胶囊都挂在它里面 */
const REV_TAG_SHELL_CLS = "prog-digest-tag-on-review";

/** 每个复习面（会话根）对着哪张卡。shell 是空的 = 这张卡问过内核、不是摘抄，不用挂（记一笔，同卡的下一轮回调不再白问）；
 *  attrs 非空 = 摘抄卡，壳被内核重绘拿掉了照它再拼 */
interface RevTagMount {
    blockID: string;
    shell: HTMLElement | null;
    attrs: Record<string, string> | null;
}

const revTagMounts = new Map<HTMLElement, RevTagMount>();
/** 换卡后等多久再问内核「这张卡是不是摘抄」（群反馈 650189 01-01：复习翻卡卡顿）。
 *  快速连翻（评分→下一张→评分）每张卡都发 getBlockAttrs + 挂胶囊那一串查询，和内核自己的
 *  翻卡加载抢内核；先等这一小会儿，等的期间又翻了就一张都不问，停在卡上才挂。
 *  测试里设 0=零 yield，既有用例的时序一个不动。 */
export const revTagDebounce = { ms: 300 };
/** 正在问内核「这张卡是不是摘抄」的面：会话根 → 块号（含防抖等待期）。问回来了面已经翻到
 *  别的卡上，这一轮就作废 */
const revTagAsking = new Map<HTMLElement, string>();

function unmountRevTag(session: HTMLElement): void {
    revTagMounts.get(session)?.shell?.remove();
    revTagMounts.delete(session);
    // 面里遗留的壳一并摘掉（按类名在这个面里全找一遍，换皮的 unmountV2 同款）：记在账上的只是本实例挂的那一个——
    // 插件重载时旧实例的 onunload 不一定跑到（停用再启用、热重载），新实例初扫挂以前不把旧的清掉，同一行就挂成两份
    session.querySelectorAll(`.${REV_TAG_SHELL_CLS}`).forEach(shell => shell.remove());
}

/** 面包屑行尾的壳：一个带 .protyle-title 类的小盒，拼好放到行尾、记到这张卡的账上。找不到行回 null */
function ensureShell(surface: ReviewSurface, mounted: RevTagMount): HTMLElement | null {
    const row = surface.session.querySelector<HTMLElement>(".card__v2-session-breadcrumb")
        ?? (surface.session.querySelector("[data-flashcard-path]")?.parentElement as HTMLElement | null);
    if (!row) return null;
    const shell = document.createElement("span");
    shell.className = REV_TAG_SHELL_CLS;
    // 官方面包屑行是 flex 行、路径条 flex:1：壳放在行尾，占剩下的宽度，胶囊多了在壳里换行
    shell.style.cssText = "display:inline-flex;align-items:center;flex:0 1 auto;min-width:0;max-width:72%;margin-left:8px;";
    const title = document.createElement("span");
    title.className = "protyle-title";
    // 官方 .protyle-title 的样式是给文档标题区的（34px 上边距、编辑器字号），在这里全归零；胶囊自己的样式不靠它
    title.style.cssText = "margin:0;padding:0;position:static;font:inherit;border-radius:0;display:inline-flex;align-items:center;flex-wrap:wrap;min-width:0;";
    shell.append(title);
    mounted.shell = shell;
    row.append(shell);
    return shell;
}

/** 拼壳、调 markDigestTag。attrs 是这张卡的块属性；不是摘抄就只记一笔不挂。
 *  同一张卡已经记着了（壳还在页面上，或者查过不是摘抄）就直接回 */
function mountRevTag(surface: ReviewSurface, attrs: Record<string, string> | null): void {
    const mounted = revTagMounts.get(surface.session);
    if (mounted && mounted.blockID === surface.blockID && (mounted.shell?.isConnected ?? true)) return;
    unmountRevTag(surface.session);
    if (!attrs?.[PDIGEST_CTIME]) {
        revTagMounts.set(surface.session, { blockID: surface.blockID, shell: null, attrs: null });
        return;
    }
    const rec: RevTagMount = { blockID: surface.blockID, shell: null, attrs };
    revTagMounts.set(surface.session, rec);
    const shell = ensureShell(surface, rec);
    if (!shell) {
        revTagMounts.delete(surface.session);   // 跟升级前一样：挂不上的不记账，下一轮回调再试
        return;
    }
    const wys = document.createElement("span");
    wys.style.display = "none";
    for (const key of [PDIGEST_CTIME, PIECE_IDX_KEY, PDIGEST_PARENT_ID]) {
        if (attrs[key]) wys.setAttribute(key, attrs[key]);
    }
    shell.append(wys);
    try {
        markDigestTag({ element: shell, wysiwyg: { element: wys }, block: { rootID: surface.blockID } });
    } catch (error) {
        debugLog("digestmark", `复习面上挂摘抄胶囊出错: ${error}`, "progressive");
    }
}

/** 「面变了」以后对一遍每个面上的胶囊和痕迹。changed=这次变了的面；domOnly=这次只是面里的内容动了（内核重绘了卡面），
 *  只把被拿掉的壳、痕迹补回来，不新挂。回调开头先等模式：新复习界面只在 v2-active 下有，别的模式直接走 */
export async function syncDigestTagOnReviewSurfaces(changed: ReviewSurface[], domOnly = false): Promise<void> {
    if (!(await isV2Active())) return;
    const live = new Map<HTMLElement, ReviewSurface>();
    for (const s of listReviewSurfaces()) live.set(s.session, s);
    for (const s of changed ?? []) {
        if (!s?.session) continue;
        const now = live.get(s.session);
        // 面没了：回调参数里标了 gone 的、已经不在页面上的、现在列不到的——清场（先认回调里那个 gone，不等再列一遍面）
        if (s.gone || !s.session.isConnected || !now || now.gone) {
            unmountRevTag(s.session);
            revTagAsking.delete(s.session);
            revFaceMarks.delete(s.session);
            continue;
        }
        // 藏着的面不动它（不挂、也不清：切回来还会再报一次「面变了」）
        if (!now.visible) continue;
        // 收尾面上没有卡、翻页的空档里没有当前卡、卡面里开着内嵌编辑器（编辑器自己的标题区有胶囊）、移动端：都清
        if (now.complete || !now.blockID || now.editing || events.isMobile) {
            unmountRevTag(s.session);
            revTagAsking.delete(s.session);
            clearReviewFaceMarks(s.session);
            continue;
        }
        const mounted = revTagMounts.get(s.session);
        if (mounted && mounted.blockID === now.blockID) {
            // 同一张卡：内核重绘卡面把壳拿掉了就照原样补回来（先前的壳已经不在页面上，挂在它上面的胶囊跟着没了）；
            // 痕迹同理，缺了的补回来（都不再问内核）
            if (mounted.shell && !mounted.shell.isConnected) mountRevTag(now, mounted.attrs);
            void repairReviewFaceMarks(now);
            continue;
        }
        if (domOnly && !mounted) continue;
        // 换了卡（或者这张卡还没问过）：拿块号问内核这张卡是不是摘抄
        if (revTagAsking.get(s.session) === now.blockID) continue;
        revTagAsking.set(s.session, now.blockID);
        unmountRevTag(s.session);
        clearReviewFaceMarks(s.session);
        // 先等一小会儿再问（revTagDebounce 头注）：等的期间又翻了页，revTagAsking 已被下一张
        // 覆盖，醒来发现不是自己就作废——那一轮自己会挂。旧卡的壳/痕迹上面已经清了，不等。
        if (revTagDebounce.ms > 0) await new Promise(resolve => setTimeout(resolve, revTagDebounce.ms));
        if (revTagAsking.get(s.session) !== now.blockID) continue;
        let attrs: Record<string, string> | null = null;
        try {
            attrs = ((await siyuan.getBlockAttrs(now.blockID)) ?? null) as Record<string, string> | null;
        } catch (error) {
            debugLog("digestmark", `复习面上读卡属性失败 block=${now.blockID}: ${error}`, "progressive");
        }
        const failed = attrs === null;
        if (revTagAsking.get(s.session) !== now.blockID) continue;   // 中间又翻页了：那一轮自己会挂
        revTagAsking.delete(s.session);
        // 问内核这几十毫秒里面可能已经换了卡：按现在的面重读一遍，不是这张卡就不挂
        const fresh = listReviewSurfaces().find(x => x.session === s.session);
        if (!fresh || fresh.blockID !== now.blockID || !fresh.visible || fresh.editing || fresh.complete) continue;
        // 读失败不记「不是摘抄」：下一轮回调再试
        if (failed) continue;
        mountRevTag(fresh, attrs);
        void markReviewFace(fresh, attrs);
    }
}

/** 插件卸载的时候清场：把各面上挂的壳、痕迹都摘掉 */
export function unmountDigestTagOnReviewSurfaces(): void {
    for (const session of new Set([...revTagMounts.keys(), ...revFaceMarks.keys()])) {
        unmountRevTag(session);
        clearReviewFaceMarks(session);
    }
    revTagAsking.clear();
}

// ==================== 思源 3.9.0 新复习界面：卡面上的摘抄痕迹、素材痕迹；铅笔编辑浮窗里的同款 ====================
// 升级前复习卡宿主是个编辑器实例，出场链每回出场都给它打这几样：块上的摘抄痕迹（markDigests → span.prog-digest-mark，
// 用户开了「摘抄原文背景」时块跟着有底色）、素材痕迹（markMaterialTraces → span.prog-material-trace，「这段进过写作书的槽」）、
// 文档级「已入 N 槽」胶囊（markMaterialTag）、写作书片里的素材徽标（markMaterials）。3.9.0 的卡面不是编辑器实例，出场链走不到它，
// 这些就全没了（鸟 12-14：卡面上已摘抄的块没有底色，原文档编辑器里有；对表时漏的一行）。
// 这里跟着上面胶囊那条路走：拿面上当前卡的卡源块问内核它在哪篇文档、文档是什么身份，照出场链的识别和求值
// （detectFloatDoc + digestMarkBookID）算出该打什么，打到卡面盖上（[data-flashcard-face]：正面、背面、上下文都在它里面；
// 卡面里开着的内嵌编辑器不在——那个是真编辑器，出场链自己管，升级前卡宿主那套）。卡面上的块带 data-node-id、也在
// .protyle-wysiwyg 里（fc390 实测），样式表那几条规则原样就认，不用另写。
// · 摘抄痕迹走 ensureDigestMarks（缺了才补）。素材那三样的函数是清了重挂的，只在换了卡、或者上一轮挂过的东西没了、
//   或者卡面上的块数变了的时候才调——复习面跟踪器盯着面里的增删，插件往面里动一下节点它就再报一轮「面里的内容动了」，
//   每轮都调就成了「挂→报→重挂→报」的死循环；
// · 浮条总开关关着不打：出场链开头就挡了，普通文档上也没有痕迹，卡面跟原文档编辑器走；
// · 「复习闪卡时隐藏分片按钮组」不管这个，它只管浮条（上面 markDigestTag 那段的口径）；
// · 面没了、收尾了、开内嵌编辑器了、移动端：清；等内核那会儿翻卡了，迟到的那份不挂（胶囊同款守卫）。
// 3.8 及更早页面上没有新复习面，这段全是空转。

/** 这张卡的文档身份：卡源块所在的文档号 + 文档属性 */
interface RevCardDoc {
    rootID: string;
    attrs: Record<string, string>;
}

/** 每个复习面上「这张卡的痕迹」的账 */
interface RevFaceMark {
    /** 对着哪张卡挂的 */
    blockID: string;
    /** 面根。上面挂着当前卡的块号（data-flashcard-locate-block-id，reviewSurface.ts 的 LOCATE_ATTR；翻页先删后设、收尾面没有），
     *  等内核回来以后拿它判「还是不是这张卡」，不用量尺寸 */
    el: HTMLElement;
    /** 这张卡的文档身份；空 = 还没问到 */
    doc: RevCardDoc | null;
    /** 上一轮卡面盖上有几个块：变了（背面翻出来了、内容改了）就把素材那三样重打一遍 */
    blockCount: number;
    /** 上一轮在卡面盖上挂过素材痕迹／素材徽标的块号 */
    traced: string[];
    /** 上一轮壳里挂过「已入 N 槽」胶囊 */
    materialTag: boolean;
}

const revFaceMarks = new Map<HTMLElement, RevFaceMark>();

/** 卡面盖上本模块挂的三种节点（「已入 N 槽」胶囊在壳里，跟着壳走 unmountRevTag） */
const FACE_MARK_SEL = "[data-flashcard-face] .prog-digest-mark, [data-flashcard-face] .prog-material-trace, [data-flashcard-face] .prog-material-mark";
const FACE_LOCATE_ATTR = "data-flashcard-locate-block-id";

/** 清掉这个面上卡面盖里的痕迹，账划掉。等内核的那些轮次靠「账上不是自己那笔」作废 */
function clearReviewFaceMarks(session: HTMLElement): void {
    revFaceMarks.delete(session);
    session.querySelectorAll(FACE_MARK_SEL).forEach(m => m.remove());
}

/** 一个文档「出场链会给它打哪些痕迹」：照出场链的识别（detectFloatDoc）和求值（digestMarkBookID）走一遍，attrs=文档属性。
 *  markBookID 空串 = 不打摘抄痕迹（摘抄文档：卡片零痕迹，升级前就这样）；识别落空的是普通文档，出场链按文档号自指查 */
function marksOfDoc(attrs: Record<string, string>, rootID: string): { kind: FloatDocKind | null; bookID: string; markBookID: string } {
    const id = detectFloatDoc(attrs, rootID, bid => progStorage.docBookID(bid));
    const kind = id?.kind ?? null;
    const bookID = id?.bookID ?? "";
    return { kind, bookID, markBookID: kind ? digestMarkBookID(kind, bookID, rootID) : rootID };
}

/** 面上这张卡的文档身份。attrs=这张卡的块属性（胶囊那一步已经问来的）。整篇卡（卡源块就是文档自己：摘抄文档卡、片的标题卡）
 *  块属性就是文档属性，不用再问；段落卡问内核两回（在哪篇文档、文档属性）。问不回来回 null，这一轮不打 */
async function reviewCardDoc(blockID: string, attrs: Record<string, string> | null): Promise<RevCardDoc | null> {
    if (!attrs) return null;
    if (attrs[PDIGEST_CTIME] || attrs[MarkKey]) return { rootID: blockID, attrs };
    const info = await siyuan.getBlockInfo(blockID).catch(() => null) as { rootID?: string } | null;
    const rootID = info?.rootID ?? "";
    if (!rootID) return null;
    if (rootID === blockID) return { rootID, attrs };
    const docAttrs = ((await siyuan.getBlockAttrs(rootID).catch(() => null)) ?? null) as Record<string, string> | null;
    return docAttrs ? { rootID, attrs: docAttrs } : null;
}

/** 块 div 自己名下有没有素材痕迹／素材徽标（只认直接子级） */
function hasMaterialMark(div: HTMLElement): boolean {
    for (const child of div.children) {
        if (child.classList.contains("prog-material-trace") || child.classList.contains("prog-material-mark")) return true;
    }
    return false;
}

/** 文档级「已入 N 槽」胶囊挂到面包屑行尾的壳里（摘抄胶囊右边，markMaterialTag 自己排）。不是摘抄卡的面上本来没有壳：
 *  先拼一个，胶囊没挂上（这篇的内容没进过槽）就把壳撤掉，不留空壳。回：壳里现在有没有胶囊 */
async function attachMaterialTag(surface: ReviewSurface, rootID: string): Promise<boolean> {
    const session = surface.session;
    const mounted = revTagMounts.get(session);
    if (!mounted || mounted.blockID !== surface.blockID) return false;
    const shell = mounted.shell?.isConnected ? mounted.shell : ensureShell(surface, mounted);
    if (!shell) return false;
    // 摘抄卡的壳是 mountRevTag 拼的（里面有摘抄胶囊），留着；别的卡这个壳只为素材胶囊而拼
    const shellOnlyForMaterial = !mounted.attrs?.[PDIGEST_CTIME];
    await markMaterialTag({ element: shell, block: { rootID } });
    if (revTagMounts.get(session) !== mounted || !shell.isConnected) return false;   // 等内核这会儿面翻了卡、壳被重绘拿掉了：这一轮作废
    const has = !!shell.querySelector(".prog-material-tag");
    if (!has && shellOnlyForMaterial) {
        shell.remove();
        mounted.shell = null;
    }
    return has;
}

/** 把出场链那几样痕迹挂到卡面盖上。fresh=换了卡（或者这张卡头一回），全部重打；false=同一张卡、面里的内容动了，只把缺了的补回来 */
async function applyReviewFaceMarks(surface: ReviewSurface, rec: RevFaceMark, fresh: boolean): Promise<void> {
    const session = surface.session;
    const doc = rec.doc;
    const cover = session.querySelector<HTMLElement>("[data-flashcard-face]");
    if (!doc || !cover) return;
    const still = () => revFaceMarks.get(session) === rec && rec.el.getAttribute(FACE_LOCATE_ATTR) === rec.blockID;
    // 浮条总开关关着：什么都不打（账留着，开关拨回来内容动一轮就补上）。面上已经挂着的痕迹跟普通编辑器里一样留到内核重绘
    if (initProgFloatBtnsDisable.get()) return;
    const { kind, bookID, markBookID } = marksOfDoc(doc.attrs, doc.rootID);
    // ① 摘抄痕迹：摘抄文档的卡只清不打
    if (markBookID) await ensureDigestMarks(cover, markBookID, still);
    else clearDigestMarks({ wysiwyg: { element: cover } });
    if (!still()) return;
    // ② 素材痕迹、写作书片的素材徽标、「已入 N 槽」胶囊
    const blocks = cover.querySelectorAll<HTMLElement>("div[data-node-id]");
    const missing = blocks.length !== rec.blockCount
        || rec.traced.some(id => { const div = cover.querySelector<HTMLElement>(`[data-node-id="${id}"]`); return !div || !hasMaterialMark(div); })
        || (rec.materialTag && !revTagMounts.get(session)?.shell?.querySelector(".prog-material-tag"));
    if (!fresh && !missing) return;
    await markMaterialTraces({ block: { rootID: doc.rootID }, wysiwyg: { element: cover } });
    if (!still()) return;
    if (kind === "piece" && bookID && progStorage.peekBookInfo(bookID)?.writing) markMaterials({ wysiwyg: { element: cover } });
    else cover.querySelectorAll(".prog-material-mark").forEach(m => m.remove());
    rec.blockCount = cover.querySelectorAll("div[data-node-id]").length;
    rec.traced = Array.from(cover.querySelectorAll<HTMLElement>("div[data-node-id]"))
        .filter(hasMaterialMark)
        .map(div => div.getAttribute("data-node-id") ?? "")
        .filter(Boolean);
    rec.materialTag = await attachMaterialTag(surface, doc.rootID);
}

/** 换了卡：问这篇文档的身份，打一遍痕迹 */
async function markReviewFace(surface: ReviewSurface, attrs: Record<string, string> | null): Promise<void> {
    const session = surface.session;
    const rec: RevFaceMark = {
        blockID: surface.blockID, el: surface.el, doc: null,
        blockCount: session.querySelectorAll("[data-flashcard-face] div[data-node-id]").length,
        traced: [], materialTag: false,
    };
    revFaceMarks.set(session, rec);
    try {
        const doc = await reviewCardDoc(surface.blockID, attrs);
        if (!doc || revFaceMarks.get(session) !== rec) return;    // 问不回来这一轮不打；等内核这会儿面清场了（收尾、开了内嵌编辑器）
        rec.doc = doc;
        await applyReviewFaceMarks(surface, rec, true);
    } catch (error) {
        debugLog("digestmark", `复习面上打痕迹出错 block=${surface.blockID}: ${error}`, "progressive");
    }
}

/** 同一张卡、面里的内容动了：痕迹缺了的补回来，不再问内核 */
function repairReviewFaceMarks(surface: ReviewSurface): void {
    const rec = revFaceMarks.get(surface.session);
    if (!rec || rec.blockID !== surface.blockID || !rec.doc) return;
    void applyReviewFaceMarks(surface, rec, false)
        .catch(error => debugLog("digestmark", `复习面上补痕迹出错 block=${surface.blockID}: ${error}`, "progressive"));
}

/** 这个编辑器是不是「从复习卡上点铅笔弹出来的编辑浮窗」：内核给它挂了 data-flashcard-source-editor——块面板的 element
 *  （app/src/card/flashcardV2Session.ts「edit-source」分支 new BlockPanel 以后挂）和多块卡源对话框的 element 都挂。
 *  别的块面板（块引浮窗、反链浮窗）没有这个属性 */
function isReviewSourceEditor(protyle: IProtyle | null | undefined): boolean {
    const el = protyle?.element;
    return !!(el && typeof el.closest === "function" && el.closest("[data-flashcard-source-editor]"));
}

/** 复习卡的铅笔编辑浮窗（出场链调）：内核拿块面板装，里面是个真 Protyle，可根上没有 data-id，isEditor 认不出，出场链到那儿
 *  就回了（fc390 实测：浮窗里的块一个痕迹都没有）。给它打上出场链给文档打的那几样：摘抄痕迹、素材痕迹、写作书片的素材徽标；
 *  文档身份按卡源块所在的文档算。摘抄文档的卡不打摘抄痕迹（卡片零痕迹）；浮窗没有标题区，「已入 N 槽」胶囊不挂。
 *  3.8 及更早的复习界面没有铅笔；3.9.0 模式不到 v2-active 也不动 */
async function markReviewSourceEditor(protyle: IProtyle): Promise<void> {
    try {
        if (!(await isV2Active())) return;
        const rootID = protyle?.block?.rootID ?? "";
        if (!rootID) return;
        const attrs = ((await siyuan.getBlockAttrs(rootID).catch(() => null)) ?? null) as Record<string, string> | null;
        if (!attrs) return;
        const { kind, bookID, markBookID } = marksOfDoc(attrs, rootID);
        if (markBookID) await markDigests(protyle, markBookID);
        await markMaterialTraces(protyle);
        if (kind === "piece" && bookID && progStorage.peekBookInfo(bookID)?.writing) markMaterials(protyle);
    } catch (error) {
        debugLog("digestmark", `复习卡的铅笔编辑浮窗里打痕迹出错 root=${protyle?.block?.rootID ?? ""}: ${error}`, "progressive");
    }
}
