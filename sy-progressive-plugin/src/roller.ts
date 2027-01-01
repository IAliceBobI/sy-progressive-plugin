// v5 核心循环引擎（□3）：滚筒轮转 / 已读记账 / 欠债汇总 / 归档打标。
// 纯逻辑 + deps 注入（progData.ts 同款模式），行为全可单测，不依赖 UI 与活实例。
// 设计共识：出片即轮转（order+lastServed）；已读=读到新片（routemap □1 计数解耦：翻页
// 留片与下片删同权，point 前进即计；当日去重锚 p 防回看-前进循环刷账，跨天重置=重读
// 也算读）；欠债滚动累积（每日记档位+已读，读满封顶不增债、无抵扣）；计划流退役。

/** reading-order.json 内容（plugin storage 独立键，books.json 不动结构） */
export interface ReadingOrder {
    /** 书序（Dock 管理面板拖动调序就改它；新书/历史书 append 兜底） */
    order: string[];
    /** 滚筒最后出片的书 */
    lastServed: string;
}

/** 每日日志块 IAL custom-proglog-data 的数据（机器唯一事实源，块内容是投影） */
export interface DayLogData {
    /** 当日档位（1/3/5，记账时同步当前设置） */
    q: number;
    /** bookID -> 当日已读片数（Dock 书卡「今日已读点」的数据需求） */
    b: { [bookID: string]: number };
    /** bookID -> 上次记账时的 point（routemap □1 当日去重锚：新 point 创新高才计，
        防回看-前进循环刷账；跨天新块自然无锚=重读也算读） */
    p?: { [bookID: string]: number };
    /** 全局重现计数（□2 额度分池：重现族消耗轮次计数，与书池 b 独立——重现=复习
        不占书额度不计已读；老块无此字段读作 0） */
    rc?: number;
    /** 写作侧当日活动计数（火苗分家 bear 2026-09-15 拍板：写作书开槽/素材消化退出
        阅读 quota 池 b，改记本池——重度写作用户阅读欠债变小=预期；与 rc 分池同款
        模式。写作火苗「今日已写」/书卡写作书「今日点」数据源。老块无此字段读作 {} */
    w?: { [bookID: string]: number };
}

export interface DebtSummary {
    readToday: number;
    quotaToday: number;
    /** 累积欠债 = Σ max(0, 当日q − 当日已读)，无清零日、超额不抵扣 */
    debt: number;
    /** 今日缺口 = max(0, 实时档位 − 今日已读)——实时分量（□4⑤ 来源拆分：tooltip 标注
     *  「今日缺 N」vs「历史欠债 N」，治「读满还欠」的困惑）。今日无日志块时=全档位，
     *  但不入 debt（记账口径：无行不入债，块由首笔 markRead 落） */
    todayGap: number;
    /** 历史欠债 = Σ 历史天 max(0, q−read)（当日结算恒定；清零标记日之前的天不计，
     *  见 summarizeDebt 的 clearedBefore）。同日异常双块时取末行口径 */
    histDebt: number;
    /** 累计已读 = Σ 各日 read（progpush □2 火苗 tooltip 尾行；含今天，超额原样） */
    totalRead: number;
    state: "ok" | "warn" | "over";
}

export interface RollerDeps {
    loadOrder(): Promise<ReadingOrder>;
    saveOrder(ro: ReadingOrder): Promise<void>;
    /** books.json 全部书 ID（order 兜底合并用） */
    listBookIDs(): Promise<string[]>;
    /** 不可读集合（ignored / 归档 / 读完），生产侧由调用方预计算 */
    ignoredIDs(): Promise<Set<string>>;
    archivedIDs(): Promise<Set<string>>;
    finishedIDs(): Promise<Set<string>>;
    /** 书籍状态判定链的 ⏸闭笔记本/⚠丢失 集（2026-08-28；可选=纯引擎单测免注入） */
    invisibleIDs?(): Promise<Set<string>>;
    /** 今日已达量书集合（rollerquota □1）：选书口剔除——闸在出片口不拦选书，读满的书
     *  仍被轮到=静默重开旧片零提示（用户分不清读没读过）；可选=纯引擎单测免注入 */
    todaysFullIDs?(): Promise<Set<string>>;
    getTodayStr(): string;
    /** 设置档位（1/3/5 默认 3） */
    getQuota(): number;
    /** 按块 IAL custom-proglog-date 查当日块，返回块 ID 或 "" */
    findDayBlock(date: string): Promise<string>;
    readDayBlockData(blockID: string): Promise<DayLogData>;
    createDayBlock(date: string, data: DayLogData, summary: string): Promise<string>;
    updateDayBlock(blockID: string, date: string, data: DayLogData, summary: string): Promise<void>;
    getBookName(bookID: string): Promise<string>;
    /** 全量每日 {date, q, read}（热力图/欠债数据源） */
    loadAllDays(): Promise<{ date: string; q: number; read: number }[]>;
    setBookArchivedIal(bookID: string, ts: string): Promise<void>;
    nowTimestamp(): string;
}

export function mergeMissingBooks(ro: ReadingOrder, knownBookIDs: string[]): ReadingOrder {
    // known 先洗 _cache 脏键（booksInfos 书/索引键混存），再双向对账：
    // 缺的补尾、死的剔除（□2 删书不清 order 留的死键会被滚筒选中报错）
    const known = new Set(knownBookIDs.filter(id => !id.endsWith("_cache")));
    const kept = ro.order.filter(id => known.has(id));
    const inOrder = new Set(kept);
    const missing = [...known].filter(id => !inOrder.has(id));
    if (missing.length === 0 && kept.length === ro.order.length) return ro;
    return { order: [...kept, ...missing], lastServed: ro.lastServed };
}

export function pickNextBook(ro: ReadingOrder, readable: Set<string>): string | null {
    const n = ro.order.length;
    if (n === 0) return null;
    const start = ro.lastServed ? ro.order.indexOf(ro.lastServed) : -1;
    // start+1 起环形扫一圈（含 start 自己——单书场景连续出片）；lastServed 不在 order 时从头扫
    for (let k = 1; k <= n; k++) {
        const idx = start < 0 ? k - 1 : (start + k) % n;
        const bookID = ro.order[idx];
        if (readable.has(bookID)) return bookID;
    }
    return null;
}

/** 当日达量书集合（纯）：粗条件 reads>=quota 不含锚——选书口语义=「今天不再轮到你」，
 *  重开当前片的锚语义留给开片闸 gateBlocked（主动点书卡续读不受影响）；quota 由调用方
 *  取当前设置（中途调档按新档判，与 gateCheck 同源）。exempt=豁免集机制保留位：B 口径
 *  （progfeatpool 件2，2026-09-21）后生产侧豁免集由 manualExemptIDs 按 b 计数收窄——
 *  手动书纳入「当日达量→滚筒跳过」同语义（b=当日轮转出现次数，markReadSafe 滚筒路径
 *  唯一写点；无片概念不经 gateBlocked，达量收口只在此选书口），次日新日块 b 归零自动
 *  回池=软出口。旧口径（手动书全量豁免、b 无上限）已退役 */
export function fullBookIDsFrom(data: DayLogData, quota: number, exempt: Set<string>): Set<string> {
    const full = new Set<string>();
    if (quota <= 0) return full; // 不限（v3.40.0）：没有「今天不再轮到你」的书
    for (const [id, reads] of Object.entries(data.b)) {
        if (!exempt.has(id) && reads >= quota) full.add(id);
    }
    return full;
}

/** B 口径豁免集（纯，progfeatpool 件2 2026-09-21）：手动书按当日轮转出现次数（b 计数）
 *  收窄——b>=quota 的不再豁免（达量即入 fullBookIDsFrom，与切片书共用 quota 档位）；
 *  b<quota / 当日未轮到（b 缺键=0）保留豁免位（等价空集语义：未达量本不入 full，保留
 *  集合形态表达「收窄」而非「废除」）。quota 调用方现取——调档即按新档判（边界⑥） */
export function manualExemptIDs(data: DayLogData, quota: number, manualBookIDs: string[]): Set<string> {
    if (quota <= 0) return new Set(manualBookIDs); // 不限：手动书全豁免（与 fullBookIDsFrom 早退同口径）
    const exempt = new Set<string>();
    for (const id of manualBookIDs) {
        if ((data.b[id] ?? 0) < quota) exempt.add(id);
    }
    return exempt;
}

/** 0 摘抄引导触发判定（纯，边界②）：活跃手动书「全部」无未锤摘抄才引导「先摘一次」
 *  （startToLearn 全满额分支链用）。unreadMap=bookID→hasUnreadMaterial 结果（有未锤
 *  摘抄=在池）；任一有未锤摘抄却没被轮上 ⇒ 是当日达量（下个分支全满额提示接手）或
 *  ⏸/⚠（首分支 handleUnreadableBook 接手）——B 口径后此分支不再吞这两种情形。
 *  空列表=无手动书，不引导 */
export function manualFirstExcerptGuide(manualBookIDs: string[], unreadMap: Record<string, boolean>): boolean {
    return manualBookIDs.length > 0 && manualBookIDs.every(id => unreadMap[id] === false);
}

/** 手动书 finished 判据（manualfin 件1，纯）：finishedManual 显式标记即读完（用户
 *  判断显式化——手动书无 point>=len 可依，不论未锤摘抄）；未标/取消回落旧判据
 *  （hasUnread=false 即 0 未锤摘抄=finished，首读走点击引导开原书摘抄） */
export function manualFinished(info: { finishedManual?: boolean }, hasUnread: boolean): boolean {
    return info.finishedManual === true || !hasUnread;
}

/** 达量集 ∩ 活跃书（未忽略/未归档/非写作/未删；review P1-1）——全满额提示判定专用：
 *  归档/忽略/已删书的当日 b 残留不该触发「明天再来」（它们明天也不会轮到，吞掉
 *  空书架引导）；nextBook 消费侧无需此过滤（那些书已被各自排除集并集剔除） */
export function activeFullIDs(
    full: Set<string>,
    infos: Record<string, { ignored?: boolean; archived?: string; writing?: boolean }>,
): Set<string> {
    const active = new Set<string>();
    for (const id of full) {
        const i = infos[id];
        if (i && !i.ignored && !i.archived && !i.writing) active.add(id);
    }
    return active;
}

export function incrementDay(data: DayLogData, bookID: string, quota: number, point?: number): DayLogData {
    const next: DayLogData = { q: quota, b: { ...data.b, [bookID]: (data.b[bookID] ?? 0) + 1 } };
    if (point != null) next.p = { ...data.p, [bookID]: point };
    else if (data.p) next.p = { ...data.p };
    return next;
}

/** 全局重现计数 +1（□2 额度分池：b/q/p 全不动——重现族消耗与书池完全独立） */
export function incrementRevisit(data: DayLogData): DayLogData {
    return { ...data, rc: (data.rc ?? 0) + 1 };
}

/** 写作活动 +1（火苗分家 w 分池：b/q/p 全不动——阅读已读/欠债与写作计数彻底分家） */
export function incrementWriting(data: DayLogData, bookID: string): DayLogData {
    return { ...data, w: { ...(data.w ?? {}), [bookID]: ((data.w ?? {})[bookID] ?? 0) + 1 } };
}

/** @param clearedBefore 清零历史欠债标记日（YYYY-MM-DD）：该日之前的历史天不再算欠债
 *  （2026-11-23 鸟反馈，bear 定「手动清零」——档位一次调高没读完就永久挂债、多读不抵扣
 *  又无出口）。只跳过欠债累加：累计已读/当日账照常算，账面数据不动 */
export function summarizeDebt(
    days: { date: string; q: number; read: number; write?: number }[],
    today: string,
    quotaToday: number,
    clearedBefore = "",
): DebtSummary {
    let histDebt = 0;
    let readToday = 0;
    let todayGapInDebt = 0;
    for (const d of days) {
        // 火苗分家 P0（review 09-15）：纯写作日（read=0 且 write>0）不背阅读债——
        // markWrite 首笔会建当日块（b={}），若照算 gap=q 则「只写作的一天」比
        // 「什么都没干的一天」（无日块不入债）更亏债，与「写作退出阅读 quota」
        // 拍板方向相反。混合日照算（阅读部分欠多少记多少，写作不代偿）。
        // 整天没动=无日块=不欠，是既定基线而非漏洞（休息日不背债；2026-11-23 复核保持
        // 不改）。历史欠债的出口是手动清零（见下方 clearedBefore），不靠改记账规则
        const writingOnly = d.read === 0 && (d.write ?? 0) > 0;
        // 今天 q 以实时档位覆盖（改档位立即生效）；历史天按当日记录（不追溯）。
        // 同日双块（数据异常，□5 防撞修因）：今日分量取末行（与 findDayBlock 更新行同源）
        if (d.date === today) {
            readToday = d.read;
            todayGapInDebt = writingOnly ? 0 : Math.max(0, quotaToday - d.read);
        } else if (!writingOnly) {
            if (clearedBefore && d.date < clearedBefore) continue; // 清零标记日之前：不算欠
            histDebt += Math.max(0, d.q - d.read);
        }
    }
    const debt = histDebt + todayGapInDebt;
    // 绿=无欠债；红=欠债≥2×今日档位（连续两天颗粒未收即双倍欠债）；中间为黄
    // （不限档 quotaToday=0：今天的缺口恒 0，只剩历史欠债——有就黄、不判红）
    const state = debt === 0 ? "ok" : quotaToday > 0 && debt >= 2 * quotaToday ? "over" : "warn";
    return { readToday, quotaToday, debt, todayGap: Math.max(0, quotaToday - readToday), histDebt, totalRead: days.reduce((s, d) => s + d.read, 0), state };
}

export function formatDaySummary(data: DayLogData, bookNames: { [bookID: string]: string }): string {
    const total = Object.values(data.b).reduce((s, n) => s + n, 0);
    const parts = Object.entries(data.b).map(([id, n]) => `${bookNames[id] || id}×${n}`);
    const rc = data.rc ? ` · 重现 ${data.rc}` : "";
    // w 分池附行（火苗分家）：写作活动与阅读已读分开呈现，老块无 w 无附行
    const wTotal = Object.values(data.w ?? {}).reduce((s, n) => s + n, 0);
    const wParts = Object.entries(data.w ?? {}).map(([id, n]) => `${bookNames[id] || id}×${n}`);
    const wLine = wTotal ? ` · 写作 ${wTotal}${wParts.length ? ` —— ${wParts.join("、")}` : ""}` : "";
    return `档位 ${data.q > 0 ? data.q : "不限"} · 已读 ${total}${parts.length ? ` —— ${parts.join("、")}` : ""}${wLine}${rc}`;
}

export function isFinished(point: number, indexLength: number): boolean {
    return point >= indexLength;
}

/** 选书排除并集（ignored/archived/finished/invisible/todaysFull 五路合成）——
 *  nextBook 与火苗「今日待轮转」计数（revsrcguard 同批 650189 09-23 帖）共用一口径：
 *  readable = order − 本集合，「今天滚筒还会轮到」的书就是它 */
async function collectUnreadable(deps: RollerDeps): Promise<Set<string>> {
    return new Set<string>([
        ...await deps.ignoredIDs(),
        ...await deps.archivedIDs(),
        ...await deps.finishedIDs(),
        ...(deps.invisibleIDs ? await deps.invisibleIDs() : []),
        ...(deps.todaysFullIDs ? await deps.todaysFullIDs() : []),
    ]);
}

export async function nextBook(deps: RollerDeps): Promise<string | null> {
    const merged = mergeMissingBooks(await deps.loadOrder(), await deps.listBookIDs());
    const unreadable = await collectUnreadable(deps);
    const readable = new Set(merged.order.filter(id => !unreadable.has(id)));
    const pick = pickNextBook(merged, readable);
    if (pick === null) return null;
    await deps.saveOrder({ ...merged, lastServed: pick });
    return pick;
}

/** routemap □1：point=本次记账对应的新 point（gotoBlock 前进后的值）。传入时按当日
 * 去重锚判重——未创新高（回看后再前进到旧高度）整笔 no-op；不传=旧行为（无锚必计）。 */
export async function markRead(deps: RollerDeps, bookID: string, point?: number): Promise<void> {
    const date = deps.getTodayStr();
    const quota = deps.getQuota();
    let blockID = await deps.findDayBlock(date);
    if (!blockID) {
        // □5 同日双块防撞（08-31 实锤：五秒内同书双写两块）：并发 markRead/revisit 链
        // 刚建块、SQL 索引未入的窗口内 findDayBlock 恒 miss——直接建=双块（更新链只碰
        // 其中一块，另一块 data 冻结、loadAllDays 双行分账）。与 rollerCountRevisit 同款
        // 800ms 重查压缩竞态面（根除需内核事务级串行，插件不可及）
        await new Promise(r => setTimeout(r, 800));
        blockID = await deps.findDayBlock(date);
    }
    const data = blockID ? await deps.readDayBlockData(blockID) : { q: quota, b: {} };
    if (point != null && data.p && point <= (data.p[bookID] ?? -1)) return;
    const next = incrementDay(data, bookID, quota, point);
    const summary = formatDaySummary(next, { [bookID]: await deps.getBookName(bookID) });
    if (blockID) {
        await deps.updateDayBlock(blockID, date, next, summary);
    } else {
        await deps.createDayBlock(date, next, summary);
    }
}

/** 写作活动记账（火苗分家 w 分池）：markRead 同款建块/防撞链，写 w 不动 b/q——
 *  point=槽 point 当日去重锚（复用 p 池：写作书整体不走 markRead 写 p，无混池；
 *  review P1-1：无锚时反复点书卡同槽可刷「今日已写」——锚语义同阅读书，同日
 *  同槽只计一次；素材侧不传（锤幂等天然防重） */
export async function markWrite(deps: RollerDeps, bookID: string, point?: number): Promise<void> {
    const date = deps.getTodayStr();
    const quota = deps.getQuota();
    let blockID = await deps.findDayBlock(date);
    if (!blockID) {
        await new Promise(r => setTimeout(r, 800));
        blockID = await deps.findDayBlock(date);
    }
    const data = blockID ? await deps.readDayBlockData(blockID) : { q: quota, b: {} };
    if (point != null && data.p && point <= (data.p[bookID] ?? -1)) return;
    let next = incrementWriting(data, bookID);
    if (point != null) next = { ...next, p: { ...(next.p ?? {}), [bookID]: point } };
    const summary = formatDaySummary(next, { [bookID]: await deps.getBookName(bookID) });
    if (blockID) {
        await deps.updateDayBlock(blockID, date, next, summary);
    } else {
        await deps.createDayBlock(date, next, summary);
    }
}

export async function archiveBook(deps: RollerDeps, bookID: string): Promise<void> {
    await deps.setBookArchivedIal(bookID, deps.nowTimestamp());
}

// ============ 生产侧实现（真实 siyuan/storage，□3 接线） ============

import { siyuan } from "../../sy-tomato-plugin/src/libs/utils";
import { dailyQuota, quotaLight, quotaNormal, quotaRush } from "../../sy-tomato-plugin/src/libs/stores";
import { progStorage } from "./ProgressiveStorage";
import * as constants from "./constants";
import { loadBookStatuses } from "./bookStatus";
import { hasUnreadMaterial } from "./writeBook";

function todayStr(): string {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

function nowTimestampStr(): string {
    return todayStr().replaceAll("-", "") + String(Math.floor(Date.now() / 1000) % 100000).padStart(5, "0");
}

function parseDayLogData(raw: string): DayLogData {
    try {
        const d = JSON.parse(raw);
        if (typeof d?.q === "number" && d?.b && typeof d.b === "object") return d as DayLogData;
    } catch { }
    return { q: 3, b: {} };
}

/** 当日达量集进程级缓存（makeRollerDeps 每次新建，memo 只能挂模块级；见 todaysFullIDsImpl 注释） */
let fullCache: { at: number; v: Set<string> } | null = null;

/** 调档即失效（progfeatpool 件2 边界⑥）：setQuota 落盘后调用——免 1s TTL 窗内按旧档
 *  判达量（偏严：本该可轮的书被剔）。quota 现取已在 todaysFullIDsImpl 内保证，此钩子
 *  只清掉按旧档算出的缓存值 */
export function invalidateTodaysFullCache(): void {
    fullCache = null;
}

function makeRollerDeps(): RollerDeps {
    // 当日块按值查（findDayBlock 与 todaysFullIDs 共用）
    const findDayBlockByDate = async (date: string): Promise<string> => {
        const rows = await siyuan.sqlAttr(
            `select * from attributes where name="${constants.PLOG_DATE}" and value="${date}" limit 1`);
        return rows?.at(0)?.block_id ?? "";
    };
    // 今日达量书集合（rollerquota □1）：rollerTodayGate 同款直读链+防撞窗（当日块刚建
    // 800ms 内 findDayBlock 可能 miss，miss=今日零读、闸偏松方向）；quota 取当前设置
    // （与出片闸同源，中途调档按新档判）。B 口径（progfeatpool 件2，2026-09-21）：手动
    // 书不再全量豁免——manualExemptIDs 按当日 b 计数收窄豁免集，达量手动书与切片书
    // 同入达量集（滚筒选书口跳过，nextBook 自动联动；点击路径不经此池不受控）。
    // 1s TTL memo（review P1-2）：nextBook 与 startToLearn 全满额分支毫秒级两次调用
    // 共享一次读（无当日块时双 800ms 防撞睡=空书架用户每次点轮转固定 +1.6s）；陈旧面
    // =1s 内记账后重读旧值——出片闸 gateCheck 兜底且窗口极窄，无害；调档走
    // invalidateTodaysFullCache 立即失效（setQuota 接线，边界⑥）
    const todaysFullIDsImpl = async (): Promise<Set<string>> => {
        if (fullCache && Date.now() - fullCache.at < 1000) return fullCache.v;
        const date = todayStr();
        let blockID = await findDayBlockByDate(date);
        if (!blockID) {
            await new Promise(r => setTimeout(r, 800));
            blockID = await findDayBlockByDate(date);
            if (!blockID) {
                fullCache = { at: Date.now(), v: new Set<string>() };
                return fullCache.v;
            }
        }
        const attrs = await siyuan.getBlockAttrs(blockID);
        const data = parseDayLogData(attrs?.[constants.PLOG_DATA] ?? "");
        const quota = quotaNow();
        const manualIDs = Object.entries(progStorage.booksInfos())
            .filter(([, v]) => v.manualMode).map(([k]) => k);
        const v = fullBookIDsFrom(data, quota, manualExemptIDs(data, quota, manualIDs));
        fullCache = { at: Date.now(), v };
        return v;
    };
    return {
        loadOrder: () => progStorage.loadReadingOrder(),
        saveOrder: (ro) => progStorage.saveReadingOrder(ro),
        listBookIDs: async () => Object.keys(progStorage.booksInfos()),
        ignoredIDs: async () => {
            const infos = progStorage.booksInfos();
            return new Set(Object.entries(infos).filter(([, v]) => v.ignored).map(([k]) => k));
        },
        archivedIDs: async () => {
            const infos = progStorage.booksInfos();
            return new Set(Object.entries(infos).filter(([, v]) => v.archived).map(([k]) => k));
        },
        finishedIDs: async () => {
            const s = new Set<string>();
            for (const [id, info] of Object.entries(progStorage.booksInfos())) {
                if (info.ignored || info.archived) continue;
                // 火苗分家（bear 2026-09-15 拍板）：写作书整体退出阅读滚筒——素材/槽
                // 只从写作火苗出（openWritingFlameTarget 指定书路径，调度链共享但入口
                // 分家），阅读轮转池不再含写作书。旧语义「片全定稿+无未读素材才退役
                // （期A P1-1 素材饿死防线）」随之退役：写作侧供给改由写作火苗承担，
                // 阅读轮不再喂它（书卡 finished 显示走 fleetData 独立判定不受影响）
                if (info.writing) {
                    s.add(id);
                    continue;
                }
                // □2 手动书进轮转（fbfeat，鸟 09-15）：片=摘抄，finished=0 未锤摘抄
                // （判据与写作书素材同函数=语义统一）。today 无消费者给手动摘抄挂锤
                // → 有摘抄即持续在池；手动书「读完」=用户判断，无 point>=len 可依——
                // manualfin 件1：finishedManual 显式标记即 finished 退役（不再只能
                // 归档/忽略）；未标回落旧判据 0 摘抄=finished（首读走点击引导开原书
                // 摘抄）
                if (info.manualMode) {
                    if (manualFinished(info, await hasUnreadMaterial(id))) s.add(id);
                    continue;
                }
                const idx = await progStorage.loadBookIndexIfNeeded(id);
                if (isFinished(info.point ?? 0, idx.length)) s.add(id);
            }
            return s;
        },
        invisibleIDs: async () => {
            const statuses = await loadBookStatuses();
            return new Set([...statuses].filter(([, s]) => s.status !== "ok").map(([id]) => id));
        },
        getTodayStr: todayStr,
        getQuota: quotaNow,
        findDayBlock: findDayBlockByDate,
        todaysFullIDs: todaysFullIDsImpl,
        readDayBlockData: async (blockID) => {
            const attrs = await siyuan.getBlockAttrs(blockID);
            return parseDayLogData(attrs?.[constants.PLOG_DATA] ?? "");
        },
        createDayBlock: async (date, data, summary) => {
            const docID = await progStorage.ensureReadLog();
            if (!docID) return "";
            // 内核 markdown 通道不解析 kramdown IAL（`{: id=}` 落字面文本，2026-09-04 e2e 实锤：
            // 预置 id 打空→setBlockAttrs 静默失败→date/data 永远缺失→findDayBlock 恒 miss 每次
            // 新建块）——真实块 id 改从 insert 响应 doOperations[0].id 取
            const r = await siyuan.insertBlockAsChildOf(summary, docID);
            const id = ((r as any[])?.[0])?.doOperations?.[0]?.id ?? "";
            if (!id) return "";
            await siyuan.setBlockAttrs(id, {
                [constants.PLOG_DATE]: date,
                [constants.PLOG_DATA]: JSON.stringify(data),
            } as any);
            return id;
        },
        updateDayBlock: async (blockID, date, data, summary) => {
            // 内容是投影可随时重写（markdown 通道不解析 IAL，只写纯 summary 勿带 {: id=}）；
            // IAL 双键全量重设（data 是真源，date 锚随更新补回）
            await siyuan.updateBlock(blockID, summary);
            await siyuan.setBlockAttrs(blockID, {
                [constants.PLOG_DATE]: date,
                [constants.PLOG_DATA]: JSON.stringify(data),
            } as any);
        },
        getBookName: async (bookID) => {
            const info = progStorage.booksInfos()[bookID];
            if (info?.bookName) return info.bookName;
            const row = await siyuan.sqlOne(`select content from blocks where type='d' and id='${bookID}'`);
            return row?.content ?? bookID;
        },
        loadAllDays: async () => {
            // 显式 limit 防内核 64 截尾：日志块 >64 天（约两个月重度使用）热力图/欠债即漏
            const rows = await siyuan.sql(`
                select a.value as data, b.value as date
                from attributes a
                join attributes b on a.block_id = b.block_id and b.name = '${constants.PLOG_DATE}'
                where a.name = '${constants.PLOG_DATA}' limit 10000000`) ?? [];
            return (rows as any[]).map(r => {
                const d = parseDayLogData(r.data);
                // write 逐日携带（火苗分家 P0：summarizeDebt 据此跳过纯写作日的阅读债）
                return { date: r.date, q: d.q, read: Object.values(d.b).reduce((s, n) => s + n, 0), write: Object.values(d.w ?? {}).reduce((s, n) => s + n, 0) };
            });
        },
        setBookArchivedIal: async (bookID, ts) => {
            await siyuan.setBlockAttrs(bookID, { [constants.BOOK_ARCHIVED_KEY]: ts } as any);
            const info = await progStorage.booksInfo(bookID);
            info.archived = ts;
            await progStorage.resetBookInfo(bookID, info);
        },
        nowTimestamp: nowTimestampStr,
    };
}

/** 便捷入口（UI 层接线用；deps 每次现取，避免模块加载序问题） */
export async function rollerNextBook(): Promise<string> {
    return (await nextBook(makeRollerDeps())) ?? "";
}

/** 今日达量书集合（UI 层接线用；startToLearn 全满额对症提示判定——消费侧用
 *  activeFullIDs 过滤出活跃交集后判空，归档/忽略残留勿触发提示） */
export async function rollerTodaysFullIDs(): Promise<Set<string>> {
    return makeRollerDeps().todaysFullIDs!();
}

export async function rollerMarkRead(bookID: string, point?: number): Promise<void> {
    await markRead(makeRollerDeps(), bookID, point);
}

/** 写作活动记账便捷入口（写作分派消费；w 分池不进阅读 quota；point=槽锚防同日重复计） */
export async function rollerMarkWrite(bookID: string, point?: number): Promise<void> {
    await markWrite(makeRollerDeps(), bookID, point);
}

export async function rollerArchiveBook(bookID: string): Promise<void> {
    await archiveBook(makeRollerDeps(), bookID);
}

/** 火苗/热力图数据（□6 状态栏与 Dock 面板消费） */
export async function rollerDebtSummary(): Promise<DebtSummary> {
    return summarizeDebt(await makeRollerDeps().loadAllDays(), todayStr(), quotaNow(), progStorage.loadDebtClearedBefore());
}

/** 清零历史欠债（2026-11-23 鸟反馈，bear 定「手动清零」）：落「今日之前不算欠」标记。
 *  只动标记不动账——阅读日志逐日数据原样保留（热力图/累计已读不受影响） */
export async function rollerClearHistoricalDebt(): Promise<void> {
    await progStorage.saveDebtClearedBefore(todayStr());
}

/** 今日待轮转书数（revsrcguard 同批 650189 09-23 帖）：readable 集合大小=「今天滚筒
 *  还会轮到的书」。只算集合不动 order（绝不走 nextBook——那会写 lastServed 改轮转序）；
 *  排除五路与选书同口径（collectUnreadable 单一事实源） */
export async function rollerRemainingToday(): Promise<number> {
    const deps = makeRollerDeps();
    const merged = mergeMissingBooks(await deps.loadOrder(), await deps.listBookIDs());
    const unreadable = await collectUnreadable(deps);
    return merged.order.filter(id => !unreadable.has(id)).length;
}

/** 全量每日 {date,q,read}（□6 热力图横条数据源） */
export async function rollerAllDays(): Promise<{ date: string; q: number; read: number }[]> {
    return makeRollerDeps().loadAllDays();
}

/** 今日逐书已读片数（□6 Dock 书卡「今日已读点」；无当日块=空对象） */
export async function rollerTodayReads(): Promise<{ [bookID: string]: number }> {
    const deps = makeRollerDeps();
    const blockID = await deps.findDayBlock(todayStr());
    if (!blockID) return {};
    return (await deps.readDayBlockData(blockID)).b;
}

// ============ 出片硬闸（progpush □1：每书每天出片上限=档位值） ============

/** 档位解析（纯，v3.40.0 可填档位）：0=不限；缺省/脏值回落 dflt；负数当不限、小数取整 */
export function parseQuota(raw: unknown, dflt: number): number {
    if (raw == null || raw === "") return dflt;
    const n = Number(raw);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(0, Math.floor(n));
}

/** 三档默认值（轻/常/冲） */
export const QUOTA_TIERS_DEFAULT: readonly [number, number, number] = [1, 3, 5];

/** 当前生效档位（每书每天出片上限）：dailyQuota 存的是选中那档的数，0=不限。
 *  取代散落各处的 `Number(dailyQuota.get()) || 3`——那个写法会把 "0" 吞成 3 */
export function quotaNow(): number {
    return parseQuota(dailyQuota.get(), 3);
}

/** 三档各自的数（轻/常/冲，顺序固定），各 0=不限 */
export function quotaTiers(): [number, number, number] {
    return [parseQuota(quotaLight.get(), 1), parseQuota(quotaNormal.get(), 3), parseQuota(quotaRush.get(), 5)];
}

/** 闸判定（纯）：当日该书读数已达档位 且 要出的片越过当日去重锚（=开新片）。
 *  重开当前片（point=锚）/回看旧片（point<锚）恒放行——拦截≠禁读，续读自由；
 *  「读一半关页签再点书卡回来」不受闸影响。口径与 readCurve gateOpen 同源（同
 *  b 计数、同 dailyQuota 档位值）：闸拦出片动作、gate 管目标新卡 due 今/明，并存 */
export function gateBlocked(todayRead: number, quota: number, nextPoint: number, dayAnchor: number): boolean {
    if (quota <= 0) return false; // 不限：闸常开
    return todayRead >= quota && nextPoint > dayAnchor;
}

/** □7 读完宣告回落点（纯，progfix0922 □7）：书卡/滚筒出片闸拦时回落开当日锚片
 *  （最后读的那片）续读——断点已被「下一片」宣告推过锚后，当天点书卡仍能进书
 *  （拦截≠禁读，续读自由）。无效锚返回 null=调用方维持原拦停（notice+return）：
 *  anchor=-1 当日无前进记录（旧账 b 满 p 缺、quota 调低命中存量 b）/锚越出索引
 *  （当天重分片缩索引）。锚=请求点理论不可达（拦=point 越过锚），防御性同 null
 *  （回落同点无意义且形态绕闸） */
export function gateFallbackPoint(requestedPoint: number, anchor: number, indexLength: number): number | null {
    if (anchor < 0 || anchor >= indexLength || anchor === requestedPoint) return null;
    return anchor;
}

/** 闸数据（当日该书读数+去重锚）：markRead 同款直读链——findDayBlock 走 sqlAttr
 *  （PLOG_DATE 值恒定、按值查块 id，不吃写后立读窗）+ getBlockAttrs IAL 直读拿
 *  PLOG_DATA（勿走 SQL attributes 读回数据：写后立查缓存回旧值）。当日块刚建的
 *  防撞窗内 findDayBlock 可能 miss：markRead 同款 800ms 重查压缩；仍 miss=今日
 *  零读（闸偏松方向，markRead 锚互斥防双计）。返回 -1 锚=当日该书无前进记录 */
export async function rollerTodayGate(bookID: string): Promise<{ reads: number; anchor: number }> {
    const deps = makeRollerDeps();
    const date = todayStr();
    let blockID = await deps.findDayBlock(date);
    if (!blockID) {
        await new Promise(r => setTimeout(r, 800));
        blockID = await deps.findDayBlock(date);
        if (!blockID) return { reads: 0, anchor: -1 };
    }
    const data = await deps.readDayBlockData(blockID);
    return { reads: data.b[bookID] ?? 0, anchor: data.p?.[bookID] ?? -1 };
}

/** 今日逐书写作活动数（火苗分家：写作火苗「今日已写」/书卡写作书「今日点」数据源；
 *  无当日块/老块无 w=空对象） */
export async function rollerTodayWrites(): Promise<{ [bookID: string]: number }> {
    const deps = makeRollerDeps();
    const blockID = await deps.findDayBlock(todayStr());
    if (!blockID) return {};
    return (await deps.readDayBlockData(blockID)).w ?? {};
}

/** 今日全局重现计数（□2 额度分池闸门判定；无当日块/老块无 rc=0） */
export async function rollerTodayRevisits(): Promise<number> {
    const deps = makeRollerDeps();
    const blockID = await deps.findDayBlock(todayStr());
    if (!blockID) return 0;
    return (await deps.readDayBlockData(blockID)).rc ?? 0;
}

/** 重现计数 +n（□2：sweep 尾部合并一次写——逐卡写会与 markRead 的建块撞「写后
 *  立读」SQL 索引延迟窗口各建一块，rc/b 分裂两块闸门失效〔6808 实测〕；找不到当日
 *  块时 800ms 重查一次再兜底新建，压缩与 markRead 同轮建块的竞态面） */
export async function rollerCountRevisit(n = 1): Promise<void> {
    const deps = makeRollerDeps();
    const date = todayStr();
    let blockID = await deps.findDayBlock(date);
    if (!blockID) {
        await new Promise(r => setTimeout(r, 800));
        blockID = await deps.findDayBlock(date);
    }
    const data = blockID ? await deps.readDayBlockData(blockID) : { q: deps.getQuota(), b: {} };
    let next = data;
    for (let i = 0; i < n; i++) next = incrementRevisit(next);
    if (blockID) {
        await deps.updateDayBlock(blockID, date, next, formatDaySummary(next, {}));
    } else {
        await deps.createDayBlock(date, next, formatDaySummary(next, {}));
    }
}
