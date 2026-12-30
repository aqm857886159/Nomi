import type { RenameProject } from './project/useProjectRenameInput'
import type { LocalProjectSummary } from './library/localProjectStore'
import { workspaceInputAttributes } from './shortcutSurface'
import React, { type JSX } from "react";
import { WorkspacePanelFrameContext } from "./WorkspacePanelFrame";
import { useTranslation } from "react-i18next";
import "./workbench.css";
import { NomiLoadingMark } from "../design";
import {
    isWorkspaceMode,
    useWorkbenchStore,
    type WorkspaceMode,
} from "./workbenchStore";
import { cn } from "../utils/cn";
import { cancelCanvasDraggingWithin } from "./generationCanvas/components/canvasDraggingFlag";
import { computeGenerationStepperProgress } from "./generationCanvas/nodes/buildContactSheetNode";
import { workspaceModeCarriesCreationResourceTree } from "./creation/creationResourceTreeModes";
import { computeTimelineDuration } from "./timeline/timelineMath";
import { timelineTimecodePrecise } from "./timeline/timelineTimecode";
import { lazyWithChunkBoundary } from "../ui/chunkBoundary";
import ProjectAgentResidentShell from './ai/ProjectAgentResidentShell';
import { useGenerationCanvasStore } from './generationCanvas/store/generationCanvasStore';
import { EditingBatchProvider } from './assets/EditingDropZone';
import { ShellFrame } from '../ui/app-shell/shell/ShellFrame';
import { ShellTopBar } from '../ui/app-shell/shell/ShellTopBar';
import { ShellRail } from '../ui/app-shell/shell/ShellRail';
import { ShellAgentHost } from '../ui/app-shell/shell/ShellAgentHost';
import { useShownForm } from '../ui/app-shell/shell/agentFormStore';
import { useShellLayoutStore } from '../ui/app-shell/shell/shellLayoutStore';
import { bindPerfScene } from './observability/perfScene';
import { useFirstFilmSession } from './onboarding/useFirstFilmSession';
import { GenerationViewSwitcher } from './generation/list/GenerationViewSwitcher';
import { usePendingContentDeepLink } from './library/libraryContentDeepLink';

// 工作区懒加载走容错域（审计 A5）：单个工作区 chunk 失败不拖死其余工作区。
const CreationWorkspace = lazyWithChunkBoundary(
    "创作区",
    () => import("./creation/CreationWorkspace"),
);
// 分镜独立工作区（v5 C3）：storyboard 模式不再共用 CreationWorkspace，
// 单独懒挂载全宽 StoryboardWorkspace（表本身全宽；创作资源树由本 shell 统一挂，见下）。
const StoryboardWorkspace = lazyWithChunkBoundary(
    "i18n:workspace.storyboard",
    () => import("./creation/storyboard/StoryboardWorkspace"),
);
const GenerationWorkspace = lazyWithChunkBoundary(
    "生成区",
    () => import("./generation/GenerationWorkspace"),
);
const PreviewWorkspace = lazyWithChunkBoundary("预览区", () => import("./preview/PreviewWorkspace"));

type WorkbenchShellProps = {
    projectFeedback?: React.ReactNode;
    generation: React.ReactNode;
    projectId?: string | null;
    projectName?: string;
    onBackToLibrary?: () => void;
    onOpenSettings?: () => void;
    renameTarget?: LocalProjectSummary | null;
    onRenameProject?: RenameProject;
    /** 顶栏项目菜单：最近项目 / 新建。 */
    onOpenProject?: (projectId: string) => void;
    onNewProject?: () => void;
};

const STEP_PARAM_BY_MODE: Record<WorkspaceMode, string> = {
    creation: "create",
    storyboard: "storyboard",
    generation: "generate",
    preview: "preview",
};

const MODE_BY_STEP_PARAM: Record<string, WorkspaceMode> = {
    create: "creation",
    creation: "creation",
    storyboard: "storyboard",
    generate: "generation",
    generation: "generation",
    preview: "preview",
};

type WorkspaceSlotProps = {
    active: boolean;
    /** 藏起来时冻结子树（React <Activity>）：不再跟 store 重渲染、effect 全卸。只给渲染贵又不需要在后台保持最新的工作区用。 */
    freezeWhenHidden?: boolean;
    children: React.ReactNode;
    label: string;
};

function WorkspaceLoading({ label }: { label: string }): JSX.Element {
    const { t } = useTranslation();
    const loadingLabel = t("workspace.loading", { label });
    return (
        <div
            className={cn(
                "workbench-shell__loading",
                "w-full h-full bg-workbench-bg grid place-items-center",
            )}
            aria-label={loadingLabel}
        >
            {/* pending 规范 #1:懒加载占位不再是空白色块,给可见品牌 spinner */}
            <NomiLoadingMark size={28} label={loadingLabel} />
        </div>
    );
}

function WorkspaceSlot({
    active,
    freezeWhenHidden = false,
    children,
    label,
}: WorkspaceSlotProps): JSX.Element {
    const slot = React.useRef<HTMLDivElement>(null);
    // 槽位被藏起来 = 这里面还没结束的手势被打断。**隐藏是宿主自己知道的事**，
    // 所以由它显式喊一声；画布那边因此不用给每次手势装一个扫祖先链的 MutationObserver
    // （那条路每帧一轮 getComputedStyle，正压在拖图热路径上，见 canvasDraggingFlag 顶部注释）。
    React.useEffect(() => {
        if (active) return;
        cancelCanvasDraggingWithin(slot.current);
    }, [active]);
    // 卸载同理：租约记着那张 stage，走掉了就没人再来收尾。
    React.useEffect(() => () => cancelCanvasDraggingWithin(slot.current), []);
    return (
        <div
            ref={slot}
            {...workspaceInputAttributes(active)}
            className={cn(
                "workbench-shell__workspace",
                "w-full h-full min-w-0 min-h-0",
            )}
            hidden={!active}>
            <React.Suspense
                fallback={active ? <WorkspaceLoading label={label} /> : null}>
                {freezeWhenHidden ? <React.Activity mode={active ? "visible" : "hidden"}>{children}</React.Activity> : children}
            </React.Suspense>
        </div>
    );
}

function readWorkspaceModeFromUrl(): WorkspaceMode {
    if (typeof window === "undefined") return "generation";
    try {
        const step = String(
            new URL(window.location.href).searchParams.get("step") || "",
        ).trim();
        return MODE_BY_STEP_PARAM[step] || "generation";
    } catch {
        return "generation";
    }
}


function writeWorkspaceModeToUrl(mode: WorkspaceMode): void {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const step = STEP_PARAM_BY_MODE[mode];
    if (url.searchParams.get("step") === step) return;
    url.searchParams.set("step", step);
    window.history.replaceState(null, "", url.toString());
}

/**
 * 顶栏阶段段后面的真实进度（10-08 外壳拍板稿「生成 5/6」「预览 0:26.00」）：
 * 生成 = 画布上出了结果的生成节点 / 全部生成节点（图 / 视频 / 声音）；预览 = 时间轴总时长。没有就不显示。
 */
function useStepperMeta(): Partial<Record<"creation" | "generation" | "preview", string>> {
    const generation = useGenerationCanvasStore((state) => computeGenerationStepperProgress(state.nodes));
    const timeline = useWorkbenchStore((state) => state.timeline);
    const preview = React.useMemo(() => {
        const clips = (timeline.tracks ?? []).reduce((sum, track) => sum + (track.clips?.length ?? 0), 0);
        if (clips === 0) return "";
        return timelineTimecodePrecise(computeTimelineDuration(timeline), timeline.fps);
    }, [timeline]);
    return React.useMemo(() => ({
        ...(generation ? { generation } : {}),
        ...(preview ? { preview } : {}),
    }), [generation, preview]);
}

export default function WorkbenchShell({
    projectFeedback,
    generation,
    projectId,
    projectName,
    onBackToLibrary,
    onOpenSettings,
    renameTarget,
    onRenameProject,
    onOpenProject,
    onNewProject,
}: WorkbenchShellProps): JSX.Element {
    const { t } = useTranslation();
    const workspaceMode = useWorkbenchStore((state) => state.workspaceMode);
    // 流畅度汇总要知道「在工作台里」：壳挂着 = 不在项目库。卸载（回库）时场景源清空，汇总里 page 回到 library。
    React.useEffect(() => bindPerfScene(), []);
    // 随包新手片子的会话状态跟着工作台壳活、回库即卸，与项目改名回调同源。
    useFirstFilmSession(renameTarget ?? null, (name) => {
        if (renameTarget && onRenameProject) void onRenameProject(renameTarget, name);
    });
    const setWorkspaceMode = useWorkbenchStore(
        (state) => state.setWorkspaceMode,
    );
    // 常驻 Agent 无条件渲染（2026-09-05 开闸）：发布闸 agentHostPreference 已随开闸删除——
    // 它曾让「用户日常用的产品」和「测试跑的产品」变成两条路（并行版，P1）。
    // 未完成的能力用 header 上的 Beta 徽标明说（D4 诚实交付），不再靠藏整套 UI 遮掩。
    const [agentDockTargets, setAgentDockTargets] = React.useState<Record<'creation' | 'storyboard' | 'generation' | 'preview', HTMLDivElement | null>>({ creation: null, storyboard: null, generation: null, preview: null });
    const setAgentDockTarget = React.useCallback((surface: 'creation' | 'storyboard' | 'generation' | 'preview') => (node: HTMLDivElement | null) => {
        setAgentDockTargets((current) => current[surface] === node ? current : { ...current, [surface]: node });
    }, []);
    const agentDockRefs = React.useMemo(() => ({
        creation: setAgentDockTarget('creation'),
        storyboard: setAgentDockTarget('storyboard'),
        generation: setAgentDockTarget('generation'),
        preview: setAgentDockTarget('preview'),
    }), [setAgentDockTarget]);
    // Storyboard owns its own full-width workspace and its own dock target.
    // Falling through to creation here portals the resident Agent into the
    // hidden creation slot whenever storyboard is active.
    const agentSurface = workspaceMode === 'generation'
        ? 'generation'
        : workspaceMode === 'preview'
            ? 'preview'
            : workspaceMode === 'storyboard'
                ? 'storyboard'
                : 'creation';
    const agentDock = agentDockTargets[agentSurface];
    // 浮窗的坐标系：生成页给画布那一格（让开底边时间轴），其余页用整块内容区。
    const [generationAgentLayer, setGenerationAgentLayer] = React.useState<HTMLDivElement | null>(null);
    const [generationAgentCorner, setGenerationAgentCorner] = React.useState<HTMLDivElement | null>(null);
    const [previewAgentCorner, setPreviewAgentCorner] = React.useState<HTMLDivElement | null>(null);
    // 每一页给不给 Agent 留右栏，只看它自己那一页的形态（停靠才留）。藏着的页也照自己的算好，切过去那一帧就是对的。
    const creationDocked = useShownForm('creation') === 'dock';
    const storyboardDocked = useShownForm('storyboard') === 'dock';
    const generationDocked = useShownForm('generation') === 'dock';
    const railCollapsed = useShellLayoutStore((state) => state.railCollapsed);
    const setRailCollapsed = useShellLayoutStore((state) => state.setRailCollapsed);
    const pendingDeepLink = usePendingContentDeepLink();
    React.useEffect(() => {
        if (pendingDeepLink && (pendingDeepLink.kind === 'skill' || pendingDeepLink.kind === 'prompt')) {
            setRailCollapsed(false);
        }
    }, [pendingDeepLink, setRailCollapsed]);
    const stepperMeta = useStepperMeta();
    const [mountedWorkspaceModes, setMountedWorkspaceModes] = React.useState<
        WorkspaceMode[]
    >(() => [workspaceMode]);

    React.useEffect(() => {
        // store 是 workspaceMode 的唯一真相源：打开项目时各入口已显式设好模式
        // （openProject 常规→generation、newProject 新建→creation）。挂载时直接沿用 store，并把 URL
        // 同步成它——不回读 URL 的 ?step（hash 路由下它在 search 段、跨导航会残留，曾导致
        // 打开项目落错 tab）。?step 仅作为浏览器前进/后退（popstate）的载体。
        const initialMode = useWorkbenchStore.getState().workspaceMode;
        writeWorkspaceModeToUrl(initialMode);

        const onPopState = () => {
            setWorkspaceMode(readWorkspaceModeFromUrl());
        };
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [setWorkspaceMode]);

    // Some workspace actions (for example a storyboard summary card) update
    // the shared mode store directly instead of going through the app-bar
    // callback. Keep the URL projection in sync for those visible entries too;
    // otherwise a restart/back-forward can restore `step=create` while the
    // user is already in the storyboard workspace.
    React.useEffect(() => {
        writeWorkspaceModeToUrl(workspaceMode);
    }, [workspaceMode]);

    React.useEffect(() => {
        setMountedWorkspaceModes((current) =>
            current.includes(workspaceMode)
                ? current
                : [...current, workspaceMode],
        );
    }, [workspaceMode]);

    // 「定位到它」这个入口随旧面板一起删了：v4 的八个积木里没有定位控件——
    // icon 标的是**动的那个对象**，不是一个可以点的跳转。留着一个没人派发的监听，
    // 正是 `customEventWiring` 那条不变量要抓的死码（有监听没派发 = 这个入口永远打不开）。
    // 要恢复这条能力，得先在设计里给它一个控件，再同时补派发方与监听方。

    // 「去 Skill 库」：Skill 现在是左栏「所有项目共用」的抽屉，四个面都在——不必再切到生成页。
    React.useEffect(() => {
        const onOpenSkillLibrary = () => window.dispatchEvent(new Event("nomi-open-skill-library"));
        window.addEventListener("nomi-focus-skill-library", onOpenSkillLibrary);
        return () => window.removeEventListener("nomi-focus-skill-library", onOpenSkillLibrary);
    }, []);

    const handleWorkspaceModeChange = React.useCallback(
        (mode: WorkspaceMode) => {
            if (!isWorkspaceMode(mode)) return;
            setWorkspaceMode(mode);
            writeWorkspaceModeToUrl(mode);
        },
        [setWorkspaceMode],
    );

    // 生成页槽位此刻看不看得见（槽位 hidden 与页内全屏层的 active 同一份事实：导演台 / 全景查看器跟着它藏、跟着它停键盘与渲染）。
    const generationActive = workspaceMode === "generation";
    // 四个工作区槽。外壳（ShellFrame）给它们一块被外壳底色包住的区域；圆角工作面各自画。
    const workspaceSlots = (
        <>
            {mountedWorkspaceModes.includes("creation") ? (
                <WorkspaceSlot active={workspaceMode === "creation"} label={t("workspace.creation")}>
                    <CreationWorkspace aiCollapsed={!creationDocked} agentDockRef={agentDockRefs.creation} />
                </WorkspaceSlot>
            ) : null}
            {mountedWorkspaceModes.includes("storyboard") ? (
                <WorkspaceSlot active={workspaceMode === "storyboard"} freezeWhenHidden label={t("workspace.storyboard")}>
                    <StoryboardWorkspace projectId={projectId} aiCollapsed={!storyboardDocked} agentDockRef={agentDockRefs.storyboard} />
                </WorkspaceSlot>
            ) : null}
            {mountedWorkspaceModes.includes("generation") ? (
                <WorkspaceSlot active={generationActive} label={t("workspace.generation")}>
                    <GenerationWorkspace canvas={generation} active={generationActive} aiCollapsed={!generationDocked} agentDockRef={agentDockRefs.generation} agentLayerRef={setGenerationAgentLayer} agentCornerRef={setGenerationAgentCorner} />
                </WorkspaceSlot>
            ) : null}
            {mountedWorkspaceModes.includes("preview") ? (
                <WorkspaceSlot active={workspaceMode === "preview"} label={t("workspace.preview")}>
                    <PreviewWorkspace active={workspaceMode === "preview"} agentDockRef={agentDockRefs.preview} agentCornerRef={setPreviewAgentCorner} />
                </WorkspaceSlot>
            ) : null}
        </>
    );

    // 10-08 外壳重设计：一条 40px 顶栏 + 60px 左栏（抽屉浮在内容上）+ Agent 三形态（收起到顶栏入口 / 浮窗 / 停靠）。
    return (
        <EditingBatchProvider active={workspaceMode === "preview"}>
        <WorkspacePanelFrameContext.Provider value={workspaceModeCarriesCreationResourceTree(workspaceMode)}>
            <div
                className={cn("workbench-shell", "w-full h-full min-h-0", "bg-nomi-chrome text-workbench-ink", 'font-nomi-sans [font-feature-settings:"cv02","cv03","cv04","tnum"]')}
                data-workspace-mode={workspaceMode}>
                <ShellFrame
                    topBar={(
                        <ShellTopBar
                            workspaceMode={workspaceMode}
                            onWorkspaceModeChange={handleWorkspaceModeChange}
                            stepperMeta={stepperMeta}
                            projectId={projectId}
                            projectName={projectName}
                            onBackToLibrary={onBackToLibrary}
                            onOpenProject={onOpenProject}
                            onNewProject={onNewProject}
                            renameTarget={renameTarget}
                            onRenameProject={onRenameProject}
                            onOpenSettings={onOpenSettings}
                            viewSwitcher={<GenerationViewSwitcher />}
                            railCollapsed={railCollapsed}
                            onExpandRail={() => setRailCollapsed(false)}
                            agentSurface={agentSurface}
                        />
                    )}
                    rail={railCollapsed ? undefined : <ShellRail projectId={projectId ?? null} />}
                >
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        {projectFeedback}
                        <main className="workbench-shell__body relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                            <div className="relative min-h-0 min-w-0 flex-1" data-shell-content>
                                {workspaceSlots}
                                <ShellAgentHost
                                    surface={agentSurface}
                                    dockTarget={agentDock}
                                    layerTarget={agentSurface === 'generation' ? generationAgentLayer : null}
                                    cornerTarget={agentSurface === 'generation' ? generationAgentCorner : agentSurface === 'preview' ? previewAgentCorner : null}
                                    agent={<ProjectAgentResidentShell surface={agentSurface} projectName={projectName} />}
                                />
                            </div>
                        </main>
                    </div>
                </ShellFrame>
            </div>
        </WorkspacePanelFrameContext.Provider>
        </EditingBatchProvider>
    );
}
