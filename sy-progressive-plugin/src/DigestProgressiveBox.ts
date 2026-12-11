import { IEventBusMap, IProtyle, Lute, Plugin } from "siyuan";
import { NewLute, siyuan } from "../../sy-tomato-plugin/src/libs/utils";
import { ReviewKey, PdigestReviewKey, parseReview } from "./reviewQueue";
import { applyReviewAction, schedSubmenuItems } from "./reviewMenu";
import { events } from "../../sy-tomato-plugin/src/libs/Events";
import { PeekReturnReviewEvent, SingleTab } from "../../sy-tomato-plugin/src/libs/docUtils";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { DigestBuilder } from "./digestUtils";
import { blockIconMenu, digestmenu, wholeDigestMenu, reviewSchedMenu, revisitRhythmMenu, windowOpenStyle } from "../../sy-tomato-plugin/src/libs/stores";
import { winHotkey } from "../../sy-tomato-plugin/src/libs/winHotkey";
import { verifyKeyProgressive, lastVerifyResult } from "../../sy-tomato-plugin/src/libs/user";
import { kind, openDigestSubrank, show, toggleFreeFloat, digOpen, expanded, collapseFloatBar, freeFloatOff, cardHostProtyle, forceCardHostFloatBar, noteID, zIndexPlus } from "./ProgressiveBtn";
import { cardModeFor, type DigestIntent } from "./digestCardMode";
import { PDIGEST_CTIME, DATA_NODE_ID } from "../../sy-tomato-plugin/src/libs/gconst";
import { collectSelectedBlocks, coverItemsUnderRange } from "../../sy-tomato-plugin/src/libs/selection";
import { expandDigestSelection } from "./flashCardChannel";

export const digest渐进阅读摘抄模式 = winHotkey("⌥z", "渐进阅读摘抄模式", "iconProgScissors", () => tomatoI18n.渐进阅读摘抄模式)
export const digest执行摘抄 = winHotkey("⇧⌥Z", "执行摘抄", "iconProgScissors", () => tomatoI18n.执行摘抄)
export const digest执行摘抄并断句 = winHotkey("⇧⌥X", "执行摘抄并断句", "iconSplitTB", () => tomatoI18n.执行摘抄并断句)
// 2026-09-02 用户反馈：留档/背诵此前只是浮条子排两按钮，快捷键通道唯一且行为跟 cardMode 设置
// 漂移；补两命令各带独立默认键，用户可在插件设置/思源键位设置里分别改。
// 2026-09-06 撞键清理换键：留档原 ⇧⌥P 撞官方 commandPanel、背诵原 ⌘⌥Z 撞 tomato GraphBox
// dock——当时定键只比对了全仓插件，官方 keymap 对照是静态注释态看不见（winHotkey 同款盲区）。
// 留档终键 ⌥⇧⌘P=原键同字母加 ⌘：⌥⇧ 字母段真满员（⌥⇧S 被 tomato AIBox「人工智能」占，
// 且 AIBox 开关关着的 keymap 扫描看不见——须靠 winHotkey globalThis 注册表告警兜底）
export const digest执行摘抄留档 = winHotkey("⌥⇧⌘P", "执行摘抄留档", "iconProgArchive", () => tomatoI18n.执行摘抄留档)
export const digest执行摘抄背诵 = winHotkey("⌥⌘8", "执行摘抄背诵", "iconProgRecite", () => tomatoI18n.执行摘抄背诵)

/**
 * □11 入口统一（设计共识 2）：⌥Z/右键/块图标「渐进阅读摘抄模式」全收——三态（含自由态）
 * 文档=聚焦浮条+展开摘抄子排；普通文档=自由态上岗+展开子排。三 tab Dialog、双击摘抄
 * 浮钮（FloatingButton 一族）、锁图标旁「执行摘抄/加书」两钮 2026-08-30 退役；快路径
 * 保留=选中+⇧⌥Z「执行摘抄」、右键「整篇摘抄」。
 */
class DigestProgressiveBox {
    plugin: Plugin;
    settings: TomatoSettings;
    lute: Lute;
    singleTab: SingleTab;

    /** □2 片间卡「再摘抄」钮入口（等价 ⌥Z 摘抄模式 toggle，卡内按钮直调）。
     *  □3 复习卡再摘抄（刘璐 09-21「复习卡上直接划选」）：复习宿主浮条默认被
     *  hideBtnsInFlashCard 收起，enterDigestMode 的 toggleFreeFloat 出口会被同一守卫
     *  挡回（点了零可见反应）——卡宿主+浮条未出场时改走 forceCardHostFloatBar 显式
     *  放行出场+开子排；浮条已在场（用户关了复习隐浮条）维持原 toggle 语义。 */
    digestModeToggle() {
        // 子排锚定复习卡：浮条未出场、或锚的还是后台文档页签（同文档也骗不过
        // zIndexPlus——后台页签浮条 z10 在复习 Dialog 底下，卡宿主浮条才 z999），
        // 都重锚到卡宿主强制出场；浮条已真盖在本卡上维持原 toggle 语义
        const host = cardHostProtyle();
        const overCard = show.get() && kind.get() && zIndexPlus.get() && noteID.get() === host?.block?.rootID;
        if (host && !overCard) {
            void forceCardHostFloatBar();
            return;
        }
        this.enterDigestMode();
    }

    /** ⌥Z 命令/右键/块图标三入口共用的改道出口。writebook-next □10（bear 拍板）：toggle 化——
     *  子排开着按=收起，且与 ✂ 状态栏钮同生命周期矩阵（free 无球=下班消失、三态收成球）；
     *  球态或子排未开=展开+开子排（打开摘抄模式）。「摘抄模式激活态」锚定 digOpen。 */
    private enterDigestMode() {
        if (show.get() && kind.get()) {
            if (digOpen.get() && expanded.get()) {
                if (kind.get() === "free") freeFloatOff();
                else collapseFloatBar();
            } else {
                openDigestSubrank();
            }
        } else {
            toggleFreeFloat(true);
        }
    }

    /** 「执行摘抄」族命令共用的回调工厂：intent 决定 cardMode 去向级覆盖
     *  （archive=强制不入卡 / recite=每摘必入卡 / auto=跟随书设置），与浮条
     *  子排「留档/背诵」按钮同构——不 saveCardMode 不改书全局。 */
    private execDigest(intent: DigestIntent, split = false) {
        return async (protyle: IProtyle) => {
            // 断句整体 Pro（□14）补漏（2026-09-09）：⇧⌥X「摘抄并断句」自诞生无门禁——
            // 加书 chip/重插菜单/splitAndInsert 兜底都有锁，本命令是免费后门；就地断句
            // 钮上线时一并收口（splitAndInsert 同款 toast 引导，不静默）
            if (split && !lastVerifyResult()) {
                await siyuan.pushMsg(tomatoI18n.断句Pro提示, 2500);
                return;
            }
            // fine（fbfeat □5）：容器内拖蓝摘抄收用户真选的子块，不整锅端容器
            const s = await events.selectedDivs(protyle, { fine: true });
            const di = await initDi(s, protyle, this.settings);
            const cm = cardModeFor(intent);
            if (cm) di.cardMode = cm;
            // 瞄一眼从闪卡复习页签里发起时：1.5 秒后 OpenSyFile2 会切回复习页签，那一下不触发
            // 编辑器的切换事件，摘抄文档的浮条不会自己收、会一直盖在复习界面上——挂一次性监听，
            // 收到「已切回复习页签」就收。别的场景不发这个事件，监听留着也无害
            if (windowOpenStyle.get() == "6") {
                window.addEventListener(PeekReturnReviewEvent, () => show.set(false), { once: true });
            }
            await di.digest(split);
        };
    }

    blockIconEvent(detail: IEventBusMap["click-blockicon"]) {
        if (!this.plugin) return;
        // □7：块图标菜单换独立开关（digestmenu 继续只管右键 open-menu-content）
        if (blockIconMenu.get()) {
            detail.menu.addItem({
                label: digest渐进阅读摘抄模式.langText(),
                icon: digest渐进阅读摘抄模式.icon,
                accelerator: digest渐进阅读摘抄模式.m,
                click: () => {
                    this.enterDigestMode();
                }
            });
        }
    }

    async onload(plugin: Plugin, settings: TomatoSettings) {
        this.plugin = plugin;
        this.settings = settings;
        this.lute = NewLute();
        this.singleTab = new SingleTab(this.plugin);
        await verifyKeyProgressive()
        this.plugin.addCommand({
            langKey: digest渐进阅读摘抄模式.langKey,
            langText: digest渐进阅读摘抄模式.langText(),
            hotkey: digest渐进阅读摘抄模式.m,
            callback: () => {
                this.enterDigestMode();
            }
        });
        this.plugin.eventBus.on("open-menu-content", ({ detail }) => {
            const menu = detail.menu;
            if (digestmenu.get()) {
                menu.addItem({
                    label: digest渐进阅读摘抄模式.langText(),
                    icon: digest渐进阅读摘抄模式.icon,
                    accelerator: digest渐进阅读摘抄模式.m,
                    click: () => {
                        this.enterDigestMode();
                    },
                });
            }
            // 可见性期4 □4 B②：整篇摘抄从 digestmenu 一拖二拆独立开关（□16 整摘双通道之一：
            // 任意文档无浮条载体，右键整篇摘抄落摘抄总夹/摘抄集（落点随 digestLanding）；替代通道=⇧⌥D?命令面板）
            if (wholeDigestMenu.get()) {
                menu.addItem({
                    label: tomatoI18n.整篇摘抄,
                    icon: "iconProgContents",
                    click: () => { digestWholeDoc(detail.protyle); },
                });
            }
        });

        // v5 □12 重访调度右键（thinkQueue 推广为通用 reviewQueue）：调度态按模式分完成/推迟
        // 文案（曲线=已解决转心得/还没懂；日程=本轮完成/推迟到明天）；「重访调度…」子菜单设/改/移。
        // 菜单翻新（2026-09-02）：原一级「标为心得/取消心得标记」两项退役——心得=reviewQueue
        // done 终态语义同源，并入「重访调度…」子菜单（iconStar 项）；常驻噪音从两项减到一项。
        // 2026-09-02 撞见修复（此前右键重访调度在 3.9 内核静默失效，双重死因）：
        // ① 内核 open-menu-content detail={protyle, range, element}，blockElements 是
        //   click-blockicon 专属——原实现 ids 恒空早退；② emitToPlugins 同步收集菜单项，
        //   原 await getBlockAttrs 后 addItem 迟到不进菜单。修=目标块走 element/--select
        //   同步取，调度态改读块 DOM 的 custom-prog-think 属性（custom IAL 渲染为块 div
        //   同名属性，setBlockAttrs 即刷），全程零 await。
        // □8 期2 统一选中工具接入（2026-09-09）：块选/拖蓝两级链+右键块语义（子块上爬
        // 容器、拖蓝覆盖块集、嵌套块右键归容器）——旧版仅一级块选+右键块，拖蓝形态漏检
        // （思源 3.8 issue 8554 同病）；光标级不取（右键哪块作用哪块，光标兜底反语义）。
        this.plugin.eventBus.on("open-menu-content", ({ detail }) => {
            const menu = detail.menu;
            let els: HTMLElement[] = Object.values((detail as any).blockElements ?? {});
            const wysiwyg = detail.protyle?.wysiwyg?.element;
            if (els.length === 0 && wysiwyg) {
                els = collectSelectedBlocks(wysiwyg, {
                    range: detail.protyle?.toolbar?.range,
                    blockEl: (detail as any).element,
                }).blocks;
            }
            const ids = els.map(el => el?.getAttribute("data-node-id")).filter(Boolean) as string[];
            if (ids.length === 0) return;
            // 可见性期4 □4 B①：摘抄文档内去重——摘抄文档（wysiwyg 容器挂 PDIGEST_CTIME，
            // 同 docReview 的 custom IAL 渲染通道）不显块级「重访调度」，只留文档级「复访节奏」
            const inDigestDoc = !!detail.protyle?.wysiwyg?.element?.getAttribute(PDIGEST_CTIME);
            const raw = els[0].getAttribute(ReviewKey) ?? "";
            const s = parseReview(raw);
            if (reviewSchedMenu.get() && !inDigestDoc && s && s.mode !== "done") {
                const curve = s.mode === "curve";
                menu.addItem({
                    label: curve ? tomatoI18n.问题已解决 : tomatoI18n.本轮已完成,
                    icon: "iconCheck",
                    click: () => applyReviewAction(ids, "complete", raw),
                });
                menu.addItem({
                    label: curve ? tomatoI18n.还没懂稍后再看 : tomatoI18n.推迟到明天,
                    icon: curve ? "iconProgThink" : "iconClock",
                    click: () => applyReviewAction(ids, "defer", raw),
                });
            }
            if (reviewSchedMenu.get() && !inDigestDoc) {
                menu.addItem({
                    label: tomatoI18n.重访调度,
                    icon: "iconProgSched",
                    submenu: schedSubmenuItems(ids, s, raw),
                });
            }
            // 期2 复访节奏：摘抄文档级 pdigest-review（custom IAL 渲染在 wysiwyg 容器属性上，
            // DigestBuilder.init 读 PDIGEST_CTIME 同款通道）——右键改 q 曲线/s 日程/移除；
            // 同步读 DOM 零 await（emitToPlugins 同步收集，await addItem 迟到不进菜单）
            const docReview = detail.protyle?.wysiwyg?.element?.getAttribute(PdigestReviewKey);
            if (revisitRhythmMenu.get() && docReview != null) {
                const docID = detail.protyle?.block?.rootID;
                menu.addItem({
                    label: tomatoI18n.复访节奏,
                    // □2 家族统一：复访节奏项全仓同图（reviewMenu 同名项=iconProgSched），官方 iconHistory 退出
                    icon: "iconProgSched",
                    submenu: schedSubmenuItems([docID], parseReview(docReview), docReview, PdigestReviewKey),
                });
            }
        });

        this.plugin.addCommand({
            langKey: digest执行摘抄.langKey,
            langText: digest执行摘抄.langText(),
            hotkey: digest执行摘抄.m,
            editorCallback: this.execDigest("auto")
        });

        this.plugin.addCommand({
            langKey: digest执行摘抄并断句.langKey,
            langText: digest执行摘抄并断句.langText(),
            hotkey: digest执行摘抄并断句.m,
            editorCallback: this.execDigest("auto", true)
        });

        this.plugin.addCommand({
            langKey: digest执行摘抄留档.langKey,
            langText: digest执行摘抄留档.langText(),
            hotkey: digest执行摘抄留档.m,
            editorCallback: this.execDigest("archive")
        });

        this.plugin.addCommand({
            langKey: digest执行摘抄背诵.langKey,
            langText: digest执行摘抄背诵.langText(),
            hotkey: digest执行摘抄背诵.m,
            editorCallback: this.execDigest("recite")
        });

        // □16 整摘命令通道（无默认热键；片态另有浮条子排按钮、任意文档另有右键项）
        this.plugin.addCommand({
            langKey: "整篇摘抄",
            langText: tomatoI18n.整篇摘抄,
            editorCallback: async (protyle) => { await digestWholeDoc(protyle); },
        });
    }
}

/** □16 整摘：全文档顶层块当一个全选 selection 走 initDi→digestWhole（复用现有复制管道）。
 *  返回新副本 docID（无效入参/空内容早退返 ""，□27 仿写本片副本链路消费）。
 *  forRecite（□28）：仿写副本链路传 true——标题加「仿写」前缀 + 副本前台打开（见 digestWhole）。 */
export async function digestWholeDoc(protyle: IProtyle, forRecite = false): Promise<string> {
    const welement: HTMLElement = protyle?.wysiwyg?.element;
    const docID = protyle?.block?.rootID;
    if (!welement || !docID) return "";
    const top = ([...welement.children] as HTMLElement[]).filter(el => el?.hasAttribute?.("data-node-id"));
    if (top.length === 0) {
        await siyuan.pushMsg(tomatoI18n.没有有效的摘抄内容);
        return "";
    }
    const s = {
        element: welement,
        selected: top,
        ids: top.map(el => el.getAttribute("data-node-id")),
        docID,
        boxID: protyle.notebookId,
        docName: protyle.title?.editElement?.textContent ?? "",
    };
    const di = await initDi(s as any, protyle, digestProgressiveBox.settings);
    return await di.digestWhole(forRecite);
}

export async function initDi(s: Awaited<ReturnType<typeof events.selectedDivs>>, protyle: IProtyle, settings: TomatoSettings) {    let di = new DigestBuilder();
    di.protyle = protyle;
    di.settings = settings;
    di.element = s.element;
    di.docID = s.docID;
    di.docName = s.docName;
    // 摘抄智能扩块（2026-11-23 陆杰追评）：光标态单选标题/列表项时把下方内容一起摘
    //（判型与制卡同源，见 expandDigestSelection；拖蓝/块选=用户已圈定范围，不扩）。
    // 标题取文、摘抄后设点仍钉在光标所在块——扩进来的正文不进标题、阅读点不漂到末块
    const origin = s.selected ?? [];
    const expanded = s.cursorOnly && !s.range ? expandDigestSelection(origin) : origin;
    const digested = expanded.length > 0 ? expanded : origin;
    di.anchorID = s.ids[s.ids.length - 1];
    di.selected = digested;
    di.ids = digested.map(el => el.getAttribute(DATA_NODE_ID));
    if (digested !== origin) {
        di.titleEls = origin;
        di.readingAnchor = { id: di.anchorID, el: origin[origin.length - 1] };
    }
    di.boxID = s.boxID;
    di.plugin = digestProgressiveBox.plugin;
    di.otab = digestProgressiveBox.singleTab;
    // 智能默认（2026-10-12）：拖蓝态（collectInfo 仅 range 级透传 range）把 fine blocks 按
    // range 边界分「整盖/部分盖」，部分盖块走截句通道（digestUtils.getDigestMd covers）；
    // 块选/光标态 range 恒 undefined → 整块摘现行为不变；digestWholeDoc 手拼 s 无 range 同不受影响
    di.covers = s.range ? coverItemsUnderRange(s.range, s.selected) : undefined;
    await di.init();
    return di;
}

export const digestProgressiveBox = new DigestProgressiveBox();
