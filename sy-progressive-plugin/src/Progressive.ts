import { Menu, Plugin, openTab, confirm, getFrontend, IProtyle, IEventBusMap, Protyle, Dialog, type App, type EventBus } from "siyuan";
import "./index.scss";
import { EventType, events } from "../../sy-tomato-plugin/src/libs/Events";
import { closeTabByTitle, getActiveDocID, getActiveProtyle, getNotebookFirstOne, siyuan, } from "../../sy-tomato-plugin/src/libs/utils";
import * as utils from "../../sy-tomato-plugin/src/libs/utils";
import * as help from "./helper";
import { winHotkey } from "../../sy-tomato-plugin/src/libs/winHotkey";
import * as constants from "./constants";
import { invalidateRevTrace, revTraceOnAppear } from "./revTrace";
import {
    BlockNodeEnum, DATA_NODE_ID, DATA_TYPE, IN_BOOK_INDEX, MarkKey,
    PARAGRAPH_INDEX, PDIGEST_CTIME, PDIGEST_PARENT_ID, PROG_PIECE_PREVIOUS, RefIDKey
} from "../../sy-tomato-plugin/src/libs/gconst";
import AddBookSvelte from "./AddBook.svelte";
import SplitVolsDialogSvelte from "./SplitVolsDialog.svelte";
import AddWritingBookSvelte from "./AddWritingBook.svelte";
import MaterialPickerSvelte from "./MaterialPicker.svelte";
import DigestBatchPoolDialogSvelte from "./DigestBatchPoolDialog.svelte";
import SplitPieceDialogSvelte from "./SplitPieceDialog.svelte";
import AppendSlotDialogSvelte from "./AppendSlotDialog.svelte";
import DigestAllDialogSvelte from "./DigestAllDialog.svelte";
import ShowAllBooksSvelte from "./ShowAllBooks.svelte";
import { ProgressiveStorage, progStorage } from "./ProgressiveStorage";
import { ensureVolTableFresh, volRebuildDeps } from "./volRebuild";
import { rollerNextBook, rollerMarkRead, rollerMarkWrite, rollerArchiveBook, gateBlocked, gateFallbackPoint, rollerTodayGate, rollerTodaysFullIDs, activeFullIDs, manualFirstExcerptGuide } from "./roller";
import { invalidateTailToday } from "./tailCardAppend";
import { pieceHasChildDocs } from "./pieceGuard";
import { convertCurrentReviewCard, mountReadCardPanelSection, unmountReadCardPanelSection } from "./readCardPanel";
import { DOC_NOTES_KEY } from "./noteAssembly";
import { notifyFleetChanged } from "./fleetNotify";
// need-1001-02：digestDueState（到期摘抄计数 store）——fleet 基座层数据，移动端
// initFleet 无条件跑（30s 轮活着），开菜单时 get 实时值。fleet 设计上不 import 本模块
// （防循环依赖），本侧反向单边取数（ts 链无环，BFS 已核；svelte 链环与 Progressive↔组件
// 既有环同类，均为运行期消费无顶层求值）
import { digestDueState } from "./fleet";
import { addToReadingCurve, buildReadingCard, deferSkippedReadCard, disposeReadCurve, guardUndoReadCard, initReadCurveTriggers, removeFromReadingCurve, resolveReadMenuTarget, retirePieceCard, sweepReadCurve } from "./readCurve";
import { openReadCardMenu } from "./readCardMenu";
import { cadenceDays, cadenceOpts, plusDays, READCARD_KEY } from "./readCurveCore";
import { disposeRevCardUI, revCardOnAppear, revCardOnSurfaceChange } from "./readCurveCardUI";
import { HtmlCBType } from "./constants";
import { lockWithLease, type LockLeaseResult } from "./lockLease";
import { leasedThenSweep } from "./flipSweep";
import { findDocByIal, getDocIalDigestDir, parseBookIDFromCtime, latestDigestAnchorOfBook } from "./progData";
import { PIECE_IDX_KEY, resolveOriginTarget } from "./originTrace";
import { OpenSyFile2 } from "../../sy-tomato-plugin/src/libs/docUtils";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { dailyQuota, mobileSelectBtns, readCurveCadMaterial, readCurveMaterial, readCurveTakeover, pieceAutoCard } from "../../sy-tomato-plugin/src/libs/stores";
import { addClickEvent, progressiveBtnFloating, yieldFloatbarForMenu, restoreFloatbarAfterMenu, floatBarFollowReviewSurfaces, syncDigestTagOnReviewSurfaces, unmountDigestTagOnReviewSurfaces } from "./ProgressiveBtn";
import { blockIconMenu, cardLanding, flashcardNotebook, piecesmenu, ProgressiveDueMenu, ProgressiveJumpMenu, ProgressiveStart2learn, storeNoteBox_selectedNotebook, windowOpenStyle } from "../../sy-tomato-plugin/src/libs/stores";
import { getDailyCardDocID, getDailyPath } from "./FlashBox";
import { getBookID } from "../../sy-tomato-plugin/src/libs/progressive";
import { findPieceByCandidates, resolveBookID } from "./contentsJump";
import { queryDigestTree } from "./digestUtils";
import { readPointBlockOfDoc } from "../../sy-tomato-plugin/src/libs/bookmark";
import { fetchWritingPieces, pickWritingDispatch, listWritingSlotTargets, insertBlocksIntoPiece, insertDigestIntoPiece, moveDigestIntoPiece, pickWritingFlameBook, feedBlocksToPool, neighborWritingSlot, orderedWritingBooks, nextOfOrderedIDs, slotNameFromTitle, hasUnreadMaterial, copyDigestToPool, moveDigestToPool, copyDigestsToPool, moveDigestsToPool, type WritingSlotTarget } from "./writeBook";
import { parseEngineProgressLine, type PoolBatchMode, type PoolBatchOutcome } from "./digestBatchPool";
import { fetchWritingTreeSlots } from "./writeTree";
import { escapeHtml } from "./progData";
import { slotTreePanelItem } from "./slotTreeMenu";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { loadBookStatuses, invalidateBookStatusCache, type BookStatusInfo } from "./bookStatus";
import { pieceRowsNoneInsertable, pieceUnbuildable } from "./pieceEmpty";
import { mount, unmount } from "svelte";
import { get } from "svelte/store";
import { fullfilContent, removePieceEmptyBlocks } from "./helper";
import { collectDigestProgrefs, planDigestRefill } from "./digestRefillLogic";
import { showDialog } from "../../sy-tomato-plugin/src/libs/DialogText";
import { pressSkip, showCardAnswer, skipBeforeRemove, type SkipBeforeRemove } from "../../sy-tomato-plugin/src/libs/cardUtils";
import { activeReviewSurface, listReviewSurfaces, onReviewSurfaceChange, onReviewSurfaceDomChange, type ReviewSurface } from "../../sy-tomato-plugin/src/libs/reviewSurface";
import { isV2Active, preheatFlashMode, withV2 } from "../../sy-tomato-plugin/src/libs/flashMode";
import { buildDocQuery, cardIDToBlockID, type FlashQuery } from "../../sy-tomato-plugin/src/libs/flashApi";
import { addSelectionMLButtons, disposeSelectionML, getSelectionML } from "../../sy-tomato-plugin/src/libs/selectionML";
import { collectSelectedBlocks, resolveSeedRange } from "../../sy-tomato-plugin/src/libs/selection";
import { getCursorElement } from "../../sy-tomato-plugin/src/libs/domUtils";

export const progSettingsOpenHK = winHotkey("alt+shift+,", "progSettingsOpenHK", "iconSettingsProg", () => tomatoI18n.渐进学习的设置)
export const Progressive开始学习 = winHotkey("⌥-", "Progressive startToLearn", "iconProgPlay", () => tomatoI18n.开始今日阅读)
export const Progressive开始随机学习 = winHotkey("⌥⇧-", "Progressive startToLearnRand", "iconProgShuffle", () => tomatoI18n.开始随机学习)
export const Progressive上一页 = winHotkey("ctrl+left", "上一页", "iconProgPrev", () => tomatoI18n.上一页)
export const Progressive下一页 = winHotkey("ctrl+right", "下一页", "iconProgFFast", () => tomatoI18n.下一页)
export const Progressive跳到分片或回到原文 = winHotkey("⇧⌥w", "跳到分片或回到原文", "iconProgSwap", () => tomatoI18n.跳到分片或回到原文)
export const Progressive添加当前文档到渐进阅读分片模式 = winHotkey("⇧⌥m", "添加当前文档到渐进阅读(分片模式)", "iconProgAddBook", () => tomatoI18n.添加当前文档到渐进阅读分片模式)
export const Progressive互转阅读推送 = winHotkey("⇧⌥C", "progReadCardConvert", "iconRiffCard", () => tomatoI18n.互转阅读推送)
// □1-③ 直接入槽（鸟 09-08 反馈③）：dev 实测 keymap 全量扫描 ⌥⌘ 字母已全占（官方+四插件；
// 初选 ⌥⌘O 撞 recite 练靶实锤后弃）、⇧⌥ 仅剩 S 且有 AIBox 关态暗雷（keymap 扫描盲区在案），
// 落 ⌥;——纯 ⌥ 符号键全 keymap 无占用、无 macOS 系统冲突，与 ⌥-（开始阅读）同族单修饰风格
export const Progressive直接入槽 = winHotkey("⌥;", "直接入槽", "iconProgMaterial", () => tomatoI18n.直接入槽)

/** need-1001-02：移动端菜单「到期复访」label 拼装——N>0 尾追加 " (N)"，0 条纯词条
 *  （入口仍显示；DueBell 0 条灰淡常驻同哲学）。纯函数，单测 dueMenuEntry.test 在档 */
export function dueMenuLabel(n: number): string {
    return n > 0 ? `${tomatoI18n.到期复访} (${n})` : tomatoI18n.到期复访;
}

/** 片尾卡上四条删片链（删除并退出／换书／返回／下一片）开头共用：页面上有思源 3.9.0 的新复习界面就先把正看着的卡翻过去再删
 *  （为什么见 cardUtils.skipBeforeRemove——编辑态下翻页那一步会让内核保存卡面，不能落在文档删了以后）；翻不过去记一条日志。
 *  回 "legacy" = 不用先翻页，链里什么都不先做、尾巴照原来的顺序——删完再 showCardAnswer、pressSkip。两种局面：
 *  页面上没有新界面的面（3.8 及更早）；或者露着的复习面停在收尾上（今天的卡都复习完了，上面没有卡、更没有开着的内嵌编辑器。
 *  片尾卡的钮也会在普通编辑器里点，这时候复习面是不是收尾面跟这片没关系，不能因为它翻不过去就不删） */
async function skipPieceCardBeforeDelete(noteID: string): Promise<SkipBeforeRemove> {
    if (activeReviewSurface()?.complete) return "legacy";
    const pre = await skipBeforeRemove();
    if (pre === "blocked") debugLog("tailcard", `跳不过当前卡，片没删: ${noteID}`, "progressive");
    if (pre === "skipped") await utils.sleep(400); // 等跳过落地再删：两个请求不撞同一个块存在性校验（同番茄的 skipThenRemoveCards）
    return pre;
}

/** 片尾卡删片链共用：删的这一片要是书当前站着的目标片（书档里的 point 就是它的序号），先把书的位置挪到它的下一片，再删。
 *  挪了回 true。为什么：巡查每一轮都按书的位置准备目标片——这一片的文档不在了就照索引重建、再给它建卡（readCurve.ts
 *  computeTargets 非写作书那支的 createPiece）。删片链要是只删卡、删文档、不动书的位置，翻卡带出来的那一轮巡查（onV2SurfacesChanged，
 *  800 毫秒防抖）就把刚删的这片换个块号建回来，还带一张今天到期的新卡（换人验收抓到：「删除并退出」以后第 1 片又回来了）。
 *  挪到下一片＝这一篇翻篇：以后巡查准备的是下一片（今天名额没满就建出来、卡今天到期，满了明天——跟读完一片毕业以后一样），
 *  删掉的这片不再回来。不往上一片退：上一片多半读完、文档也删了，位置退回去巡查会把上一片建回来，等于往回读。
 *  只管非写作书：写作书的目标片是从现有槽片里挑的，没有「缺了就建」这一步。书没登记、拿不到书档，或者删的不是当前目标片
 *  （回看旧片、提前建好的下一片）：不动书的位置，巡查本来就不会建它。
 *  必须在删文档以前调：文档一删，随便哪个窗口一次翻卡的巡查都可能撞上来。 */
async function leaveTargetPieceBeforeDelete(bookID: string, point: number): Promise<boolean> {
    const info = progStorage.peekBookInfo(bookID);
    if (!info || info.writing || (info.point ?? 0) !== point) return false;
    await progStorage.gotoBlock(bookID, point + 1);
    return true;
}

// ============ 思源 3.9.0 新复习界面：翻卡对账 + 撤回保护 ============
// 升级前对账的触发是官方老复习界面的出场链（点卡出 click-editorcontent、宿主带 card__block 类）。3.9.0 的新界面卡面不是编辑器实例，
// 这条触发永远不响；对账只剩加载时、定时器、改设置、编辑器里出片后这几路——在官方复习里读完一片要等下一轮定时巡查才记账、摘卡、
// 给下一片建卡。所以改订内核的评分事件：flashcard-review-rating-completed（内核回包以后才发，鼠标点和键盘空格都发；评分被每日
// 额度挡掉时不发）。只认 reviewMode 是 normal 的（预览、强化那些不算读完）。
//
// 评分以后不立刻对账，先开一段「撤销保护窗」（RATING_UNDO_HOLD_MS）：新界面的「撤销」是真撤销（内核把这次评分记录撤掉、lastReview
// 回到评分前），而且只能撤最后那一次评分。对账会改这张卡的到期（曲线族）或者把它摘掉（分片族）——内核一看这张评分之后实体被人改过，
// 撤销就被拒、用户看到红字。所以评分后先等一等：这段时间里撤销照常能用，撤销了这张卡就回到没评分的样子，重评只算它自己那一轮。
// 等到点再巡查，连着评分就一直往后顺延（每次评分重新计时），会话结束（或者复习面没了——直接关页签不一定发会话结束的事件）立刻巡查。
// 代价：评分后的对账最多晚这么久（分片卡「评分→摘卡→下一片卡出来」的连续读流跟着晚），保护窗里别的触发点（30 分钟定时巡查、
// 加载、改设置）要是撞上来，照样对账，那一张卡的撤销会被内核拒——概率很小，记在这儿。
// 3.8 及更早的老界面不发这个事件，保护窗永远不开，行为不变。

/** 评分以后等多久再对账（毫秒）。取值是权衡：越长越接近升级前「撤销不限时」，可是分片卡连续读流「下一片卡出来」也跟着晚这么多 */
export const RATING_UNDO_HOLD_MS = 5_000;
/** 「面变了」兜底触发的防抖：翻页连着报几次「面变了」，等它报完再巡查 */
const FLIP_SWEEP_DEBOUNCE_MS = 800;

interface UndoHold {
    cardID: string;
    timer: ReturnType<typeof setTimeout> | null;
}
/** 开着的保护窗，按会话号各记一扇（会话号空串的记在同一个键下）。内核的撤销钮是每个会话各自一个、只撤那个会话最后一次评分，
 *  所以一个会话只要记一张卡；同时开着两个复习面（页签加浮窗）各评各的，各是各的窗，互不覆盖。
 *  巡查是全量的（没法只跳过某几张卡），所以只要有任何一扇窗开着就不巡查——等最后一扇窗到点 */
const undoHolds = new Map<string, UndoHold>();
let flipSweepTimer: ReturnType<typeof setTimeout> | null = null;
/** 每个复习面上一次见到的卡（会话根 → 块号），给「面变了」兜底触发用 */
const lastCardOnSurface = new Map<HTMLElement, string>();

/** 评分成功：给这个会话开（或顺延）撤销保护窗，到点巡查。cardID 用来认「撤销的是不是保护着的这张卡」，sessionID 用来认是哪个会话 */
export function holdSweepForUndo(cardID: string, sessionID: string): void {
    const key = sessionID || "";
    const old = undoHolds.get(key);
    if (old?.timer) clearTimeout(old.timer);
    const hold: UndoHold = { cardID, timer: null };
    hold.timer = setTimeout(() => expireUndoHold(key, hold), RATING_UNDO_HOLD_MS);
    undoHolds.set(key, hold);
}

/** 一个会话的保护窗到点：关掉它；这是最后一扇窗才巡查（巡查是全量的，别的窗还开着就巡，会把那些窗里的卡提前对账） */
function expireUndoHold(key: string, hold: UndoHold): void {
    if (undoHolds.get(key) !== hold) return;   // 中间又评过一次、计时被换掉了：这一轮不作数
    undoHolds.delete(key);
    if (undoHolds.size === 0) void sweepReadCurve("cardflip");
}

export function hasUndoHold(): boolean {
    return undoHolds.size > 0;
}

/** 保护窗里的那张卡是不是它（所有会话的窗都看） */
export function undoHoldHasCard(cardID: string): boolean {
    for (const hold of undoHolds.values()) if (hold.cardID === cardID) return true;
    return false;
}

/** 某个会话的保护窗里保护着的是不是这张卡。sessionID 是空的（撤销事件里没带）就只比卡号。回 [会话号的键, 窗]；不是回 null */
function undoHoldOf(cardID: string, sessionID: string): [string, UndoHold] | null {
    if (sessionID) {
        const hold = undoHolds.get(sessionID);
        return hold?.cardID === cardID ? [sessionID, hold] : null;
    }
    for (const [key, hold] of undoHolds) if (hold.cardID === cardID) return [key, hold];
    return null;
}

/** 关掉一个会话的保护窗（会话结束了、撤销了、面没了）。最后一扇窗也关了才立刻巡查；还有别的会话的窗开着就等它们到点 */
export function releaseUndoHoldOfSession(sessionID: string): void {
    const key = sessionID || "";
    const hold = undoHolds.get(key);
    if (!hold) return;
    if (hold.timer) clearTimeout(hold.timer);
    undoHolds.delete(key);
    if (undoHolds.size === 0) void sweepReadCurve("cardflip");
}

/** 所有保护窗关掉；开着过就立刻巡查一次（sweepNow=false 只关不巡查，卸载插件用） */
export function releaseUndoHold(sweepNow = true): void {
    const had = undoHolds.size > 0;
    for (const hold of undoHolds.values()) if (hold.timer) clearTimeout(hold.timer);
    undoHolds.clear();
    if (had && sweepNow) void sweepReadCurve("cardflip");
}

/** 插件卸载：计时器清掉（不然卸载以后还会去巡查） */
export function disposeUndoHold(): void {
    releaseUndoHold(false);
    if (flipSweepTimer) { clearTimeout(flipSweepTimer); flipSweepTimer = null; }
    lastCardOnSurface.clear();
}

function scheduleFlipSweep(): void {
    if (hasUndoHold()) return;   // 保护窗开着：到点它自己巡查，这儿不抢
    if (flipSweepTimer) return;
    flipSweepTimer = setTimeout(() => {
        flipSweepTimer = null;
        if (!hasUndoHold()) void sweepReadCurve("cardflip");
    }, FLIP_SWEEP_DEBOUNCE_MS);
}

/** 内核报「评分成功」（Progressive.onload 订的）。回调开头先等模式：新复习界面只在 v2-active 下有 */
async function onV2RatingCompleted(cardID: string, sessionID: string): Promise<void> {
    if (!(await isV2Active())) return;
    holdSweepForUndo(cardID, sessionID);
}

/** 内核报「撤销了上一次评分」。reviewMode 不是 normal 的不管。
 *  分两种局面：
 *  · 那个会话的保护窗还开着、撤的就是保护着的这张卡——插件还没对过它的账，内核已经把评分整个撤回去了，这张卡回到没评分的样子；
 *    重评只算它自己那一轮，不用加保护窗（加了反而坏事：guardUndoReadCard 会把水位线推到 5 分钟以后，撤销后紧接着的重评
 *    被判成「不是真评分」，这一轮就丢了）。这时候把那个会话的窗关掉（别的会话的窗不动），最后一扇窗也关了才立刻巡查。
 *    按会话号比、不只比卡号：同时开着两个复习面时，另一个会话的窗里可能是别的卡，不能因为这个会话没窗就当成「对过账了」。
 *  · 那个会话没有保护窗了（到点对过账了，或者这次评分的事件没接到）——照设计加保护窗（guardUndoReadCard：水位线推到
 *    5 分钟以后，撤销后重评不再多算一轮，只算一轮）。卡号换块号走接口层 cardIDToBlockID。 */
async function onV2Undone(detail: { cardID?: string; sessionID?: unknown; reviewMode?: string }): Promise<void> {
    if (detail?.reviewMode !== "normal" || !detail?.cardID) return;
    if (!(await isV2Active())) return;
    const held = undoHoldOf(detail.cardID, typeof detail.sessionID === "string" ? detail.sessionID : "");
    if (held) {
        releaseUndoHoldOfSession(held[0]);
        return;
    }
    try {
        const blockID = (await cardIDToBlockID([detail.cardID])).get(detail.cardID) ?? "";
        if (blockID) await guardUndoReadCard(blockID);
    } catch (error) {
        debugLog("readcurve", `撤销后加保护窗失败 card=${detail.cardID}: ${error}`, "progressive");
    }
}

/** 「面变了」的兜底：露着的面上当前卡换了、而这会儿没有保护窗（评分事件没接到，或者是跳过、撤销这类不评分的翻页）——
 *  防抖以后巡查一次。保护窗开着的时候不动（到点它自己巡查）。面没了的那个会话如果正开着保护窗，也关掉（直接关页签不一定发会话结束的事件） */
async function onV2SurfacesChanged(changed: ReviewSurface[]): Promise<void> {
    if (!(await isV2Active())) return;
    for (const s of changed ?? []) {
        if (!s?.session) continue;
        if (s.gone || !s.session.isConnected) {
            lastCardOnSurface.delete(s.session);
            if (s.sessionID) releaseUndoHoldOfSession(s.sessionID);
            continue;
        }
        if (!s.visible) continue;
        // 翻页的空档（面上没有当前卡）直接走，不动它记着的上一张卡：内核翻页是先删后设面根上的定位属性（app/src/card/flashcardV2Session.ts，
        // 空档几毫秒到十几毫秒），空档跨一帧的时候跟踪器会单独报一次「面上没有当前卡」——这一下要是把记的卡清成空串，
        // 新卡出来就被当成「头一回见到这个面」，这次翻页的对账就丢了（跳过这类不评分的翻页只靠它）
        if (!s.blockID) continue;
        const last = lastCardOnSurface.get(s.session);
        lastCardOnSurface.set(s.session, s.blockID);
        // 头一回见到这个面、卡没换：都不触发
        if (!last || last === s.blockID) continue;
        scheduleFlipSweep();
    }
}

/** 思源 3.9.0 开复习页签时交给 openTab 的查询式「整包」：{version, root}（app/src/card/flashcardV2Query.ts:12-15 的 IFlashcardQueryAST）。
 *  接口层的 buildDocQuery 回的只是里面的条件节点（root 那一层），发内核以前都要包成这样——内核先验 version，不是 1 就报
 *  unsupported flashcard query version（kernel/flashcard/query.go:128-130），条件写对了也白搭（换人验收抓到：整夹一键复习开出空页签） */
interface FlashQueryAst {
    version: number;
    root: FlashQuery;
}

/** 思源 3.9.0：带查询式开复习页签（整夹附属卡）。openTab 的 card 在 3.9.0 多了 query 字段——siyuan 包的类型声明里没有，
 *  app/src/plugin/API.ts 的 card 分支读它，type 是 all 时原样交给内核（app/src/card/flashcardTab.ts:58-60）；照番茄 CardBox.ts 的
 *  IFlashcardTabOptionsV2 办法在这里做一个窄类型，不改 types/siyuan.d.ts */
function openBookCardsTab(app: App, card: { type: "all"; title: string; query: FlashQueryAst }): void {
    openTab({ app, card });
}

/** 把思源 3.9.0 新复习界面上渐进要做的几件事接到一条插件事件总线上（Progressive.onload 调，传渐进自己的总线）。
 *  回调都挂在这条总线上：插件卸载、重载时思源把总线销毁，回调自动失效，不用谁记得退订。
 *  3.8 及更早内核不发这些事件、页面上也没有新复习面，接上去等于没接 */
export function wireV2ReviewMounts(eventBus: EventBus): void {
    // 新复习界面不发 click-flashcard-action（onload 里那条老界面的监听在新界面上是哑的），两边不会同时来，不用判版本：
    // ① 翻卡对账＋撤回保护——订内核的三个复习事件，为什么这么写见文件前面「翻卡对账 + 撤回保护」那段。
    //    这三个事件的 detail 都带 sessionID（读内核源码 app/src/card/flashcardV2Session.ts），类型包里没写这个字段，这里按带它的形状读
    eventBus.on("flashcard-review-rating-completed", ({ detail }) => {
        const d = detail as { cardID?: string; sessionID?: unknown; reviewMode?: string };
        if (d?.reviewMode !== "normal" || !d.cardID) return;
        void onV2RatingCompleted(d.cardID, typeof d.sessionID === "string" ? d.sessionID : "");
    });
    eventBus.on("flashcard-review-undone", ({ detail }) => { void onV2Undone(detail); });
    eventBus.on("flashcard-review-session-ended", ({ detail }) => {
        const sessionID = (detail as { sessionID?: unknown })?.sessionID;
        if (typeof sessionID === "string" && sessionID) releaseUndoHoldOfSession(sessionID);
    });
    // ② 「面变了」：挂在渐进自己的事件总线上（总线销毁即失效，不用退订）。回调里三件事——
    //    浮条：露着复习面的时候后台文档的浮条不出场（只看 DOM，同步做，面一露出来就得马上收）；
    //    摘抄卡面上的胶囊、阅读卡换皮：各面各管各的，开头自己等模式。
    onReviewSurfaceChange(eventBus, (changed) => {
        floatBarFollowReviewSurfaces(listReviewSurfaces());
        void syncDigestTagOnReviewSurfaces(changed);
        void revCardOnSurfaceChange(changed);
        void onV2SurfacesChanged(changed);
    });
    // 面里的内容动了、面没变（内核重绘了卡面）：只把被拿掉的注入物补回来
    onReviewSurfaceDomChange(eventBus, (changed) => {
        void syncDigestTagOnReviewSurfaces(changed, true);
        void revCardOnSurfaceChange(changed, true);
    });
    // 插件重载的时候页面上可能早就开着复习面、停在一张卡上，之后要等下一次翻卡才会再报「面变了」
    // （复习面跟踪器挂在 window 上，重载不重置）——装好订阅先照现在的面对一遍
    void syncDigestTagOnReviewSurfaces(listReviewSurfaces());
    void revCardOnSurfaceChange(listReviewSurfaces());
}

class Progressive {
    plugin: Plugin;
    settings: TomatoSettings;
    private docID: string;
    private observer: MutationObserver;
    private welement: any;
    private jumpSeq = 0; // □3 跳片轮询 latest-wins 序号（review P2-2）

    /** 顶栏按钮（2026-08-31 起仅移动端注册——桌面顶栏入口退役，见 index.ts 注册处）：
     *  移动端无浮条 hover 生态，顶栏是加书/跳转/开始学习的唯一常驻入口 */
    addTopbar(plugin: Plugin, position: "left" | "right") {
        const tb = plugin.addTopBar({
            icon: "iconFilesRoot",
            title: tomatoI18n.渐进学习菜单,
            position,
            callback: () => this.addMenu(),
        });
        return tb;
    }

    onunload() {
        this.observer?.disconnect();
        this.observer = null;
        disposeReadCurve();
        disposeRevCardUI();
        disposeUndoHold();
        unmountDigestTagOnReviewSurfaces();
        // 件4：批量整理摘抄 Dialog 热重载善后（destroy→destroyCallback 闭包拆本代组件树）
        this.batchPoolDialog?.destroy();
        this.batchPoolDialog = null;
        delete (window as any).__progReadCurve;
        unmountReadCardPanelSection();
    }

    async onload(plugin: Plugin, settings: TomatoSettings) {
        // 预热模式探针（01 的 1.4「预热」，设计点给这个模块的活）：下面有同步读 peekFlashMode() 的地方，探针早一点发出去，
        // 用户头一回用就是准的。失败它自己吞掉、走老路，不影响装载（番茄 CardBox.onload 同一句）
        void preheatFlashMode();
        this.plugin = plugin;
        this.settings = settings;

        this.plugin.addCommand({
            langKey: Progressive开始学习.langKey,
            langText: Progressive开始学习.langText(),
            hotkey: Progressive开始学习.m,
            callback: async () => {
                await this.startToLearnWithLock();
            },
        });
        this.plugin.addCommand({
            langKey: Progressive开始随机学习.langKey,
            langText: Progressive开始随机学习.langText(),
            hotkey: Progressive开始随机学习.m,
            callback: async () => {
                await this.startToLearnWithLock("", true);
            },
        });
        this.plugin.addCommand({
            langKey: Progressive上一页.langKey,
            langText: Progressive上一页.langText(),
            hotkey: Progressive上一页.m,
            callback: () => this.gotoPage(-1),
        });
        this.plugin.addCommand({
            langKey: Progressive下一页.langKey,
            langText: Progressive下一页.langText(),
            hotkey: Progressive下一页.m,
            callback: () => this.gotoPage(1),
        });
        this.plugin.addCommand({
            langKey: Progressive跳到分片或回到原文.langKey,
            langText: Progressive跳到分片或回到原文.langText(),
            hotkey: Progressive跳到分片或回到原文.m,
            callback: () => {
                this.readThisPiece();
            }
        });
        this.plugin.addCommand({
            langKey: Progressive添加当前文档到渐进阅读分片模式.langKey,
            langText: Progressive添加当前文档到渐进阅读分片模式.langText(),
            hotkey: Progressive添加当前文档到渐进阅读分片模式.m,
            callback: () => {
                this.addProgressiveReadingWithLock();
            }
        });
        // □1-③ 直接入槽：编辑器选区直送进槽（与浮条直送钮同菜单；锚点=选中首块下方）
        this.plugin.addCommand({
            langKey: Progressive直接入槽.langKey,
            langText: Progressive直接入槽.langText(),
            hotkey: Progressive直接入槽.m,
            callback: () => {
                void this.directSlotCommand();
            }
        });
        // 刘璐互转：复习界面当前卡一键互转（阅读卡→记忆卡 / 普通卡→加入推送，
        // 判向同面板按钮 panelFaceOf；非复习界面 no-op）
        this.plugin.addCommand({
            langKey: Progressive互转阅读推送.langKey,
            langText: Progressive互转阅读推送.langText(),
            hotkey: Progressive互转阅读推送.m,
            callback: () => {
                void convertCurrentReviewCard();
            },
        });
        // □2 物理分卷：低频工具（一本书用一次）不占默认键，命令面板可触达
        this.plugin.addCommand({
            langKey: "progSplitVolsCurrent",
            langText: tomatoI18n.物理分卷,
            hotkey: "",
            callback: () => {
                void this.splitVolsDialogFromActive();
            }
        });
        // 刘璐互转：闪卡工具面板「阅读推送」段注册（takeover 门控在段 render 内——
        // 关闭即空段，翻卡即时反映；无需在此读开关）
        mountReadCardPanelSection();
        // progpush □3：原生复习「跳过」→推迟明天（grow/sched 曲线卡 due=明天 00:00，曲线
        // 零消耗）。click-flashcard-action=内核卡动作广播（payload={type,card}，-3=跳过；
        // npm siyuan 类型包尚无此枚举，as any 绕过）。非曲线卡 defer 内判键零动作放行原生语义。
        // □1 曲线undo双计：-2 上一步=内核纯前端回退不撤 riff 评分，撤回重评的 lastReview
        // 更晚 → 巡查 isRated 再真=双计；guard 内推水位线保护窗把重评挡在外面（只算一轮）
        (this.plugin.eventBus.on as any)("click-flashcard-action", ({ detail }: any) => {
            const id = detail?.card?.blockID;
            if (detail?.type === "-3" && id) void deferSkippedReadCard(id);
            if (detail?.type === "-2" && id) void guardUndoReadCard(id);
        });
        // 思源 3.9.0 的新复习界面：对账、撤回保护、复习面变了要做的几件事（翻卡对账＋撤回保护、浮条、胶囊、换皮）——
        // 都接在渐进自己的事件总线上，见 wireV2ReviewMounts。老界面（click-flashcard-action）那条监听在上面，两边不会同时来
        wireV2ReviewMounts(this.plugin.eventBus);
        this.plugin.eventBus.on("open-menu-content", ({ detail }) => {
            const menu = detail.menu;
            if (piecesmenu.get()) {
                menu.addItem({
                    icon: Progressive添加当前文档到渐进阅读分片模式.icon,
                    label: Progressive添加当前文档到渐进阅读分片模式.langText(),
                    accelerator: Progressive添加当前文档到渐进阅读分片模式.m,
                    click: async () => {
                        await this.addProgressiveReadingWithLock();
                    }
                });
            }
            // rollerquota □3 入口②备用通道：open-menu-content（3.8.4 右键块实测只走
            // click-blockicon，本事件不再发——留作旧内核/其他形态兼容）。机制=既有
            // readThisPiece（gotoBlock 钉 point 到右键块所在片+立即出片）。
            // □3 review P1：完读态互斥与块柄通道同款对齐——读完书隐藏「跳到分片」只出
            // 「从这里开始学」（同动作双项=噪音，且「跳到分片」文案在完读语境误导）
            const finished = this.finishedAutoBookOfDoc((detail.protyle as any)?.block?.rootID ?? "");
            if (ProgressiveJumpMenu.get() && !finished) {
                menu.addItem({
                    icon: Progressive跳到分片或回到原文.icon,
                    label: Progressive跳到分片或回到原文.langText(),
                    accelerator: Progressive跳到分片或回到原文.m,
                    click: () => {
                        this.readThisPiece();
                    },
                });
            }
            if (finished) {
                const nodeID = (detail.element as HTMLElement | undefined)?.getAttribute?.("data-node-id") ?? "";
                if (nodeID) {
                    menu.addItem({
                        icon: "iconProgPlay",
                        label: tomatoI18n.从这里开始学,
                        click: () => {
                            this.readThisPiece(nodeID);
                        },
                    });
                }
            }
            // □11 盘点整改 A 类：右键「开始学习」退役——火苗点击=startReading 全局出片 +
            // 书态 ▶ + 🔄 三重覆盖，右键不再重复占位
            // matfeed □2 槽片右键「管理素材池」（入口前移第二面；恒显不设开关——场景
            // 判定窄=只在写作书片内出现，文档树右键「加入渐进阅读」同款拍板）。片身份
            // 同步判读零 await（emitToPlugins 同步收集菜单项，重访调度 2026-09-02 实锤
            // await 后 addItem 迟到不进菜单）：custom IAL 渲染为 wysiwyg 根 DOM 同名
            // 属性——digest 宿主（素材文档，挂 PDIGEST_CTIME）先排除（detectFloatDoc
            // pdigest>mark 优先级同判据），再从 mark（TEMP#bookID,point）取书 ID 判
            // writing；booksInfos 未加载窗口 peek 空=不加（冷启动即右键的低频场景）
            const wysiwygEl = detail.protyle?.wysiwyg?.element;
            const markRaw = wysiwygEl?.getAttribute(MarkKey) ?? "";
            const poolBookID = markRaw.split("#")?.at(1)?.split(",")?.[0] ?? "";
            debugLog("prog.managemenu", `mark=${markRaw} book=${poolBookID} writing=${!!(poolBookID && progStorage.peekBookInfo(poolBookID)?.writing)}`, "progressive");
            if (wysiwygEl && !wysiwygEl.getAttribute(PDIGEST_CTIME) && poolBookID && progStorage.peekBookInfo(poolBookID)?.writing) {
                menu.addItem({
                    label: tomatoI18n.管理素材池,
                    icon: "iconProgPoolManage",
                    click: () => { this.openManagePoolDialog(poolBookID); },
                });
            }
            // 阅读曲线 □4：右键「阅读推送…」（状态行+全动作集：不再推/每 N 天/再来一轮/
            // 推迟/转记忆卡/加入推送）。目标块=托管文档内右键时收编到文档卡（片/槽/摘抄
            // 整卡管理；item 级收编与整卡双计——□3 addToReadingCurve 备案的场景过滤）；
            // 未托管=右键块本身（单卡 opt-in，□3 语义保留）——progfeatpool 件1 扩第四态：
            // 「转记忆卡退出的文档卡」root 无键而 riff 有卡时锚 root 恢复接管（四态全表=
            // resolveReadMenuTarget/readMenuTarget）。菜单体 async 组配（独立
            // Menu，emitToPlugins 同步窗口只加壳项——await 后 addItem 迟到不进菜单实锤）。
            if (readCurveTakeover.get()) {
                const nodeID = (detail.element as HTMLElement | undefined)?.getAttribute?.("data-node-id") ?? "";
                const rootID = (detail.protyle as any)?.block?.rootID ?? "";
                const rootKeyed = !!(detail.protyle?.wysiwyg?.element as HTMLElement | undefined)?.getAttribute?.(READCARD_KEY);
                // progfeatpool 件1：target 四态选择（含新增「转记忆卡退出的文档卡」恢复接管
                // 态——riff 探测须 await）。壳项可见性仍同步判（emitToPlugins 同步窗口禁
                // await，await 后 addItem 迟到不进菜单——探测放 click 内、独立菜单组配前，
                // openReadCardMenu 自身 inspectReadCard 同款序）；rootKeyed 托管态零变化。
                const shellTarget = rootKeyed && rootID ? rootID : nodeID;
                if (shellTarget) {
                    menu.addItem({
                        label: tomatoI18n.阅读推送,
                        icon: "iconRiffCard",
                        click: (_el: HTMLElement, ev: MouseEvent) => {
                            void (async () => {
                                const target = await resolveReadMenuTarget(nodeID, rootID, rootKeyed);
                                debugLog("readcurve.ui", `ctx menu block=${target} rootKeyed=${rootKeyed}`, "progressive");
                                if (!target) return;
                                await openReadCardMenu(target, {
                                    clientX: ev?.clientX ?? 0,
                                    clientY: ev?.clientY ?? 0,
                                });
                            })();
                        },
                    });
                }
            }
        });
        // 文档树右键/行内 ⋯「加入渐进阅读」（bear 2026-09-08 拍板：恒显不设开关；多选/笔记本行
        // 不给）。type="doc" 单文档行——右键与行内 ⋯ 内核同走 initFileMenu，一个分支覆盖两面；
        // 多选 docs/文档笔记本混合 items/笔记本 notebook(s) 天然排除。传准确 items[0].id 加书，
        // 根治无参通道身份漂移（□8 P2-3 备案的激活页签劫持面）；已在读守卫由 AddBook 弹窗
        // onMount 知情警告承担（重加书=重置进度+重分片，合法路径），入口不重复设防
        this.plugin.eventBus.on("open-menu-doctree", ({ detail }) => {
            if (detail.type !== "doc" || !detail.items?.[0]?.id) return;
            const docID = detail.items[0].id;
            detail.menu?.addItem({
                icon: Progressive添加当前文档到渐进阅读分片模式.icon,
                label: tomatoI18n.加入渐进阅读,
                click: () => {
                    debugLog("prog.doctree", `add-book via doctree menu doc=${docID}`, "progressive");
                    void this.addProgressiveReadingWithLock(docID);
                },
            });
            // □2 物理分卷：巨文档粗切工具（低频，刀 icon=剪刀）；切完自动拉起 AddBook
            detail.menu?.addItem({
                icon: "iconProgScissors",
                label: tomatoI18n.物理分卷,
                click: () => {
                    debugLog("prog.doctree", `split-vols via doctree menu doc=${docID}`, "progressive");
                    void this.splitVolsDialog(docID);
                },
            });
        });
        // 阅读曲线接管（1530 期1，实验默认关）：开关边缘/频率档/定时兜底接线 + onload
        // 只对账拉平不建片（开关一开凭空多 N 个预建片=惊扰，建片延迟到首个非 onload 触发点）
        initReadCurveTriggers();
        // takeover 关闭顺手撤复习界面注入物（review P2-7）；接线在本侧静态 import
        // 两模块——readCurve.ts 若动态 import CardUI 会重排 CJS 打包图致 svelte
        // internal 循环初始化崩（EFFECT_TRANSPARENT of undefined，插件 run 不加载）
        // 思源 3.9.0：接管开着（加载时这个订阅会立刻回调一次，接管后来才打开也是它）就照现在的复习面对一遍换皮——
        // 页面上已经开着的面不会再报「面变了」，不补这一下要等下一次翻卡
        readCurveTakeover.subscribe(v => {
            if (!v) { disposeRevCardUI(); return; }
            void revCardOnSurfaceChange(listReviewSurfaces());
        });
        // 互转通道命令位（1530 期3 预留：window 挂点供 e2e/外挂脚本，无 UI；
        // reload 重挂容忍重注册〔window.eval 无模块缓存，挂点整对象重赋值〕）
        (window as any).__progReadCurve = {
            add: addToReadingCurve,
            remove: removeFromReadingCurve,
            sweep: (reason = "manual") => void sweepReadCurve(reason),
        };
        void sweepReadCurve("onload", { noCreate: true });
        events.addListener("ProgressiveBox", (eventType, detail: Protyle) => {
            if (eventType == EventType.loaded_protyle_static || eventType == EventType.loaded_protyle_dynamic || eventType == EventType.click_editorcontent || eventType == EventType.switch_protyle) {
                // 阅读曲线期2：阅读卡换皮「下一张」主钮+徽标——四事件全挂（翻卡=loaded
                // /switch、点击=click；复习容器判定在 revCardOnAppear 内做，普通文档自短路）
                revCardOnAppear((detail.protyle as any)?.element as HTMLElement | undefined);
                // 阅读曲线：官方复习界面翻卡触发对账（容器判定=CardBox 同款 card__block；
                // 普通编辑器点击不触发——全量巡查太重。纯键盘空格流无此事件=期2 主钮补）
                if (eventType == EventType.click_editorcontent) {
                    const el = (detail.protyle as any)?.element as HTMLElement | undefined;
                    if (el?.classList?.contains("card__block")) {
                        void sweepReadCurve("cardflip");
                    }
                }
                // revtrace 修订痕迹（□8 修）：出场链独立挂点，解耦浮条四态链——普通文档
                // （自由态未上岗）开新档/懒加载滚入新块同样要染（enrollment 基线门控自带
                // 防满屏，域外无特殊化）；浮条总开关关也不影响（revTraceEnabled 自管）。
                // 与 ProgressiveBtn 四态挂点幂等并存（那边另覆盖闪卡预览宿主）
                revTraceOnAppear(detail.protyle, detail.protyle?.block?.rootID ?? "").catch(() => { });
                void lockWithLease(constants.TryAddStarsLock, async () => {
                    const protyle: IProtyle = detail.protyle;
                    const welement = protyle?.wysiwyg?.element as HTMLElement;
                    const element = protyle?.element as HTMLElement;
                    if (!protyle || !welement || !element) return;
                    const nextDocID = protyle?.block?.rootID;
                    const { isPiece } = help.isProtylePiece(protyle);
                    if (nextDocID && isPiece) {
                        if (this.docID != nextDocID || this.welement !== welement) {
                            this.docID = nextDocID;
                            this.welement = welement;
                            this.observer?.disconnect();
                            this.observer = new MutationObserver((mutationsList) => {
                                const es = mutationsList
                                    .map(i => [...i.addedNodes.values()]).flat();
                                this.tryAddRefAttr(es as any);
                            });
                            this.observer.observe(welement, { childList: true, subtree: true });
                        }
                    }
                });
                void lockWithLease(constants.ProgressiveAddBtnListenersLock, async () => {
                    const protyle: IProtyle = detail.protyle;
                    if (!protyle) return;
                    const notebookId = protyle.notebookId;
                    const nextDocID = protyle?.block?.rootID;
                    const element = protyle?.wysiwyg?.element as HTMLElement;
                    if (element && nextDocID && notebookId) {
                        addClickEvent(element);
                    }
                });
            }
        });

        events.addListener("ProgressiveBox 2025-07-16 10:33:25", (eventType, detail: Protyle) => {
            if (eventType == EventType.loaded_protyle_static
                || eventType == EventType.loaded_protyle_dynamic
                || eventType == EventType.destroy_protyle
                || eventType == EventType.click_editorcontent || eventType == EventType.switch_protyle) {
                void lockWithLease("ProgressiveBox 2025-07-16 10:33:20", async () => {
                    const protyle: IProtyle = detail.protyle;
                    if (!protyle) return;
                    const notebookId = protyle.notebookId;
                    const nextDocID = protyle?.block?.rootID;
                    const element = protyle?.wysiwyg?.element as HTMLElement;
                    if (element && nextDocID && notebookId) {
                        await progressiveBtnFloating(protyle, eventType == EventType.destroy_protyle);
                    }
                });
            }
        });
        this.initSelectionMLMobile();
    }

    /** □8 期4（2026-09-09）：移动端逐块多选三钮——复用 □9 升格的 SelectionML（向上/
     *  向下/取消最后一次，挂内核同款 protyle-wysiwyg--select 类，选完摘抄/制卡经
     *  collectSelectedBlocks 一级链直接读走）。移动端无浮条 hover 生态、触屏拖蓝难，
     *  三钮=选中工具的移动端输入法；桌面不挂（浮条 Ctrl 多选已在）。分叉判定用
     *  getFrontend 勿 events.isMobile（2026-08-25 浮条 bundle 模块序坑纪律）。
     *  data-type 复用 tomato-prev/next/cancel：与 tomato 同装时 addCustomButton 幂等
     *  去重（先挂者赢），labels 同源 tomatoI18n——三插件同一套钮同一套文案。 */
    private initSelectionMLMobile() {
        const frontend = getFrontend();
        if (frontend !== "mobile" && frontend !== "browser-mobile") return;
        events.addListener("prog-selml □8期4", (eventType, detail: Protyle) => {
            const protyle: IProtyle = detail?.protyle;
            if (!protyle) return;
            if (eventType == EventType.destroy_protyle) {
                const wysiwyg = protyle.wysiwyg?.element;
                if (wysiwyg) disposeSelectionML(wysiwyg);
                return;
            }
            if (eventType == EventType.loaded_protyle_static || eventType == EventType.loaded_protyle_dynamic
                || eventType == EventType.click_editorcontent || eventType == EventType.switch_protyle) {
                // 设置关=不再挂钮（destroy 清残留分支不受门控；已挂钮随切文档/reload 退场）
                if (!mobileSelectBtns.get()) return;
                void lockWithLease("prog selml lock", async () => {
                    // destroy 后 debounce 尾巴可能在 detached protyle 上复活实例+挂按钮（□9 P2-3 同款守卫）
                    if (!protyle.element?.isConnected) return;
                    const wysiwyg = protyle.wysiwyg?.element as HTMLElement;
                    if (!wysiwyg) return;
                    // seed 与 tomato selectedDivsSync 对齐：活选区优先/toolbar.range 回退
                    // （resolveSeedRange）+光标块兜底（顶层流语义=共享函数默认，点块后立即可向上连选）
                    const sel = document.getSelection();
                    const live = sel?.rangeCount ? sel.getRangeAt(0) : undefined;
                    const range = resolveSeedRange(wysiwyg, live, protyle.toolbar?.range);
                    const s = getSelectionML(wysiwyg, () => collectSelectedBlocks(wysiwyg, { range, cursorEl: getCursorElement() }).blocks);
                    debugLog("selml", `evt=${eventType} root=${protyle.block?.rootID ?? ""} trace=${s.state.trace.length}`, "progressive");
                    addSelectionMLButtons(protyle, wysiwyg, {
                        prev: tomatoI18n.向上选择,
                        next: tomatoI18n.向下选择,
                        cancel: tomatoI18n.取消最后一次选择的内容,
                    });
                });
            }
        });
    }

    private async gotoPage(step: number) {
        const docID = events.docID
        const { bookID, pieceNum } = await getBookID(docID)
        // □4② 写作书：阅读索引恒空（滚筒 pieceCount=0 同口径），gotoBlock 设的 point
        // 无人消费、startToLearn 走槽分派不认它——上下页命令恒空转。分叉按槽序列导航
        if (progStorage.peekBookInfo(bookID)?.writing) {
            await this.gotoWritingSlotPage(bookID, docID, step);
            return;
        }
        await progStorage.gotoBlock(bookID, pieceNum + step);
        await this.startToLearnWithLock(bookID);
        this.closePeices(bookID);
    }

    /** □4② 写作书槽导航（命令「上一页/下一页」与浮条回看/下一槽共用）：当前文档在
     *  槽序列里前后移动，setActivePoint 续转指针跟走（指向已定稿槽时轮转自回落首个
     *  未定稿，同阅读书 gotoBlock 拨 point 语义）；边界/非槽文档给对症提示。纯导航：
     *  不计数（①同语义）、不删槽（写作书 next 绝不携带阅读书的删片语义） */
    async gotoWritingSlotPage(bookID: string, currentDocID: string, step: number) {
        const pieces = await fetchWritingPieces(bookID);
        // review P2：0 槽写作书（命令链从原书可达）指点出路；非槽文档（如原书上按
        // 上下页命令）≠ 首尾越界——两类成因各给对症文案
        if (pieces.length === 0) {
            await siyuan.pushMsg(tomatoI18n.本书还没有槽, 2500);
            return;
        }
        if (!pieces.some(p => p.docID === currentDocID)) {
            await siyuan.pushMsg(tomatoI18n.当前后文档不是写作槽, 2500);
            return;
        }
        const target = neighborWritingSlot(pieces, currentDocID, step);
        if (!target) {
            await siyuan.pushMsg(step < 0 ? tomatoI18n.已是第一个槽 : tomatoI18n.已是最后一个槽, 2500);
            return;
        }
        debugLog("wnav", `slot book=${bookID} step=${step} -> point#${target.point} doc=${target.docID}`, "progressive");
        await progStorage.setActivePoint(bookID, target.point);
        events.setDocID(target.docID);
        await OpenSyFile2(this.plugin, target.docID);
    }

    private async tryAddRefAttr(elements: HTMLElement[]) {
        return lockWithLease(constants.TryAddStarsLock + "tryAddRefAttr", async () => {
            elements
                .filter(e => e.getAttribute && e.querySelectorAll)
                .filter((e: HTMLElement) => !e.getAttribute(RefIDKey))
                // need-0926-02：底部提取产物（custom-doc-notes 标记的 list/空段）不补挂
                // progref——此前产物插入被当"片内新写块"继承邻近 ref+pidx，用户按帮助
                // 文档改「分片笔记」CSS 会连提取产物一起染（0926 陆杰反馈：改分片笔记色
                // 实际染的是提取笔记）。产物本就该保持默认色（cloneStream 剥 progref）。
                .filter((e: HTMLElement) => !e.getAttribute(DOC_NOTES_KEY))
                .filter((e: HTMLElement) => {
                    const a = e.getAttribute(DATA_TYPE);
                    return a == BlockNodeEnum.NODE_PARAGRAPH
                        || a == BlockNodeEnum.NODE_LIST
                        || a == BlockNodeEnum.NODE_LIST_ITEM
                        || a == BlockNodeEnum.NODE_HEADING
                        || a == BlockNodeEnum.NODE_BLOCKQUOTE
                        || a == BlockNodeEnum.NODE_CODE_BLOCK;
                }).forEach(e => {
                    const { ref, idx, bIdx } = help.findBack(e) || help.findForward(e);
                    if (ref) {
                        const attr = {} as AttrType;
                        attr["custom-progref"] = ref;
                        if (idx) attr["custom-paragraph-index"] = idx;
                        if (bIdx) attr["custom-in-book-index"] = bIdx;
                        setTimeout(() => {
                            siyuan.setBlockAttrs(e.getAttribute(DATA_NODE_ID), attr);
                        }, 4000);
                        e.setAttribute(RefIDKey, ref);
                        if (bIdx) e.setAttribute(IN_BOOK_INDEX, bIdx);
                        if (idx) e.setAttribute(PARAGRAPH_INDEX, idx);
                        e.querySelectorAll(`div[${DATA_NODE_ID}]`).forEach(e => {
                            e.setAttribute(RefIDKey, ref);
                            if (bIdx) e.setAttribute(IN_BOOK_INDEX, bIdx);
                            if (idx) e.setAttribute(PARAGRAPH_INDEX, idx);
                        });
                    }
                });
        });
    }

    /** rollerquota □3 入口②出现条件：文档=注册的自动分片阅读书且已读完（同步判定，
     *  emitToPlugins 窗口禁 await——索引长度走内存缓存 peek，冷启动未载=判不出=不显示）。
     *  读完态出「从这里开始学」＝显性化「右键块会把断点钉到所在片」（该机制原有，藏
     *  在「跳到分片」词条里）+读完态引导（bear 三入口拍板②）；在读书不提前曝光（导航
     *  语义由「跳到分片」承担）。手动书/写作书无 point 概念（守卫） */
    private finishedAutoBookOfDoc(rootID: string): boolean {
        const bookID = rootID ? progStorage.docBookID(rootID) : undefined;
        if (!bookID) return false;
        const info = progStorage.peekBookInfo(bookID);
        if (!info || info.manualMode || info.writing) return false;
        const len = progStorage.peekBookIndexLength(bookID);
        if (len == null || len <= 0) return false;
        return (info.point ?? 0) >= len;
    }

    blockIconEvent(detail: IEventBusMap["click-blockicon"]) {
        if (!this.plugin) return;
        const menu = detail.menu;
        // □7：块图标菜单换独立开关（右键默认关不再连带这里）。click-blockicon 的
        // detail 无 blockId 字段（官方类型={menu,protyle,blockElements}，handoff □8-B
        // 原记载 open-menu-blockicon 自带 blockId 系误记），从首个块元素取 id——点哪块
        // 跳哪块，消掉「按全局选中块跳」的错位（□8-B）
        if (blockIconMenu.get()) {
            // rollerquota □3 review P1：完读态互斥——「跳到分片」与「从这里开始学」动作同链
            // （都 readThisPiece 钉断点），同菜单双项=噪音且「跳到分片」文案在读完书语境误导
            // （旧内核 open-menu-content 备用通道同款互斥，两通道行为对齐）；在读书不提前
            // 曝光新项（导航语义由「跳到分片」承担，见 finishedAutoBookOfDoc 注释）
            if (this.finishedAutoBookOfDoc((detail.protyle as any)?.block?.rootID ?? "")) {
                // rollerquota □3 入口②：3.8.4 实测右键块（含内容区）只 emit click-blockicon
                // 不 emit open-menu-content（BlockEditor 09-16 块柄通道备注同源）——②主战场
                // 在此。读完书才出（见 finishedAutoBookOfDoc 注释）
                menu.addItem({
                    icon: "iconProgPlay",
                    label: tomatoI18n.从这里开始学,
                    click: () => {
                        const el = detail.blockElements?.[0];
                        this.readThisPiece(el?.getAttribute(DATA_NODE_ID) || undefined);
                    }
                });
            } else {
                menu.addItem({
                    icon: Progressive跳到分片或回到原文.icon,
                    label: Progressive跳到分片或回到原文.langText(),
                    accelerator: Progressive跳到分片或回到原文.m,
                    click: () => {
                        const el = detail.blockElements?.[0];
                        this.readThisPiece(el?.getAttribute(DATA_NODE_ID) || undefined);
                    }
                });
            }
        }
    }

    /** 移动端顶栏全屏菜单：加书 + 跳到分片 + 开始学习 + 到期复访（□11 盘点：开始学习桌面
     *  归火苗，移动端无火苗 hover 生态故保留常驻入口；桌面同款能力走右键块菜单+浮条+命令
     *  面板；need-1001-02 增到期复访项——移动端无状态栏，桌面走 ✧ 角标） */
    private addMenu() {
        const menu = new Menu("progressiveMenu");
        menu.addItem({
            icon: Progressive添加当前文档到渐进阅读分片模式.icon,
            label: Progressive添加当前文档到渐进阅读分片模式.langText(),
            accelerator: Progressive添加当前文档到渐进阅读分片模式.m,
            click: async () => {
                await this.addProgressiveReadingWithLock();
            }
        });
        menu.addItem({
            icon: Progressive跳到分片或回到原文.icon,
            label: Progressive跳到分片或回到原文.langText(),
            accelerator: Progressive跳到分片或回到原文.m,
            click: () => {
                this.readThisPiece();
            }
        });
        if (ProgressiveStart2learn.get()) {
            menu.addItem({
                icon: Progressive开始学习.icon,
                label: Progressive开始学习.langText(),
                accelerator: Progressive开始学习.m,
                click: () => {
                    this.startToLearnWithLock();
                }
            });
        }
        // need-1001-02 移动端复访入口：桌面=状态栏 ✧ 角标（DueBell→DueCardFlow），移动端
        // 无状态栏两入口皆不可达——渐进菜单加项（DueCardFlow Dialog 已 92vw 适配，缺的
        // 只是入口，用户刘璐 10-01 反馈）；默认开，ProgressiveDueMenu 可关（bear 追加约束）。
        // 计数=digestDueState（开菜单时 get 实时到期数），0 条不带数字仍显示该项
        //（DueBell 0 条灰淡常驻同哲学）；click 复用 ThePlugin.openDueCardFlow（FleetActions
        // .openDueFlow 同款动作面，this.plugin 静态类型是 Plugin 故 as any）
        if (ProgressiveDueMenu.get()) {
            menu.addItem({
                icon: "iconProgSched",
                label: dueMenuLabel(get(digestDueState)),
                click: () => {
                    (this.plugin as any).openDueCardFlow();
                }
            });
        }
        menu.fullscreen();
    }

    async addProgressiveReadingWithLock(bookID?: string, preselectDir = false): Promise<void> {
        await this.withProgLock(constants.AddProgressiveReadingLock, async () => {
            await this.addProgressiveReading(bookID, preselectDir);
            await utils.sleep(constants.IndexTime2Wait);
        });
    }

    private async addProgressiveReading(bookID: string = "", preselectDir = false) {
        if (!bookID) {
            // events.docID 只在点击编辑器内容后更新——从文档树点开文档还没点内容时
            // 取不到，先取当前激活页签的文档（用户眼前的文档）
            bookID = getActiveDocID() || events.docID;
            // □8 P2-3 备案（评估后不改）：命令通道无浮条上下文，身份只能取激活页签/全局
            // 态。已知漂移面：① 闪卡页签激活时预览 protyle 也在 getAllEditor 且 data-id 祖先
            // 即闪卡页签，getActiveDocID 会取到预览文档；② getActiveDocID 空（面板全关等
            // 怪态）时回退 events.docID，它会被块引浮窗/搜索预览劫持；③ 在块引浮窗/搜索预览
            // 内右键时无参取激活页签文档而非右键所在文档（旧版 events.protyle=右键文档能
            // 就近）。三者均罕见（按钮链传 $noteID 已免，见 ProgressiveFloatBtns onBtn
            // addBook 注释），且 addProgressiveReadingDialog 弹窗标题即书名、跳片 toast
            // 兜底，用户可见可退；不加布局依赖校验（会误伤无页签 DOM 的移动端）。
        }
        if (!bookID) {
            await siyuan.pushMsg(tomatoI18n.请先打开一个文档);
            return;
        }
        const row = await siyuan.sqlOne(`select content from blocks where type='d' and id='${bookID}'`);
        if (!row) {
            siyuan.pushMsg(tomatoI18n.似乎书本已被删除.replace("{bookID}", bookID));
            return;
        }
        await this.addProgressiveReadingDialog(bookID, row["content"], preselectDir);
    }

    private async addProgressiveReadingDialog(bookID: string, bookName: string, preselectDir = false) {
        showDialog((target, dm) => {
            return mount(AddBookSvelte, {
                target,
                props: {
                    bookID, bookName, dm, preselectDir,
                }
            });
        }, {
            title: bookName,
            width: events.isMobile ? "90vw" : undefined,
            // 矮视口自适应（vision P1，tomato 设置战役同款先例）：桌面默认高 700px 在
            // <700px 视口下 footer 溢出画面，min() 钳回视口内、弹窗体内部滚动
            // vision P1：700px 初始视口截断切分设置卡（spark/stat 已紧凑化，760 补齐）
            height: events.isMobile ? "180vw" : "min(760px, 92vh)",
        });
    }

    // □2 物理分卷 Dialog（文档树右键/命令面板/AddBook 巨书建议条三入口共用）
    async splitVolsDialog(docID: string) {
        const row = await siyuan.sqlOne(`select content from blocks where type='d' and id='${docID}'`);
        const docName = row?.["content"] ?? "";
        showDialog((target, dm) => {
            return mount(SplitVolsDialogSvelte, {
                target,
                props: { docID, dm },
            });
        }, {
            title: `${tomatoI18n.物理分卷}·${docName}`,
            width: events.isMobile ? "90vw" : undefined,
            // 高度按结构模式 9 卷态实测撑够（7 卷态 704 + 模式行/hint ≈66 → body 需
            // ~727+title 43≈770；vision P1：9 卷时 footer 压掉卷08/09+汇总行）。卷列表
            // max-height 260 封顶 → 再多卷内容也不超此高度；矮视口 92vh 收口+body 滚
            height: events.isMobile ? "180vw" : "min(790px, 92vh)",
        });
    }

    async splitVolsDialogFromActive() {
        const docID = getActiveDocID() || events.docID;
        if (!docID) {
            await siyuan.pushMsg(tomatoI18n.请先打开一个文档);
            return;
        }
        await this.splitVolsDialog(docID);
    }

    /** rollerquota □3 入口①：读完书重新阅读——point 归零（resetBookReadingPoint）+ 立即
     *  出片。分片索引（含手动调整）/摘抄/复习曲线/当日阅读账全不动：当天该书已读满时
     *  滚筒侧仍剔（todaysFullIDs 按当日账），手动直达可读（gateCheck 只拦「越过当日锚
     *  开新片」，重置到早片恒不拦）——「新轮子当天可手动读、明天回轮转」。写作书无
     *  point 概念入口侧已拦（rereadMenuEligible），此处再守卫一道防旁路调用；
     *  manualfin 件2 手动书分支：无 point 可归零——撤销=清 finishedManual 回轮转池
     *  （摘抄/曲线/当日账全不动），「从头」=startToLearn 点击链直达最早摘抄 */
    async resetBookForReread(bookID: string) {
        // review P2：peek（同步、免自增注册）——booksInfo 单数版对未注册 id 会 defaultBookInfo
        // 落键+time=now，旁路调用不存在的书反而制造脏书键（正是 peekBookInfo 注释描述的危害）
        const info = progStorage.peekBookInfo(bookID);
        if (!info || info.writing) return;
        if (info.manualMode) {
            // 守卫：只撤销显式标过的书（未标的手动书无可重置，旁路调用不该导航）
            if (info.finishedManual !== true) return;
            await progStorage.setBookFinishedManual(bookID, false);
            notifyFleetChanged();
            await this.startToLearnWithLock(bookID);
            return;
        }
        await progStorage.resetBookReadingPoint(bookID);
        notifyFleetChanged();
        await this.startToLearnWithLock(bookID);
    }

    async readThisPiece(blockID?: string) {
        if (!blockID) {
            // □8 P2-2：命令/菜单通道无参解析加身份校验。原 selectedDivsSync() 无参回退全局
            // events.protyle——会被块引浮窗/搜索预览劫持（setReadingPointMap 对一切带 .event 的
            // loaded 都写），光标兜底又是全局 selection——不校验会拿别文档的块去跳片、甚至
            // 改写别书的断点。解析器统一走 getActiveProtyle()（页签宿主匹配，浮窗/预览天然
            // 排除——review P1-1：初版 own 快速路径只比 rootID，浮窗预览恰为同文档时会把主
            // 编辑器的合法选择误拒成 toast）；拿不到合格块按无选中处理。移动端
            // getActiveProtyle 恒 null（无页签 DOM），保持全局解析现状。
            const protyle = getActiveProtyle();
            if (protyle?.block?.rootID) {
                const info = events.selectedDivsSync(protyle);
                const sel0 = info?.selected?.[0];
                // contains 二验：光标兜底取的是全局 selection 所在块（可能在别的编辑器/
                // 浮窗），不在本文档容器内即丢弃
                blockID = sel0 && info.element?.contains(sel0) ? info.ids.at(0) : undefined;
            } else {
                blockID = events.selectedDivsSync().ids?.at(0);
            }
        }
        // 命令/菜单通道无块可依时给反馈（□4 review P2-1：静默 return 让按 ⇧⌥W 的用户
        // 以为键失效；按钮链 toPiece 同款提示在前端层）
        if (!blockID) {
            await siyuan.pushMsg(tomatoI18n.请选择段落块进行跳转);
            return;
        }
        // □21 旧逻辑一律上爬顶层祖先再匹配（前提=「索引只收顶层块、嵌套标题没有自己的
        // progref」，对超块/列表容器成立）；但思源 heading 容器化书（h2 挂 h1 下的
        // parent_id 链）getChildBlocks 平铺连嵌套 h2 一起进索引、副本有自己的 progref
        // ——一律上爬把大纲章节匹配成卷级祖先的分片，片内目录点 h2 章「跳不过去/错跳
        // 卷片」（2026-09-01 dev 复现）。改候选链就近匹配：先试自身命中再逐级上爬
        // （findPieceByCandidates），两类嵌套语义都成立；块菜单选嵌套块同享。
        let rootID = "";
        const candidates = [blockID];
        let cur = blockID;
        for (let i = 0; i < 20; i++) {
            const row = await siyuan.sqlOne(`select parent_id, root_id from blocks where id="${cur}"`);
            if (!row?.root_id) {
                rootID = "";
                break;
            }
            rootID = row.root_id;
            if (!row.parent_id || row.parent_id === row.root_id) break;
            cur = row.parent_id;
            candidates.push(cur);
        }
        if (rootID) {
            // dirbook □2：dirMode 卷文档的 root=卷 id（非书根，索引在书根）——docBookID
            // 反查兜底（注册书返自身/卷返书根）。未就绪回退原值时 kick 一次重建再重查
            // （readThisPiece 是用户按键/点钮的低频动作，同步等待读盘可接受；warm 幂等）
            let bookID = resolveBookID(rootID, id => progStorage.docBookID(id));
            if (bookID === rootID && !progStorage.isRegisteredBook(rootID)) {
                await progStorage.warmVolOwner();
                bookID = resolveBookID(rootID, id => progStorage.docBookID(id));
            }
            const idx = await progStorage.loadBookIndexIfNeeded(bookID);
            if (idx?.length <= 0) {
                // not a book
                // 期3 手动分片书：注册书+空索引，原提示「请先将此文档加入渐进学习列表」
                // 不对症——放行为手动语义提示（片由摘抄产生，⇧⌥W/块菜单/浮条 📄 三通道共用）
                if (progStorage.isRegisteredBook(bookID) && progStorage.peekBookInfo(bookID)?.manualMode) {
                    await siyuan.pushMsg(tomatoI18n.手动分片书请直接摘抄);
                    return;
                }
                for (const div of document.querySelectorAll(`div[${DATA_NODE_ID}="${blockID}"]`)) {
                    const refID = utils.getAttribute(div as any, RefIDKey)
                    if (refID) {
                        OpenSyFile2(this.plugin, refID, "front", ["cb-get-context", "cb-get-hl"]); // bear 09-15 拍板全插件禁聚焦
                        return;
                    }
                }
                await siyuan.pushMsg(tomatoI18n.请先将此文档加入渐进学习列表);
            } else {
                const hit = findPieceByCandidates(idx, candidates);
                if (hit) {
                    await progStorage.gotoBlock(bookID, hit.point);
                    await this.startToLearnWithLock(bookID);//创建分片
                    // □7：出片链对空片会跳点前进（books.json point 已≠hit.point）——
                    // 该片永远不建，60 轮轮询必然空烧后弹误导的「请等待索引建立」，
                    // point 漂移即跳过轮询（用户已落在跳过后的可读片上）
                    if ((await progStorage.booksInfo(bookID))?.point === hit.point) {
                        // □3：1200ms 固定时延不等片真就绪（删片重建链索引追赶远超
                        // 1.2s），改轮询 findPieceDoc 命中后再查副本跳块（不阻塞菜单回调）。
                        // seq latest-wins（review P2-2）：重入时旧轮询晚命中不得拉走用户
                        this.jumpToPieceBlockWhenReady(bookID, hit.point, hit.id, ++this.jumpSeq)
                            .catch(() => siyuan.pushMsg(tomatoI18n.请等待索引建立));
                    }
                    return;
                }
                await siyuan.pushMsg(tomatoI18n.请选择段落块进行跳转);
            }
        } else {
            await siyuan.pushMsg(tomatoI18n.未找到文档请等待索引);
        }
    }

    /** □3：等片文档就绪后跳到片内对应块——轮询替代 1200ms 固定时延（片已存在的正常路径
     * 首轮即命中零等待；删片重建时兜索引追赶，最多 ~60s 后提示重试）。refID=命中索引的
     * 候选块 id（自身或祖先——分片按索引块拷贝，副本 custom-progref 与之一致）。
     * seq latest-wins：新一轮跳转发起后旧轮询静默退场（review P2-2）。 */
    private async jumpToPieceBlockWhenReady(bookID: string, point: number, refID: string, seq: number) {
        let missAfterHit = 0; // 片已在但副本属性持续 miss 的轮数（review P2-3）
        for (let i = 0; i < 60; i++) {
            const pieceDocID = await help.findPieceDoc(bookID, point);
            if (pieceDocID) {
                const pieceBlockID = await this.getPiecesByRefID(refID, pieceDocID);
                if (pieceBlockID) {
                    if (seq !== this.jumpSeq) return;
                    await OpenSyFile2(this.plugin, pieceBlockID);//跳到分片内的块
                    return;
                }
                // 片文档已在但块副本属性持续未入索引：多半副本真无 progref（HTML 块拷贝
                // 丢 IAL/用户手删），烧满 60s 只会误报索引慢——10 轮即收（review P2-3）
                if (++missAfterHit >= 10) {
                    await siyuan.pushMsg(tomatoI18n.请选择段落块进行跳转);
                    return;
                }
            } else if (i % 5 === 0 && (await help.bookReachability(bookID)) === "gone") {
                // □6：书壳已不可达（笔记本被关=内核 -1）——烧满 60 轮只会误报「请等待
                // 索引建立」且每轮白打 p5 告警，停轮换对症提示；索引追赶期（code 3）照旧轮询
                debugLog("bookreach", `jump loop stop at #${i}: book=${bookID} gone`, "progressive");
                await siyuan.pushMsg(tomatoI18n.本书或所在笔记本已关闭);
                return;
            }
            await utils.sleep(1000);
        }
        await siyuan.pushMsg(tomatoI18n.请等待索引建立);
    }

    private async getPiecesByRefID(oriID: string, pieceDocID: string) {
        // □3：限定 root_id=目标片文档——digest 文档的摘抄拷贝同样带 progref 指向原块，
        // 无过滤时 limit 1 无序命中谁看缘分（e2e 实锤跳到 digest 文档）；空结果回 ""
        // （原 rows.at(0).block_id 对空集 TypeError 且在 setTimeout 内未捕获）。
        // 取舍：副本被用户移出片文档后不再命中（旧版会跳到移动后的位置）。
        const rows = await siyuan.sqlAttr(
            `select * from attributes where name="${RefIDKey}" and value="${oriID}" and root_id="${pieceDocID}" limit 1`)
        return rows.at(0)?.block_id ?? "";
    }

    /** □1 锁治理：读片链持锁入口（加书/出片/跳片删片/重插）共用的租约包装。
     *  unavailable=上一操作持锁中（对齐真实语义的提示，替代旧「请等待索引建立 [n]」）；
     *  lease-expired=锁内链路 hang 触发租约放锁（操作已弃置，提示可重试）。
     *  返回结果供内部调用方门控结算动作（review P2-1）；公开入口一律用 void 包装版 */
    private async withProgLock(name: string, body: () => Promise<unknown>): Promise<LockLeaseResult> {
        const r = await lockWithLease(name, body);
        if (r === "unavailable") await siyuan.pushMsg(tomatoI18n.上一操作仍在进行中);
        else if (r === "lease-expired") await siyuan.pushMsg(tomatoI18n.操作超时未完成);
        return r;
    }

    /** 内层结果版：InLock 各分支据此决定关页签/闪卡结算——租约孤儿窗口里内层没跑完
     *  就不关用户当前页签（review P2-1）。对外签名仍是 void 的 startToLearnWithLock。
     *  noCount（□4①）：导航入口（写作火苗/写作换书）回到写作现场不计数——slot 分派
     *  跳过 markWriteSafe；material 分派恒计数（火苗分家后记 w 写作池，不受导航语义影响） */
    private async startToLearnLeased(bookID = "", isRand = false, noCount = false): Promise<LockLeaseResult> {
        return this.withProgLock(constants.StartToLearnLock, async () => {
            // □2 文案梳理：删「正在为您打开文档片段」——每次出片必弹但结果自可见（片
            // 页签即开），异常慢路径已由重试首轮的「分片索引建立中」覆盖
            // □3 review P1：false=createPiece 落空（索引追赶窗口，可重试）；undefined=各
            // 终态（已带对症提示，不重试不叠弹）。重试间隔防连发，烧完仍 false 才弹失效。
            // □7："skipped"=空片跳点（point 已前进，下一轮新 point 续建）——自带跳过
            // 提示、不弹「分片索引建立中」（非索引追赶）、重置计数不烧 30 轮预算（跳点
            // 每轮推进 point 有限步必然终结，连环空片书也走不完索引长度）。
            // □1：重试首轮补一次中间反馈（原 ~15s 全静默）；updateBookInfoTime 挪出重试
            // 路径——成功出片由 startToLearn 成功点/fullfilContent 落 time，失败重试不再
            // 每 500ms 刷 books.json（触发内核 dataChanges 广播风暴，事故实锤 3 分钟每秒 2 条）
            let ok: boolean | undefined | "skipped" = false;
            let i = 0;
            let gone = false; // □6：书壳终态不可达（笔记本被关）——立即收不再空烧 30 轮
            while (!gone && ((ok = await this.startToLearn(bookID, isRand, noCount)) === false || ok === "skipped")) {
                if (ok === "skipped") {
                    i = 0;
                } else if (i === 0) {
                    await siyuan.pushMsg(tomatoI18n.分片索引建立中);
                } else if (i % 5 === 0 && bookID
                    && (await help.bookReachability(bookID)) === "gone") {
                    debugLog("bookreach", `retry loop stop at #${i}: book=${bookID} gone`, "progressive");
                    gone = true;
                    break;
                }
                if (i++ > 30) break;
                await utils.sleep(500);
            }
            if (gone) await siyuan.pushMsg(tomatoI18n.本书或所在笔记本已关闭);
            else if (ok === false) await siyuan.pushMsg(tomatoI18n.该分片内容已失效);
            await utils.sleep(constants.IndexTime2Wait);
        });
    }

    async startToLearnWithLock(bookID = "", isRand = false, noCount = false): Promise<void> {
        // digestpool：continue/swap 池钮点击链留痕（e2e 断言查 Loki：digest 态 continue 的
        // bookID 应=源书；空=滚筒轮转）
        debugLog("floatbar", `startToLearn book=${bookID || "(滚筒)"} rand=${isRand} noCount=${noCount}`, "progressive");
        await this.startToLearnLeased(bookID, isRand, noCount);
        // 阅读曲线：推片后该书投影即时刷新（锁已释放，巡查避让判定不撞自己持有的
        // StartToLearnLock——这是它必须放在锁外 fire 的原因）
        void sweepReadCurve("dispatch");
    }

    /** □5 写作火苗点击=直达当前写作书的写作现场。书的选择与火苗数据同源
     *  （pickWritingFlameBook：滚筒序第一本有未定稿槽的写作书，全完稿回落序首），
     *  打开走 startToLearnWithLock 指定书路径——与滚筒轮转/书卡续读同一条调度链
     *  （片选择/状态判定），写作侧只多一步「限定写作书集」。□4① 计数分家：点击
     *  火苗=导航回现场（tooltip「点击回到写作现场」），slot 分派不计数；material
     *  态 tooltip 明示「点击去消化素材」——火苗分家（09-15 拍板）后消化/开槽一律
     *  记 w 分池（写作活动），不再进阅读 quota。 */
    async openWritingFlameTarget() {
        try {
            const hit = await pickWritingFlameBook();
            if (!hit) {
                // 火苗渲染由 writingFlameState 门控，正常点不到 null；此处=书集在刷新
                // 间隙被清空（如刚归档最后一本）的兜底，给反馈不静默（review P1-1）
                debugLog("wflame", "open skipped: no writing book", "progressive");
                await siyuan.pushMsg(tomatoI18n.暂无可用写作书, 2500);
                return;
            }
            debugLog("wflame", `open book=${hit.bookName}(${hit.bookID}) target=${hit.target ? `point#${hit.target.point}` : "none"}`, "progressive");
            await this.startToLearnWithLock(hit.bookID, false, true);
        } catch (e) {
            // SQL 抖动等异常兜底：onclick 的 promise 无人接，不包=unhandled rejection
            console.error("openWritingFlameTarget failed", e);
            await siyuan.pushMsg(tomatoI18n.请稍后再试, 2500);
        }
    }

    /** □4③ 写作语境换一本：换到滚筒序的下一本写作书（环形），打开走 noCount 导航链
     *  （同写作火苗——换书=换写作现场非读片）；仅一本=对症提示。书选择与火苗同源
     *  （orderedWritingBooks：过滤+滚筒序），防两处漂移 */
    async swapWritingBook(currentBookID: string) {
        try {
            const writing = await orderedWritingBooks();
            const nextID = nextOfOrderedIDs(writing.map(([id]) => id), currentBookID);
            if (!nextID || nextID === currentBookID) {
                debugLog("wflame", `swap skipped: ${writing.length} writing book(s)`, "progressive");
                await siyuan.pushMsg(tomatoI18n.没有其他写作书, 2500);
                return;
            }
            const info = writing.find(([id]) => id === nextID)?.[1];
            debugLog("wflame", `swap book=${info?.bookName || nextID}(${nextID})`, "progressive");
            await this.startToLearnWithLock(nextID, false, true);
        } catch (e) {
            // onclick 链无人接（同 openWritingFlameTarget 纪律）：SQL/storage 抖动不裸奔
            console.error("swapWritingBook failed", e);
            await siyuan.pushMsg(tomatoI18n.请稍后再试, 2500);
        }
    }

    /** □4④ 本书槽列表（浮条「本书槽」格；progtree □1 树形版）：fetchWritingTreeSlots
     *  全槽（含定稿、嵌套子槽+树序号）→ Menu 行点击直达（同 gotoWritingSlotPage
     *  语义：setActivePoint+开文档，纯导航不计数）。槽名=用户文档标题须转义。
     *  need-0926-06：全槽平铺 → 槽树面板（默认只开第一层/折叠按书记忆/一键收回/
     *  顶部搜索过滤，三处同构构造器 slotTreeMenu.slotTreePanelItem） */
    async openWritingSlotList(ev: { clientX: number; clientY: number }, bookID: string, currentDocID?: string) {
        const pieces = await fetchWritingPieces(bookID);
        if (pieces.length === 0) {
            await siyuan.pushMsg(tomatoI18n.本书还没有槽, 2500);
            return;
        }
        const slots = await fetchWritingTreeSlots(bookID);
        const doneSet = new Set(pieces.filter(p => p.done).map(p => p.docID));
        const menu = new Menu("progWritingSlotList");
        menu.addItem({ label: `<span style="font-weight:600">${escapeHtml(tomatoI18n.本书N槽M定稿(pieces.length, doneSet.size))}</span>` });
        menu.addSeparator();
        menu.addItem(slotTreePanelItem({
            bookID,
            slots: slots.map(s => ({ point: s.point, docID: s.docID, title: slotNameFromTitle(s.title), depth: s.depth, parentID: s.parentID })),
            showIndex: true,
            rowBadge: s => (doneSet.has(s.docID) ? ` · ${escapeHtml(tomatoI18n.已定稿槽)}` : "")
                + (s.docID === currentDocID ? ` · ${escapeHtml(tomatoI18n.当前槽)}` : ""),
            onPick: s => {
                void (async () => {
                    debugLog("wnav", `slotlist book=${bookID} -> point#${s.point} depth=${s.depth} doc=${s.docID}`, "progressive");
                    await progStorage.setActivePoint(bookID, s.point);
                    events.setDocID(s.docID);
                    await OpenSyFile2(this.plugin, s.docID);
                })();
            },
            closeMenu: () => menu.close(),
        }));
        // 视口边界 clamp（openBatchSlotMenu 同款——内核 Menu.open 无边界处理；浮条常驻屏底 y 大，槽多书面板高会溢出裁切）
        const estH = Math.min(Math.max(160, slots.length * 28 + 76), Math.round(innerHeight * 0.7));
        const sx = Math.min(Math.max(8, ev.clientX > 0 ? ev.clientX : innerWidth / 2), innerWidth - 240);
        const sy = Math.min(Math.max(8, ev.clientY > 0 ? ev.clientY : innerHeight / 2), innerHeight - estH - 8);
        setTimeout(() => menu.open({ x: sx, y: sy }), 0);
    }

    /** ⏸/⚠ 书的统一处理：闭笔记本=提示开箱恢复（书可能只是暂不可见，绝不清理）；
     * 丢失=confirm 引导清理（只清 books.json 记录+索引文件，prog-data 沉淀物不动） */
    private async handleUnreadableBook(bookID: string, st: BookStatusInfo) {
        if (st.status === "closed") {
            await siyuan.pushMsg(tomatoI18n.书在已关闭的笔记本中(st.name));
            return;
        }
        await siyuan.pushMsg(tomatoI18n.书原文档已不存在(st.name, st.fsUnavailable));
        // 无文件层兜底的前端（移动端/浏览器）误判概率高且无法二次确认，不提供清理出口
        if (st.fsUnavailable) return;
        const id = bookID || ([...(await loadBookStatuses())].find(([, s]) => s.status === "lost")?.[0] ?? "");
        if (!id) return;
        confirm("⚠️", tomatoI18n.清理该书渐进记录确认(st.name), async () => {
            await progStorage.removeIndex(id);
            invalidateBookStatusCache();
            notifyFleetChanged();
            await siyuan.pushMsg(tomatoI18n.已清理该书记录);
        });
    }

    private async startToLearn(bookID = "", isRand = false, noCount = false) {
        let noteID = "";
        // □2 手动书进轮转：无参调用=滚筒轮转路径（手动书落点分叉用）；带 bookID=
        // 点击路径（书卡/管理页/浮条 ▶，保持 manualbook □3 直达最早摘抄）
        const fromRoller = !bookID;
        if (!bookID) {
            // 滚筒出片：order 中 lastServed 之后第一个可读书（跳过忽略/归档/读完），出片即轮转
            bookID = await rollerNextBook();
        if (!bookID) {
            // 出不了片：真空书架 vs 有书但全被 ⏸/⚠ 挡住（全跳光给对症提示，不再误报「没添加文档」）
            const statuses = await loadBookStatuses();
            const blocked = [...statuses.values()].find(s => s.status !== "ok");
            // 边界②（progfeatpool 件2 B 口径）：0 摘抄「先摘一次」引导只管「活跃手动书
            // 全部无未锤摘抄」（0 摘抄或全锤）——收紧自旧条件「存在活跃手动书」：B 口径后
            // 手动书还可能因当日达量被剔（hasUnreadMaterial=true 却没轮上），那种情形归
            // 下面的全满额提示接手，不再误报「先摘一次」；判定芯=manualFirstExcerptGuide
            const manualIDs = Object.entries(progStorage.booksInfos())
                .filter(([, i]) => i?.manualMode && !i.ignored && !i.archived).map(([id]) => id);
            const manualUnread: Record<string, boolean> = {};
            for (const id of manualIDs) manualUnread[id] = await hasUnreadMaterial(id);
            if (blocked) {
                await this.handleUnreadableBook("", blocked);
            } else if (manualFirstExcerptGuide(manualIDs, manualUnread)) {
                // □2 后手动书有未锤摘抄即在册可读——能落到这=所有手动书都 0 摘抄
                // （或全锤），给「先摘一次」对症指引，不再误报「您还没添加任何文档」
                await siyuan.pushMsg(tomatoI18n.手动书摘抄一次后进入轮转);
            } else if (activeFullIDs(await rollerTodaysFullIDs(), progStorage.booksInfos()).size > 0) {
                // rollerquota □1：达量书已在选书口剔除——能落到这且活跃达量集非空=有
                // ok 书但全因「今日已达量」被剔，给全满额对症提示（排写作书分支前：达量
                // 是当天阅读状态，比「只剩写作书」的长期指引更贴合刚点的轮转动作）。
                // activeFullIDs 过滤归档/忽略/已删书的当日 b 残留（review P1-1：读满后
                // 当天归档的书不该触发「明天再来」，吞掉空书架引导）。B 口径（件2）后
                // 达量集含手动书（按当日轮到次数计），文案口径随新键说明
                await siyuan.pushMsg(tomatoI18n.今日轮转书已全部读满含手动书);
            } else if (Object.values(progStorage.booksInfos()).some(i => i?.writing && !i.ignored && !i.archived)) {
                // 火苗分家（bear 2026-09-15）：写作书整体退出阅读滚筒——只剩写作书时
                // 给「去写作火苗」对症指引，不再误报「您还没添加任何文档」
                await siyuan.pushMsg(tomatoI18n.写作书不进阅读轮转);
            } else {
                siyuan.pushMsg(tomatoI18n.您还没添加任何文档);
            }
            return;
        }
        }
        // 书籍状态判定（2026-08-28 设计共识）：⏸ 闭笔记本/⚠ 文档丢失的书不出片——
        // 死书曾是「点了没反应」的根因（toast 一闪而过、无窗口打开）
        const statuses = await loadBookStatuses();
        let st = statuses.get(bookID);
        if (!st) {
            // □10 progfix0922：statuses miss（刚注册窗口撞 30s 状态缓存——map 建自
            // 旧 booksInfos 快照，未含新书），旧码在下方「还未分片」分支裸读 st.name
            // 崩 TypeError（run1 e2e 实锤）。就绪通道=force 跳缓存重判一次：内存
            // booksInfos 已含新书，重判即入 map（新书保护期判 ok）；仍 miss（盘上
            // books.json 半注册等边缘）按活书放行——与「宁可信其活」口径一致，
            // 提示名字走下方兜底链，不拦阅读
            st = (await loadBookStatuses(true)).get(bookID);
        }
        if (st && st.status !== "ok") {
            await this.handleUnreadableBook(bookID, st);
            return;
        }
        const bookInfo = await progStorage.booksInfo(bookID);
        // 手动分片书：无自动片，统一拦截（Dock 书卡/管理页/浮条 ▶ 点击入口）。manualbook
        //  □3：片=摘抄，点击直达最早一篇摘抄（鸟 09-08 17:41：跳最早与自动书从第一片
        //  推进语义统一）；0 片回落原行为（开原书+「请直接摘抄」引导）。□2（fbfeat，
        //  鸟 09-15）滚筒路径也选中手动书了：轮到=回原书阅读点续读（与自动书「跳最新
        //  阅读的那片」同语义），与点击路径分叉（见 openManualBookForRotation）
        if (bookInfo.manualMode) {
            if (fromRoller) {
                await this.openManualBookForRotation(bookID);
                // 轮到=今日阅读+1（无 point 锚；与写作书素材分派同权计入 quota 池）
                if (!noCount) await this.markReadSafe(bookID);
                return;
            }
            const tree = await queryDigestTree(bookID);
            if (tree.flat.length > 0) {
                // flat 经 byCtimeDesc 全局降序（digestUtils queryDigestTree 尾部 flat.sort），
                // 末位即全局 ctime 最早；DigestAllDialog 同源此序
                const earliest = tree.flat.at(-1)!;
                await OpenSyFile2(this.plugin, earliest.id);
                return;
            }
            await siyuan.pushMsg(tomatoI18n.手动分片书请直接摘抄);
            await this.openOriginBook(bookID);
            return;
        }
        // 写作书调度（素材优先、清空转槽；期A 素材并行共识 material-parallel-design）
        // ——火苗分家（bear 2026-09-15 拍板）：本分支只在指定书路径执行（写作火苗/
        //   换书/书卡导航），滚筒路径经 roller 写作书整体排除已不可达；两侧内容仍进
        //   同一条自建间隔重复曲线（入口分家、曲线不分家）。素材推过即打 🔨 锤
        //   （ctime 锤前缀=手动书完成态同款格式），素材对标分片计数同权（鸟 09-08
        //   模型）；池清空→activePoint 槽（期2 原行为）；两者皆空（0 槽纯收集书空池/
        //   全定稿）=终态提示（开书给建槽/摘抄现场）。计数走 w 分池（火苗分家：写作
        //   活动退出阅读 quota——欠债口径见 markWriteSafe）。索引恒空不走 createPiece 链
        if (bookInfo.writing) {
            const flat = (await queryDigestTree(bookID)).flat;
            const pieces = await fetchWritingPieces(bookID);
            const dispatch = pickWritingDispatch(flat, pieces, bookInfo.activePoint);
            if (!dispatch) {
                // 终态分态（review P2-5）：0 槽纯收集书池空=先摘素材；有槽全定稿=从槽开始
                await siyuan.pushMsg(
                    pieces.length === 0 ? tomatoI18n.纯收集书还没有素材 : tomatoI18n.写作书请从槽位开始, 2500);
                await this.openOriginBook(bookID);
                return;
            }
            if (dispatch.kind === "material") {
                // ctime 节点值=「bookID#ct」整串（queryDigestTree 原样剥 🔨 前缀），锤=前插 🔨#
                // 即得 🔨#bookID#ct（doneCtime 循环自洽；单测用例同形态锁行为）。
                // 锤后复核：setBlockAttrs 端点 data 恒 null（返回值不可判成败——首版判 null
                // 100% 误判触发重试环，09-09 e2e 实锤），改读 IAL 验真；文档已被删=复核不中
                // → false 交 WithLock 重试环重跑分派（已删素材自然消失改推下条），防死开+幻计数
                const hammer = `🔨#${dispatch.ctime}`;
                await siyuan.setBlockAttrs(dispatch.id, { [PDIGEST_CTIME]: hammer } as any);
                const attrsAfter = (await siyuan.getBlockAttrs(dispatch.id)) ?? {};
                const after = attrsAfter[PDIGEST_CTIME] ?? "";
                if (after !== hammer) {
                    debugLog("wdispatch", `hammer miss doc=${dispatch.id} after=${after}`, "progressive");
                    return false;
                }
                // □2 锤后挂曲线（编辑器读完=第 1 见已消耗）：3 天后 ×2 曲线重现，5 轮毕业。
                // 已有键（复习链先建了首推卡 x#0 在弹）不动——卡链自管，此处只是预读；
                // 存量已锤无键（v3.7.0 消费过）不追溯（老数据不动）。键读复用锤复核的
                // attrs（review P2-3：省一次 getBlockAttrs 往返）
                // □5 progfix0922：总闸从 readCurveTakeover 换 pieceAutoCard——素材属分片族
                // 建卡面（接管关着也建），takeover 不再独占；接管开着+新开关关=同停（口径
                // 与巡查 ④ 建卡环一致）
                if (pieceAutoCard.get() && readCurveMaterial.get() && !String(attrsAfter[READCARD_KEY] ?? "")) {
                    const cad = readCurveCadMaterial.get();
                    await buildReadingCard(dispatch.id, plusDays(new Date(), cadenceDays(cad)), cadenceOpts(cad) ?? { mode: "grow", count: 1 });
                }
                debugLog("wdispatch", `material book=${bookID} doc=${dispatch.id} ct=${dispatch.ctime}`, "progressive");
                events.setDocID(dispatch.id);
                await OpenSyFile2(this.plugin, dispatch.id);
                // w 分池（火苗分家）：素材消化=写作侧活动，退出阅读 quota——保持旧
                // 「material 恒计数」语义但改记 w（写作火苗「今日已写」+1，阅读已读不动）
                await this.markWriteSafe(bookID);
                return true;
            }
            await progStorage.setActivePoint(bookID, dispatch.point);
            events.setDocID(dispatch.docID);
            await OpenSyFile2(this.plugin, dispatch.docID);
            // w 分池（火苗分家）：写作书开槽退出阅读 quota 改记 w。noCount=导航入口
            // （写作火苗「点击回到写作现场」/写作换书）——回现场非「写了一片」，跳过
            // 计数；point=槽锚防同日重复点书卡刷「今日已写」（review P1-1）
            if (!noCount) await this.markWriteSafe(bookID, dispatch.point);
            return true;
        }
        // □1 目录书：出场前校验卷表新鲜度（卷增删/重排→按卷 id 重组索引+point 映射；
        // 一次一发 listDocsByPath 磁盘直查。重组会改 point，须在下面读 point 之前完成；
        // review P0-1：也必须在 loadBookIndexIfNeeded 之前——重组换掉缓存数组，先取的
        // 局部引用持旧序=createPiece 内容与 point 张冠李戴；ensure 内部 deps.loadIndex
        // 自会加载，未重组零额外开销。校验失败不阻断出场（按盘上索引继续，review P2-5）
        if (bookInfo.dirMode) {
            try {
                await ensureVolTableFresh(bookID, volRebuildDeps());
            } catch (e) {
                debugLog("volbook", `ensure failed book=${bookID}: ${e}`, "progressive");
            }
        }
        const bookIndex = await progStorage.loadBookIndexIfNeeded(bookInfo.bookID);
        let point = (await progStorage.booksInfo(bookInfo.bookID)).point;
        if (isRand) point = utils.getRandInt0tox(bookIndex.length); // 随机创建书籍的某个分片，适用于单词集合。
        // □1：updateBookInfoTime 原在此处（startToLearn 每次重试都执行——books.json
        // 写盘风暴+dataChanges 广播）。挪除：成功出片由 fullfilContent 落 time，
        // 失败重试/终态路径不再记活跃时间
        if (bookIndex.length === 0) {
            // 0 片 ≠ 最后一页（旧文案误导）：未分片的书引导去分片。□10：st 可为
            // undefined（statuses miss，见上方 □10 注）——名字三兜底 st →
            // bookInfo.bookName → bookID，不再裸读 st.name 崩 TypeError
            const bookName = st?.name || bookInfo.bookName || bookID;
            await siyuan.pushMsg(tomatoI18n.本书还未分片(bookName));
            confirm("", tomatoI18n.本书还未分片立即重新分片吗(bookName), async () => {
                await this.addProgressiveReadingWithLock(bookID);
            });
            return;
        }
        if (point >= bookIndex.length) {
            // rollerquota □3：完读态死胡同出口——旧「已经是最后一页了」纯 toast 无路可走
            //（用户650189 实历：只能重新加书，丢手动分片与摘抄定位）。confirm 走入口①同款
            // 重置链（resetBookForReread 内含守卫；此处已过 manual/writing 分叉必放行）
            confirm("", tomatoI18n.本书已读完重新阅读吗, () => void this.resetBookForReread(bookID));
            return;
        } else if (point < 0) {
            await siyuan.pushMsg(tomatoI18n.已经是第一页了);
            return;
        }
        // progpush □1 硬闸（滚筒+书卡点击路径的统一闸口）：当日该书已读满档位且
        // point 越过当日锚=开新片 → 拦。重开当前片（读一半回来续读）/next 链放行
        // 后的 leased（point=刚推的锚）天然不中此闸
        // □7 读完宣告回落：断点可能已被「下一片」宣告推过锚（point>锚的来处）——
        // 不回落则宣告后当天点书卡进不了这本书（旧拦停径 return）。回落开当日锚片
        // （最后读的那片）续读，不前进不记账（与旧「重开当前片续读」语义对齐）；
        // 无锚可回落=维持原拦停
        const gate = await this.gateCheck(bookID, point);
        if (gate) {
            const fallback = gateFallbackPoint(point, gate.anchor, bookIndex.length);
            if (fallback === null) {
                await this.gateNotice(bookID);
                return;
            }
            debugLog("floatbar", `gate fallback book=${bookID} point=${point}→anchor#${fallback}`, "progressive");
            point = fallback;
            await this.gateNotice(bookID);
        }
        let openPiece = false;
        noteID = await help.createPiece(bookInfo, bookIndex, point)
        if (noteID) {
            events.setDocID(noteID);
            openPiece = true;
            await OpenSyFile2(this.plugin, noteID)
        } else {
            // □7 空片自愈：片永久不可建（存活块全无内容=空段落占片槽；或全数悬空=
            // 书阅读中途被编辑、索引残留死 ID，2026-09-09 主实例两形态同症状：重试
            // 30 轮烧完弹「内容已失效」，point 卡死书砖住）≠ 索引未就绪——跳点前进
            // （books.json 每轮重读 point，重试循环下一轮自动在新 point 续建）；跳到
            // 索引尾则下一轮走「已经是最后一页」终态。缺行者用内核实时通道判死活：
            // SQL 行缺失在索引追赶窗口≠块已删，checkBlockExist 不吃索引延迟（P1-4）。
            // 判死前置闸=书壳探针（□8，2026-11-11 群反馈 650189 必现）：建索引窗口
            // 内 blocktree 未加载完，实时通道同样查空，判死三前提集体失明——探针
            // 非 ok 不判死，交重试循环等索引追赶（同 point 续建，零漂移）。
            // 随机模式不跳（P1-1）：gotoBlock 会污染顺序断点 + 每轮重掷使跳点无界，
            // 重试=重新摇号已有界。已知边缘（review P2-6 备案）：deleteAndBack 的
            // 目标片恰为空片时跳点向前弹回当前片，net=「返回」no-op——无挂死无数据
            // 损坏，优于修复前的卡死，不为极罕见场景传方向上下文。
            const pBlocks = bookIndex[point] ?? [];
            if (!isRand && pBlocks.length > 0) {
                const rows = await siyuan.getRows(pBlocks, "id,markdown");
                if (!rows.some(r => r.markdown)) {
                    const shellReach = await help.bookReachability(bookInfo.bookID);
                    const missing = pBlocks.filter(id => !rows.some(r => r.id === id));
                    const dead = await Promise.all(missing.map(id =>
                        siyuan.checkBlockExist(id).then(exist => !exist).catch(() => false)));
                    if (pieceUnbuildable(rows, dead, shellReach)) {
                        await siyuan.pushMsg(tomatoI18n.分片无内容已跳过(`[${String(point).padStart(5, "0")}]`));
                        await progStorage.gotoBlock(bookID, point + 1);
                        return "skipped";
                    }
                }
            }
            // 可重试失败：返回 false 交 startToLearnWithLock 重试（□3 review P1：原裸
            // return 使 while 重试循环死代码，索引追赶窗口一次机会都不给；终态提示上抛
            // 由 WithLock 统一弹防 30 连发）
            return false;
        }
        if (openPiece && this.settings.openCardsOnOpenPiece) {
            const landing = cardLanding.get();
            if (landing === "dailynote") {
                // 制卡落点跟随（三档化 2026-09-07）：dailynote 档打开当天日记（createDailyNote
                // 幂等；笔记本解析与制卡侧 FlashBox.doInsertCard 同款）
                const nb = storeNoteBox_selectedNotebook.getOr() || getNotebookFirstOne()?.id;
                if (nb) {
                    const { id: dailyDocID } = await siyuan.createDailyNote(nb);
                    OpenSyFile2(this.plugin, dailyDocID, windowOpenStyle.get() as any);
                }
            } else if (landing !== "cards") {
                // □3 制卡统一归置：新卡落当日 dailycard 文档，「开片同步开卡」跟随打开它
                // （语义保持：边读边看新卡汇合；cards 档才回落旧 cards 夹）。
                // boxID 与制卡侧同款分叉：闪卡专用笔记本优先，回落书所在笔记本
                const boxID = flashcardNotebook.get(a => a || bookInfo.boxID);
                const targetDocID = await getDailyCardDocID(boxID, getDailyPath());
                if (targetDocID) OpenSyFile2(this.plugin, targetDocID, windowOpenStyle.get() as any); // #28：建档失败返空不跟开（提示已发）
            } else {
                let hpath = "";
                let docID: string;
                if (this.settings.cardUnderPiece) {
                    hpath = await help.getHPathByDocID(noteID, "cards");
                    docID = noteID;
                } else {
                    hpath = await help.getHPathByDocID(bookID, "cards");
                    docID = bookID;
                }
                if (hpath && docID) {
                    const targetDocID = await help.getCardsDoc(docID, bookInfo.boxID, hpath);
                    if (targetDocID) OpenSyFile2(this.plugin, targetDocID, windowOpenStyle.get() as any); // #28：建档索引窗返空不跟开
                }
            }
        }
        // □1 P2-2：成功出片记活跃时间（新书复用/滚筒命中已存在片时 createPiece 早退
        // 不进 fullfilContent，books.json time 断刷会丢 bookStatus 的 2min 新书保护期）。
        // 成功点单次写：重试失败轮不触发，无风暴回归
        await progStorage.updateBookInfoTime(bookID);
        return true;
    }

    async htmlBlockReadNextPeice(bookID: string, noteID: string, cbType: HtmlCBType, point: number): Promise<void> {
        await this.withProgLock(constants.HtmlBlockReadNextPeiceLock, async () => {
            await this.htmlBlockReadNextPeiceInLock(bookID, noteID, cbType, point);
            await utils.sleep(constants.IndexTime2Wait);
        });
    }

    private closePeices(bookID: string) {
        const tabs = utils.getOpenedEditors()
        for (const tab of tabs.map(t => t.ial)) {
            if (tab?.["custom-progmark"]?.includes(bookID)) {
                closeTabByTitle([tab], events.docID)
            }
        }
    }

    private async htmlBlockReadNextPeiceInLock(bookID: string, noteID: string, cbType: HtmlCBType, point: number) {
        switch (cbType) {
            case HtmlCBType.previous: {
                await progStorage.gotoBlock(bookID, point - 1);
                const r = await leasedThenSweep(() => this.startToLearnLeased(bookID));
                if (r === "done") {
                    this.closePeices(bookID);
                    showCardAnswer();
                    pressSkip()
                }
                break;
            }
            case HtmlCBType.next: {
                // □7 读完宣告（progfix0922，650189 09-22 15:06）：闸拦改判=断点前进
                // 但不记账不出片。「点了下一片」=当前片已读完的宣告——明天从 point+1
                // 续读（不再重读几行才能点下一片）；没点=断点不动，明天仍从当前片续读
                // （打开了没读完的不被漏）。不 markRead：当日 b/p 不动（账面不超额、锚
                // 不前移——前移会让重开当前片形态恒放行、宣告可无限连发）。判定必须在
                // markRead 前（同 progpush □1 原注释：记账会把锚推到 point+1，事后判=
                // 重开当前片形态恒放行）。幂等：连点同片回调 point 同值，断点已=point+1
                // 再 set 同值（gotoBlock 直写 books.json，ProgressiveStorage.ts gotoBlock）
                if (await this.gateCheck(bookID, point + 1)) {
                    await progStorage.gotoBlock(bookID, point + 1);
                    await this.gateNotice(bookID);
                    break;
                }
                await progStorage.gotoBlock(bookID, point + 1);
                // routemap □1 计数解耦：读到新片即前进——翻页不删片与下片删同权计数
                // （片可留作草稿，point+1 为去重锚判新高的新 point）
                await this.markReadSafe(bookID, point + 1);
                // progpush □2 读即退场：「下一个」=当前片已读凭证，当场摘卡不再
                // 等评分——skip 不消卡的回锅根治位（deleteAndNext 删片文档键随灭
                // 天然退场，无需同款）
                await retirePieceCard(noteID);
                const r = await leasedThenSweep(() => this.startToLearnLeased(bookID));
                if (r === "done") {
                    this.closePeices(bookID);
                    showCardAnswer();
                    pressSkip()
                }
                break;
            }
            // need-0925-01（鸟反馈）：读满档位闸拦停的绕行——手动「建下一片」。只建文档
            // 不打开不跳转、不问闸不记账不出片（上面 next 的满额拦停分支与本钮并存=
            // 「做=」口径，档位维持硬目标、无软闸/确认续读）。建出=预建片性质（同
            // createAllPieces 产物：文档树手动直达不经闸，插件出片链该拦照拦）；明天
            // 轮转认已有片不重复建（createPiece 内 findPieceDoc 命中即复用+文件树
            // 直查兜底，连点幂等）。断点/档位/当日账全不触碰。
            case HtmlCBType.createNext: {
                const info = await progStorage.booksInfo(bookID);
                const bookIndex = await progStorage.loadBookIndexIfNeeded(bookID);
                const target = point + 1;
                if (target > bookIndex.length - 1) {
                    await siyuan.pushMsg(tomatoI18n.已是最后一片, 3000);
                    break;
                }
                const nextID = await help.createPiece(info, bookIndex, target);
                if (nextID) await siyuan.pushMsg(tomatoI18n.已建好下一片, 3000);
                else await siyuan.pushMsg(tomatoI18n.下一片暂未就绪, 3000); // 索引未就绪/空片窗口
                break;
            }
            case HtmlCBType.deleteAndExit:
                confirm("⚠️", "🏃 🗑", async () => {
                    // progfix0922 □2 删片子文档守卫：片下挂了子文档（child 档误锚存量/手拖）
                    // 时 removeDocByID 连坐删整棵子树——拦删提示先处理（守卫 fail-open：
                    // 取向瞬态故障不废删片动作）
                    if (await pieceHasChildDocs(noteID)) {
                        await siyuan.pushMsg(tomatoI18n.片下有子文档不可删, 3000);
                        return;
                    }
                    // 新复习界面上先把当前卡翻过去，翻不过去（卡面开着内嵌编辑器退不出去）就不删
                    const pre = await skipPieceCardBeforeDelete(noteID);
                    if (pre === "blocked") return;
                    // 这条链自己不挪书的位置：删的是当前目标片就先挪过它，不然巡查把这片建回来
                    await leaveTargetPieceBeforeDelete(bookID, point);
                    await siyuan.removeRiffCards([noteID]);
                    siyuan.removeDocByID(noteID);
                    if (pre === "legacy") { // 3.8 及更早的老界面：照原来的顺序，删完再翻页（新界面前面已经翻过了）
                        showCardAnswer();
                        pressSkip()
                    }
                });
                break;
            // delswap □1（650189 鸟反馈）：删本片+滚筒轮转下一本书（deleteAndExit 停在原地
            // 的换书版）。不中满闸——同 deleteAndExit 口径：不出片不记账不在闸面，下一本
            // 书的账由它自己的出片链走。这正是「本书今日满额时也可用」的要点：满额时
            // 「下一片」被 progpush □1 硬闸拦停，本动作给「不保留已读片」的用户一个出口
            // （片删掉锚无回推目标，次日不会重推这篇无价值分片——前提是删的是当前目标片时先把书的位置挪过它，
            // 不然巡查照位置把这片建回来，见 leaveTargetPieceBeforeDelete）。换书段照抄 nextBook 链。
            case HtmlCBType.deleteAndSwap:
                confirm("⚠️", tomatoI18n.删片换书确认, async () => {
                    // □2 子文档守卫（同 deleteAndExit）
                    if (await pieceHasChildDocs(noteID)) {
                        await siyuan.pushMsg(tomatoI18n.片下有子文档不可删, 3000);
                        return;
                    }
                    // 新复习界面上先把当前卡翻过去，翻不过去就不删（同 deleteAndExit）
                    const pre = await skipPieceCardBeforeDelete(noteID);
                    if (pre === "blocked") return;
                    // 同 deleteAndExit：删的是当前目标片就先把书的位置挪过它（换到别的书了，这本书的位置也不能指着一片已删的）
                    await leaveTargetPieceBeforeDelete(bookID, point);
                    await siyuan.removeRiffCards([noteID]);
                    siyuan.removeDocByID(noteID);
                    const r = await leasedThenSweep(() => this.startToLearnLeased());
                    if (r === "done" && pre === "legacy") { // 3.8 及更早的老界面：删完再翻页（新界面前面已经翻过了）
                        showCardAnswer();
                        pressSkip()
                    }
                });
                break;
            case HtmlCBType.deleteAndBack:
                confirm("⚠️", tomatoI18n.删除并返回, async () => {
                    // □2 子文档守卫（同 deleteAndExit）
                    if (await pieceHasChildDocs(noteID)) {
                        await siyuan.pushMsg(tomatoI18n.片下有子文档不可删, 3000);
                        return;
                    }
                    const pre = await skipPieceCardBeforeDelete(noteID);
                    if (pre === "blocked") return;
                    await siyuan.removeRiffCards([noteID]);
                    // 回上一片本来就把书的位置挪开了。只有「第一片就是当前目标片」没有上一片可回（gotoBlock 负数不动）：
                    // 留在原位的话下面出片出的还是这片、删完巡查再把它建回来——往前挪到下一片
                    const wentForward = point <= 0 && await leaveTargetPieceBeforeDelete(bookID, point);
                    if (!wentForward) await progStorage.gotoBlock(bookID, point - 1);
                    const r = await leasedThenSweep(() => this.startToLearnLeased(bookID));
                    siyuan.removeDocByID(noteID);
                    if (r === "done") {
                        this.closePeices(bookID);
                        if (pre === "legacy") { // 3.8 及更早的老界面：删完再翻页（新界面前面已经翻过了）
                            showCardAnswer();
                            pressSkip()
                        }
                    }
                });
                break;
            case HtmlCBType.deleteAndNext: {
                // progpush □1 硬闸：满了完整拦停（不删片/不前进/不记账/不出片）——
                // 想删当前片走「删除并退出」（deleteAndExit 不出片不在闸面）
                if (await this.gateCheck(bookID, point + 1)) {
                    await this.gateNotice(bookID);
                    break;
                }
                // □2 子文档守卫（同 deleteAndExit；本路径无 confirm，拦停即不动锚不删片）
                if (await pieceHasChildDocs(noteID)) {
                    await siyuan.pushMsg(tomatoI18n.片下有子文档不可删, 3000);
                    break;
                }
                // 新复习界面上先把当前卡翻过去，翻不过去就不删（同 deleteAndExit）
                const pre = await skipPieceCardBeforeDelete(noteID);
                if (pre === "blocked") break;
                // v5「读完即删」：分片是一次性餐具（原文档还在、误删可重分片），主循环高频动作不再 confirm
                await siyuan.removeRiffCards([noteID]);
                await progStorage.gotoBlock(bookID, point + 1);
                // routemap □1：已读=读到新片那一刻（翻页/删片同权；锚防回看后再删重复计）
                await this.markReadSafe(bookID, point + 1);
                const r = await leasedThenSweep(() => this.startToLearnLeased(bookID));
                siyuan.removeDocByID(noteID);
                if (r === "done") {
                    this.closePeices(bookID);
                    if (pre === "legacy") { // 3.8 及更早的老界面：删完再翻页（新界面前面已经翻过了）
                        showCardAnswer();
                        pressSkip()
                    }
                }
                break;
            }
            case HtmlCBType.nextBook: {
                const r = await leasedThenSweep(() => this.startToLearnLeased());
                if (r === "done") {
                    showCardAnswer();
                    pressSkip()
                }
                break;
            }
            case HtmlCBType.quit: {
                const t = await OpenSyFile2(this.plugin, noteID);
                await utils.sleep(200);
                t?.close();
                showCardAnswer();
                pressSkip()
                break;
            }
            case HtmlCBType.ignoreBook:
                await progStorage.setIgnoreBook(bookID);
                break;
            case HtmlCBType.cleanOriginText:
                await help.cleanNote(noteID);
                break;
            case HtmlCBType.openFlashcardTab:
                // v5：附属卡 deck 目标从原书改为 digest-书名 夹（摘抄产生的卡才是附属卡）
                if (bookID) await this.openBookCards(bookID);
                else openTab({ app: this.plugin.app, card: { type: "all" } });
                break;
            default:
                throw "Invalid HtmlCBType " + cbType;
        }
    }

    /** □22 重插翻新：清空片内全部子块（含手写笔记——refillMenu 的 confirm 已警告）后按
     * 所选断句方式重插原文。与 htmlBlockReadNextPeice 共锁防并发；先验源块存活再清空
     * （同 createPiece 口径），防索引悬空时「清了旧内容却插不进新内容」。 */
    async refillPiece(bookID: string, noteID: string, point: number, stype: AsList | "no" | null): Promise<void> {
        await this.withProgLock(constants.HtmlBlockReadNextPeiceLock, async () => {
            const index = await progStorage.loadBookIndexIfNeeded(bookID);
            const piecePre = index[point - 1] ?? [];
            const rows = await siyuan.getRows(index[point] ?? [], "id,markdown");
            const piece = rows.map(r => r.id);
            if (piece.length === 0) {
                await siyuan.pushMsg(tomatoI18n.该分片内容已失效);
                return;
            }
            // □7 空片前置拦截（P1-3 口径=存活行无一可插）：混合悬空+空片时上面的
            // id 守卫过、幸存块全无 markdown——clearAll 后 fullfilContent 滤空插不
            // 进任何内容，终态=确认过、清空了、片废了（clearAll 不可逆）。fail-closed：
            // SQL markdown 列延迟最多误拦一次可重试，绝不误放行不可逆操作
            if (pieceRowsNoneInsertable(rows)) {
                await siyuan.pushMsg(tomatoI18n.该分片没有可重插的内容);
                return;
            }
            await siyuan.clearAll(noteID);
            try {
                await fullfilContent(point, bookID, piecePre, piece, noteID, stype);
            } catch (e) {
                // clearAll 不可逆（笔记已删），重插中途失败必须让用户知道可重试自愈——
                // 静默的话最终态=确认过、清空了、什么都没插回（reasoning review P1-1）
                console.error("refillPiece fullfilContent failed", e);
                await siyuan.pushMsg(tomatoI18n.重插失败提示, 4000);
                return;
            }
            // revtrace「拆装不算修订」：重插=清空重建，新块 updated=插入时刻会整片
            // 误报「刚改」——推基线到操作后（新块≤基线全无色）+作废 updated 快照缓存
            await progStorage.bumpRevTraceBaseline(noteID);
            invalidateRevTrace(noteID);
            await utils.sleep(constants.IndexTime2Wait);
        });
    }

    /** 摘抄重插（群反馈 2026-10-18 用户650189）：与 refillPiece 同骨架——与
     *  htmlBlockReadNextPeice 共锁防并发、先验源块存活再清空（clearAll 不可逆，防「清了
     *  旧的插不回新的」）；id 来源换成行血缘 custom-progref（不走书索引）。刻意不复用
     *  fullfilContent：它 updateBookInfoTime、按 showLastBlock 拉 piecePre 前块、给片尾插
     *  tail card——三件对摘抄都不该发生；填充复用 splitAndInsert / fastCopyBlock /
     *  removePieceEmptyBlocks 底层件。 */
    async digestRefill(noteID: string, stype: AsList | "no"): Promise<void> {
        await this.withProgLock(constants.HtmlBlockReadNextPeiceLock, async () => {
            // 行收集：getChildBlocks 保文档序，行血缘从 SQL 侧 ial 解析（DOM 先例
            // digestUtils.init 的爬链不取——重插面向数据面，不吃渲染窗口）
            const children = await siyuan.getChildBlocks(noteID);
            const rows = await siyuan.getRows((children ?? []).map(c => c.id), "ial");
            const progrefs = collectDigestProgrefs(rows);
            if (progrefs.length === 0) {
                await siyuan.pushMsg(tomatoI18n.该摘抄没有可重插的内容);
                return;
            }
            // 源块验活拿 markdown：已删块 getRows 不返回；全灭（悬空/空内容）中止
            const sourceRows = await siyuan.getRows(progrefs, "id,markdown,type");
            const plan = planDigestRefill(rows, sourceRows);
            if (!plan.ok) {
                await siyuan.pushMsg(tomatoI18n.该摘抄没有可重插的内容);
                return;
            }
            // 断句 bookID：ctime 源书且仍注册才传（booksInfo 对未注册 id 会落鬼书记录+toast
            // ——ProgressiveStorage.ts:249 起）；书已删/非书札记传空串，booksInfo("")={}
            // 零副作用，仅少 addIndex2paragraph 的 [N] 前缀
            const docAttrs = await siyuan.getBlockAttrs(noteID);
            const ctimeBook = parseBookIDFromCtime(docAttrs?.[PDIGEST_CTIME] ?? "");
            const bookID = ctimeBook && progStorage.isRegisteredBook(ctimeBook) ? ctimeBook : "";
            await siyuan.clearAll(noteID);
            try {
                let splited = false;
                if (stype !== "no") {
                    // p/t/i 走断句（内含 Pro 门禁：未激活 pushMsg 后 return false 回落整块复制）
                    splited = await help.splitAndInsert(bookID, noteID, stype, plan.ids);
                }
                if (!splited) {
                    // 整块复制：attrs 全新两键（无 id/updated 可继承=清空语义）、progref=源块
                    // id（fastCopyBlock 内写）、origin-text=1；idx 不传=不落分片式段落序号装饰。
                    // IAL 有损面（评审记）：不 parseIAL 源块 ial——源块其余 custom 属性与摘抄行
                    // 原有 custom-in-book-index（helper.findBack/findForward 序号重切回退链输入）
                    // 一并不落；源块是书原文无渐进键、摘抄行已被 clearAll，影响仅限该回退链
                    const rowMap = new Map(sourceRows.map(r => [r.id, r]));
                    const allContent: string[] = [];
                    for (const id of plan.ids) {
                        const row = rowMap.get(id);
                        const attrs = { "custom-prog-origin-text": "1" } as AttrType;
                        allContent.push(await help.fastCopyBlock(0, {} as BookInfo, id, row?.markdown ?? "", row?.type ?? "p", attrs));
                    }
                    const content = allContent.filter(i => !!i);
                    if (content.length > 0) {
                        await siyuan.insertBlockAsChildOf(content.join("\n\n"), noteID);
                    }
                }
                await removePieceEmptyBlocks(noteID);
            } catch (e) {
                // clearAll 不可逆（笔记已删），重插中途失败必须让用户知道可重试自愈
                //（refillPiece 同款口径）
                console.error("digestRefill failed", e);
                await siyuan.pushMsg(tomatoI18n.重插失败提示, 4000);
                return;
            }
            // revtrace「拆装不算修订」（bumpRevTraceBaseline 契约：重插/就地断句等删旧插新
            // 须调，ProgressiveStorage.ts:549）：摘抄文档在 prog 档范围内（revTrace
            // isProgDocBySignals 含 custom-pdigest-* 锚键），新块 updated=插入时刻会整篇
            // 误报「刚改」——推基线到操作后+作废 updated 快照缓存；未 enroll 文档 bump 自动 no-op
            await progStorage.bumpRevTraceBaseline(noteID);
            invalidateRevTrace(noteID);
            await utils.sleep(constants.IndexTime2Wait);
        });
    }

    /** 出片硬闸判定（progpush □1：每书每天出片上限=档位值）：只在「开新片」时判
     *  拦（gateBlocked 锚语义）——重开当前片/回看旧片恒放行，拦截≠禁读。手动书
     *  （开原书/摘抄直达）与写作书（素材 materialInterval 自己节奏）不在闸面。
     *  返回 false=放行；拦时带当日锚（□7 回落开锚片用，调用方免二次查询）。
     *  无副作用，提示由 gateNotice 出（拦停点手调） */
    private async gateCheck(bookID: string, nextPoint: number): Promise<false | { anchor: number }> {
        const info = await progStorage.booksInfo(bookID);
        if (!info || info.manualMode || info.writing) return false;
        const { reads, anchor } = await rollerTodayGate(bookID);
        const quota = Number(dailyQuota.get()) || 3;
        if (!gateBlocked(reads, quota, nextPoint, anchor)) return false;
        debugLog("floatbar", `gate block book=${bookID}(${info.bookName}) reads=${reads}/${quota} point=${nextPoint} anchor=${anchor}`, "progressive");
        return { anchor };
    }

    /** 闸拦截提示（□7 口径）：书名+档位+明天续读起点——N=books.json 断点（0 起）+1
     *  的用户口径（与 第N片 同源）。next case 宣告前进后调=按新断点报；未宣告
     *  拦停（deleteAndNext/无锚回落失败）=报当前片（明天从它续读） */
    private async gateNotice(bookID: string) {
        const info = await progStorage.booksInfo(bookID);
        await siyuan.pushMsg(tomatoI18n.今日已满明天从第N片继续(info?.bookName ?? "", Number(dailyQuota.get()) || 3, (info?.point ?? 0) + 1), 3000);
    }

    /** 已读记账；附属动作失败只降级不阻断开片。routemap □1：point=前进后的新 point，
     *  传给 roller 当日去重锚（回看后再前进到旧高度不重复计） */
    private async markReadSafe(bookID: string, point?: number) {
        try {
            await rollerMarkRead(bookID, point);
            invalidateTailToday(); // □2 片尾卡「今日 n/q」胶囊即时刷新（review P1-3：TTL 内恒旧值）
            notifyFleetChanged(); // □6 火苗/面板即时联动（fleet.ts 不 import 本类，单向无环）
        } catch (e) {
            console.error("roller markRead failed", e);
        }
    }

    /** 写作活动记账（火苗分家 2026-09-15 拍板：写作书开槽/素材消化退出阅读 quota
     *  改记 w 分池——阅读欠债/已读不再含写作活动，重度写作用户欠债数字变小=预期；
     *  写作火苗「今日已写」数据源；纯写作日不背阅读债=review P0 修）。附属动作同
     *  markReadSafe 只降级不阻断；point=槽锚（同日同槽不重复计，review P1-1） */
    private async markWriteSafe(bookID: string, point?: number) {
        try {
            await rollerMarkWrite(bookID, point);
            invalidateTailToday();
            notifyFleetChanged();
        } catch (e) {
            console.error("roller markWrite failed", e);
        }
    }

    // ============ v5 □5 浮条三态动作（docs/prog-v5-floatbar-design.md §3） ============

    /** digest-书名 夹「查不建」：附属卡/摘抄汇总入口没摘过书时不建空夹 */
    private async findDigestDir(bookID: string): Promise<string> {
        return findDocByIal(getDocIalDigestDir(bookID));
    }

    /** 附属卡（三态公共组）：doc deck 挂 digest-书名 夹。bookcards □2 起为清单浮层
     *  的兜底快道（整夹一键复习钮）——原直开行为平移于此。
     *  思源 3.9.0（新机制 v2-active）：openTab 的 card 写 type:"doc" 变成「只复习这一篇」（升级前是按文档子树取卡），
     *  摘抄都放在夹下面的各篇摘抄文档里、夹这一篇自己没有卡，这么开会带不出附属卡。改成 type:"all" 加一个查询式：
     *  先圈出整夹的卡再开会话。查询式是整包 {version: 1, root: 条件}，条件节点用接口层的 buildDocQuery（它只回条件，
     *  path contains "/夹文档ID"）——光传条件节点内核不认，开会话报 unsupported flashcard query version。type 必须写 "all"
     *  （内核只在 all 时原样用传进去的 query）、值里写完整的夹文档 ID。标题带上书名——开出来的页签范围字样是整库的样子，靠它认。
     *  3.8 及更早、3.9.0 上迁移没到 Active 的：openTab 不认 query（type 写 all 会开成整库），照旧 type:"doc" */
    async openBookCards(bookID: string) {
        const dirID = await this.findDigestDir(bookID);
        if (!dirID) {
            await siyuan.pushMsg(tomatoI18n.本书还没有摘抄);
            return;
        }
        const bookName = progStorage.peekBookInfo(bookID)?.bookName ?? "";
        await withV2(
            async () => openBookCardsTab(this.plugin.app, { type: "all", title: bookName, query: { version: 1, root: buildDocQuery(dirID, true) } }),
            async () => { openTab({ app: this.plugin.app, card: { type: "doc", id: dirID } }); },
        );
    }

    /** bookcards □2：单篇摘抄复习（清单行点击）——openTab card doc 换 id 即单篇，
     *  与整夹同通道（官方 tree 复习按文档子树，单篇子树=它自己的卡） */
    openDocReview(docID: string) {
        openTab({ app: this.plugin.app, card: { type: "doc", id: docID } });
    }

    /** □8 知识地图：桥 index 插件类的 Dialog 挂法（浮条 prog 通道；reviewMenu
     *  getProgressivePluginInstance as any 同款桥惯例——Progressive 类不反向依赖视图层） */
    openBookMapDialog(bookID: string) {
        (this.plugin as any).openBookMapDialog?.(bookID);
    }

    /** 摘抄汇总（书态/摘抄态）：打开 digest-书名 夹 */
    async openDigestSummary(bookID: string) {
        const dirID = await this.findDigestDir(bookID);
        if (!dirID) {
            // matflow □2（评审 P1-3）：写作书语境该域叫素材——空池是新写作书常态，
            // 「还没有摘抄」会把用户引去找不到的「摘抄」入口（判定同 isMaterialDoc 款）
            await siyuan.pushMsg(progStorage.peekBookInfo(bookID)?.writing
                ? tomatoI18n.本书还没有素材 : tomatoI18n.本书还没有摘抄);
            return;
        }
        await OpenSyFile2(this.plugin, dirID);
    }

    /** 归档（书态 ghost，confirm）：原书退出一切推送，摘抄永久留存 */
    async archiveBookWithConfirm(bookID: string) {
        const name = await progStorage.bookName(bookID);
        // matflow □2（评审 P2-3）：写作书语境 confirm 措辞跟 tip 归档写作书（素材与槽
        // 永久留存——「原书/摘抄」在写作语境下指错对象）
        const tmpl = progStorage.peekBookInfo(bookID)?.writing
            ? tomatoI18n.归档写作书确认 : tomatoI18n.归档本书确认;
        confirm("📦", tmpl.replace("{name}", name ?? bookID), async () => {
            await rollerArchiveBook(bookID);
            await siyuan.pushMsg(tomatoI18n.已归档本书);
            // confirm 落定后即时通知（□5 review P1-1：原本只靠 30s 刷新兜底，归档最后一本
            // 写作书后写作火苗残留旧书 ≤30s，期间点击静默无反应）
            notifyFleetChanged();
        });
    }

    /** 回原书（片态=打开原书；摘抄态传 focusBlockID 定位原文块）。focusBlockID 悬空
     *  兜底（□1 review P2-3）：片态目录大纲有 5min TTL 缓存，窗口内书被编辑删了标题，
     *  点旧行回落整书打开，不给 openTab 喂悬空 id 静默无反应。 */
    async openOriginBook(bookID: string, focusBlockID?: string) {
        let target = focusBlockID || bookID;
        if (focusBlockID && focusBlockID !== bookID
            && !(await siyuan.checkBlockExist(focusBlockID))) {
            target = bookID;
        }
        await OpenSyFile2(this.plugin, target);
    }

    /** □2 手动书滚筒落点（鸟 09-15「回原书的阅读点，同自动切片的逻辑统一」）三级
     *  兜底：①READAT 阅读点（番茄阅读点，一书一点——用户显式「读到这」，gotoBookmark
     *  同解析口径）→ ②最新摘抄源锚（digestAddReadingpoint 默认关→阅读点常缺，最新
     *  摘抄位=最近阅读位近似）→ ③原书顶部。openOriginBook 自带悬空锚兜底；一级
     *  查询异常整链落 ③ 不静默死。 */
    private async openManualBookForRotation(bookID: string) {
        try {
            const rpBlock = await readPointBlockOfDoc(bookID);
            if (rpBlock) {
                debugLog("manualrot", `serve book=${bookID} land=rp block=${rpBlock}`, "progressive");
                await this.openOriginBook(bookID, rpBlock);
                return;
            }
            const anchor = await latestDigestAnchorOfBook(bookID);
            debugLog("manualrot", `serve book=${bookID} land=${anchor ? "anchor" : "top"} block=${anchor || "-"}`, "progressive");
            await this.openOriginBook(bookID, anchor || undefined);
        } catch (e) {
            debugLog("manualrot", `serve fail book=${bookID}: ${e}`, "progressive");
            await this.openOriginBook(bookID);
        }
    }

    /**
     * 片态浮条「回原书」（2026-08-31 升级，原=仅打开原书文档）：按文档序取片内首个带
     * custom-progref 的块定位跳原文位置——⌥⇧W 回程同款块级体验且免选块；旧片无 progref
     * /查询落空回落打开原书文档本身。走 getChildBlocks 真文档序逐块 IAL 直读（09-19 修：
     * attributes 表无可排的文档序列——blocks.sort 是类型常量，旧 order by b.sort 实取
     * 片内任意句；新通道零索引延迟）。「显示上一分片最后块」的片首 previous 副本带
     * progref（copyBlock 对 mark 块统一打标）——按属性跳过，恒落本片开头。
     */
    async returnToOriginFromPiece(noteID: string, bookID: string) {
        let refID = "";
        try {
            for (const kid of await siyuan.getChildBlocks(noteID)) {
                const attrs = await siyuan.getBlockAttrs(kid.id);
                if (attrs?.[PROG_PIECE_PREVIOUS]) continue;
                refID = (attrs?.[RefIDKey] ?? "").trim();
                if (refID) break;
            }
        } catch { /* 查询异常回落打开原书 */ }
        await this.openOriginBook(bookID, refID);
    }

    /**
     * □16 摘抄态回原书智能链（形态一：单动作不加新按钮）：块级 progref → 片/任意文档
     * parent → 片序号键重切同片（静默重建+toast，confirm 反而打断心流）→ 兜底跳书。
     * 决策逻辑纯函数在 originTrace.resolveOriginTarget（有单测）。
     * 无选中兜底（650189 09-19）：选中空时按文档序取首个带 progref 的内容块定位书原文
     * 块——裸点路径胶囊/回分片钮从「只开片文档」升级为落原文位置。文档序走 getChildBlocks
     * 真序（review P1 实证：attributes 表无可排的文档序——摘抄建档=createDocWithMd 同秒
     * 整建、块 id 后缀随机，order by block_id 实取段内随机句）+逐块 IAL 直读零索引延迟
     * （刚建档立点胶囊不受 attributes 索引窗影响）。getDigestMd 各来源态均写 progref，
     * 兜底命中面覆盖札记/直摘/再摘抄（再摘抄 progref 继承父档直指书原文块=跳过父摘抄直达
     * 书，「回原文」语义一致）；零命中（手动删标/极老档）链路照旧。
     */
    async openOriginFromDigest(digestDocID: string, selectedIDs: string[]) {
        let refID = "";
        for (const id of selectedIDs) {
            const attrs = await siyuan.getBlockAttrs(id);
            refID = attrs?.[RefIDKey] ?? "";
            if (refID) break;
        }
        if (!refID && selectedIDs.length === 0) {
            try {
                for (const kid of await siyuan.getChildBlocks(digestDocID)) {
                    refID = ((await siyuan.getBlockAttrs(kid.id))?.[RefIDKey] ?? "").trim();
                    if (refID) break; // 命中即停：摘抄内容块绝大多数带 progref，平均 1~2 次
                }
            } catch { /* 查询异常链路照旧（refID 空落片） */ }
        }
        const docAttrs = await siyuan.getBlockAttrs(digestDocID);
        const refExists = refID ? await siyuan.checkBlockExist(refID) : false;
        const parentID = docAttrs?.[PDIGEST_PARENT_ID] ?? "";
        const parentExists = parentID ? await siyuan.checkBlockExist(parentID) : false;
        const parentIsPiece = parentExists && !!((await siyuan.getBlockAttrs(parentID))?.[MarkKey]);
        const target = resolveOriginTarget({
            refID, refExists, parentID, parentExists, parentIsPiece,
            pieceIdx: docAttrs?.[PIECE_IDX_KEY] ?? "",
            bookID: parseBookIDFromCtime(docAttrs?.[PDIGEST_CTIME] ?? ""),
        });
        if (target.action === "rebuild") {
            // 只读取档（□11）：书可能已删/记录已清，booksInfo() 的自增注册会造死书键
            // 且 time=now 骗过 bookStatus 新书保护期；createPiece 只消费 bookID，缺档给默认壳
            const info = progStorage.peekBookInfo(target.bookID)
                ?? { ...ProgressiveStorage.defaultBookInfo(), bookID: target.bookID };
            const index = await progStorage.loadBookIndexIfNeeded(target.bookID);
            const noteID = await help.createPiece(info, index, target.point);
            if (noteID) {
                await siyuan.pushMsg(tomatoI18n.分片已重建);
                await OpenSyFile2(this.plugin, noteID);
                return;
            }
            // 重建失败（书删了/索引空）落兜底跳书
            await OpenSyFile2(this.plugin, target.bookID);
            return;
        }
        if (target.action !== "none") {
            // 去向反馈（progpolish □2）：一级命中书内原文块时用户感知「一点就回原书」预期落空，
            // 四态 toast 只报实际去向，不动四级链判定本身
            const tip = target.action === "ref" ? tomatoI18n.已定位到原文块
                : target.action === "piece" ? tomatoI18n.已回到分片
                : target.action === "book" ? tomatoI18n.已回到原书
                : tomatoI18n.已回到发起文档;
            await siyuan.pushMsg(tip);
            await OpenSyFile2(this.plugin, target.id);
        }
    }

    /** recite 安装检测（app.plugins，送仿写按钮显隐；□6 Dock 导流图标复用） */
    isReciteInstalled(): boolean {
        return (this.plugin?.app as any)?.plugins?.some((p: any) => p?.name === "sy-recite-plugin") ?? false;
    }

    /** □11 浮层族通用跳转：文档/块 ID → OpenSyFile2（块 ID 会聚焦定位） */
    async jumpTo(id: string) {
        if (id) await OpenSyFile2(this.plugin, id);
    }

    /** □11 原文侧追溯浮层跳片：gotoBlock 置断点 + 出片（与目录浮层 readThisPiece 同链路） */
    async jumpToPiece(bookID: string, point: number) {
        await progStorage.gotoBlock(bookID, point);
        await this.startToLearnWithLock(bookID);
    }

    /**
     * □11 digest 态路径胶囊文案：显示降级后实际可达目标（不显示死链）——
     * parent 存活且是另一个摘抄 → 「书名 / 父摘抄标题」；parent 是片/书发起或已删
     * → 只显书名（书永远在：ctime 含 bookID）。点击行为走 openOriginFromDigest
     * 完整四级链（含块级 progref 优先，胶囊文案不含该层——它随选中实时变）。
     */
    async digestCrumbs(digestDocID: string): Promise<string> {
        const docAttrs = await siyuan.getBlockAttrs(digestDocID);
        if (!docAttrs) return "";
        const bookID = parseBookIDFromCtime(docAttrs[PDIGEST_CTIME] ?? "");
        if (!bookID) return "";
        const bookName = (await siyuan.getBlockAttrs(bookID))?.title ?? bookID;
        const parentID = docAttrs[PDIGEST_PARENT_ID] ?? "";
        if (parentID && parentID !== bookID && await siyuan.checkBlockExist(parentID)) {
            const pAttrs = await siyuan.getBlockAttrs(parentID);
            // 父是另一个摘抄（再摘抄链）才显示父段；父是片/原文发起文档则书名已足够
            if (pAttrs?.[PDIGEST_CTIME]) {
                return `${bookName} / ${pAttrs.title ?? parentID}`;
            }
        }
        return bookName;
    }

    /** 送仿写（摘抄态 primary）：触发 recite 仿写练习开关命令 */
    async sendToRecite() {
        const recite = (this.plugin?.app as any)?.plugins?.find((p: any) => p?.name === "sy-recite-plugin");
        const cmd = recite?.commands?.find((c: any) => c.langKey === "reciteTogglePractice");
        if (cmd?.callback) {
            await cmd.callback();
        } else {
            await siyuan.pushMsg(tomatoI18n.未找到仿写插件功能);
        }
    }

    /** 定向送仿写（□27 仿写本片副本链路）：对指定文档直接进仿写模式。命令通道
     *  togglePractice 只认最近交互文档无法定向，故走 recite 实例方法 enterPracticeFor；
     *  旧版 recite 无此方法时降级提示（副本已建好仍有整摘价值，文案写明版本过旧而非
     *  未安装——review P2-3） */
    async enterRecitePractice(docID: string) {
        const recite = (this.plugin?.app as any)?.plugins?.find((p: any) => p?.name === "sy-recite-plugin");
        if (typeof recite?.enterPracticeFor === "function") {
            await recite.enterPracticeFor(docID);
        } else {
            await siyuan.pushMsg(tomatoI18n.仿写插件版本过旧);
        }
    }

    async viewAllProgressiveBooks() {
        showDialog((target, dm) => {
            return mount(ShowAllBooksSvelte, {
                target,
                props: {
                    dm,
                }
            });
        }, {
            title: tomatoI18n.管理书目,
            width: events.isMobile ? "90vw" : undefined,
            // min() 自适应：定高 800px 在矮视口裁掉顶栏（✍/♻ 入口不可达，vision P1-2）
            height: events.isMobile ? "180vw" : "min(800px, 92vh)",
        });
    }

    /** 期1 写作书：新建弹窗（书名+落点笔记本+可选大纲+工作流程向导），入口=舰队总览/管理页。
     *  高度随视口自适应（vision P1-2：定高 700px 在矮视口上下裁顶，标题不可见）；
     *  流程卡入驻后 880px 桌面常规一屏，矮视口仍由 92vh 收口+内容滚动兜底 */
    openAddWritingBookDialog() {
        showDialog((target, dm) => {
            return mount(AddWritingBookSvelte, {
                target,
                props: { dm },
            });
        }, {
            title: tomatoI18n.新建写作书,
            width: events.isMobile ? "90vw" : undefined,
            height: events.isMobile ? "180vw" : "min(880px, 92vh)",
        });
    }

    /** 期3 拉式素材选择器：全库摘抄池按源书分组，点击=整条摘抄转实尾插进当前片 */
    openMaterialPicker(pieceDocID: string, bookID: string) {
        showDialog((target, dm) => {
            return mount(MaterialPickerSvelte, {
                target,
                props: { dm, pieceDocID, bookID },
            });
        }, {
            title: tomatoI18n.插入素材,
            width: events.isMobile ? "90vw" : undefined,
            height: events.isMobile ? "180vw" : "min(700px, 88vh)",
        });
    }

    /** matfeed □2 管理素材池直开通道（manage 态挂载单一事实源）：浮条平铺区格/槽片
     *  右键/OriginDigestPopover 底部旧入口三面共用。原浮条内联版（openDigestAllDialog
     *  的 manage 支路）随本通道收编退役。onSend 链=期D 原样（listWritingSlotTargets
     *  空目标 toast + 锚下方弹批量槽菜单）。bookID 开菜单前由调用方捕获（切页签漂移
     *  防护同 openSlotMenuForDigest 的 P1-2 纪律） */
    openManagePoolDialog(bookID: string) {
        if (!bookID) return;
        // 守卫：管理池=写作书专属（内含 🔨 批量锤）。今日三入口全写作门控，但浮条
        // manifest 等未来入口若绕过门控，此处兜底防手动书摘抄被锤→书静默退出轮转
        // （fbfeat □2 前提=无消费者给手动书摘抄挂锤，reasoning review P2 落守卫）
        if (!progStorage.peekBookInfo(bookID)?.writing) return;
        showDialog((target, dm) => {
            return mount(DigestAllDialogSvelte, {
                target,
                props: {
                    dm,
                    bookID,
                    freeDoc: false,
                    manage: true,
                    onJumpDoc: (id: string) => {
                        dm.destroyBy();
                        void this.jumpTo(id);
                    },
                    onSend: async (ids: string[], mode: "copy" | "move", anchor: HTMLElement) => {
                        const targets = await listWritingSlotTargets();
                        if (targets.length === 0) {
                            await siyuan.pushMsg(tomatoI18n.还没有可入槽的写作书, 2500);
                            return null;
                        }
                        const r = anchor.getBoundingClientRect();
                        return await this.openBatchSlotMenu(Math.round(r.left), Math.round(r.bottom + 6), targets, ids, mode);
                    },
                },
            });
        }, {
            title: tomatoI18n.管理素材池,
            width: events.isMobile ? "90vw" : undefined,
            height: events.isMobile ? "180vw" : "min(700px, 90vh)",
        });
    }

    // ============ progfeatpool 件4 批量整理摘抄（入素材池/换籍 UI 化） ============

    /** 批量整理摘抄 Dialog 引用（双开防：先 destroy 旧再开新；build 同步挂载无
     *  await 竞态窗——createProjDialog 的代际 token 在此无窗可守，不引入） */
    private batchPoolDialog: Dialog | null = null;

    /** 件4 批量整理摘抄入口（书卡右键 openBookMenu/浮条子排 batchpool 两入口）：
     *  对该书摘抄清单开选择器（勾选→目标写作书→批量复制入池/换籍→明细回执）。
     *  引擎=writeBook.copyDigestsToPool/moveDigestsToPool 批量壳零改动复用 */
    openBatchPoolDialog(bookID: string) {
        if (!bookID) return;
        this.batchPoolDialog?.destroy();
        this.buildBatchPoolDialog(bookID);
    }

    private buildBatchPoolDialog(bookID: string) {
        const hostId = `prog-batchpool-${Date.now().toString(36)}`;
        // 本代组件走闭包局部引用拆卸：destroyCallback 迟到（内核 Dialog destroy 走
        // setTimeout）也必拆本代组件树；身份守卫只管共享引用防误拆新树（createProjDialog
        // 同款新轨——旧 destroyCallback 身份守卫模式每次重开泄一棵组件树）
        let comp: Record<string, unknown> | null = null;
        const dialog: Dialog = new Dialog({
            title: tomatoI18n.批量整理摘抄,
            content: `<div id="${hostId}"></div>`,
            width: events.isMobile ? "90vw" : "min(700px, 92vw)", // 桌面宽对齐 openManagePoolDialog（showDialog 默认 700）
            // 桌面高度随内容收缩（vision P1：定死 700px 时短清单尾部 ~400px 空白），
            // 封顶滚动由组件层 .prog-digest-batch max-height 承担；移动端 180vw 固定高保留
            height: events.isMobile ? "180vw" : undefined,
            destroyCallback: () => {
                if (comp) {
                    unmount(comp as any);
                    comp = null;
                }
                if (this.batchPoolDialog !== dialog) return; // 迟到回调守卫（Dialog destroy 异步）
                this.batchPoolDialog = null;
            },
        });
        this.batchPoolDialog = dialog;
        const host = dialog.element.querySelector(`#${hostId}`);
        if (!host) return;
        comp = mount(DigestBatchPoolDialogSvelte, {
            target: host as HTMLElement,
            props: {
                bookID,
                onClose: () => dialog.destroy(),
                onRun: (ids: string[], mode: PoolBatchMode, anchor: HTMLElement,
                    onTick: (done: number, total: number) => void) =>
                    this.runBatchPool(ids, mode, anchor, onTick),
            },
        });
    }

    /** 跑批链：写作书清单（轻量直读 booksInfos，不拉槽——目标选择无槽语义）→
     *  一级书菜单选目标 → 引擎串行壳（log 注入=进度解析泵）。返回 null=无写作书/
     *  用户关菜单未选（选择集保持）。只写文档 IAL/moveDocs 不碰 petal=无 petal 写
     *  触发的插件整重载环（进度态在组件内 $state，勿挂 globalThis 跨代） */
    private async runBatchPool(ids: string[], mode: PoolBatchMode, anchor: HTMLElement,
        onTick: (done: number, total: number) => void): Promise<(PoolBatchOutcome & { okIds: string[] }) | null> {
        const infos = progStorage.booksInfos();
        // 过滤同 listWritingSlotTargets（:711 写作+未忽略+未归档+在册），排序同款 lastActive
        const targets = Object.entries(infos)
            .filter(([id, info]) => info.writing && !info.ignored && !info.archived && progStorage.isRegisteredBook(id))
            .map(([id, info]) => ({ bookID: id, name: info.bookName || id, lastActive: info.time ?? 0 }))
            .sort((a, b) => b.lastActive - a.lastActive);
        if (targets.length === 0) {
            await siyuan.pushMsg(tomatoI18n.还没有写作书可入池, 2500);
            return null;
        }
        const targetBookID = await this.pickBatchPoolBook(anchor, targets);
        if (!targetBookID) return null;
        // 引擎逐项 log 行 → UI 进度泵（✓ 行顺带收成功 id 集——引擎回执只有计数，
        // move 剔行要明细；解析契约见 parseEngineProgressLine 注释）
        const okIds: string[] = [];
        const log = (line: string) => {
            const p = parseEngineProgressLine(line);
            if (!p) return;
            onTick(p.done, p.total);
            if (p.okId) okIds.push(p.okId);
        };
        // 引擎两壳返回类型互异（copied/moved）——分支内各自收敛归一回执
        if (mode === "copy") {
            const res = await copyDigestsToPool(targetBookID, ids, copyDigestToPool, log);
            return { total: res.total, ok: res.copied, skipped: res.skipped, failed: res.failed, okIds };
        }
        const res = await moveDigestsToPool(targetBookID, ids, moveDigestToPool, log);
        return { total: res.total, ok: res.moved, skipped: res.skipped, failed: res.failed, okIds };
    }

    /** 目标书一级菜单（openBatchSlotMenu 两级书→槽先例裁短：批量入池无槽语义，书级
     *  一级即终点）。settledByClick 双保险抄先例（closeCB 的 setTimeout 在 click 同步段
     *  之后创建，纯关闭才 settle null）；菜单弹锚=动作条下方（DigestAllDialog onSend
     *  anchor rect 同款） */
    private pickBatchPoolBook(anchor: HTMLElement, targets: { bookID: string; name: string }[]): Promise<string | null> {
        const yielded = yieldFloatbarForMenu();
        let settle: (id: string | null) => void;
        const done = new Promise<string | null>(r => { settle = r; });
        let settledByClick = false;
        const menu = new (Menu as any)("progBatchPoolMenu", () => {
            restoreFloatbarAfterMenu(yielded);
            setTimeout(() => { if (!settledByClick) settle(null); }, 0);
        }, true) as Menu;
        menu.element.classList.add("prog-slot-menu");
        // 视口边界 clamp（openSlotMenuCommon 同款——内核 Menu.open 无边界处理）
        const r = anchor.getBoundingClientRect();
        const estH = Math.min(Math.max(60, targets.length * 28 + 8), Math.round(innerHeight * 0.7));
        const bx = Math.min(Math.max(8, Math.round(r.left)), innerWidth - 220);
        const by = Math.min(Math.max(8, Math.round(r.bottom + 6)), innerHeight - estH - 8);
        for (const t of targets) {
            menu.addItem({
                // label=用户书名，Menu label 走 innerHTML 须转义（openSlotMenuCommon 同款）
                label: escapeHtml(t.name),
                click: () => {
                    settledByClick = true;
                    settle(t.bookID);
                },
            });
        }
        menu.open({ x: bx, y: by });
        return done;
    }

    /** 期4 拆为新片：选中块已在调用前捕获（弹窗聚焦后编辑器选区不可靠） */
    openSplitPieceDialog(pieceDocID: string, bookID: string, blockIDs: string[]) {
        showDialog((target, dm) => {
            return mount(SplitPieceDialogSvelte, {
                target,
                props: { dm, pieceDocID, bookID, blockIDs },
            });
        }, {
            title: tomatoI18n.拆为新片,
            width: events.isMobile ? "90vw" : "460px",
            height: "auto", // 单字段弹窗内容自适应（showDialog 默认 700px 定高会撑出大片空白）
        });
    }

    /** 期D 新建空槽（管理页写作书卡）：槽名小弹窗（SplitPieceDialog 同形态），
     *  appendEmptyPiece 书尾建片；成功 notifyFleetChanged 槽数 +1 即时刷新 */
    openAppendSlotDialog(bookID: string) {
        showDialog((target, dm) => {
            return mount(AppendSlotDialogSvelte, {
                target,
                props: { dm, bookID },
            });
        }, {
            title: tomatoI18n.新建槽,
            width: events.isMobile ? "90vw" : "460px",
            height: "auto",
        });
    }

    /** 期D 池管理批量发送菜单（DigestAllDialog manage 模式「复制入槽/移动入槽」）：
     *  两级书→槽同 openSlotMenuCommon 形态（皮肤/让路共用）。点槽后循环 digestIDs
     *  逐篇执行——单篇失败不阻断（失败计数续跑，源未空的篇目留在池里数据无损）；
     *  汇总 {ok, skipped, failed, movedIds} 交 Dialog（movedIds=move 成功删除源的
     *  篇目，Dialog 按它精准剔除列表行——skipped/failed 篇源还在池里不能剔，
     *  reasoning P1-1）。用户关菜单不点=resolve(null)（Dialog 保持选择集不动）。
     *  Mode 由调用方确认（移动须先 confirm） */
    openBatchSlotMenu(x: number, y: number, targets: WritingSlotTarget[],
        digestIDs: string[], mode: "copy" | "move"): Promise<{ ok: number; skipped: number; failed: number; movedIds: string[] } | null> {
        const yielded = yieldFloatbarForMenu();
        let settle: (s: { ok: number; skipped: number; failed: number; movedIds: string[] } | null) => void;
        const done = new Promise<{ ok: number; skipped: number; failed: number; movedIds: string[] } | null>(r => { settle = r; });
        // closeCB null 结算竞态双保险（reasoning 复核内核 Menu.ts：点项路径=先同步调
        // click 再 menu.remove()，closeCB 的 setTimeout 在 click 同步段之后才创建）。
        // 胜负手不是「closeCB vs click」而是「closeCB 的同步 settle vs click 循环的
        // async 尾」——click 同步段置 settledByClick（早于定时器触发），closeCB 延迟
        // 结算时被标志压住：纯关闭（外点/Esc 无 click）照常 resolve null，点项下
        // summary 不被竞态 null 冻结（循环多 await，纯时序推迟必输——勿据「click 先
        // 于 close」简化掉标志位）
        let settledByClick = false;
        const menu = new (Menu as any)("progBatchSlotMenu", () => {
            restoreFloatbarAfterMenu(yielded);
            setTimeout(() => { if (!settledByClick) settle(null); }, 0);
        }, true) as Menu;
        menu.element.classList.add("prog-slot-menu");
        // 视口边界 clamp（openSlotMenuCommon 同款——vision P1：内核 Menu.open 无边界处理）
        const estH = Math.min(Math.max(160, targets.reduce((s, t) => s + (t.slots.length + 2) * 28, 0)), Math.round(innerHeight * 0.7));
        const bx = Math.min(Math.max(8, x), innerWidth - 220);
        const by = Math.min(Math.max(8, y), innerHeight - estH - 8);
        for (const t of targets) {
            menu.addItem({
                label: escapeHtml(t.name),
                // need-0926-06：全槽平铺 → 槽树面板（与 openSlotMenuCommon/openWritingSlotList
                // 同构，折叠/搜索/记忆/收回共用）；无槽空书 submenu 空序（原同）
                submenu: t.slots.length === 0 ? [] : [slotTreePanelItem({
                    bookID: t.bookID,
                    slots: t.slots,
                    onPick: async s => {
                        // Menu click 自带兜底纪律（openSlotMenuCommon 同款：内核不接 promise）
                        settledByClick = true;
                        try {
                            const summary = { ok: 0, skipped: 0, failed: 0, movedIds: [] as string[] };
                            for (const id of digestIDs) {
                                try {
                                    const n = mode === "copy"
                                        ? await insertDigestIntoPiece(s.docID, t.bookID, id)
                                        : await moveDigestIntoPiece(s.docID, t.bookID, id);
                                    if (n > 0) {
                                        summary.ok++;
                                        if (mode === "move") summary.movedIds.push(id);
                                    } else {
                                        summary.skipped++;
                                    }
                                } catch (e) {
                                    summary.failed++;
                                    console.error("batch slot send failed", id, e);
                                }
                            }
                            settle(summary);
                            await siyuan.pushMsg(tomatoI18n.批量入槽汇总(summary.ok, summary.skipped, summary.failed), 2500);
                            notifyFleetChanged(); // activePoint 可能迁移（markPieceActive）
                        } catch (e) {
                            console.error("batch slot menu failed", e);
                            await siyuan.pushMsg(tomatoI18n.插入素材失败请重试, 2500);
                            settle(null);
                        }
                    },
                    closeMenu: () => menu.close(),
                })],
            });
        }
        menu.open({ x: bx, y: by });
        return done;
    }

    /** □1 入槽菜单统一开口（浮条推式/直送两钮 + 直接入槽命令三入口共用）：两级
     *  书→未定稿槽。①视觉对齐浮条（鸟 09-08 反馈①）：挂 prog-slot-menu 类，样式
     *  在 index.scss（surface/6px/point-shadow，覆盖容器/菜单项/子菜单三处自画背景）；
     *  ②遮挡让路（反馈②）：弹前降层、closeCB 还原（ProgressiveBtn yieldFloatbarForMenu）。
     *  onPicked=入槽动作，返回入块数（toast 口径统一：已入槽/该摘抄无内容块）。
     *  □1 定向喂池：poolItems 传入时逐项排进每本书 submenu 首部（划词直喂「→ 收进
     *  素材池」单项/整篇搬运「移入素材池」+「复制入素材池」双项——progtail □1 从单档
     *  扩为数组）；无槽空书 submenu=池项序列 唯一目标（此前空行）。excludeBookID=
     *  digest 侧源书不列池项（移入=自搬 no-op、复制=同书重复，皆无意义；槽项照常——
     *  同书素材入自己书的槽是正当操作）。池动作 toast 口径=done(书名)，成功后
     *  notifyFleetChanged（池未读数变化，火苗/舰队即时刷新） */
    openSlotMenuCommon(x: number, y: number, targets: WritingSlotTarget[],
        onPicked: (slot: WritingSlotTarget["slots"][number], target: WritingSlotTarget) => Promise<number>,
        poolItems?: {
            label: string;
            icon?: string;
            done: (book: string) => string;
            run: (target: WritingSlotTarget) => Promise<number>;
        }[],
        excludeBookID?: string) {
        const yielded = yieldFloatbarForMenu();
        const menu = new (Menu as any)("progSlotMenu", () => restoreFloatbarAfterMenu(yielded), true) as Menu;
        menu.element.classList.add("prog-slot-menu");
        // progtree □1 vision P1：内核 Menu.open 无视口边界处理——浮条贴底时菜单
        // 底缘贴死视口（槽多即溢出裁切）。y 做上界收缩（菜单高度粗估=槽数×行高+
        // 书头，260 起步封顶 70% 视口），x 右界对称收缩
        const estH = Math.min(Math.max(160, targets.reduce((s, t) => s + (t.slots.length + 2) * 28, 0)), Math.round(innerHeight * 0.7));
        const mx = Math.min(Math.max(8, x), innerWidth - 220);
        const my = Math.min(Math.max(8, y), innerHeight - estH - 8);
        for (const t of targets) {
            // label=用户书名/槽名，Menu label 走 innerHTML 须转义（□12 存量补——
            // openBatchSlotMenu 期D 起已转义，此收口点补齐同款）
            const poolMenu = excludeBookID === t.bookID ? [] : (poolItems ?? []).map(p => ({
                label: escapeHtml(p.label),
                icon: p.icon,
                click: async () => {
                    // Menu click 兜底纪律同槽项（内核 Menu.ts 丢弃 async click 的 rejection）
                    try {
                        const n = await p.run(t);
                        if (n > 0) {
                            notifyFleetChanged();
                            await siyuan.pushMsg(p.done(t.name), 2500);
                        } else {
                            await siyuan.pushMsg(tomatoI18n.该摘抄无内容块, 2500);
                        }
                    } catch (e) {
                        console.error("pool feed failed", e);
                        await siyuan.pushMsg(tomatoI18n.插入素材失败请重试, 2500);
                    }
                },
            }));
            menu.addItem({
                label: escapeHtml(t.name),
                // need-0926-06：槽列表平铺 → 槽树面板（与 openBatchSlotMenu/
                // openWritingSlotList 同构：折叠按书记忆+一键收回+搜索过滤）；池项仍为
                // 原生 submenu 项（自关菜单语义不变），面板挂其后；无槽空书=池项独占
                submenu: [...poolMenu, ...(t.slots.length === 0 ? [] : [slotTreePanelItem({
                    bookID: t.bookID,
                    slots: t.slots,
                    onPick: async s => {
                        // 思源 Menu click 既不 catch 也不接 promise——入槽动作自带
                        // 兜底（reasoning P1-1：内核 Menu.ts 丢弃 async click 的
                        // rejection，胶囊链失败=零 toast 静默）
                        try {
                            const n = await onPicked(s, t);
                            await siyuan.pushMsg(n > 0
                                ? tomatoI18n.已入槽本书该槽(n, t.name)
                                : tomatoI18n.该摘抄无内容块, 2500);
                        } catch (e) {
                            console.error("slot insert failed", e);
                            await siyuan.pushMsg(tomatoI18n.插入素材失败请重试, 2500);
                        }
                    },
                    closeMenu: () => menu.close(),
                })])],
            });
        }
        menu.open({ x: mx, y: my });
    }

    /** □1-③ 直接入槽命令体（⌥;）：激活编辑器选区直送进槽——与浮条直送钮同菜单，
     *  选区空时光标兜底块算数（直送宽松语义，宁顺勿拦）。锚点=选中首块正下方（命令
     *  通道无鼠标坐标），限定激活编辑器内查（P2-3：分屏/双页签同 id 块取全局第一份
     *  会锚到非激活屏），块不在 DOM（罕见）兜底屏幕中上。
     *  移动端备案（P2-2）：getActiveProtyle 恒 null → toast 拦截（宁 toast 勿错插，
     *  readThisPiece 式全局回退待移动端命令面板实测需要时再补） */
    private async directSlotCommand() {
        const protyle = getActiveProtyle();
        if (!protyle) {
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪, 2500);
            return;
        }
        const { ids } = await events.selectedDivs(protyle);
        if (!ids || ids.length === 0) {
            await siyuan.pushMsg(tomatoI18n.请先选中要入槽的内容, 2500);
            return;
        }
        const captured = [...ids];
        const targets = await listWritingSlotTargets();
        debugLog("slotmenu", `directSlotCommand captured=${captured.length} targets=${targets.length}（progtree e2e 打点）`, "progressive");
        if (targets.length === 0) {
            await siyuan.pushMsg(tomatoI18n.还没有可入槽的写作书, 2500);
            return;
        }
        const r = protyle.wysiwyg?.element?.querySelector(`[data-node-id="${captured[0]}"]`)?.getBoundingClientRect();
        this.openSlotMenuCommon(
            r ? Math.round(r.left) : Math.round(innerWidth / 2),
            r ? Math.round(r.bottom + 6) : Math.round(innerHeight / 3),
            targets,
            (s, t) => insertBlocksIntoPiece(s.docID, t.bookID, protyle.block?.rootID ?? "", captured),
            // □1 划词直喂：同菜单每本书首项「→ 收进素材池」（选中块建新素材文档进目标书池）
            [{
                label: tomatoI18n.收进素材池,
                icon: "iconProgMaterial",
                done: book => tomatoI18n.已收进素材池书名(book),
                run: t => feedBlocksToPool(t.bookID, protyle.block?.rootID ?? "", captured).then(id => id ? 1 : 0),
            }]);
    }
}

export const prog = new Progressive();

