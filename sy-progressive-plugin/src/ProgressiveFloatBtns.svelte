<script lang="ts">
    import FloatBar from "../../sy-tomato-plugin/src/libs/FloatBar.svelte";
    import PieceTopBar from "./PieceTopBar.svelte";
    import FloatBall from "./FloatBall.svelte";
    import type { Writable } from "svelte/store";
    import { get } from "svelte/store";
    import { confirm, getFrontend, getAllEditor, type IProtyle } from "siyuan";
    import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
    import { getProgressivePluginConfig, getProgressivePluginInstance, icon, siyuan } from "../../sy-tomato-plugin/src/libs/utils";
    import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
    import { listReviewSurfaces, onReviewSurfaceChange, reviewDialogTopZ } from "../../sy-tomato-plugin/src/libs/reviewSurface";
    import { events } from "../../sy-tomato-plugin/src/libs/Events";
    import {
        prog, Progressive上一页, Progressive下一页,
        Progressive跳到分片或回到原文, Progressive添加当前文档到渐进阅读分片模式,
    } from "./Progressive";
    import { HtmlCBType } from "./constants";
    import { CARD_RECITE } from "./digestCardMode";
    import { buildFloatButtons, buildFlatCells, digestSubrankIds, reorderMainIds, applyFlatManifest, dropToFlatSeg, advGroupIndexesForKind, dedupFlatSegs, FLAT_SEG_IDS, type FlatSegId, type DigSubrankId, PIECE_MAIN_POOL, PIECE_TRAY_POOL, PIECE_ALL_MAIN_IDS, FREE_ALL_MAIN_IDS, DIGEST_ALL_MAIN_IDS, BOOK_ALL_MAIN_IDS, isFlatGhost, type FloatDocKind } from "./progFloatState";
    import { progStorage } from "./ProgressiveStorage";
    import { listWritingSlotTargets, insertDigestIntoPiece, insertBlocksIntoPiece, setPieceDoneState, mergePieceIntoNeighbor, feedBlocksToPool, moveDigestToPool, copyDigestToPool, nextFlipMaterial, transferMaterialOut, removeMaterialDocs, hasActiveWritingBooks } from "./writeBook";
    import { fetchWritingTreeSlots, invalidateWritingTreeCache } from "./writeTree";
    import { PROG_DONE_KEY } from "../../sy-tomato-plugin/src/libs/gconst";
    import { notifyFleetChanged } from "./fleetNotify";
    import { digSubrankOpen, floatbarFlatCollapsed, floatbarFlatManifest, floatbarFreeMainBtns, floatbarDigestMainBtns, floatbarBookMainBtns, floatbarMainBtns, floatbarSlotEntryShow } from "../../sy-tomato-plugin/src/libs/stores";
    import { progPaid } from "./theme";
    import { collapseFloatBar, expandFloatBar, floatSwapBook, freeFloatOff, progressiveBtnFloating } from "./ProgressiveBtn";
    import { digestProgressiveBox, initDi, digestWholeDoc } from "./DigestProgressiveBox";
    import { queryDigestTree, digestNeighborWithWrap } from "./digestUtils";
    import { openFloatPopover, closeFloatPopover } from "./overlays";
    import { showDialog } from "../../sy-tomato-plugin/src/libs/DialogText";
    import { mount, onMount } from "svelte";
    import { showFloatTip, hideFloatTip, destroyFloatTip, tipCovers, tipContainsPoint } from "./floatTip";
    // B1/B2 帮助直达：映射表 + 分篇弹窗（渐进 help.json 快照源，index.ts 设置头同款先例）
    import { FLOATBAR_BTN_HELP, FLOATBAR_STATE_HELP } from "./floatbarHelpMap";
    import helpDocs from "./help.json";
    import { openHelpDialog } from "../../sy-tomato-plugin/src/libs/helpDialog";
    import ProgConfHelpIcon from "./ProgConfHelpIcon.svelte";
    import DigestTreePopover from "./DigestTreePopover.svelte";
    import BookCardsPopover from "./BookCardsPopover.svelte";
    import ContentsPopover from "./ContentsPopover.svelte";
    import RouteGuidePopover from "./RouteGuidePopover.svelte";
    import OriginDigestPopover from "./OriginDigestPopover.svelte";
    import DigestAllDialog from "./DigestAllDialog.svelte";
    import { WordBuilder } from "./wordsUtils";
    import {
        flashBox, flashBox制卡, flashBox原地制卡,
        flashBox制卡并发到dailycard无引用, flashBox多行标记, CardType,
    } from "./FlashBox";
    import { pieceMovingBox, PieceMovingBox移动到上一分片内, PieceMovingBox移动到下一分片内 } from "./PieceMovingBox";
    import { pieceSummaryBox, PieceSummaryBox收集内容到文件 } from "./PieceSummaryBox";
    import {
        writingCompareBox, WC提取所有分片的笔记, WC提取笔记到底部, WC提取笔记,
        WC去除笔记颜色, WC恢复笔记颜色, WC合并所有分片到新文件,
    } from "./WritingCompareBox";
    import { isProtylePiece } from "./helper";
    import { openReviewSchedMenu, openDigestReviewMenu, removeRevisitBySource } from "./reviewMenu";
    import { PdigestReviewKey, ReviewKey, parseReview, isDue } from "./reviewQueue";
    import { openRefillMenu, DIGEST_REFILL_MODES } from "./refillMenu";
    import { splitInPlaceCommand } from "./splitInPlace";

    // v5 □5 浮条三态（docs/prog-v5-floatbar-design.md）：球（收起）↔ 浮条（展开）同屏只显示一个；
    // 片态出场直接展开，书/摘抄态收起成球。移动端保持顶栏（不做球）。
    interface PropsType {
        zIndexPlus: Writable<boolean>;
        show: Writable<boolean>;
        expanded: Writable<boolean>;
        kind: Writable<FloatDocKind | null>;
        title: Writable<string>;
        point: Writable<number>;
        noteID: Writable<string>;
        bookID: Writable<string>;
        dueText: Writable<string>;
        digOpen: Writable<boolean>;
    }
    let { zIndexPlus, show, expanded, kind, title, point, noteID, bookID, dueText, digOpen }: PropsType =
        $props();

    // 与 events.isMobile 同源（getFrontend 的移动分支）；app 会话内不变，顶层求一次即可。
    // 不 import events 单例判分叉——progressive 组件多引入 tomato 内部模块会扰动 bundle 模块序
    // （2026-08-25 实测：经 events 判分叉后移动端浮条不渲染），siyuan 官方导出无此问题。
    const isMobile = getFrontend() === "mobile" || getFrontend() === "browser-mobile";

    // 移动端形态开关（默认 true 顶部固定；false 回退可拖拽浮条）
    const useTopBar = isMobile && getProgressivePluginConfig().mobileTopBar !== false;

    // □10 方案 B：平铺区常驻铺开（无 [+]、无二级），moreOpen/advOpen 开合态消亡；
    // digOpen 是持久 store（□2 起开合随 digSubrankOpen 跨分片/跨会话记忆，未存过值=开；
    // 出场链不再强制展开，只归 ✂ 与 ⌥Z 显式命令管，见 ProgressiveBtn.ts）。

    // □14c 片态首行有序清单（全量 28 项任意可入，顺序即渲染序）：组件 $state 镜像 +
    // settingFactory 持久化——拖拽落子即时生效（set+write 落盘），设置面板保存 reload
    // 后重读。未进清单的钮不消失——buildFlatCells/advVisible 落回平铺区固有段位。
    // 载入即滤未知 id（未来退役动作的存量配置）：显示序≡数据序，拖拽 dropIndex 直插不偏移。
    // free/digest/book 态同机制接入（650189 两轮反馈：2026-09-09 自由态、2026-09-10 书/
    // 摘抄态）：各态独立 store 独立池，kind 切换（⌘数字 切页签）时镜像换源重载——浮条是
    // 单例复用，不换源会拿片态清单渲染别态
    function mainStoreOf(kind: FloatDocKind | null) {
        if (kind === "free") return floatbarFreeMainBtns;
        if (kind === "digest") return floatbarDigestMainBtns;
        if (kind === "book") return floatbarBookMainBtns;
        return floatbarMainBtns;
    }
    function mainPoolOf(kind: FloatDocKind | null): Set<string> {
        if (kind === "free") return FREE_ALL_MAIN_IDS;
        if (kind === "digest") return DIGEST_ALL_MAIN_IDS;
        if (kind === "book") return BOOK_ALL_MAIN_IDS;
        return PIECE_ALL_MAIN_IDS;
    }
    function loadMainIds(kind: FloatDocKind | null): string[] {
        return [...mainStoreOf(kind).get()].filter(id => mainPoolOf(kind).has(id));
    }
    let mainIds = $state<string[]>(loadMainIds($kind));
    function commitMainIds(next: string[]) {
        mainIds = [...next];
        const store = mainStoreOf($kind);
        store.set(mainIds);
        void store.write();
    }
    $effect(() => {
        void $kind;
        mainIds = loadMainIds($kind);
    });

    const buttons = $derived(
        $kind == null ? [] : buildFloatButtons($kind, { reciteInstalled: prog.isReciteInstalled(), mainIds }),
    );

    // 期3 素材入槽双入口（渲染层条件钮，不进 □14c 配置池——写作书专用动作无跨态配置语义）：
    // 拉式=写作书片态「插入素材」（开选择器）；推式=摘抄态「入槽」（两级菜单书→槽）。
    // writing 片判定同步查 booksInfos（出场链已加载完成，无 I/O）
    const isWritingPiece = $derived(
        $kind === "piece" && !!$bookID && !!(progStorage.peekBookInfo($bookID)?.writing),
    );
    // matfeed □2 写作书系文档判定（原书 book/槽片/片副本 piece——isManage 的放宽版）：
    // 驱动平铺区「管理素材池」一级格与 OriginDigestPopover 底部旧入口（片态同出，
    // 两面判定同源）；free/digest 不在其列——free 无书、digest=被管理的素材本体
    const isWritingDoc = $derived(
        ($kind === "book" || $kind === "piece") && !!$bookID && !!(progStorage.peekBookInfo($bookID)?.writing),
    );
    // matflow（0914 □2）：素材文档=ctime 挂写作书的摘抄本体（digest 态）——驱动
    // 「素材出口」簇（删除/转出单条动作，鸟 00:22 点名；与 DigestAllDialog 批量档双落点）
    const isMaterialDoc = $derived(
        $kind === "digest" && !!$bookID && !!(progStorage.peekBookInfo($bookID)?.writing),
    );
    // matflow □2 两小件②：summary 语域对齐——素材文档与写作书主文档（book 态）都报
    // 「素材汇总」（同屏 traceUp「本书素材」同语境）；写作槽片照旧「摘抄汇总」（全局口径）
    const isMaterialSummary = $derived(isMaterialDoc || ($kind === "book" && isWritingDoc));
    // matflow IA 重排（0914 □5 拍板=鸟两组方案）：写作书系文档平铺区首段钉「写作管理」
    // 簇——本书素材（traceUp 语境改名）/翻素材（matFlip，槽片限定）/管理素材池/本书槽，
    // 与其余低频钮以段头线分隔（.prog-fb-flat > * + *::before 对簇 span 自动出线）。
    // 簇格不进 manifest 词汇（钉位格先例）；traceUp 写作语境收进簇=本态不可拖（非写作
    // 态照旧可拖），已被用户拖上首行的照旧首行（簇内跳过防双渲染）。matFlip 限槽片
    // （翻素材=从槽跳去读素材的语境动作）。
    // 旧 withManagePool（managePool/slotList 插 traceUp 后）随簇化退役。
    const WRITING_PINNED = ["managePool", "slotList"];
    const writingCluster = $derived(
        !isWritingDoc ? []
            : [
                ...(mainIds.includes("traceUp") ? [] : ["traceUp"]),
                ...(isWritingPiece ? ["matFlip"] : []),
                "managePool",
                "slotList",
            ],
    );
    const materialCluster = $derived(isMaterialDoc ? ["matDel", "matOut"] : []);
    // matflow P2（tailbatch □9）：matDel/matOut in-flight 闸——confirm 回调内整段互斥，
    // 防连点双发（删除/转出都是不可逆写，双发=对已删文档再操作）
    let matOpInFlight = false;
    // □3 子排 id 序收单一事实源（digestSubrankIds）：whole（整摘）限片+自由态，自由态
    // 是右键退役后任意文档的整摘兜底；kind 空窗视同 digest 不渲染
    // matflow（0914 □5）：写作槽滤掉 splitinplace——命令层会拦（写作槽不能就地断句），
    // 死路按钮不上排（指路即死路，review P1-1 纪律）；阅读分片保留（护卡拦截在执行层）
    const digIds = $derived($kind == null ? []
        : digestSubrankIds($kind).filter(id => !(id === "splitinplace" && isWritingPiece)));

    // □14b 平铺区折叠态（持久化偏好）：折叠=平铺区整个不渲染（浮条回落首行高度），
    // 与摘抄子排正交（临时动作层照常弹）；首行尾 chevron 钮切换，移动端顶栏同款
    let flatCollapsed = $state(floatbarFlatCollapsed.get());
    function toggleFlat() {
        flatCollapsed = !flatCollapsed;
        floatbarFlatCollapsed.set(flatCollapsed);
        void floatbarFlatCollapsed.write(); // set 先写内存 settingCfg，write 落盘
    }

    // ---- □14c 首行拖拽换位（HTML5 dnd，桌面四态全开；移动端不挂 draggable。
    // free 态接入=650189 反馈「自由态无法拖动排序」（2026-09-09）；digest/book 态
    // 接入=同用户第二轮「片摘处的浮窗也无法拖动排序」v3.6.1（2026-09-10）——旧注释
    // 「书/摘抄态 4 键固定编排无精简空间」是 □2/□7/□11 加钮前的过时认知（digest 态
    // 首行已 9 键、book 态 8 键），四态全可拖=行为一致性）----
    const canDrag = $derived(!isMobile);
    let dragId = $state<string | null>(null);    // 拖拽中的动作 id
    let dropIndex = $state<number | null>(null); // 首行插入位（显示序；null=不在首行上）
    // □2 平铺段落点（seg+段内显示序；null=不在任何段上——容器间隙/别的区域）
    let flatDrop = $state<{ seg: FlatSegId; index: number } | null>(null);

    function onDragStart(id: string, ev: DragEvent) {
        dragId = id;
        ev.dataTransfer.effectAllowed = "move";
        // 自定义 MIME：裸 text/plain 拖出浮条语义脏（思源编辑器只认自有 MIME 不误收，
        // 但自定义类型更干净）；Firefox 不 setData 不启动拖拽
        ev.dataTransfer.setData("application/x-prog-fb", id);
    }
    function onDragEnd() {
        dragId = null;
        dropIndex = null;
        flatDrop = null;
    }
    // 拖拽中翻片/切 kind（⌘数字 切页签）：canDrag 已失效但原生拖拽流不中断，残留态会让
    // 书态行显示幽灵拖拽/指示线、甚至把片态 id drop 进持久化清单——kind 一变即清（review P2）
    $effect(() => {
        void $kind;
        onDragEnd();
    });
    /** 首行 dragover：放行 drop + 钮中点二分算插入位（显示序） */
    function onRowDragOver(ev: DragEvent) {
        if (dragId == null) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "move";
        const btns = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button[data-fb-id]")];
        let idx = btns.length;
        for (let i = 0; i < btns.length; i++) {
            const r = btns[i].getBoundingClientRect();
            if (ev.clientX < r.left + r.width / 2) { idx = i; break; }
        }
        dropIndex = idx;
    }
    function onRowDrop(ev: DragEvent) {
        ev.preventDefault();
        ev.stopPropagation();
        if (dragId == null || dropIndex == null) return;
        // □2 P2-1 池成员守卫：managePool（写作书专属格）不在首行全量池——不拦会写垃圾值
        // 落盘且 drop 被接受却无渲染变化（载入时被 loadMainIds 过滤自愈，但当场体验静默无效）
        const pool = mainPoolOf($kind);
        if (!pool.has(dragId)) { onDragEnd(); return; }
        // 重排以渲染序为事实源（reasoning review P0-1）：digest 态 recite 未装时清单含
        // recite 但被滤除不渲染，「显示序≡数据序」破缺——数据序 splice 会系统性 off-by-one；
        // 按渲染序重排附带把隐藏 id 清出清单（渲染无感知，装上后平铺区兜底找回）
        commitMainIds(reorderMainIds(buttons.map(b => b.id), dragId, dropIndex));
        onDragEnd();
    }
    /** 平铺区容器级 dragover（□2 前只剩这层；□2 起段容器优先接管）：段间隙无落点——
     *  清掉 flatDrop 残留（防段内 dragover 后滑出到间隙 drop 误用旧值），drop 仍放行走
     *  容器级兜底（首行钮拖入=移出首行回落固有段位） */
    function onFlatDragOver(ev: DragEvent) {
        if (dragId == null) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "move";
        dropIndex = null;
        flatDrop = null;
    }
    function onFlatDrop(ev: DragEvent) {
        ev.preventDefault();
        ev.stopPropagation();
        if (dragId == null) return;
        commitMainIds(mainIds.filter(id => id !== dragId));
        onDragEnd();
    }
    /** □2 段级 dragover：钮中点二分算段内插入位（显示序）。DOM 采集滤 managePool——
     *  钉位格不参与编排，序数须与 manifest 词汇一致（含它会把后续 index 整体推偏）。
     *  stopPropagation 防冒到容器级 onFlatDragOver 把 flatDrop 清掉 */
    function onSegDragOver(seg: FlatSegId, ev: DragEvent) {
        if (dragId == null) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.dataTransfer.dropEffect = "move";
        const btns = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button[data-fb-flat-id]")]
            .filter(el => !WRITING_PINNED.includes(el.dataset.fbFlatId ?? ""));
        flatDrop = { seg, index: segDropIndex(btns, ev.clientX, ev.clientY) };
        dropIndex = null;
    }
    /** □2 折行段的插入位（e2e 两实锤）：段内 wrap 多行时纯 clientX 中点二分跨行失效
     *  （拖到第二行尾会被第一行横向更靠右的钮截胡）；y 恰在行中点时中点二分还漏行
     *  （光标就在钮中间高度=高频位）。按 rect.top 分行 → 行界包含判定定位目标行
     *  （±1px 容差；间隙 6px 才退化为中点二分归下行） → 行内 clientX 二分 → 累加
     *  前行长度得全局序 */
    function segDropIndex(btns: HTMLElement[], x: number, y: number): number {
        const rows: HTMLElement[][] = [];
        for (const b of btns) {
            const r = b.getBoundingClientRect();
            const row = rows.find(rr => Math.abs(rr[0].getBoundingClientRect().top - r.top) < 2);
            if (row) row.push(b); else rows.push([b]);
        }
        let target = -1;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i][0].getBoundingClientRect();
            if (y >= r.top - 1 && y <= r.bottom + 1) { target = i; break; }
        }
        if (target < 0) {
            target = rows.length - 1;
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i][0].getBoundingClientRect();
                if (y < r.top + r.height / 2) { target = i; break; }
            }
        }
        let idx = 0;
        for (let i = 0; i < target; i++) idx += rows[i].length;
        for (const b of rows[target]) {
            const r = b.getBoundingClientRect();
            if (x < r.left + r.width / 2) break;
            idx++;
        }
        return idx;
    }
    /** □2 段级 drop：首行钮=所见即所得落点（剔首行清单+manifest 记归属段+段内序）；
     *  平铺钮=跨段改派/段内重排。renderedTarget 以段当前渲染序为事实源（同 onRowDrop
     *  渲染序纪律：渲染序≡manifest 序，滤显隐破缺）；manifest.set 后 $floatbarFlatManifest
     *  驱动 flatSegs 重算即时生效。
     *  件5 残留修复：快照先取、commit 后行（onRowDrop「先算后 commit」纪律对齐）——旧序
     *  先 commitMainIds 再读 rendered，$derived 链同步重算把被拖首行钮按固有池位灌回快照
     *  （buildFlatCells 池兜底），reorderMainIds adj=-1 生效=实落=指示线左一格（实测
     *  want∈{1,2,4}→实落{0,1,3}）。commit 前快照里首行钮不在平铺渲染序（池/组按 inMain
     *  滤）→ 精确落位；平铺钮同段重排照旧 adj（快照含被拖钮）。dropToFlatSeg 纯函数层
     *  另有 fromMain 剥除防线（迟快照也救得回） */
    function onSegDrop(seg: FlatSegId, ev: DragEvent) {
        ev.preventDefault();
        ev.stopPropagation();
        if (dragId == null || flatDrop == null || flatDrop.seg !== seg) { onDragEnd(); return; }
        const id = dragId;
        // 钉位格守卫（与首行 onRowDrop 池守卫同款）：不拦会写垃圾进 manifest 且当场无变化
        if (WRITING_PINNED.includes(id)) { onDragEnd(); return; }
        const rendered = seg === "low"
            ? flatCells.filter(x => !WRITING_PINNED.includes(x))
            : flatSegs.adv[FLAT_SEG_IDS.indexOf(seg) - 1];
        const plan = dropToFlatSeg($floatbarFlatManifest[$kind] ?? {}, seg, rendered, mainIds, id, flatDrop.index);
        if (mainIds.includes(id)) commitMainIds(plan.mainIds);
        floatbarFlatManifest.set({ ...$floatbarFlatManifest, [$kind]: plan.manifest });
        void floatbarFlatManifest.write();
        debugLog("floatbar", `flatDrop seg=${seg} index=${flatDrop.index} id=${id} kind=${$kind} → manifest 落盘`);
        onDragEnd();
    }

    // □11 三行制 tooltip（docs/prog-floatbar-ux-redesign.md □11.2）：按钮名\n用法一句话\n快捷键（如有）。
    // 用法句 = tomatoI18n.tip* getter（□11.3 清单）；多行由 .tooltip 类的 break-spaces 换行（floatTip.ts 单例）。
    const tip3 = (name: string, usage: string, w?: string) =>
        w ? `${name}\n${usage}\n${w}` : `${name}\n${usage}`;

    // □4 快捷键行（与高级组同款 .w() 通道）：钮↔命令行为链同款才挂——toPiece/origin(片态)
    // ≡跳到分片或回到原文、prev/nextPure≡上一页/下一页（同链 gotoBlock±1 纯翻页不删）、
    // addBook≡添加文档；next(下片删)≠下一页（删片语义不同）、continue≠开始学习（按钮=本书
    // 断点，命令无参走滚筒优先下一本书，多书必分叉）——均不硬挂（review P1-1）。
    // .w() 读 keymap 当前值跟随改键，aria-label 渲染期求值；刷新粒度=$show/$expanded 翻转、
    // $kind 切换、mainIds 变化——同态翻片不重渲染，改键后旧浮条停留旧键到下次收展/切态
    // （改键低频+恢复路径多，接受；PairBar 先例同款）。
    const TIPS: Record<string, () => string> = {
        digest: () => tip3(isMaterialDoc ? tomatoI18n.收集素材 : tomatoI18n.摘抄,
            isMaterialDoc ? tomatoI18n.tip收集素材 : tomatoI18n.tip摘抄), // matflow □1 素材文档语境
        cards: () => tip3(tomatoI18n.附属卡, tomatoI18n.tip本书附属卡), // 名用无占位 getter（本书附属卡带「·到期 {N}」尾巴）
        swap: () => tip3(isMaterialDoc ? tomatoI18n.去读书 : tomatoI18n.换书,
            isMaterialDoc ? tomatoI18n.tip去读书 : isWritingDoc ? tomatoI18n.tip换写作书 : tomatoI18n.tip换书), // matflow □2 素材语境改名（行为=滚筒下一本阅读书，「换书」会误导为换写作书）；□4③ 写作语境=下一本写作书
        // □4② 写作书片（槽）语境：next 绝无删片语义（槽=用户定稿文档）、prev/next=槽间
        // 纯导航；与「上一页/下一页」命令同链（gotoPage 已分叉槽导航），快捷键行照挂
        next: () => isWritingPiece
            ? tip3(tomatoI18n.下一槽, tomatoI18n.tip下一槽, Progressive下一页.w())
            : tip3($kind === "digest" ? (isMaterialDoc ? tomatoI18n.下一条素材 : tomatoI18n.下一条摘抄) : tomatoI18n.下片删,
                $kind === "digest" ? (isMaterialDoc ? tomatoI18n.tip下一条素材 : tomatoI18n.tip下一条摘抄) : tomatoI18n.tip下片删),
        prev: () => isWritingPiece
            ? tip3(tomatoI18n.上一槽, tomatoI18n.tip上一槽, Progressive上一页.w())
            : tip3($kind === "digest" ? (isMaterialDoc ? tomatoI18n.上一条素材 : tomatoI18n.上一条摘抄) : tomatoI18n.回看,
                $kind === "digest" ? (isMaterialDoc ? tomatoI18n.tip上一条素材 : tomatoI18n.tip上一条摘抄) : tomatoI18n.tip回看,
                $kind === "digest" ? undefined : Progressive上一页.w()),
        // origin 主排只有片/摘抄两态在用：片态=回原书带块级定位（2026-08-31 升级），
        // 摘抄态文案在渲染处特判覆盖（阅读摘抄=回分片；素材文档=回出处，matflow □1）
        origin: () => tip3(tomatoI18n.回原书, tomatoI18n.tip片回原书, $kind === "piece" ? Progressive跳到分片或回到原文.w() : undefined), // 摘抄态文案在渲染处特判
        nextPure: () => tip3(tomatoI18n.下一个分片, tomatoI18n.tip下一个分片, Progressive下一页.w()), // 托盘动作勾上主排后主排也要有文案
        delBack: () => tip3(tomatoI18n.上片删, tomatoI18n.tip上片删),
        quit: () => tip3(tomatoI18n.关闭分片, tomatoI18n.tip关闭分片),
        continue: () => tip3(isMaterialDoc ? tomatoI18n.读最早素材 : tomatoI18n.继续读,
            isMaterialDoc ? tomatoI18n.tip读最早素材 : tomatoI18n.tip继续读), // matflow □2 素材语境改名（行为=写作书调度推最老素材，非断点续读）；⌥- 命令=滚筒全局轮转≠本书断点，不挂键
        toPiece: () => tip3(tomatoI18n.跳到分片, tomatoI18n.tip跳到分片, Progressive跳到分片或回到原文.w()), // □2 书态就地跳片
        summary: () => tip3(isMaterialSummary ? tomatoI18n.素材汇总 : tomatoI18n.摘抄汇总,
            isMaterialSummary ? tomatoI18n.tip素材汇总 : tomatoI18n.tip摘抄汇总),
        archive: () => tip3(tomatoI18n.归档本书, isMaterialDoc ? tomatoI18n.tip归档写作书 : tomatoI18n.tip归档本书), // matflow □2 素材语境 tip 点明归档对象=写作书（名实已符不改名）
        recite: () => tip3(tomatoI18n.送进仿写, isMaterialDoc ? tomatoI18n.tip送进仿写素材 : tomatoI18n.tip送进仿写), // matflow □1 素材分支仅换 tip 用语
        // □7 ✧复访动作组（digest 态）：无键=加入复访（□8 后补入口），有键=完成一轮/改节奏/退出
        revisit: () => tip3(tomatoI18n.复访, tomatoI18n.tip复访管理),
        // □11：tree=路线图浮层（digest 态）；addBook=📥 加书（□18 起 free/book/piece 三态常驻）
        tree: () => tip3(tomatoI18n.路线图, tomatoI18n.tip路线图),
        addBook: () => tip3(tomatoI18n.加书, tomatoI18n.tip加书, Progressive添加当前文档到渐进阅读分片模式.w()),
    };
    // 平铺区按钮全量 spec：池按钮落回平铺区时的渲染（图标+三行 tooltip+短标签同首行语义）
    // + 片态恒低频项。四态池钮都可能落平铺区（拖出首行兜底，2026-09-10 四态拖拽后
    // digest 态 next/prev/origin 与书态场景钮也要有落位文案——跨态异义按 $kind 特判，
    // 与 TIPS 表同口径）。名与格内短标签（FLAT_LABELS）同源
    const FLAT_TIPS: Record<string, () => string> = {
        digest: () => tip3(isMaterialDoc ? tomatoI18n.收集素材 : tomatoI18n.摘抄,
            isMaterialDoc ? tomatoI18n.tip收集素材 : tomatoI18n.tip摘抄), // 「…」暗示弹子排的旧单行态退役，三行制统一；matflow □1 素材文档语境
        cards: () => tip3(tomatoI18n.附属卡, tomatoI18n.tip本书附属卡),
        swap: () => tip3(isMaterialDoc ? tomatoI18n.去读书 : tomatoI18n.换书,
            isMaterialDoc ? tomatoI18n.tip去读书 : isWritingDoc ? tomatoI18n.tip换写作书 : tomatoI18n.tip换书), // matflow □2 素材语境改名（行为=滚筒下一本阅读书，「换书」会误导为换写作书）；□4③ 写作语境=下一本写作书
        next: () => isWritingPiece
            ? tip3(tomatoI18n.下一槽, tomatoI18n.tip下一槽, Progressive下一页.w())
            : tip3($kind === "digest" ? (isMaterialDoc ? tomatoI18n.下一条素材 : tomatoI18n.下一条摘抄) : tomatoI18n.下片删,
                $kind === "digest" ? (isMaterialDoc ? tomatoI18n.tip下一条素材 : tomatoI18n.tip下一条摘抄) : tomatoI18n.tip下片删),
        prev: () => isWritingPiece
            ? tip3(tomatoI18n.上一槽, tomatoI18n.tip上一槽, Progressive上一页.w())
            : tip3($kind === "digest" ? (isMaterialDoc ? tomatoI18n.上一条素材 : tomatoI18n.上一条摘抄) : tomatoI18n.回看,
                $kind === "digest" ? (isMaterialDoc ? tomatoI18n.tip上一条素材 : tomatoI18n.tip上一条摘抄) : tomatoI18n.tip回看,
                $kind === "digest" ? undefined : Progressive上一页.w()),
        // digest 态 origin=回分片（定位摘抄原文，与首行 aria-label 特判同口径；素材文档=回出处，
        // matflow □1）；片态带快捷键行
        origin: () => $kind === "digest" ? tip3(isMaterialDoc ? tomatoI18n.回出处 : tomatoI18n.回分片,
            isMaterialDoc ? tomatoI18n.tip回出处 : tomatoI18n.tip回分片)
            : tip3(tomatoI18n.回原书, tomatoI18n.tip片回原书, $kind === "piece" ? Progressive跳到分片或回到原文.w() : undefined),
        addBook: () => tip3(tomatoI18n.加书, tomatoI18n.tip加书, Progressive添加当前文档到渐进阅读分片模式.w()), // □18：存量 mainIds 未含时平铺区兜底
        revisit: () => tip3(tomatoI18n.复访, tomatoI18n.tip复访管理), // digest 态池钮（✧ 复访动作组）落平铺区兜底
        tree: () => tip3(tomatoI18n.路线图, tomatoI18n.tip路线图), // digest 态池钮（□11 路线图浮层）
        summary: () => tip3(isMaterialSummary ? tomatoI18n.素材汇总 : tomatoI18n.摘抄汇总,
            isMaterialSummary ? tomatoI18n.tip素材汇总 : tomatoI18n.tip摘抄汇总), // digest/book 态池钮
        continue: () => tip3(isMaterialDoc ? tomatoI18n.读最早素材 : tomatoI18n.继续读,
            isMaterialDoc ? tomatoI18n.tip读最早素材 : tomatoI18n.tip继续读), // book 态池钮（▶ 本书断点）；素材语境=读最早素材（matflow □2）
        toPiece: () => tip3(tomatoI18n.跳到分片, tomatoI18n.tip跳到分片, Progressive跳到分片或回到原文.w()), // book 态池钮（□2 就地跳片）
        archive: () => tip3(tomatoI18n.归档本书, isMaterialDoc ? tomatoI18n.tip归档写作书 : tomatoI18n.tip归档本书), // book 态池钮；素材语境 tip 点明归档对象=写作书（matflow □2，名实已符不改名）
        contents: () => tip3(tomatoI18n.打开目录, tomatoI18n.tip打开目录),
        // refill 跨态异义（2026-10-18 摘抄重插）：digest 态=清空本篇摘抄按所选方式重插原文
        //（闪卡一并清除）；片/书态=分片语境文案（清空本片含手写笔记）——next/prev/origin 同款 $kind 特判
        refill: () => tip3(tomatoI18n.重插,
            $kind === "digest" ? tomatoI18n.tip重插摘抄 : tomatoI18n.tip重插),
        clean: () => tip3(tomatoI18n.删原文, tomatoI18n.tip删原文),
        nextPure: () => tip3(tomatoI18n.下一个分片, tomatoI18n.tip下一个分片, Progressive下一页.w()),
        delBack: () => tip3(tomatoI18n.上片删, tomatoI18n.tip上片删),
        delExit: () => tip3(tomatoI18n.删片退出, tomatoI18n.tip删片退出),
        delSwap: () => tip3(tomatoI18n.删片换书, tomatoI18n.tip删片换书), // delswap □1 删本片+轮转下一本书（满额时也可用）
        quit: () => tip3(tomatoI18n.关闭分片, tomatoI18n.tip关闭分片),
        ignore: () => tip3(tomatoI18n.不再推送,
            $kind === "free" ? tomatoI18n.tip不再推送复访 : tomatoI18n.tip不再推送),
        // □11 浮层族：map=路线指引浮层、traceUp=原文侧追溯（书态；free 态 650189=关联摘抄，跨态异义；
        // matflow IA：写作书语境改称「本书素材」——鸟 11:58 帖：写作书下的摘抄心智模型=素材）
        map: () => tip3(tomatoI18n.路线指引, tomatoI18n.tip路线指引),
        traceUp: () => tip3($kind === "free" ? tomatoI18n.关联摘抄 : isWritingDoc ? tomatoI18n.本书素材 : tomatoI18n.本书摘抄,
            $kind === "free" ? tomatoI18n.tip关联摘抄 : isWritingDoc ? tomatoI18n.tip本书素材 : tomatoI18n.tip本书摘抄),
        // □27 仿写本片（片态副本练习）；recite 在 digest 态是「把摘抄送进仿写」（文案在 TIPS，跨态同 id 异义）
        recite: () => tip3($kind === "digest" ? tomatoI18n.送进仿写 : tomatoI18n.仿写本片,
            $kind === "digest" ? (isMaterialDoc ? tomatoI18n.tip送进仿写素材 : tomatoI18n.tip送进仿写) : tomatoI18n.tip仿写本片),
        // □2 写作书系文档专属（isWritingDoc 一级格；大界面=批量复制/移动入槽）
        managePool: () => tip3(tomatoI18n.管理素材池, tomatoI18n.tip管理素材池),
        // □4④ 本书槽列表（写作书系文档钉位格）：弹本书全槽菜单直达
        slotList: () => tip3(tomatoI18n.本书槽, tomatoI18n.tip本书槽),
        // freepool 扩容（09-12）：free 态池钮/平铺格——文案与子排 DIG_TIPS 同源（whole/
        // splitinplace 原先只藏 ✂ 子排二层，入池=平铺区兜底可见+可拖上首行）
        whole: () => tip3(tomatoI18n.整篇摘抄, tomatoI18n.tip整篇摘抄),
        splitinplace: () => tip3(tomatoI18n.就地断句 + " Pro", tomatoI18n.tip就地断句),
        // matflow（0914 □2+□5）钉位格三件：翻素材（写作管理簇）/删除素材+转出为摘抄（素材出口簇）
        matFlip: () => tip3(tomatoI18n.翻素材, tomatoI18n.tip翻素材),
        matDel: () => tip3(tomatoI18n.删除素材, tomatoI18n.tip删除素材),
        matOut: () => tip3(tomatoI18n.转出为摘抄, tomatoI18n.tip转出为摘抄),
        // rollerquota □3 入口③：把续读位置（books.json point）钉到当前片。生效场景=经
        // 文件树/搜索/反链等非浮条通道翻到旧片（prev 回看自身就写 point-1，勿须本钮）
        resetHere: () => tip3(tomatoI18n.重置到这个分片, tomatoI18n.tip重置到这个分片),
    };
    const FLAT_ICONS: Record<string, string> = {
        digest: "iconProgScissors",
        cards: "iconProgCard",
        swap: "iconProgSwap",
        next: "iconProgNext",
        prev: "iconProgPrev",
        origin: "iconProgBook",
        addBook: "iconProgAddBook",
        revisit: "iconProgSched",
        tree: "iconProgTree",
        summary: "iconProgQuill",
        continue: "iconProgPlay",
        toPiece: "iconProgPiece",
        archive: "iconProgArchive",
        contents: "iconProgContents",
        refill: "iconProgRefill",
        clean: "iconProgClean",
        nextPure: "iconProgFFast",
        delBack: "iconProgDelBack",
        delExit: "iconProgDelExit",
        delSwap: "iconProgDelSwap",
        quit: "iconProgQuit",
        ignore: "iconProgIgnore",
        map: "iconProgMap",
        traceUp: "iconProgTraceUp",
        recite: "iconProgSend",
        managePool: "iconProgPoolManage",
        slotList: "iconProgPiece",
        whole: "iconProgWhole",
        splitinplace: "iconSplitTB",
        matFlip: "iconProgShuffle",
        matDel: "iconTrashcan",
        matOut: "iconProgDigestToHub",
        resetHere: "iconProgRefresh",
    };
    // 平铺区图标取值（reasoning review P1-1）：next 跨态异义——digest=纯浏览下一条
    //（iconProgFFast，SCENE.digest 同款；iconProgNext 是「删后前进」形会误导「会删」）
    const flatIcon = (id: string) => id === "next" && $kind === "digest" ? "iconProgFFast"
        : (FLAT_ICONS[id] ?? "iconProgPiece");

    // □10 格内短标签（2-6 字，i18n 清单见 docs/prog-floatbar-ux-redesign.md □10 视觉规格；
    // 全名 tooltip 走 FLAT_TIPS，两层互不挤占；移动端无 hover 靠它兜底）
    const FLAT_LABELS: Record<string, () => string> = {
        digest: () => isMaterialDoc ? tomatoI18n.收集素材 : tomatoI18n.摘抄,
        cards: () => tomatoI18n.附属卡,
        swap: () => isMaterialDoc ? tomatoI18n.去读书 : tomatoI18n.换书,
        next: () => isWritingPiece ? tomatoI18n.下一槽 : $kind === "digest" ? (isMaterialDoc ? tomatoI18n.下一条素材 : tomatoI18n.下一条摘抄) : tomatoI18n.下片删,
        prev: () => isWritingPiece ? tomatoI18n.上一槽 : $kind === "digest" ? (isMaterialDoc ? tomatoI18n.上一条素材 : tomatoI18n.上一条摘抄) : tomatoI18n.回看,
        origin: () => $kind === "digest" ? (isMaterialDoc ? tomatoI18n.回出处 : tomatoI18n.回分片) : tomatoI18n.回原书,
        addBook: () => tomatoI18n.加书,
        revisit: () => tomatoI18n.复访,
        tree: () => tomatoI18n.路线图,
        summary: () => isMaterialSummary ? tomatoI18n.素材汇总 : tomatoI18n.摘抄汇总,
        continue: () => isMaterialDoc ? tomatoI18n.读最早素材 : tomatoI18n.继续读短, // □2 拆短版（2-6 字规格）；全名在 FLAT_TIPS 层；素材语境名=读最早素材（matflow □2）
        toPiece: () => tomatoI18n.跳到分片,
        archive: () => tomatoI18n.归档本书,
        nextPure: () => isWritingPiece ? tomatoI18n.下一槽 : tomatoI18n.下一个分片, // □4② 槽语境同形
        delBack: () => tomatoI18n.上片删,
        quit: () => tomatoI18n.关闭分片,
        contents: () => tomatoI18n.打开目录,
        refill: () => tomatoI18n.重插,
        clean: () => tomatoI18n.删原文,
        delExit: () => tomatoI18n.删片退出,
        delSwap: () => tomatoI18n.删片换书, // delswap □1 短标签（2-6 字规格；全名在 FLAT_TIPS）
        ignore: () => tomatoI18n.不再推送,
        map: () => tomatoI18n.路线指引,
        traceUp: () => $kind === "free" ? tomatoI18n.关联摘抄 : isWritingDoc ? tomatoI18n.本书素材 : tomatoI18n.本书摘抄,
        recite: () => $kind === "digest" ? tomatoI18n.送进仿写 : tomatoI18n.仿写本片,
        managePool: () => tomatoI18n.管理素材池,
        slotList: () => tomatoI18n.本书槽,
        whole: () => tomatoI18n.整篇摘抄,
        splitinplace: () => tomatoI18n.就地断句,
        matFlip: () => tomatoI18n.翻素材,
        matDel: () => tomatoI18n.删除素材,
        matOut: () => tomatoI18n.转出为摘抄,
        resetHere: () => tomatoI18n.重置到此片, // rollerquota □3 入口③短标签（2-6 字规格；全名在 FLAT_TIPS）
    };
    // □11 三行制：子排名沿用单字短名，用法句补齐（card 与高级组同 id 不同义，各自 getter；
    // multi/dialog 随三 tab Dialog 退役摘除）。key 走 DigSubrankId 精确匹配（□3 review
    // P2-1：与 digestSubrankIds 漂移=编译错，防 icon undefined 渲染期崩）
    const DIG_TIPS: Record<DigSubrankId, () => string> = {
        inbox: () => tip3(tomatoI18n.留档, tomatoI18n.tip留档),
        // □4 落点变体（去向级覆盖，不落盘不改 digestLanding 全局档）：书/片态挂所属书下、
        // free 态挂源文档下（source 档原生语义）｜归总夹（central 原生语义，书/非书统一进摘抄总夹）
        tobook: () => tip3(tomatoI18n.摘抄挂书侧, isMaterialDoc ? tomatoI18n.tip素材挂本书池 : tomatoI18n.tip摘抄挂书侧), // matflow □2 素材语境：落点=本书素材池
        tohub: () => tip3(tomatoI18n.摘抄归总夹, tomatoI18n.tip摘抄归总夹),
        // 就地断句（2026-09-09）：Pro 标随钮名走（子排钮无锁角标，执行层兜底门禁+toast 引导）
        splitinplace: () => tip3(tomatoI18n.就地断句 + " Pro", tomatoI18n.tip就地断句),
        think: () => tip3(tomatoI18n.思考, tomatoI18n.tip思考),
        card: () => tip3(tomatoI18n.背诵, tomatoI18n.tip背诵),
        review: () => tip3(tomatoI18n.复访, tomatoI18n.tip复访),
        word: () => tip3(tomatoI18n.单词, tomatoI18n.tip单词),
        wordai: () => tip3(tomatoI18n.生词AI, tomatoI18n.tip生词AI),
        write: () => tip3(tomatoI18n.仿写, tomatoI18n.tip仿写),
        sched: () => tip3(tomatoI18n.重访调度, tomatoI18n.tip重访调度),
        whole: () => tip3(tomatoI18n.整篇摘抄, tomatoI18n.tip整篇摘抄),
        // progfeatpool 件4：批量整理摘抄（选择器入池/换籍，书卡右键同动作）
        batchpool: () => tip3(tomatoI18n.批量整理, tomatoI18n.tip批量整理),
    };
    const DIG_ICONS: Record<DigSubrankId, string> = {
        inbox: "iconProgInbox",
        tobook: "iconProgDigestToBook",  // □4 落点变体：书+页内两行（裸 iconProgBook 撞主排 origin，vision P1-1）
        tohub: "iconProgDigestToHub",    // □4 落点变体：folder 线稿（iconProgContents 撞低频区打开目录）
        splitinplace: "iconSplitTB",    // 就地断句：⇧⌥X「摘抄并断句」命令同款现成 sprite
        think: "iconProgThink",
        card: "iconProgRecite",
        review: "iconProgSchedAdd", // □2 家族统一：时钟+加号（创建复访语境），官方 iconHistory 退出本家族
        word: "iconProgWord",
        wordai: "iconProgWordAI",
        write: "iconProgSend", // □2 家族统一：仿写=纸飞机（digest 态送仿写同族）；铅笔归 WriteAdd 写作书族专用
        sched: "iconProgSched",
        whole: "iconProgWhole",
        batchpool: "iconProgMaterial", // 素材池语义直给（直接入槽命令/移入素材池菜单项同款现成 sprite）
    };

    // ---- 期3 素材入槽双入口动作 ----
    /** 拉式：写作书片态「插入素材」→ MaterialPicker 选择器 */
    function openMaterialPickerForPiece() {
        if ($noteID && $bookID) prog.openMaterialPicker($noteID, $bookID);
    }

    /** 推式：摘抄态「入槽」→ 两级菜单（书→未定稿槽/素材池）；入槽=整条摘抄转实尾插。
     *  菜单构建/视觉对齐/遮挡让路统一在 prog.openSlotMenuCommon（□1 与直送钮/命令共用）。
     *  digestID 开菜单前捕获（P1-2）：$noteID 在点槽项时才求值，菜单开着切页签会漂到
     *  新文档把错文档整篇复制进槽——与直送钮 sourceID 捕获同款纪律。
     *  □1 整篇搬运：同菜单池动作=「移入素材池」（moveDocs 保 id 胶囊血缘不断），源书
     *  不列池项（excludeBookID；槽项照常——同书素材入自己书的槽是正当操作） */
    async function openSlotMenuForDigest(ev: MouseEvent) {
        const digestID = $noteID;
        const fromBookID = $bookID;
        const targets = await listWritingSlotTargets();
        debugLog("slotmenu", `openSlotMenuForDigest digest=${digestID} targets=${targets.length}`, "progressive");
        if (targets.length === 0) {
            void siyuan.pushMsg(tomatoI18n.还没有可入槽的写作书, 2500);
            return;
        }
        prog.openSlotMenuCommon(ev.clientX, ev.clientY, targets,
            (s, t) => insertDigestIntoPiece(s.docID, t.bookID, digestID),
            // progtail □1 复制留底：移入/复制并列双池档——复制=kramdown 通道建副本（源
            // 原地不动，保 progref 血缘锚、ctime 重定向目标书以未读进池）；两者共用
            // excludeBookID=源书（自搬 no-op/同书复制重复，皆不列）
            [
                {
                    label: tomatoI18n.移入素材池,
                    icon: "iconProgMaterial",
                    done: book => tomatoI18n.已移入素材池书名(book),
                    run: t => moveDigestToPool(t.bookID, digestID),
                },
                {
                    label: tomatoI18n.复制入素材池,
                    icon: "iconProgPiece",
                    done: book => tomatoI18n.已复制入素材池书名(book),
                    run: t => copyDigestToPool(t.bookID, digestID),
                },
            ],
            fromBookID ?? undefined);
    }

    /** 直送：任意阅读文档选中块不经摘抄池转实进槽（不建摘抄本体——素材即普通文本
     *  无卡语义，血缘=源doc#块ID 徽标跳回原文出处）。选中块在开菜单前捕获（菜单/焦点
     *  转移后选区不可靠——拆分同款）；cursorOnly 光标兜底块算数（对齐摘抄的宽松语义，
     *  直送可逆宁顺勿拦——与拆分的宁严勿错相反）。身份守卫不吃 events.prototype 兜底
     *  （块引浮窗同文档劫持窗口，toPiece 注释 P1-1 同源） */
    async function openDirectSlotMenu(ev: MouseEvent) {
        const protyle = getAllEditor().find(p => p?.protyle?.block?.rootID === $noteID)?.protyle ?? null;
        if (!protyle || protyle.block?.rootID !== $noteID) {
            void siyuan.pushMsg(tomatoI18n.分片编辑器未就绪, 2500);
            return;
        }
        const { ids } = await events.selectedDivs(protyle);
        if (!ids || ids.length === 0) {
            void siyuan.pushMsg(tomatoI18n.请先选中要入槽的内容, 2500);
            return;
        }
        const captured = [...ids];
        const sourceID = $noteID as string;
        const targets = await listWritingSlotTargets();
        if (targets.length === 0) {
            void siyuan.pushMsg(tomatoI18n.还没有可入槽的写作书, 2500);
            return;
        }
        prog.openSlotMenuCommon(ev.clientX, ev.clientY, targets,
            (s, t) => insertBlocksIntoPiece(s.docID, t.bookID, sourceID, captured),
            // □1 划词直喂：同菜单每本书首项「→ 收进素材池」（选中块建新素材文档进目标书池，
            // 无槽空书唯一目标——素材来源=在读的所有书，写作书只是目的地）
            [{
                label: tomatoI18n.收进素材池,
                done: book => tomatoI18n.已收进素材池书名(book),
                run: t => feedBlocksToPool(t.bookID, sourceID, captured).then(id => id ? 1 : 0),
            }]);
    }

    // ---- 期4 片管理动作（写作书片态条件钮，与插入素材同区） ----
    /** 当前片定稿位：出场/翻片时异步拉一次（getBlockAttrs HTTP 直查无索引延迟）；
     *  翻片竞态守卫：晚到的旧片响应不覆盖新片图标（crumbs/probeRevisitDue 同款 house style） */
    let pieceDone = $state(false);
    $effect(() => {
        const nid = $noteID;
        void $kind;
        pieceDone = false;
        if (nid && $bookID && progStorage.peekBookInfo($bookID)?.writing) {
            void siyuan.getBlockAttrs(nid)
                .then(a => { if (get(noteID) === nid) pieceDone = a?.[PROG_DONE_KEY] === "1"; })
                .catch(() => { /* 拉不到按未定稿渲染，点击时再落 IAL */ });
        }
    });

    /** 定稿/解除（可逆）：乐观翻转+失败回滚；进度占比变化即时通知舰队 */
    async function togglePieceDone() {
        if (!$noteID || !$bookID) return;
        const next = !pieceDone;
        pieceDone = next;
        try {
            await setPieceDoneState($noteID, next);
            notifyFleetChanged();
            await siyuan.pushMsg(next ? tomatoI18n.已定稿该片 : tomatoI18n.已解除定稿, 2500);
        } catch (e) {
            pieceDone = !next;
            console.error("togglePieceDone failed", e);
            await siyuan.pushMsg(tomatoI18n.定稿失败请重试, 2500);
        }
    }

    /** 拆为新片：选中块在弹窗前捕获（Dialog 聚焦后编辑器选区不可靠）。
     *  cursorOnly（光标兜底块）不算选中——拆分是搬块重构，宁严勿错；
     *  不吃 events.protyle 兜底（□3 已知错位窗口，摘错可逆、拆错是重构事故） */
    function openSplitPieceFromBar() {
        const protyle = resolveFloatDocProtyle();
        if (!protyle || protyle.block?.rootID !== $noteID) {
            void siyuan.pushMsg(tomatoI18n.分片编辑器未就绪, 2500);
            return;
        }
        void (async () => {
            const { ids, cursorOnly } = await events.selectedDivs(protyle);
            if (!ids || ids.length === 0 || cursorOnly) {
                await siyuan.pushMsg(tomatoI18n.请先选中要拆分的块, 2500);
                return;
            }
            prog.openSplitPieceDialog($noteID, $bookID, ids);
        })();
    }

    /** 与邻槽合并（slotmerge）：dir=-1 当前槽并入上一槽（视点所在槽被删 → 成功后
     *  视点跳保留槽）、dir=+1 吸收下一槽内容（视点不动）。无邻槽边界 toast；定稿
     *  双向拦映射现成移块两键；无 confirm 直接执行+toast（对齐移块/定稿轻交互，
     *  误删可从思源历史恢复——实机走查若觉风险高再议） */
    async function mergePieceFromBar(dir: -1 | 1) {
        if (!$noteID || !$bookID) return;
        const protyle = resolveFloatDocProtyle();
        if (!protyle || protyle.block?.rootID !== $noteID) {
            void siyuan.pushMsg(tomatoI18n.分片编辑器未就绪, 2500);
            return;
        }
        // progtree □1 树序版：邻居=同层（同 parentID）相邻槽——跨层（子槽↔叔槽）不并；
        // invalidate=破坏性操作强制实拉（mergePieceIntoNeighbor 同款 P1-3）
        invalidateWritingTreeCache($bookID);
        const slots = await fetchWritingTreeSlots($bookID);
        const cur = slots.find(s => s.docID === $noteID);
        if (!cur) {
            void siyuan.pushMsg(tomatoI18n.合并失败请重试, 2500);
            return;
        }
        const sameLayer = slots.filter(s => s.parentID === cur.parentID);
        const i = sameLayer.findIndex(s => s.docID === $noteID);
        if (!sameLayer[i + dir]) {
            await siyuan.pushMsg(dir < 0 ? tomatoI18n.没有上一槽 : tomatoI18n.没有下一槽, 2500);
            return;
        }
        try {
            const r = await mergePieceIntoNeighbor($bookID, $noteID, dir);
            notifyFleetChanged(); // 片数-1 → 舰队进度分母即时刷新
            await siyuan.pushMsg(dir < 0 ? tomatoI18n.已合并到上一槽 : tomatoI18n.已合并到下一槽, 2500);
            // 向上并=视点所在槽被删，跳保留槽（splitPiece 拆完 jumpTo 的对应物）；向下并视点不动
            if (dir < 0) await prog.jumpTo(r.keptDocID);
        } catch (e) {
            console.error("mergePieceFromBar failed", e);
            const msg = String((e as Error)?.message ?? "");
            if (msg.includes("kept piece done")) {
                await siyuan.pushMsg(tomatoI18n.该片已定稿不可移入, 2500);
            } else if (msg.includes("removed piece done")) {
                await siyuan.pushMsg(tomatoI18n.该片已定稿不可移出, 2500);
            } else {
                await siyuan.pushMsg(tomatoI18n.合并失败请重试, 2500);
            }
        }
    }

    /** 期5 汇编成稿（Pro）：书级入口（管理页同款签名）；Pro 验证+购买引导在 Box 内 */
    function compileWritingFromBar() {
        if (!$bookID) return;
        const box = progStorage.peekBookInfo($bookID)?.boxID;
        if (!box) return;
        void writingCompareBox.compileWritingBook($bookID, box);
    }

    // ---- □11 浮层族锚点：dispatch 透传最近一次点击坐标（按钮/浮条内均可作锚） ----
    let lastXY = { x: innerWidth / 2, y: innerHeight / 2 };
    function anchorXY(ev?: MouseEvent) {
        if (ev) lastXY = { x: ev.clientX, y: ev.clientY };
        return lastXY;
    }

    /** □11 路线图浮层（digest 态 tree 钮）：全摘抄树+本书批注 */
    /** □6 摘抄顺序遍历（digest 态 prev/next，bear 拍板双向纯浏览不删）：同书摘抄
     *  ctime 序线性走，与「全摘抄树」（tree 钮=跳转）互补=池内逐条走。flat 为
     *  ctime 降序（flat[0]=最新，startToLearn 同源）：next=更新的相邻 i-1、
     *  prev=更早的相邻 i+1；need-0930-01 边界改环绕（用户650189 拍板直接跳）：
     *  到头跳对端+toast 告知去向，单条书环绕目标=自身不跳只提示。跳转同树钮
     *  jumpTo 通道。 */
    async function jumpDigestNeighbor(step: 1 | -1) {
        const tree = await queryDigestTree($bookID);
        const i = tree.flat.findIndex(n => n.id === $noteID);
        if (i < 0) {
            await siyuan.pushMsg(isMaterialDoc ? tomatoI18n.未找到本条素材 : tomatoI18n.未找到本条摘抄);
            return;
        }
        const { target, wrapped } = digestNeighborWithWrap(tree.flat, i, step);
        if (!target || target.id === $noteID) {
            // matflow □1 素材文档语境：边界 toast 同池两套口径
            await siyuan.pushMsg(step > 0
                ? (isMaterialDoc ? tomatoI18n.已是最新一条素材 : tomatoI18n.已是最新一条摘抄)
                : (isMaterialDoc ? tomatoI18n.已是最早一条素材 : tomatoI18n.已是最早一条摘抄));
            return;
        }
        if (wrapped) {
            // 环绕告知去向（need-0930-01）：素材语境同池分叉两套口径
            await siyuan.pushMsg(step > 0
                ? (isMaterialDoc ? tomatoI18n.已到最新一条转入最早一条素材 : tomatoI18n.已到最新一条转入最早一条摘抄)
                : (isMaterialDoc ? tomatoI18n.已到最早一条转入最新一条素材 : tomatoI18n.已到最早一条转入最新一条摘抄));
        }
        void prog.jumpTo(target.id);
    }

    /** matflow B1 翻素材（0914 □2，槽片 matFlip 钮）：本书素材池洗牌轮转——未消化集
     *  随机起点起翻（槽片不在册），翻过去一条后 digest 态 prev/next 承接同一条走
     *  （nextFlipMaterial 环形同向）；空池/唯一未消化=当前 对症 toast 不跳。 */
    async function flipMaterial() {
        let tree;
        try {
            tree = await queryDigestTree($bookID);
        } catch {
            await siyuan.pushMsg(tomatoI18n.操作失败请重试, 2500); // 内核瞬断≠池空（review P2）
            return;
        }
        const cands = (tree?.flat ?? []).filter(n => !n.done).map(n => n.id);
        if (cands.length === 0) {
            await siyuan.pushMsg(tomatoI18n.素材池没有未消化素材);
            return;
        }
        const target = nextFlipMaterial(cands, $noteID ?? "");
        if (!target) {
            await siyuan.pushMsg(tomatoI18n.已是唯一未消化素材);
            return;
        }
        debugLog("matflow", `flip book=${$bookID} from=${$noteID ?? "-"} → ${target}`, "progressive");
        void prog.jumpTo(target);
    }

    function openTreePopover(ev?: MouseEvent) {
        openFloatPopover({
            title: tomatoI18n.路线图,
            x: anchorXY(ev).x, y: anchorXY(ev).y,
            component: DigestTreePopover,
            props: {
                bookID: $bookID,
                currentID: $noteID, // need-0930-02 当前摘抄行高亮
                onJump: (id: string) => {
                    closeFloatPopover();
                    void prog.jumpTo(id);
                },
            },
        });
    }

    /** bookcards □2：附属卡钮改道「本书卡清单」浮层（A' 清单态）。行点击=单篇复习
     *  （ctime 归属行，官方 card doc 通道）；尾钮「整夹一键复习」=原直开行为平移
     *  （bear 拍板留的快道）。bookID 打开时快照（ContentsPopover 同款防串台纪律） */
    function openBookCardsPopover(ev?: MouseEvent) {
        const bid = $bookID;
        if (!bid) return;
        openFloatPopover({
            title: tomatoI18n.本书卡清单,
            x: anchorXY(ev).x, y: anchorXY(ev).y,
            component: BookCardsPopover,
            props: {
                bookID: bid,
                onReview: (docID: string) => {
                    closeFloatPopover();
                    prog.openDocReview(docID);
                },
                onDeckReview: () => {
                    closeFloatPopover();
                    void prog.openBookCards(bid);
                },
            },
        });
    }

    /** □11 目录浮层（contents 钮改道）：书大纲标题列表。□1（2026-09-01）按态分语义：
     *  片态=跳原文标题位置（openOriginBook 定位原标题块；回程靠原文上的书态浮条
     *  「跳到分片」）+ 高亮当前位置；书态=跳对应分片（现状不动，readThisPiece）；
     *  free 态（650189）=跳本文档标题位置（自指 $noteID，同片态 openOriginBook 链路）。 */
    function openContentsPopover(ev?: MouseEvent) {
        // 态/书/片号同一时刻快照（review P2-2：onJump 闭包不混「打开时快照+点击时活读」，
        // 浮层开着时键盘切页签换态，旧浮层点击仍按打开时的语义走，自洽不串台）
        const isPiece = $kind === "piece";
        const isFree = $kind === "free"; // free 无书：大纲直查本文档，bid 自指
        const bid = isFree ? $noteID : $bookID;
        const pt = isPiece ? $point : null;
        openFloatPopover({
            title: tomatoI18n.打开目录,
            x: anchorXY(ev).x, y: anchorXY(ev).y,
            component: ContentsPopover,
            props: {
                bookID: bid,
                point: pt,
                onJump: (blockID: string) => {
                    closeFloatPopover();
                    if (isPiece || isFree) void prog.openOriginBook(bid, blockID);
                    else void prog.readThisPiece(blockID);
                },
                // □8 地图入口（目录↔地图同族：目录答顺序/地图答关系）。free 态无书池
                // 不给入口（bid 自指非真书）；bid 打开时快照同防串台纪律
                onOpenMap: isFree ? undefined : () => {
                    closeFloatPopover();
                    prog.openBookMapDialog(bid);
                },
            },
        });
    }

    /** □11 🗺 路线指引浮层（四态 map 钮）：「你在这里，能去哪」当前态出边列表；
     * 书态附仿写联动页脚——开浮层前 IAL 惰性探测本书是否已在仿写模式
     * （custom-recite-start，被动读属性非 import recite 状态），决定按钮进/删语义 */
    async function openRouteGuidePopover(ev?: MouseEvent) {
        let reciteOn = false;
        let onSendRecite: (() => void) | undefined;
        if ($kind === "book" && $bookID) {
            // 属性名 = recite constants.ts RECITE_START（"custom-recite-start"，recite 侧注明
            // 勿改名=稳定契约）；读失败与未入模式同形收敛 false——标签最坏失真，动作侧
            // togglePractice 会重读真实属性自主定向，破坏方向另有 confirm 保护（review P2）
            const attrs = await siyuan.getBlockAttrs($bookID).catch(() => null);
            reciteOn = !!attrs?.["custom-recite-start"];
            onSendRecite = () => {
                closeFloatPopover();
                void sendBookToRecite();
            };
        }
        openFloatPopover({
            title: tomatoI18n.路线指引,
            x: anchorXY(ev).x, y: anchorXY(ev).y,
            component: RouteGuidePopover,
            props: { kind: $kind, isMaterial: isMaterialDoc, reciteOn, onSendRecite }, // matflow □2：素材文档语境分叉（评审 P1-2）
        });
    }

    /** 仿写联动动作：未装仿写 toast 引导；已装转发 reciteTogglePractice（togglePractice
     * 作用于最近交互文档——书态浮条出场文档=本书；已入模式时 recite 侧自带 confirm 保护） */
    async function sendBookToRecite() {
        if (!prog.isReciteInstalled()) {
            await siyuan.pushMsg(tomatoI18n.未安装仿写提示, 2500);
            return;
        }
        await prog.sendToRecite();
    }

    /**
     * □27 仿写本片（副本练习，拍板 2026-08-30）：整片走整摘链路成永久副本（digestWholeDoc
     * 已 otab.open 自动打开）→ 对副本直接进仿写模式。片=读完即删（next primary）/重插清空
     * （含手写笔记），直接 on 片练习产物（批注+抽取/对比子文档挂片下）会陪葬，故走副本
     * （合摘抄永久留存哲学）。未装仿写恒可见 toast 引导（导流语义，同 □26 书态页脚）。
     */
    let pieceReciteInFlight = false; // 双击防抖：建副本+开练习约 1-2s，窗口内重入会双副本（review P2-4）
    async function runPieceRecite() {
        if (pieceReciteInFlight) return;
        if (!prog.isReciteInstalled()) {
            await siyuan.pushMsg(tomatoI18n.未安装仿写提示, 2500);
            return;
        }
        const protyle = resolveFloatDocProtyle();
        if (!protyle) {
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
            return;
        }
        // 闪卡预览 protyle 只含单块，整摘副本会静默缺内容（照 ProgressiveBtn 判据拦截，review P2-1）
        if (protyle.element?.classList?.contains("card__block")) {
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
            return;
        }
        pieceReciteInFlight = true;
        try {
            // forRecite（□28）：「仿写」前缀 + 副本前台打开（用户须被带到练习现场，不受
            // windowOpenStyle back/nop 档劫持——后台打开会让人留在原片+recite 背景错铺）
            const digestID = await digestWholeDoc(protyle, true);
            if (!digestID) return; // 空内容/目录未就绪已在链内 toast，不再叠加
            await prog.enterRecitePractice(digestID);
        } finally {
            pieceReciteInFlight = false;
        }
    }

    /** □29 摘抄清单大界面：浮层超量（>30 条）升级——搜索+全量，ShowAllBooks 同款 showDialog 挂载。
     *  freeDoc（群反馈 650189）：free 态传 $noteID 查本文档关联摘抄，标题/空态换「本文档」口径。
     *  期D manage 支路随 matfeed □2 收编进 prog.openManagePoolDialog（manage 态挂载
     *  单一事实源，浮条格/右键/旧浮层底入口三面共用），此处只服务清单态 */
    function openDigestAllDialog(freeDoc = false) {
        showDialog((target, dm) => {
            return mount(DigestAllDialog, {
                target,
                props: {
                    dm,
                    bookID: freeDoc ? $noteID : $bookID,
                    freeDoc,
                    onJumpDoc: (id: string) => {
                        dm.destroyBy();
                        void prog.jumpTo(id);
                    },
                },
            });
        }, {
            title: freeDoc ? tomatoI18n.本文档摘抄清单 : tomatoI18n.本书摘抄清单,
            width: events.isMobile ? "90vw" : undefined,
            // matflow P2（tailbatch □9）：高度自适应+70vh 封顶（原固定 700px：清单短时
            // 也撑满大空窗；矮视口再叠 90vh 钳）——清单内滚由组件根 max-height 链承接
            height: events.isMobile ? "180vw" : undefined,
        });
    }

    /** □11 原文侧追溯浮层（书态 traceUp 钮；□29 片态复用；free 态 650189）：本文档摘抄清单+当前块所属分片 */
    function openOriginDigestPopover(ev?: MouseEvent) {
        const s = events.selectedDivsSync(events.protyle?.protyle);
        // □29 片态定位直供浮条出场时解析的 $point（前端内存 ial 无属性窗口，选中笔记块/
        // 嵌套块/搬家块通吃——reasoning P1-1：按块反查会误报「不在分片索引中」）；
        // 书态选中块=书原文块，块 id 本身即索引键。free 无分片概念，locator 段传空不渲染
        const isPiece = $kind === "piece";
        // free 复用清单浮层：摘抄 ctime 自指 docID（resolveDigestOrigin self 支路），
        // bookID 传 $noteID 即查本文档关联摘抄（含摘抄上再摘抄的支路树）
        const isFree = $kind === "free";
        // 期D 写作书书态：清单=素材池，底部出「管理素材池」入口（批量发送大界面）；
        // matfeed □2 放宽到片态（isWritingDoc 两面同判定）并切 prog 直开通道。
        // 书身份快照（reasoning P1-1）：onManage/onJumpPiece 点击时活读 $bookID 会随
        // 键盘切页签漂移开错书——浮层列的是哪本书的清单，动作就跟哪本书
        const poolBookID = $bookID;
        openFloatPopover({
            title: isFree ? tomatoI18n.关联摘抄 : isWritingDoc ? tomatoI18n.本书素材 : tomatoI18n.本书摘抄, // matflow □2：写作语境标题跟钮名（语域收口，复用既有键）
            x: anchorXY(ev).x, y: anchorXY(ev).y,
            component: OriginDigestPopover,
            props: {
                bookID: isFree ? $noteID : $bookID,
                blockID: isPiece || isFree ? "" : (s?.ids?.at(0) ?? ""),
                point: isPiece ? $point : undefined,
                freeDoc: isFree,
                manage: isWritingDoc,
                onShowAll: () => {
                    closeFloatPopover();
                    openDigestAllDialog(isFree);
                },
                onManage: () => {
                    closeFloatPopover();
                    // 浮层开着键盘切页签不触发浮层外点关闭（openContentsPopover 同款快照纪律）：
                    // $bookID 点击时活读会开错书的池——开浮层前快照（reasoning P1-1）
                    void prog.openManagePoolDialog(poolBookID);
                },
                onJumpDoc: (id: string) => {
                    closeFloatPopover();
                    void prog.jumpTo(id);
                },
                onJumpPiece: (point: number) => {
                    closeFloatPopover();
                    // 同 P1-1：jumpToPiece 目标书跟浮层快照走（活读漂移=跳错书的片）
                    void prog.jumpToPiece(poolBookID, point);
                },
            },
        });
    }

    /** 主按钮 dispatch（公共组+场景组；id 对应 progFloatState.buildFloatButtons） */
    async function onBtn(id: string, ev?: MouseEvent) {
        switch (id) {
            case "digest":
                digOpen.set(!$digOpen);
                void digSubrankOpen.write(); // □2 持久记忆：set 只写内存，write 落盘（跨分片/跨会话记住）
                break;
            case "cards":
                openBookCardsPopover(ev);
                break;
            case "swap":
                // □4③ 写作书系文档（原书/槽片）：换书限定写作书集（noCount 导航）；
                // 阅读书语境=滚筒出下一本（原行为）
                await floatSwapBook(isWritingDoc ? $bookID : undefined);
                break;
            case "next":
                if ($kind === "digest") {
                    await jumpDigestNeighbor(1);
                    break;
                }
                // □4② 写作书片=槽：槽是用户定稿文档绝无删片语义，改槽导航（不删不计数）
                if (isWritingPiece) {
                    await prog.gotoWritingSlotPage($bookID, $noteID, 1);
                    break;
                }
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.deleteAndNext, $point);
                break;
            case "prev":
                if ($kind === "digest") {
                    await jumpDigestNeighbor(-1);
                    break;
                }
                if (isWritingPiece) {
                    await prog.gotoWritingSlotPage($bookID, $noteID, -1);
                    break;
                }
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.previous, $point);
                break;
            case "origin":
                if ($kind === "digest") {
                    await openOriginFromDigest();
                } else if ($kind === "piece") {
                    // 2026-08-31 升级：片态回原书带块级定位（原=仅打开原书文档）
                    await prog.returnToOriginFromPiece($noteID, $bookID);
                } else {
                    await prog.openOriginBook($bookID);
                }
                break;
            case "tree": // □11 路线图浮层（digest 态）：全摘抄树+本书批注，点击跳转
                openTreePopover(ev);
                break;
            case "addBook": // 📥 加书（□18 起三态常驻）：传 $noteID 锁定出场文档——无参走
                // getActiveDocID 会被闪卡预览/移动端漂到别的文档（reasoning review P1）
                await prog.addProgressiveReadingWithLock($noteID);
                break;
            case "continue":
                await prog.startToLearnWithLock($bookID);
                break;
            case "toPiece": {
                // □2 书态就地跳片：打开选中/光标块所在分片（≠continue=全局断点）。
                // 目标块双校验（reasoning review P1-1）：events.protyle 会被块引浮窗/搜索
                // 预览等非编辑器宿主劫持（setReadingPointMap 对一切带 .event 的 loaded 事件
                // 都写），光标兜底又是全局 selection——不校验会拿别文档的块去跳片、甚至
                // 改写别书的断点。解析按 $noteID 过滤，取块后 element.contains 再验一道。
                // □10：own 分支补「宿主是编辑器页签」过滤但不要求激活——按钮链身份源=浮条
                // 宿主 $noteID（分屏下可挂非激活页签），与命令链 getActiveProtyle 恒取激活
                // 页签语义不同构故不共用；块引浮窗预览恰为同文档时 own 只比 rootID 会劫持
                // 成功，element.contains 把主编辑器的合法选择误拒成 toast。判定=element
                // 自身带 data-id（编辑器页签的 protyle.element 即 tab.panelElement，唯一
                // 自带者；与出场链 isEditor 同构，不 import domUtils 避循环依赖）——勿改用
                // closest 上溯：搜索/反链/自定义页签的 protyle 是 panel 后代，closest 会把
                // 同型劫持误放行（review P1-1）。被滤后回落 find 兜底（页签编辑器在
                // getAllEditor editor 组恒先命中，依赖 app/src/layout/getAll.ts 组序）；移动端
                // 无页签 DOM 恒走 find 兜底，mobile.editor 在列行为等价。
                const own = events.protyle?.protyle;
                const protyle = own?.block?.rootID === $noteID && own?.element?.getAttribute("data-id") != null
                    ? own
                    : getAllEditor().find(p => p?.protyle?.block?.rootID === $noteID)?.protyle ?? null;
                const info = events.selectedDivsSync(protyle);
                const sel0 = info?.selected?.[0];
                const blockID = sel0 && info.element?.contains(sel0) ? info.ids.at(0) : undefined;
                if (!blockID) {
                    await siyuan.pushMsg(tomatoI18n.请选择段落块进行跳转);
                    break;
                }
                await prog.readThisPiece(blockID);
                break;
            }
            case "summary":
                await prog.openDigestSummary($bookID);
                break;
            case "archive":
                await prog.archiveBookWithConfirm($bookID);
                break;
            case "recite":
                // □27 跨态异义：片态=仿写本片（副本练习，本片易逝不直接 on 片）；摘抄态=把摘抄送进仿写
                if ($kind === "piece") {
                    await runPieceRecite();
                } else {
                    await prog.sendToRecite();
                }
                break;
            case "revisit": // □7 ✧ 复访动作组（digest 态）：两态菜单；动作落盘后复查红点
                // 期2 □2 A：bookID 传 ✧ 菜单四态标题（卡组判定按书夹查）
                await openDigestReviewMenu($noteID, ev ?? { clientX: 0, clientY: 0 }, () => probeRevisitDue(), $bookID);
                break;
            case "whole": // freepool 扩容（09-12）：free 态池钮/平铺格——与子排点击同链复用
            case "splitinplace": // onDig（whole=浮条身份整摘；splitinplace=选中块就地断句，Pro 门禁在执行层）
                await onDig(id);
                break;
            case "resetHere": // rollerquota □3 入口③（EXTRA_MAIN 池钮，首行/平铺两路分发）：钉
                // point 到当前片（经文件树/搜索/反链等非浮条通道翻到旧片时用——prev 回看自身
                // 就写 point-1，本钮在 prev 后点击是同值 no-op）。纯写 books.json 不碰分片/摘抄/当日账；
                // 写作书无阅读进度（同删除族守卫理由：概念不适用，指路文案非拦截错误）
                if (isWritingPiece) {
                    await siyuan.pushMsg(tomatoI18n.写作书没有阅读进度, 2500);
                    break;
                }
                await progStorage.gotoBlock($bookID, $point);
                notifyFleetChanged();
                await siyuan.pushMsg(tomatoI18n.已重置到这个分片);
                break;
            case "nextPure": // 托盘动作勾上首行后走首行入口，同平铺区低频通道
            case "delBack":
            case "quit":
                await onLowFreq(id);
                break;
            default: {
                // □14c：低频/高级钮拖上首行后的点击路由（与上两组 id 集不相交；
                // ev 透传给浮层族当锚点——review P2：contents/map 拖上首行不丢坐标）
                const adv = ADV_ITEM_MAP.get(id);
                if (adv) await runAdv(adv);
                else await onLowFreq(id, ev);
            }
        }
    }

    /** □14c 首行钮 tooltip 分派：池钮走 TIPS、低频走 FLAT_TIPS、高级走三行制（含快捷键行）；
     *  □30 高级 Pro 钮未激活追加尾注行（前三分支的 id 不在 ADV_ITEM_MAP，无需尾注） */
    const mainTip = (id: string): string => {
        // □27 recite 跨态异义：片态=仿写本片（FLAT_TIPS），digest 态=把摘抄送进仿写（TIPS）
        if (id === "recite" && $kind === "piece") return FLAT_TIPS[id]();
        if (TIPS[id]) return TIPS[id]();
        if (FLAT_TIPS[id]) return FLAT_TIPS[id]();
        const it = ADV_ITEM_MAP.get(id);
        if (it) return tip3(it.label(), ADV_USAGE[id]?.() ?? it.label(), it.spec.w()) + proNote(isAdvPro(id));
        return id;
    };

    /** 摘抄态回原书：□16 智能链（progref→片/文档→序号重切→书），逻辑在 Progressive.openOriginFromDigest */
    async function openOriginFromDigest() {
        const ids = events.selectedDivsSync(events.protyle?.protyle)?.ids ?? [];
        await prog.openOriginFromDigest($noteID, ids);
    }

    // ---- □11 digest 态路径胶囊：显示降级后实际可达目标（书名 / 父摘抄），点击走四级链 ----
    let crumbs = $state("");
    $effect(() => {
        const id = $noteID;
        void $kind;            // 态换代重求值
        crumbs = "";
        if ($kind !== "digest" || !id) return;
        void prog.digestCrumbs(id).then(t => {
            if (get(noteID) === id) crumbs = t; // 竞态守卫：翻页后不回写旧值
        }).catch(() => { }); // API 异常静默——胶囊是装饰层不报错打扰（review P2）
    });

    // ---- □7 复访到期红点（digest 态 revisit 钮角）：读文档 IAL 解析 due。不走出场链
    //      attrs 快照——□8 后补入口刚打的键巨书实测 24s+ 才反映进快照，直查内核真值
    //      （单文档 getBlockAttrs 轻查询）；菜单动作后 onApplied 复查，完成/推迟/移除即灭点。
    //      期2 □2 B 双源化：文档内 think 块级到期也点亮红点（SQL 直查真值，不走快照）----
    let revisitDue = $state(false);
    function probeRevisitDue(id = $noteID) {
        if (!id) return;
        const now = Date.now();
        void siyuan.getBlockAttrs(id).then(attrs => {
            if (get(noteID) !== id) return; // 竞态守卫：翻页后不回写旧值（crumbs 同款）
            const s = parseReview(attrs?.[PdigestReviewKey]);
            revisitDue = !!s && isDue(s, now);
        }).catch(() => { }); // 装饰层不报错打扰
        void siyuan.sql(
            `select a.value as v from attributes as a where a.name="${ReviewKey}" and a.root_id="${id}" limit 100`,
        ).then((rows: any[]) => {
            if (get(noteID) !== id) return;
            // think 多块任一到期即亮；done/垃圾值 parseReview 过滤（与 digestStateOf 口径一致）
            const thinkDue = (rows ?? []).some(r => {
                const s = parseReview(r?.v);
                return !!s && s.mode !== "done" && isDue(s, now);
            });
            if (thinkDue) revisitDue = true; // 只置亮不置灭——pdigest 分支是唯一灭点，竞态下宁误亮勿漏
        }).catch(() => { });
    }
    $effect(() => {
        const id = $noteID;
        void $kind;            // 态换代重求值
        revisitDue = false;
        if ($kind === "digest" && id) probeRevisitDue(id);
    });

    // ---- need-0924-03 入槽入口按需出现（鸟三轮收敛拍板）：有在写的注册书才渲染
    //      「直接入槽」/摘抄态「入槽」钮，手动开关恒可藏。探测=hasActiveWritingBooks
    //      轻探测（storage 内存读零 SQL，微任务级返回）；show/kind 沿刷新——写作书
    //      集合与当前文档无关，noteID 沿不跑防翻片重复探测。探测异常 fail-soft=按
    //      显示（功能宁在勿丢；点开菜单本就有空态 toast 兜底）----
    let slotEntrySeen = $state(false);
    $effect(() => {
        if (!$show) return;
        void $kind;
        void hasActiveWritingBooks().then(v => { slotEntrySeen = v; })
            .catch(() => { slotEntrySeen = true; });
    });
    const slotEntryOK = $derived(slotEntrySeen && $floatbarSlotEntryShow);

    /** 平铺区低频段旧动作（HtmlCBType 单入口）+ □11 浮层族改道 */
    async function onLowFreq(id: string, ev?: MouseEvent) {
        // □4 review P1-2：删除/清空/重插族面向阅读分片（一次性餐具），写作槽=用户定稿
        // 文档绝无删片语义（本包原则）——refill/clean/delBack/delExit/delSwap（delswap □1）
        // 五口统一前置拦截（onBtn 首行 default 分支也汇入此处，单点守卫覆盖首行+平铺两面）
        if (isWritingPiece && (id === "refill" || id === "clean" || id === "delBack" || id === "delExit" || id === "delSwap")) {
            await siyuan.pushMsg(tomatoI18n.写作槽不支持删除类操作, 2500);
            return;
        }
        switch (id) {
            case "contents": // □11：contents 文档机制退役，改弹目录浮层
                openContentsPopover(ev);
                break;
            case "map": // □11 路线指引浮层（四态通用）；书态附仿写联动页脚
                await openRouteGuidePopover(ev);
                break;
            case "traceUp": // □11 原文侧追溯浮层（书态）
                openOriginDigestPopover(ev);
                break;
            case "managePool": // □2 入口前移：写作书系文档（原书/槽片/片副本）一级直开素材池管理大界面
                void prog.openManagePoolDialog($bookID);
                break;
            case "slotList": // □4④ 本书槽列表菜单：全槽（含定稿）+当前标记，点击直达
                await prog.openWritingSlotList(ev ?? { clientX: 0, clientY: 0 }, $bookID, $noteID);
                break;
            case "matFlip": // matflow B1 翻素材（0914 □2）：洗牌轮转跳下一条未消化素材
                await flipMaterial();
                break;
            case "matDel": { // matflow（0914 □2 出口）：当前素材文档删除（confirm 后连本体）
                const docID = $noteID; // confirm 悬窗期防 $noteID 漂移（P1-2 捕获纪律）
                if (!docID || matOpInFlight) break;
                confirm("⚠️", tomatoI18n.删除素材确认(1), () => void (async () => {
                    if (matOpInFlight) return; // matflow P2：confirm 回调双发闸
                    matOpInFlight = true;
                    try {
                        // □3：单篇删除，lastSources 至多 1 项（最后线索才提醒出处）
                        const { n, lastSources } = await removeMaterialDocs([docID]);
                        await siyuan.pushMsg(n > 0
                            ? (lastSources.length > 0 ? tomatoI18n.已删除素材最后线索(lastSources[0]) : tomatoI18n.已删除素材)
                            : tomatoI18n.操作失败请重试, 2500);
                        // 本体已删浮条退场；confirm 悬窗期用户可能已切页签——只收本篇的
                        //（review P2：迟到回调误杀新文档浮条，crumbs 同款守卫）
                        if (get(noteID) === docID) show.set(false);
                    } catch (e) {
                        console.error("matDel failed", e);
                        await siyuan.pushMsg(tomatoI18n.操作失败请重试, 2500);
                    } finally {
                        matOpInFlight = false;
                    }
                })());
                break;
            }
            case "matOut": { // matflow（0914 □2+□5 两档并存）：当前素材转出为摘抄落总夹
                const docID = $noteID;
                if (!docID || matOpInFlight) break;
                confirm("⚠️", tomatoI18n.转出为摘抄确认(1), () => void (async () => {
                    if (matOpInFlight) return; // matflow P2：confirm 回调双发闸
                    matOpInFlight = true;
                    try {
                        await transferMaterialOut(docID);
                        await siyuan.pushMsg(tomatoI18n.已转出为摘抄);
                        // matflow P2（tailbatch □9）：转出后立即重判浮条态（原只退场、切页签
                        // 才重出场）——文档已转普通摘抄，progressiveBtnFloating 按新身份重出
                        //（confirm 悬窗期切页签只重判当前文档，迟回调不误伤新文档）
                        const cur = events.currentProtyle();
                        if (cur && get(noteID) === docID) await progressiveBtnFloating(cur);
                        else if (get(noteID) === docID) show.set(false);
                    } catch (e) {
                        console.error("matOut failed", e);
                        await siyuan.pushMsg(tomatoI18n.操作失败请重试, 2500);
                    } finally {
                        matOpInFlight = false;
                    }
                })());
                break;
            }
            case "refill": // □22 重插翻新：断句选档菜单 → confirm 清空警告 → refillPiece。
                // 2026-10-18 群反馈 650189 摘抄版：digest 态按行血缘（custom-progref）重拉
                // digestRefill——档位滤 null（摘抄无书级 auto）、confirm 换摘抄专用警告；
                // 写作槽守卫（上方 isWritingPiece 拦截）不受影响，素材文档（digest 态）
                // 照常可用、confirm 警告兜底
                if ($kind === "digest") {
                    // digestID 开菜单前捕获（P1-2 纪律，matDel/openSlotMenuForDigest 同款）：选档
                    // 菜单+confirm 两层悬窗期切页签后 $noteID 漂到新文档，懒读会对错文档 clearAll
                    const digestID = $noteID;
                    openRefillMenu(ev ?? { clientX: 0, clientY: 0 },
                        stype => prog.digestRefill(digestID, stype as AsList | "no"),
                        {
                            confirmTitle: tomatoI18n.摘抄重插确认标题,
                            confirmContent: tomatoI18n.摘抄重插确认内容,
                            modes: DIGEST_REFILL_MODES,
                        });
                    break;
                }
                { // 片态同款（low-1 一起修）：开菜单前捕获，防两层悬窗期漂到新文档/新书；
                  // 块内 const $store 触发 svelte 订阅域限制，走 get() 同步快照（crumbs 竞态守卫同款）
                    const curBookID = get(bookID), curNoteID = get(noteID), curPoint = get(point);
                    openRefillMenu(ev ?? { clientX: 0, clientY: 0 },
                        stype => prog.refillPiece(curBookID, curNoteID, curPoint, stype));
                }
                break;
            case "clean":
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.cleanOriginText, $point);
                break;
            case "nextPure": // 纯前进不删（旧浮条「下一个分片」，v5 曾丢入口、平铺区找回）；□4② 写作书=槽导航（HtmlCBType.next 带计数不适用）
                if (isWritingPiece) {
                    await prog.gotoWritingSlotPage($bookID, $noteID, 1);
                    break;
                }
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.next, $point);
                break;
            case "delBack":
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.deleteAndBack, $point);
                break;
            case "delExit":
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.deleteAndExit, $point);
                break;
            case "delSwap": // delswap □1（650189 鸟反馈）：删本片+轮转下一本书——满额时也可用（语义注释见 Progressive.deleteAndSwap case）
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.deleteAndSwap, $point);
                break;
            case "quit": // 关闭分片（退出分片模式，不删）
                await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.quit, $point);
                break;
            case "ignore":
                if ($kind === "free") {
                    // 期2「不再推送」：该源文档全部摘抄的复访批量移除（confirm 后执行；
                    // 书忽略与复访正交——free 态不走 ignoreBook）
                    confirm("", tomatoI18n.不再推送复访确认, async () => {
                        const n = await removeRevisitBySource($noteID);
                        await siyuan.pushMsg(n > 0 ? tomatoI18n.已移除N条复访(n) : tomatoI18n.暂无复访摘抄);
                    });
                } else {
                    await prog.htmlBlockReadNextPeice($bookID, $noteID, HtmlCBType.ignoreBook, $point);
                }
                break;
        }
    }

    /** 平铺区分发：池钮（未勾落平铺区）走首行动作同款，其余走低频通道。
     *  recite（□27）在 EXTRA_MAIN 池但不在 PIECE_MAIN_POOL——不并入则落进
     *  onLowFreq 的 switch 静默吞掉（e2e 实锤：无 toast 无副本零报错），须并入池分流。
     *  revisit/tree/summary/continue/toPiece/archive（2026-09-10 digest/book 态池钮）
     *  与 whole/splitinplace（09-12 freepool 扩容，free 态池钮）同理并入——池钮落
     *  平铺区一律走首行动作（onBtn 有全量 case） */
    const FLAT_POOL_IDS = new Set([...PIECE_MAIN_POOL, ...PIECE_TRAY_POOL, "recite",
        "revisit", "tree", "summary", "continue", "toPiece", "archive", "whole", "splitinplace", "resetHere"]);
    function onFlat(id: string, ev?: MouseEvent) {
        if (FLAT_POOL_IDS.has(id)) {
            void onBtn(id, ev);
            return;
        }
        void onLowFreq(id, ev);
    }

    // ============ 高级功能四组（v5 □7 制卡/收集/提取整理族收编 + □10 收进平铺区常驻铺开；
    // □30 起 VIP 项未激活也渲染：prog-fb-pro 灰档（body.prog-unpaid 控显隐）+ tooltip 尾注
    // + 点击引导 toast——灰掉的功能本身就是广告位；菜单/命令通道门禁仍在 winHotkey.menu/cmd） ============

    /** 平铺区高级项：spec=winHotkey 返回（VIP 门禁/平台快捷键；langText 退役出 tooltip——□11 名行用格内短标签），label=格内短标签，run 点击时执行 */
    interface AdvItem {
        id: string;
        icon: string;
        label: () => string;
        spec: { menu: () => boolean; w: () => string; vip?: boolean };
        run: (protyle: IProtyle, ctx: { markKey: string }) => void | Promise<void>;
    }

    // 分组即渲染顺序（制卡 | 收集 | 移动 | 提取整理），组界沿 .prog-fb-adv-group 容器；
    // icon 一律 progIcons 线稿（spec.icon 是 emoji/思源原生名，不再使用），语义映射：
    // 多行标记→iconProgMulti、收集→iconProgCollect（□2 托盘+笔）、去色→iconProgNoColor（□2 墨滴+ban）
    // □11 三行制第三行快捷键只有高级组有（spec.w() 平台化值）；card/multi 与子排同 id 不同义
    const ADV_USAGE: Record<string, () => string> = {
        card: () => tomatoI18n.tip制卡,
        cardHere: () => tomatoI18n.tip原地制卡,
        cardDailyN: () => tomatoI18n.tip制卡无引用,
        multi: () => tomatoI18n.tip多行,
        collect: () => tomatoI18n.tip收集,
        movePrev: () => tomatoI18n.tip移上一片,
        moveNext: () => tomatoI18n.tip移下一片,
        extractAll: () => tomatoI18n.tip提取全部,
        extractEnd: () => tomatoI18n.tip提取到底,
        extract: () => tomatoI18n.tip提取笔记,
        noColor: () => tomatoI18n.tip去色,
        reColor: () => tomatoI18n.tip恢复颜色,
        merge: () => tomatoI18n.tip合并,
    };
    const ADV_GROUPS: AdvItem[][] = [
        [
            { id: "card", icon: "iconProgCardAdd", label: () => tomatoI18n.制卡, spec: flashBox制卡, run: p => flashBox.makeCard(p, CardType.None) },
            { id: "cardHere", icon: "iconProgCardHere", label: () => tomatoI18n.原地制卡短, spec: flashBox原地制卡, run: p => flashBox.makeCard(p, CardType.Here) },
            { id: "cardDailyN", icon: "iconProgCardDailyN", label: () => tomatoI18n.制卡无引用, spec: flashBox制卡并发到dailycard无引用, run: p => flashBox.makeCard(p, CardType.None, undefined, true) },
            { id: "multi", icon: "iconProgMulti", label: () => tomatoI18n.多行, spec: flashBox多行标记, run: p => flashBox.multilineMark(p) },
        ],
        [
            { id: "collect", icon: "iconProgCollect", label: () => tomatoI18n.收集, spec: PieceSummaryBox收集内容到文件, run: p => pieceSummaryBox.copyBlocks(p) },
        ],
        [
            { id: "movePrev", icon: "iconProgMoveUp", label: () => tomatoI18n.移上一片, spec: PieceMovingBox移动到上一分片内, run: p => pieceMovingBox.move(p, -1) },
            { id: "moveNext", icon: "iconProgMoveDown", label: () => tomatoI18n.移下一片, spec: PieceMovingBox移动到下一分片内, run: p => pieceMovingBox.move(p, 1) },
        ],
        [
            { id: "extractAll", icon: "iconProgExtractAll", label: () => tomatoI18n.提取全部, spec: WC提取所有分片的笔记, run: (p, c) => writingCompareBox.extractAllNotes(p, c.markKey) },
            { id: "extractEnd", icon: "iconProgExtractEnd", label: () => tomatoI18n.提取到底, spec: WC提取笔记到底部, run: p => writingCompareBox.extractNotes2bottom(p) },
            { id: "extract", icon: "iconProgExtract", label: () => tomatoI18n.提取笔记, spec: WC提取笔记, run: (p, c) => writingCompareBox.extractNotes(p.block?.rootID ?? "", p.notebookId, c.markKey) },
            { id: "noColor", icon: "iconProgNoColor", label: () => tomatoI18n.去色, spec: WC去除笔记颜色, run: p => writingCompareBox.noColor(p) },
            { id: "reColor", icon: "iconProgRecolor", label: () => tomatoI18n.恢复颜色, spec: WC恢复笔记颜色, run: p => writingCompareBox.noColor(p, false) },
            { id: "merge", icon: "iconProgMerge", label: () => tomatoI18n.合并, spec: WC合并所有分片到新文件, run: (p, c) => writingCompareBox.extractAsBook(p.notebookId, p.block?.rootID ?? "", p.notebookId, c.markKey) },
            // 「对比原文」已退役（□9）：仿写对比归 recite，组 7→6
        ],
    ];

    /** □14c 高级项 id → AdvItem（拖上首行后的 tooltip/点击路由复用） */
    const ADV_ITEM_MAP = new Map(ADV_GROUPS.flat().map(it => [it.id, it]));

    /** □2 统一平铺格钮 resolver：活界拖拽后 adv id 可落低频段、池钮可落高级组——按
     *  ADV_ITEM_MAP 有无分派渲染源（icon/label/tip/click 两族各自完整），模板不再两处
     * 各写一套。digest 池钮的「收起」特判在 tip 内保留（aria-label 与展开态同口径）；
     *  ghost=池 spec 退出/弱化语义（isFlatGhost，vision P1-1）模板挂弱化档 */
    function flatCell(id: string): { icon: string; label: string; tip: string; pro: boolean; ghost: boolean; onclick: (e: MouseEvent) => void } {
        const it = ADV_ITEM_MAP.get(id);
        if (it) return {
            icon: it.icon,
            label: it.label(),
            tip: tip3(it.label(), ADV_USAGE[id]?.() ?? it.label(), it.spec.w()) + proNote(it.spec.vip === true),
            pro: it.spec.vip === true,
            ghost: false,
            onclick: () => void runAdv(it),
        };
        return {
            icon: flatIcon(id),
            label: FLAT_LABELS[id]?.() ?? id,
            tip: (($digOpen && id === "digest") ? tomatoI18n.收起 : (FLAT_TIPS[id]?.() ?? id)) + proNote(isAdvPro(id)),
            pro: isAdvPro(id),
            ghost: isFlatGhost($kind ?? "free", id),
            onclick: (e) => onFlat(id, e),
        };
    }

    // ---- □30 门禁可视化：Pro 判定 + tooltip 尾注 ----
    // vip 单一事实源=winHotkey 第五参（spec.vip）；progPaid null（verify 未回）按付费态
    // 渲染不闪灰（FleetFlame 先例），verify 失败后 $progPaid=false 灰档/尾注/引导齐活
    const isAdvPro = (id: string) => ADV_ITEM_MAP.get(id)?.spec.vip === true;
    const proNote = (pro: boolean) => (pro && $progPaid === false) ? `\n${tomatoI18n.Pro功能尾注}` : "";

    /** 浮条身份文档的 protyle 解析（whole/adv/仿写本片族：操作对象=浮条所示文档）：
     *  $noteID 直查优先——出场链 300ms debounce 窗口内 events.protyle 已指向新文档而
     *  浮条仍显示旧文档，events 优先会静默操作错对象（□3 review P1-1）。不 import
     *  docUtils（circular dep 破坏构建） */
    function resolveFloatDocProtyle(): IProtyle | null {
        return getAllEditor().find(p => p?.protyle?.block?.rootID === $noteID)?.protyle
            ?? events.protyle?.protyle
            ?? null;
    }

    async function runAdv(it: AdvItem) {
        // □30 未激活点击引导（灰但可点，歧义由点击反馈消解）；快捷键通道门禁另在 winHotkey.cmd
        if (it.spec.vip && $progPaid === false) {
            await siyuan.pushMsg(tomatoI18n.Pro功能尾注, 2500);
            return;
        }
        const protyle = resolveFloatDocProtyle();
        // digestpool：digest 态 card 族入池后 runAdv 的操作对象=浮条身份文档（摘抄文档本身），
        // 时间线留痕（e2e 断言查 Loki：protyle 漂到别文档=操作错对象）
        debugLog("floatbar", `runAdv id=${it.id} kind=${$kind ?? "?"} protyle=${protyle?.block?.rootID ?? "null"}`);
        if (!protyle) {
            // □10 常驻化后失去旧 toggleAdv 的「解析不出编辑器不展开」守卫——格可见但点了
            // 没反应违反直觉，toast 兜底（reasoning review P2）
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
            return;
        }
        const { markKey } = isProtylePiece(protyle);
        await it.run(protyle, { markKey });
    }

    /** 常驻求值（□10 平铺区无开合态）：□30 起 VIP 项未激活也渲染（灰档+点击引导），
     * 菜单/命令通道的门禁仍在 winHotkey.menu/cmd 生效；store 门（menu 的另一半）只对
     * 非 vip 项照旧过滤——七个 vip 项目前均无 store 参数，未来给 vip 项挂 store 开关时
     * 须改此条件（否则 store 关闭仍渲染，review P2 备案）。空组由模板层滤（□2 活界：
     * 此处滤空组会让组序与 FLAT_SEG_IDS 漂移——manifest 段名错位）。□2 制卡族全态
     * 放开（09-13）：组开放面按态走 advGroupIndexesForKind 单一事实源（片态全四组、
     * 非片态桌面仅制卡组、移动端维持片态门）。menu() 内的门是普通模块读取（非响应式）
     * 追踪不到——借 $noteID 做换代信号：翻片必换 noteID，至少保证每片重求值一次（如今
     * 激活主路径必 reload + $progPaid 响应式即生效，换代信号只服务 store 门项显隐）。
     * □14c：已进首行清单的高级项从组里滤除（拖上首行的钮不在平铺区重复出现）。
     * 双源重叠（digest 态 low 池已含制卡族=digestpool）由段合成入口去重兜底（□1 根因：
     * keyed each 重复 key 静默崩），见 progFloatState.dedupFlatSegs */
    const inherentAdv = $derived.by(() => {
        void $noteID;
        const open = new Set(advGroupIndexesForKind($kind, isMobile));
        const inMain = new Set(mainIds);
        return ADV_GROUPS.map((g, gi) => open.has(gi)
            ? g.filter(it => (it.spec.menu() || it.spec.vip) && !inMain.has(it.id))
            : []);
    });

    // □2 平铺区二级编排（progtail，群 650189「二级工具无法拖动排序」）：固有段位 × 用户
    // manifest 合成最终编排（manifest 按 kind 分份，浮条单例复用 kind 切换随 derived 换源）。
    // 定义须在 inherentAdv 之后（$derived 直接表达式前向引用过不了 TS2448；消费方全在
    // 函数体/模板层）。matflow（0914）：managePool/slotList 不在 low 池——写作书系钉进
    // writingCluster 簇（旧 withManagePool 钉回已随簇化退役）。
    // 移动端不跟随（bear 拍板）：顶栏固定编排——桌面自定义跨段布局不投影到窄屏顶栏
    // （canDrag=false 编辑不可达，显示跟随只会造成两端不一致的困惑），照固有段位渲染
    const flatSegs = $derived(
        $kind == null ? { low: [], adv: [] }
            : isMobile
                ? dedupFlatSegs({
                    low: buildFlatCells($kind, { mainIds, reciteInstalled: prog.isReciteInstalled() }),
                    adv: inherentAdv.map(g => g.map(it => it.id)),
                })
            : applyFlatManifest(
                {
                    low: buildFlatCells($kind, { mainIds, reciteInstalled: prog.isReciteInstalled() }),
                    adv: inherentAdv.map(g => g.map(it => it.id)),
                },
                $floatbarFlatManifest[$kind] ?? {},
            ),
    );
    // matflow：traceUp 写作语境归簇（writingCluster 首格）——渲染层从 low 与 adv 各段一并
    // 滤除（review P1-1：manifest 可把 traceUp 指派进高级组，只滤 low=簇+组双渲染）；manifest
    // 写路径（onSegDrop）仍用 flatSegs 原始序，用户编排不丢
    const flatView = $derived(
        !isWritingDoc ? flatSegs
            : {
                low: flatSegs.low.filter(id => id !== "traceUp"),
                adv: flatSegs.adv.map(g => g.filter(id => id !== "traceUp")),
            },
    );
    const flatCells = $derived($kind == null ? [] : flatView.low);

    // ============ 摘抄子排（✂ inline 展开的去向分诊，docs/prog-v5-floatbar-design.md §4） ============

    /** 子排选中类动作的 protyle 解析兜底（runDigest/runWord 共用）：语义=跟随用户当前
     *  操作现场，events.protyle（点过编辑器才有值，?id= 冷启动不算）优先——用户刚在
     *  别的文档选中块时摘的是现场选中块；解析不出按浮条出场文档 ID 直查兜底，再不出
     *  toast（与 runAdv 同口径，review P2：静默 return=点了没反应违反直觉）。whole/
     *  adv/仿写本片族走 resolveFloatDocProtyle（浮条身份），勿混用 */
    function resolveSubrankProtyle(): IProtyle | null {
        return events.protyle?.protyle
            ?? getAllEditor().find(p => p?.protyle?.block?.rootID === $noteID)?.protyle
            ?? null;
    }

    async function runDigest(split = false, question = false, cardMode?: string, review = false, landingOverride?: "source" | "central") {
        const protyle = resolveSubrankProtyle();
        if (!protyle) {
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
            return;
        }
        const s = await events.selectedDivs(protyle, { fine: true }); // fbfeat □5：容器内拖蓝收真选子块
        if (!s || s.ids.length === 0) {
            await siyuan.pushMsg(tomatoI18n.请先选择要摘抄的块);
            return;
        }
        const di = await initDi(s, protyle, digestProgressiveBox.settings);
        if (cardMode) di.cardMode = cardMode; // 去向级覆盖，不 saveCardMode 不改书全局
        if (landingOverride) di.landingOverride = landingOverride; // □4 落点同款覆盖语义
        await di.digest(split, question, review);
    }

    async function runWord(ai = false) {
        const protyle = resolveSubrankProtyle();
        if (!protyle) {
            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
            return;
        }
        const s = await events.selectedDivs(protyle);
        if (!s?.rangeText) {
            await siyuan.pushMsg(tomatoI18n.请先选中文本);
            return;
        }
        const di = await initDi(s, protyle, digestProgressiveBox.settings);
        const word = new WordBuilder(digestProgressiveBox.settings);
        word.plugin = digestProgressiveBox.plugin;
        word.anchorID = di.anchorID;
        word.docID = s.docID;
        word.boxID = s.boxID;
        word.docName = s.docName;
        word.rangeText = s.rangeText;
        word.bookID = di.bookID;
        word.allText = di.allText;
        await word.digest(false, ai); // □19：ai=true 走 AI 翻译造句（Pro 门禁在 wordsUtils 层，unpaid 引导）
    }

    async function onDig(id: DigSubrankId, ev?: MouseEvent) {
        switch (id) {
            case "inbox":
                await runDigest();
                break;
            case "tobook": // □4 落点变体：显式挂书/源侧（覆盖全局档，一次性）
                await runDigest(false, false, undefined, false, "source");
                break;
            case "tohub": // □4 落点变体：显式归总夹（书/非书统一，覆盖全局档，一次性）
                await runDigest(false, false, undefined, false, "central");
                break;
            case "splitinplace": { // 就地断句（2026-09-09）：选中段落块原位拆句，改的是原文档（Pro）。
                // 0914 □5 起与命令通道同守卫链（splitInPlaceCommand：book 拒/piece 放行+
                // 护卡拦截——浮窗子排不再有独立的放行口径）
                const protyle = resolveSubrankProtyle();
                if (!protyle) {
                    await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
                    break;
                }
                await splitInPlaceCommand(protyle);
                break;
            }
            case "think":
                await runDigest(false, true);
                break;
            case "card":
                await runDigest(false, false, CARD_RECITE); // 每个摘抄都加入闪卡（cardMode 档位，与「执行摘抄(背诵)」命令同源）
                break;
            case "review": // 期2 复访档：摘抄+文档级滚动复习入队（cardMode 跟随书设置，不覆盖）
                await runDigest(false, false, undefined, true);
                break;
            case "word":
                await runWord();
                break;
            case "wordai": // □19 生词 AI：入口可见，收费点见 wordsUtils 门禁
                await runWord(true);
                break;
            case "write":
                // □27 片态同口径分流：仿写 write 钮在片态=副本练习（与首行 recite 钮语义统一，
                // 原直接 on 片行为与删片/重插冲突）；摘抄/自由态=原语义直接开练
                if ($kind === "piece") {
                    await runPieceRecite();
                } else {
                    await prog.sendToRecite();
                }
                break;
            case "sched": // v5 □12：选中块附加/调整重访调度（独立菜单，见 reviewMenu.ts）
                {
                    const ids = events.selectedDivsSync(events.protyle?.protyle)?.ids ?? [];
                    if (ids.length === 0) {
                        await siyuan.pushMsg(tomatoI18n.请先选择要摘抄的块);
                        return;
                    }
                    await openReviewSchedMenu(ids, ev ?? { clientX: innerWidth / 2, clientY: innerHeight / 2 });
                }
                break;
                case "whole": // □16 整摘：整片/整文 → digest 副本上散吧散吧（无需选中）；
                    // 浮条身份解析（□3 review P1-1：错位窗口内 events 优先会摘错文档）
                    {
                        const protyle = resolveFloatDocProtyle();
                        if (protyle) {
                            await digestWholeDoc(protyle);
                        } else {
                            // 反馈口径与 runPieceRecite 一致（□28 review P2-4：静默吞点击易误判按钮失灵）
                            await siyuan.pushMsg(tomatoI18n.分片编辑器未就绪);
                        }
                    }
                    break;
            case "batchpool": // progfeatpool 件4：批量整理摘抄（对所属书摘抄清单开选择器）。
                // bookID 点击时捕获（切页签漂移防护同 openSlotMenuForDigest P1-2 纪律）；
                // free 态无所属书=钮不上排（digestSubrankIds 态过滤），此处空值兜底 toast
                {
                    const ctxBookID = $bookID;
                    if (!ctxBookID) {
                        await siyuan.pushMsg(tomatoI18n.无法识别所属书);
                        break;
                    }
                    prog.openBatchPoolDialog(ctxBookID);
                }
                break;
            default: {
                // 穷尽断言（review P2 备案）：联合加新 id 漏写 case = 编译错而非点击静默
                const _exhaustive: never = id;
                void _exhaustive;
            }
        }
    }

    function closeOverlays(_ev: MouseEvent) {
        // 摘抄子排 2026-08-31 起常驻（展开浮条即出现）：编辑器内点选/划选不再收起子排——
        // 收起只走首行 ✂ 切换（旧行为「点外面即收」逼用户每轮重开，正是要治的摩擦）。
        // .prog-topbar/.prog-popover 历史豁免随收起语义一并失效，仅留 tooltip 交互即隐。
        hideTip(); // 交互即隐：拖浮条/点按钮时锚要动，fixed 气泡不跟随
    }

    // ---- 浮条 tooltip：自建单例（□1 根治版，协议在 floatTip.ts 头注释）----
    // □10 曾改写思源 #tooltip 共享单例（b3-tooltips 纯 CSS 气泡被 .floatbar-body 裁切
    // 的防溢方案），但思源 block/popover.ts 的 document 级 mouseover 监听对一切非候选
    // 元素 hover 都会 hideTooltip() 该单例（含按钮内 svg/间隙/padding），叠加本组件
    // `btn === tipTarget` 早退形成「藏后同钮不重弹」锁死——真机 hover 大多不弹的根因
    // （2026-08-31 真实轨迹 e2e 实锤）。自建元素对思源隐藏生态隐身，pointer-events:none。
    // 委托挂 window 不依赖 FloatBar 内部结构；标记类 prog-fbtip 圈定退役 CSS 气泡的
    // 按钮——FloatBar 自带 ✕ 钮在 head（body 外无裁切）保留原生 CSS 气泡不受此管。
    let tipTarget: HTMLElement | null = null;
    function hideTip() {
        tipTarget = null;
        hideFloatTip();
    }
    function onFloatOver(ev: MouseEvent) {
        if (dragId != null) return; // 拖拽换位中 tip 不跟闪
        const t = ev.target as HTMLElement;
        const btn = t.closest?.(".prog-fb .prog-fbtip") as HTMLElement | null;
        if (!btn || btn === tipTarget) return; // 按钮内子元素间移动不重弹
        // 被 tip 盖住的按钮不激活新 tip：鼠标移向「详细说明」详情行的路径穿越
        // tip 覆盖区，pointer-events:none 使事件穿透命中背后按钮，不拦则 tip
        // 换目标重弹、详情行永远点不到（2026-10-22 用户实测报告）
        if (tipTarget && tipCovers(btn)) return;
        tipTarget = btn;
        // 同源换目标先无条件销账（B2 收口配套）：浮条按钮互移无 mouseleave（onFloatOut
        // 豁免 body 内互移），不销账 A→B 会被 showFloatTip 的他源守卫拦住不换文案
        hideFloatTip();
        showFloatTip(btn, undefined, { detail: helpDetail(btn) });
    }
    // B1 帮助详情行：helpKey 命中的按钮 tip 末行挂「详细说明」直达分篇弹窗——id 三层
    // DOM 标识（主排 data-fb-id / 平铺 data-fb-flat-id / 条件钮与子排 data-fb-help），
    // 映射源 floatbarHelpMap.ts；url 拼法照 ConfHelpIcon（?from=from_copylink 尾参）
    function helpDetail(btn: HTMLElement): { label: string; onClick: () => void } | undefined {
        const id = btn.dataset.fbId ?? btn.dataset.fbFlatId ?? btn.dataset.fbHelp;
        const token = id ? FLOATBAR_BTN_HELP[id] : undefined;
        if (!token) return undefined;
        return {
            label: tomatoI18n.详细说明,
            // 开弹窗即收摊 tip 并重置 tipTarget：floatTip 详情行 click 只 hideFloatTip
            // 不清 tipTarget，弹窗遮住按钮期间浏览器不补发 mouseout，关弹窗后再 hover
            // 同钮会撞 btn === tipTarget 早退不重弹（「藏后同钮不弹」的详情行变体）
            onClick: () => {
                hideTip();
                openHelpDialog(`https://my.feishu.cn/docx/${token}?from=from_copylink`, helpDocs);
            },
        };
    }
    function onFloatOut(ev: MouseEvent) {
        if (!tipTarget) return;
        const to = ev.relatedTarget as HTMLElement | null;
        // 判据用 .floatbar-body 而非 .prog-fb（reasoning review P2-1）：head 标题区在
        // body 外且自带 b3-tooltips ✕ 钮——按根判会双气泡并存（我们的 tip 不隐 + ✕ 的
        // CSS 气泡起）；按钮区（主排/平铺/子排）全在 body 内，行内互移不隐。
        // #prog-float-tip 豁免（B1 详情行模式）：鼠标从按钮移入 tip 不隐、移出 tip 才
        // 隐——纯提示模式 pointer-events:none 事件穿透，此豁免永不命中、行为不变。
        // B2 桥区豁免（tipContainsPoint 带 tipTarget 锚，含 tip↔按钮间的 gap 缝隙）：
        // body 顶行锚钮上方豁免区只有 padding-top 4px，tip 底=anchor.top−5，指针从
        // 按钮走向详情行必经 tip 盖住的 head/文档区——hit 目标不在 .floatbar-body 内，
        // 不豁免则缓速移动每次 mouseout 都 hideTip、详情行永远到不了（2026-10-22）。
        if (tipContainsPoint(ev.clientX, ev.clientY, tipTarget)) return;
        if (!to?.closest?.(".floatbar-body, #prog-float-tip")) hideTip();
    }
    // 浮窗形态的复习面开着时浮条抬到它上面（同 PieceTopBar）：思源 3.9.0 的新复习界面开成浮窗是个对话框，层级是开的时候
    // 往上加一给的（app/src/dialog/index.ts:112），浮条写死的 10 被它整个盖住、按钮点不到。面一变重读一次对话框层级，比它高一层；
    // 没有浮窗复习面照旧是 10，用户把浮条置顶（zIndexPlus）时照旧是 999。只有 3.9.0 的新复习界面才有这种面，3.8 及更早
    // listReviewSurfaces 是空的、恒为 0
    let reviewZ = $state(0);
    function syncReviewZ() {
        reviewZ = reviewDialogTopZ(listReviewSurfaces());
    }
    const floatbarZ = $derived($zIndexPlus ? 999 : reviewZ > 0 ? reviewZ + 1 : 10);
    // 收起态的球（挂在这张卡的内嵌编辑器上的那种：用户收起了浮条、或者「复习闪卡时隐藏分片按钮组」关着时按书／摘抄态出的就是球）
    // 复习面露着的时候不收（它是复习卡自己的），写死的 10 会被浮窗形态的复习面盖住——同样抬到那个对话框的上一层。
    // 只认浮窗复习面这一条：没有浮窗复习面就不写层级，落回球样式里的 10（升级前球一直是 10，用户置顶的 999 也只给展开态浮条）
    const ballZ = $derived(reviewZ > 0 ? reviewZ + 1 : 0);
    onMount(() => {
        // 条内滚动（.floatbar-body ov:auto）时按钮动而 fixed 气泡不动——capture 级滚动即隐。
        // 守卫 tipTarget：只收拾自己的气泡，别把思源原生 tooltip（无全局 scroll 隐藏协议）
        // 一并误杀（review P1-1）
        const onScroll = () => { if (tipTarget) hideTip(); };
        window.addEventListener("scroll", onScroll, true);
        // 复习面开了、关了、搬了位置跟着重读层级。渐进的插件实例是它 onload 时存进全局的，挂载这里才取得到
        syncReviewZ();
        const reviewBus = getProgressivePluginInstance()?.eventBus;
        const offReviewChange = reviewBus ? onReviewSurfaceChange(reviewBus, syncReviewZ) : null;
        return () => {
            window.removeEventListener("scroll", onScroll, true);
            offReviewChange?.();
            tipTarget = null;
            destroyFloatTip(); // unmount（浮条销毁）不留悬空气泡
        };
    });
    $effect(() => {
        // 按钮 DOM 消失/换位的状态不止 show/expanded——kind 切换（⌘数字）、子排收起、
        // 平铺区折叠、拖拽换位都可能由键盘/异步驱动且无 mousedown 前置、浏览器不补发
        // mouseout，tip 会失联挂死（review P1-2）；依赖全挂 + isConnected 判定一次兜住
        void $kind; void $digOpen; void flatCollapsed; void mainIds;
        if (!$show || !$expanded || (tipTarget && !tipTarget.isConnected)) hideTip();
    });
</script>

<svelte:window onmousedown={closeOverlays} onmouseover={onFloatOver} onmouseout={onFloatOut} />

{#snippet btns()}
    <!-- □11 digest 态路径胶囊：来自哪本书/父摘抄（降级后实际可达目标），点击走四级链 -->
    {#if $kind === "digest" && crumbs}
        <button
            class="prog-fb-crumbs prog-fbtip"
            aria-label={tomatoI18n.tip路径胶囊}
            onclick={() => openOriginFromDigest()}
        ><span class="prog-fb-crumbs-book">{@html icon("iconProgBook", 12)}</span><span class="prog-fb-crumbs-text">{crumbs}</span></button>
    {/if}
    <div class="prog-fb-row" role="group" ondragover={onRowDragOver} ondrop={onRowDrop}>
        {#each buttons as b, i (b.id)}
            {#if dropIndex === i}<span class="prog-fb-dropmark"></span>{/if}
            {#if i > 0 && buttons[i - 1].group === "common" && b.group === "scene"}
                <span class="prog-fb-sep"></span>
            {/if}
            <button
                draggable={canDrag}
                data-fb-id={b.id}
                class="prog-fb-btn prog-fb-btn--{b.kind === 'common' ? 'normal' : b.kind} prog-fbtip {$digOpen && b.id === "digest" ? "prog-fb-btn--on" : ""}"
                class:prog-fb-btn--dragging={dragId === b.id}
                class:prog-fb-pro={isAdvPro(b.id)}
                aria-label={(b.id === "digest" && $digOpen) ? tomatoI18n.收起
                    : (b.id === "origin" && $kind === "digest") ? tip3(isMaterialDoc ? tomatoI18n.回出处 : tomatoI18n.回分片,
                        isMaterialDoc ? tomatoI18n.tip回出处 : tomatoI18n.tip回分片) // matflow □1 素材文档语境（与 FLAT_TIPS.origin 同口径）
                    : mainTip(b.id)}
                onclick={(e) => onBtn(b.id, e)}
                ondragstart={(e) => onDragStart(b.id, e)}
                ondragend={onDragEnd}
            >
                {@html icon(b.icon, 16)}
                {#if b.id === "cards" && $dueText}<span class="prog-fb-cardbadge">{$dueText}</span>{/if}
                {#if b.id === "revisit" && revisitDue}<span class="prog-fb-revisitdot"></span>{/if}
            </button>
        {/each}
        {#if dropIndex === buttons.length}<span class="prog-fb-dropmark"></span>{/if}
        <!-- 期3 素材入槽双入口（条件钮，不进配置池）：拉式=写作书片态 / 推式=摘抄态；
             期4 写作书片态追加：拆为新片（块级）/ 定稿（片级，动态图标=当前态）；
             期5 追加：汇编成稿（书级，Pro——灰档视觉+点击引导与高级组同口径）；
             slotmerge 追加：与上一槽/下一槽合并（片级结构操作，向上并视点跳保留槽）；
             need-0924-03：推式入槽钮改按需出现（slotEntryOK=有在写的注册书+手动开关） -->
        {#if isWritingPiece}
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                data-fb-help="insertMaterial"
                aria-label={tip3(tomatoI18n.插入素材, tomatoI18n.tip插入素材)}
                onclick={() => openMaterialPickerForPiece()}
            >{@html icon("iconProgMaterial", 16)}</button>
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                data-fb-help="splitPiece"
                aria-label={tip3(tomatoI18n.拆为新片, tomatoI18n.tip拆为新片)}
                onclick={() => openSplitPieceFromBar()}
            >{@html icon("iconProgSplit", 16)}</button>
            <!-- slotmerge 合槽两钮（片级结构操作，与拆分同区）：向上=当前槽并上一槽（视点跟随跳转）、
                 向下=吸收下一槽（视点不动）；快捷键不做（⌃⌥U/I 已被移块占用，用户点名再加） -->
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                aria-label={tip3(tomatoI18n.与上一槽合并, tomatoI18n.tip与上一槽合并)}
                onclick={() => mergePieceFromBar(-1)}
            >{@html icon("iconUp", 16)}</button>
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                aria-label={tip3(tomatoI18n.与下一槽合并, tomatoI18n.tip与下一槽合并)}
                onclick={() => mergePieceFromBar(1)}
            >{@html icon("iconDown", 16)}</button>
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                data-fb-help="pieceDone"
                aria-label={tip3(pieceDone ? tomatoI18n.解除定稿 : tomatoI18n.定稿,
                    pieceDone ? tomatoI18n.tip解除定稿 : tomatoI18n.tip定稿)}
                onclick={() => togglePieceDone()}
            >{@html icon(pieceDone ? "iconUndo" : "iconCheck", 16)}</button>
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                class:prog-fb-pro={$progPaid === false}
                data-fb-help="compile"
                aria-label={tip3(tomatoI18n.汇编成稿, tomatoI18n.tip汇编成稿)}
                onclick={() => compileWritingFromBar()}
            >{@html icon("iconProgMerge", 16)}</button>
        {/if}
        {#if slotEntryOK && $kind === "digest"}
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                data-fb-help="slotIn"
                aria-label={tip3(tomatoI18n.入槽, isMaterialDoc ? tomatoI18n.tip入槽素材 : tomatoI18n.tip入槽)}
                onclick={(e) => openSlotMenuForDigest(e)}
            >{@html icon("iconProgPiece", 16)}</button>
        {/if}
        <!-- 直送：一切阅读态（书/片/自由文档）选中块直接进槽——不经摘抄池不建摘抄本体；
             写作书片自身排除（片内搬运是移片/拆分领地）；摘抄态排除（已有整摘入槽）；
             need-0924-03 按需出现（slotEntryOK：没建过写作书的浮条不出现此钮，鸟拍板） -->
        {#if slotEntryOK && ($kind === "piece" || $kind === "free" || $kind === "book") && !isWritingPiece}
            <button
                class="prog-fb-btn prog-fb-btn--normal prog-fbtip"
                data-fb-help="directSlot"
                aria-label={tip3(tomatoI18n.直接入槽, tomatoI18n.tip直接入槽)}
                onclick={(e) => openDirectSlotMenu(e)}
            >{@html icon("iconProgMaterial", 16)}</button>
        {/if}
        <!-- B2 角落帮助直达：首行行尾（折叠钮左侧）iconHelp 按态直达分篇；ProgConfHelpIcon
             的 token 是一次性 props（挂载即定死），{#key $kind} 态切换整棵重建换篇
             （kind 空窗兜底 piece，mainStoreOf 同款）；内建 b3-tooltips CSS 气泡在
             .floatbar-body 内会被裁切，样式压掉防双气泡，tooltip 走外层 prog-fbtip 自建单例 -->
        {#key $kind}
            <span class="prog-fb-help prog-fbtip" aria-label={tomatoI18n.帮助}>
                <ProgConfHelpIcon token={FLOATBAR_STATE_HELP[$kind ?? "piece"]} />
            </span>
        {/key}
        {#if flatCells.length > 0 || writingCluster.length > 0 || materialCluster.length > 0 || flatView.adv.some(g => g.length > 0)}
            <!-- □14b 折叠钮：首行行尾，chevron 指向即动作方向（展开中显示⌃=收起） -->
            <button
                class="prog-fb-fold prog-fbtip"
                class:prog-fb-fold--closed={flatCollapsed}
                aria-label={flatCollapsed ? tomatoI18n.展开工具区 : tomatoI18n.收起工具区}
                onclick={toggleFlat}
            >{@html icon(flatCollapsed ? "iconProgFoldDown" : "iconProgFoldUp", 14)}</button>
        {/if}
    </div>
    {#if !flatCollapsed && (flatCells.length > 0 || writingCluster.length > 0 || materialCluster.length > 0 || flatView.adv.some(g => g.length > 0))}
        <!-- □10 方案 B 平铺区 + □2 活界编排：5 段 = 低频段（未勾池钮+低频，段内按格折行）
             + 高级四组（.prog-fb-adv-group 组容器不折断，折行只断组边）；段序/段内序由
             applyFlatManifest 合成（用户 manifest 在前+固有垫尾），段界统一 .prog-fb-flat
             > * + *::before 段头线（空段不渲染容器=段界连带消失）。格钮渲染统一走
             flatCell resolver（adv/池钮可互落任一段）；段容器挂 dragover/drop=活界落点 -->
        <div class="prog-fb-flat" role="group" class:prog-fb-flat--drop={dragId != null} ondragover={onFlatDragOver} ondrop={onFlatDrop}>
            <!-- matflow IA 重排（0914 □5 鸟两组）：钉位簇段=平铺区首段——写作管理簇
                 （本书素材/翻素材·槽片限定/管理素材池/本书槽）+素材出口簇（删除/转出，
                 素材文档态，两簇互斥）。簇格钉位不可拖、不进 manifest 词汇（钉位格先例）；
                 段头线由 .prog-fb-flat > * + *::before 对簇 span 自动出线（直接子级前提） -->
            {#if writingCluster.length > 0}
                <span class="prog-fb-flat-seg" role="group">
                    {#each writingCluster as id (id)}
                        {@const cell = flatCell(id)}
                        <button
                            data-fb-flat-id={id}
                            class="prog-fb-flat-btn prog-fbtip"
                            class:prog-fb-pro={cell.pro}
                            class:prog-fb-flat-btn--ghost={cell.ghost}
                            aria-label={cell.tip}
                            onclick={cell.onclick}
                        >{@html icon(cell.icon, 14)}<span class="prog-fb-flat-lbl">{cell.label}</span></button>
                    {/each}
                </span>
            {/if}
            {#if materialCluster.length > 0}
                <span class="prog-fb-flat-seg" role="group">
                    {#each materialCluster as id (id)}
                        {@const cell = flatCell(id)}
                        <button
                            data-fb-flat-id={id}
                            class="prog-fb-flat-btn prog-fbtip"
                            class:prog-fb-pro={cell.pro}
                            class:prog-fb-flat-btn--ghost={cell.ghost}
                            aria-label={cell.tip}
                            onclick={cell.onclick}
                        >{@html icon(cell.icon, 14)}<span class="prog-fb-flat-lbl">{cell.label}</span></button>
                    {/each}
                </span>
            {/if}
            <span class="prog-fb-flat-seg" role="group" ondragover={(e) => onSegDragOver("low", e)} ondrop={(e) => onSegDrop("low", e)}>
                {#each flatCells as id, i (id)}
                    {#if flatDrop?.seg === "low" && flatDrop.index === i}<span class="prog-fb-dropmark"></span>{/if}
                    {@const cell = flatCell(id)}
                    <button
                        draggable={canDrag && !WRITING_PINNED.includes(id)}
                        data-fb-flat-id={id}
                        class="prog-fb-flat-btn prog-fbtip {$digOpen && id === "digest" ? "prog-fb-flat-btn--on" : ""}"
                        class:prog-fb-btn--dragging={dragId === id}
                        class:prog-fb-pro={cell.pro}
                        class:prog-fb-flat-btn--ghost={cell.ghost}
                        aria-label={cell.tip}
                        onclick={cell.onclick}
                        ondragstart={(e) => onDragStart(id, e)}
                        ondragend={onDragEnd}
                    >{@html icon(cell.icon, 14)}<span class="prog-fb-flat-lbl">{cell.label}</span></button>
                {/each}
                {#if flatDrop?.seg === "low" && flatDrop.index === flatCells.length}<span class="prog-fb-dropmark"></span>{/if}
            </span>
            {#each flatView.adv as group, gi (gi)}
                {#if group.length > 0}
                    {@const seg = FLAT_SEG_IDS[gi + 1]}
                    <span class="prog-fb-adv-group" role="group" ondragover={(e) => onSegDragOver(seg, e)} ondrop={(e) => onSegDrop(seg, e)}>
                        {#each group as id, i (id)}
                            {#if flatDrop?.seg === seg && flatDrop.index === i}<span class="prog-fb-dropmark"></span>{/if}
                            {@const cell = flatCell(id)}
                            <button
                                draggable={canDrag}
                                data-fb-flat-id={id}
                                class="prog-fb-flat-btn prog-fbtip"
                                class:prog-fb-btn--dragging={dragId === id}
                                class:prog-fb-pro={cell.pro}
                                class:prog-fb-flat-btn--ghost={cell.ghost}
                                aria-label={cell.tip}
                                onclick={cell.onclick}
                                ondragstart={(e) => onDragStart(id, e)}
                                ondragend={onDragEnd}
                            >{@html icon(cell.icon, 14)}<span class="prog-fb-flat-lbl">{cell.label}</span></button>
                        {/each}
                        {#if flatDrop?.seg === seg && flatDrop.index === group.length}<span class="prog-fb-dropmark"></span>{/if}
                    </span>
                {/if}
            {/each}
        </div>
    {/if}
    {#if $digOpen && digIds.length > 0}
        <!-- 子排开合（□2 持久记忆）：digOpen 随 digSubrankOpen 跨分片/跨会话记住用户选择，
             未存过值=开；□11 起 digest 态也开精简子排（再摘抄/单词族，✂ 钮随 common 组常驻
             可收起）——旧「摘抄态不渲染子排」退役 -->
        <div class="prog-fb-dig">
            {#each digIds as id (id)}
                <button
                    class="prog-fb-btn--sm prog-fbtip"
                    data-fb-help={id}
                    aria-label={DIG_TIPS[id]?.() ?? id}
                    onclick={(e) => onDig(id, e)}
                >{@html icon(DIG_ICONS[id], 14)}</button>
            {/each}
        </div>
    {/if}
{/snippet}

{#if $show}
    {#if isMobile}
        <!-- 移动端：顶栏形态（不做球），✕ 收起=本会话隐藏（free 态=自由态下班） -->
        {#if useTopBar}
            <PieceTopBar onClose={() => ($kind === "free" ? freeFloatOff() : show.set(false))} children={btns} />
        {:else if $expanded}
            <FloatBar
                posKey="prog-piece-floatbar-pos"
                title={$title}
                zIndex={floatbarZ}
                onClose={() => ($kind === "free" ? freeFloatOff() : show.set(false))}
                barClass="prog-fb"
                children={btns}
            />
        {/if}
    {:else if !$expanded}
        <FloatBall kind={$kind ?? "book"} title={$title} point={$point} onExpand={expandFloatBar} zIndex={ballZ} />
    {:else}
        <FloatBar
            posKey="prog-piece-floatbar-pos"
            title={$title}
            zIndex={floatbarZ}
            onClose={$kind === "free" ? freeFloatOff : collapseFloatBar}
            barClass="prog-fb"
            children={btns}
        />
    {/if}
{/if}

<style>
    .prog-fb-row {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .prog-fb-sep {
        flex: none;
        width: 1px;
        height: 18px;
        margin: 0 4px;
        background: color-mix(in srgb, var(--b3-theme-on-surface, #ccc) 14%, transparent);
    }
    /* □14b 折叠钮：首行行尾的轻量 chevron（布局控件非功能钮——窄一档+弱化透明度；
       选择器裸类无容器前缀，移动端顶栏（.prog-topbar 根）同命中，height 30 被顶栏
       :global(button) 的 min-height 36 盖过自动放大热区，同 flat-btn 先例） */
    .prog-fb-fold {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 30px;
        padding: 0;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--b3-theme-on-surface);
        opacity: 0.55;
        cursor: pointer;
        transition: background-color 0.12s ease-out;
    }
    .prog-fb-fold:hover {
        background: var(--b3-list-hover);
        opacity: 1;
    }
    /* B2 首行行尾帮助直达：包 ProgConfHelpIcon（iconHelp 内核 sprite）与折叠钮并排成行尾
       角落。margin 归零交 row gap 统一（conf-help-icon 自带 6px 是设置面板分区标题语境）；
       压掉内建 b3-tooltips CSS 气泡（.floatbar-body 内被裁切，见 tooltip 头注释）——
       外层 prog-fbtip 已走自建 tip，不压会双气泡并存。伪元素选择器带两 类+容器
       提特异性，稳赢内核 .b3-tooltips:hover::after（样式注入顺序不可控，平手不可靠） */
    .prog-fb-help {
        flex: none;
        display: inline-flex;
        align-items: center;
    }
    .prog-fb-help :global(.conf-help-icon.b3-tooltips) {
        margin-left: 0;
    }
    .prog-fb-help :global(.conf-help-icon.b3-tooltips)::after {
        content: none;
        display: none;
    }
    /* □14c 拖拽反馈：源钮半透明（首行/平铺区通用）+ 首行插入指示 accent 竖条 +
       平铺区拖拽中的「移出目标」淡 accent 高亮（vision review P2） */
    .prog-fb-btn--dragging {
        opacity: 0.45;
    }
    .prog-fb-dropmark {
        flex: none;
        width: 2px;
        height: 22px;
        border-radius: 1px;
        background: var(--prog-accent, var(--b3-theme-primary));
    }
    .prog-fb-flat--drop {
        background: color-mix(in srgb, var(--prog-accent) 10%, var(--b3-theme-surface));
    }
    /* 折叠态 chevron 是找回工具区的唯一入口，提一档存在感（vision review P2） */
    .prog-fb-fold--closed {
        opacity: 0.7;
    }
</style>
